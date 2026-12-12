package partners

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

type command struct {
	Actor          uuid.UUID
	Target         uuid.UUID
	Kind           string
	Input          Input
	ChangePassword bool
	Days           *int
	Email          string
}

// A key is scoped to its caller. Store only a fingerprint of non-secret
// arguments. A password replay must still match the live Argon2 hash.
func (s *Service) apply(ctx context.Context, key string, c command, password string, write func(pgx.Tx) (uuid.UUID, error)) (Partner, error) {
	commandID, err := uuid.Parse(key)
	if err != nil || commandID == uuid.Nil || commandID.String() != key || c.Actor == uuid.Nil {
		return Partner{}, ErrInvalid
	}
	raw, err := json.Marshal(c)
	if err != nil {
		return Partner{}, fmt.Errorf("encode partner command: %w", err)
	}
	digest := sha256.Sum256(raw)
	var p Partner
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, c.Actor.String()+key); err != nil {
			return err
		}
		var previous []byte
		var id uuid.UUID
		err := tx.QueryRow(ctx, `SELECT partner_id,request_hash FROM partner_actions WHERE actor_id=$1 AND command_id=$2`, c.Actor, commandID).Scan(&id, &previous)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			id, err = write(tx)
			if err != nil {
				return err
			}
			_, err = tx.Exec(ctx, `INSERT INTO partner_actions(actor_id,command_id,partner_id,kind,request_hash,trial_days,trial_until)
                SELECT $1,$2,id,$4,$5,$6,trial_until FROM partners WHERE id=$3`, c.Actor, commandID, id, c.Kind, digest[:], c.Days)
			if err != nil {
				return err
			}
		case err != nil:
			return err
		case !bytes.Equal(previous, digest[:]):
			return ErrConflict
		case c.ChangePassword:
			var hash string
			if err := tx.QueryRow(ctx, `SELECT password_hash FROM partners WHERE id=$1`, id).Scan(&hash); err != nil {
				return err
			}
			if !auth.Verify(password, hash) {
				return ErrConflict
			}
		}
		p, err = scanPartner(tx.QueryRow(ctx, partnerSelect+"WHERE p.id=$1", id))
		return err
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return Partner{}, ErrConflict
		}
		return Partner{}, fmt.Errorf("apply partner command: %w", err)
	}
	return p, nil
}

func (s *Service) Save(ctx context.Context, actorID, id uuid.UUID, input Input, key string) (Partner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	in, err := input.normalized(id == uuid.Nil)
	if err != nil {
		return Partner{}, err
	}
	password := in.Password
	in.Password = ""
	var hash string
	if password != "" {
		hash, err = auth.Hash(password)
		if err != nil {
			return Partner{}, err
		}
	}
	c := command{Actor: actorID, Target: id, Kind: "update", Input: in, ChangePassword: password != ""}
	if id == uuid.Nil {
		c.Kind = "create"
	}
	return s.apply(ctx, key, c, password, func(tx pgx.Tx) (uuid.UUID, error) {
		if id == uuid.Nil {
			err := tx.QueryRow(ctx, `INSERT INTO partners(name,contact,email,inn,enabled,password_hash)
                VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, in.Name, in.Contact, in.Email, in.INN, in.Enabled, hash).Scan(&id)
			if err != nil {
				return uuid.Nil, err
			}
		} else {
			var oldLogin string
			if _, err := tx.Exec(ctx, `SELECT id FROM partners WHERE id=$1 FOR UPDATE`, id); err != nil {
				return uuid.Nil, err
			}
			err := tx.QueryRow(ctx, `SELECT phone FROM partner_phones WHERE partner_id=$1 AND position=1`, id).Scan(&oldLogin)
			if errors.Is(err, pgx.ErrNoRows) {
				return uuid.Nil, ErrNotFound
			}
			if err != nil {
				return uuid.Nil, err
			}
			_, err = tx.Exec(ctx, `UPDATE partners SET name=$2,contact=$3,email=$4,inn=$5,enabled=$6,password_hash=COALESCE(NULLIF($7,''),password_hash) WHERE id=$1`, id, in.Name, in.Contact, in.Email, in.INN, in.Enabled, hash)
			if err != nil {
				return uuid.Nil, err
			}
			if !in.Enabled || hash != "" || in.Phones[0] != oldLogin {
				if _, err := tx.Exec(ctx, `DELETE FROM partner_sessions WHERE partner_id=$1`, id); err != nil {
					return uuid.Nil, err
				}
			}
			if _, err := tx.Exec(ctx, `DELETE FROM partner_phones WHERE partner_id=$1`, id); err != nil {
				return uuid.Nil, err
			}
		}
		_, err := tx.Exec(ctx, `INSERT INTO partner_phones(partner_id,phone,position)
            SELECT $1,phone,ord FROM unnest($2::text[]) WITH ORDINALITY AS f(phone,ord)`, id, in.Phones)
		return id, err
	})
}

// Trial extends an existing grant, or cancels it at zero without changing
// paid access. The self-service path has no manager actor and a fixed term.
func (s *Service) Trial(ctx context.Context, actorID, id uuid.UUID, days int, key string) (Partner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if days < 0 || days > 90 || id == uuid.Nil {
		return Partner{}, ErrInvalid
	}
	c := command{Actor: actorID, Target: id, Kind: "trial", Days: &days}
	if actorID == uuid.Nil {
		if days != 14 {
			return Partner{}, ErrInvalid
		}
		c.Actor = id
		c.Kind = "self_trial"
	}
	return s.apply(ctx, key, c, "", func(tx pgx.Tx) (uuid.UUID, error) {
		tag, err := tx.Exec(ctx, `UPDATE partners SET trial_used=trial_used OR $2::int>0,
            trial_until=CASE WHEN $2=0 THEN NULL ELSE GREATEST(trial_until,now()) + make_interval(days=>$2) END
            WHERE id=$1 AND (NOT $3 OR (enabled AND NOT trial_used AND GREATEST(trial_until,paid_pro_until,now())=now()))`, id, days, actorID == uuid.Nil)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() == 0 {
			if actorID == uuid.Nil {
				return uuid.Nil, ErrConflict
			}
			return uuid.Nil, ErrNotFound
		}
		return id, nil
	})
}

func (s *Service) AccountingEmail(ctx context.Context, id uuid.UUID, email, key string) (Partner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	email = strings.TrimSpace(email)
	if email != "" && !validEmail(email) {
		return Partner{}, ErrInvalid
	}
	c := command{Actor: id, Target: id, Kind: "accounting_email", Email: email}
	return s.apply(ctx, key, c, "", func(tx pgx.Tx) (uuid.UUID, error) {
		tag, err := tx.Exec(ctx, `UPDATE partners SET accounting_email=$2 WHERE id=$1 AND enabled`, id, email)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() == 0 {
			return uuid.Nil, ErrNotFound
		}
		return id, nil
	})
}
