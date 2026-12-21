package partners

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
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
	Topic          string `json:",omitempty"`
	Enabled        bool   `json:",omitempty"`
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
		if c.Kind == "archive" {
			return nil
		}
		p, err = s.scanPartner(tx.QueryRow(ctx, partnerSelect+"WHERE p.id=$1 AND p.archived_at IS NULL", id))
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

// Synthesize reserved identifiers from the command key so a retry uses
// the same login without storing a plaintext credential in a receipt.
func demoIdentity(actor uuid.UUID, key string, input Input) Input {
	digest := sha256.Sum256([]byte(actor.String() + "/" + key))
	input.Phones = []string{fmt.Sprintf("7000%07d", binary.BigEndian.Uint32(digest[:4])%10000000)}
	input.Email = input.Phones[0] + "@example.invalid"
	input.Contact = "Тестовая запись"
	prefix := fmt.Sprintf("00%07d", 1+binary.BigEndian.Uint32(digest[4:8])%9999999)
	for digit := '0'; digit <= '9'; digit++ {
		input.INN = prefix + string(digit)
		if validINN(input.INN) {
			break
		}
	}
	return input
}

func (s *Service) Save(ctx context.Context, actorID, id uuid.UUID, input Input, key string) (Partner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if input.Demo {
		if id != uuid.Nil || len(input.Phones) > 0 || input.Email != "" || input.Contact != "" || input.INN != "" {
			return Partner{}, ErrInvalid
		}
		input = demoIdentity(actorID, key, input)
	}
	in, err := input.normalized(id == uuid.Nil)
	if err != nil {
		return Partner{}, err
	}
	if in.Version != nil && (id == uuid.Nil || *in.Version < 1 || *in.Version > 9007199254740991) {
		return Partner{}, ErrInvalid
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
			err := tx.QueryRow(ctx, `INSERT INTO partners(name,contact,email,inn,enabled,password_hash,credential_at,credential_by,is_demo)
                VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp(),coalesce((SELECT name FROM employees WHERE id=$7),''),$8) RETURNING id`, in.Name, in.Contact, in.Email, in.INN, in.Enabled, hash, actorID, in.Demo).Scan(&id)
			if err != nil {
				return uuid.Nil, err
			}
		} else {
			var oldLogin string
			var version int64
			var demo bool
			var email, inn string
			err := tx.QueryRow(ctx, `SELECT profile_version,is_demo,email,inn FROM partners WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, id).Scan(&version, &demo, &email, &inn)
			if errors.Is(err, pgx.ErrNoRows) {
				return uuid.Nil, ErrNotFound
			}
			if err != nil {
				return uuid.Nil, err
			}
			if in.Version != nil && *in.Version != version {
				return uuid.Nil, ErrConflict
			}
			err = tx.QueryRow(ctx, `SELECT phone FROM partner_phones WHERE partner_id=$1 AND position=1`, id).Scan(&oldLogin)
			if errors.Is(err, pgx.ErrNoRows) {
				return uuid.Nil, ErrNotFound
			}
			if err != nil {
				return uuid.Nil, err
			}
			if demo && (email != in.Email || inn != in.INN || len(in.Phones) != 1 || oldLogin != in.Phones[0]) {
				return uuid.Nil, ErrDemo
			}
			_, err = tx.Exec(ctx, `UPDATE partners SET name=$2,contact=$3,email=$4,inn=$5,enabled=$6,
                profile_version=profile_version+1,legal=CASE WHEN inn=$5 THEN legal END,
                password_hash=COALESCE(NULLIF($7,''),password_hash),
                credential_at=CASE WHEN $7='' THEN credential_at ELSE clock_timestamp() END,
                credential_by=CASE WHEN $7='' THEN credential_by ELSE coalesce((SELECT name FROM employees WHERE id=$8),'') END
                WHERE id=$1`, id, in.Name, in.Contact, in.Email, in.INN, in.Enabled, hash, actorID)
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
            WHERE id=$1 AND archived_at IS NULL AND NOT is_demo AND (NOT $3 OR (enabled AND NOT trial_used AND GREATEST(trial_until,paid_pro_until,now())=now()))`, id, days, actorID == uuid.Nil)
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
		tag, err := tx.Exec(ctx, `UPDATE partners SET accounting_email=$2 WHERE id=$1 AND enabled AND NOT is_demo`, id, email)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() == 0 {
			return uuid.Nil, ErrNotFound
		}
		return id, nil
	})
}

// Archive reserves the INN and phones. Reassigning either automatically could
// expose client installations to a different partner. Disabling the account
// also queues a plan sync to withdraw any active promo codes.
func (s *Service) Archive(ctx context.Context, actorID, id uuid.UUID, key string) error {
	if id == uuid.Nil {
		return ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	c := command{Actor: actorID, Target: id, Kind: "archive"}
	_, err := s.apply(ctx, key, c, "", func(tx pgx.Tx) (uuid.UUID, error) {
		// Serialize with the billing service. Query open items AFTER obtaining
		// the lock to see transactions which committed while we were waiting.
		var locked uuid.UUID
		err := tx.QueryRow(ctx, `SELECT id FROM partners WHERE id=$1 AND archived_at IS NULL FOR UPDATE`, id).Scan(&locked)
		if errors.Is(err, pgx.ErrNoRows) {
			return uuid.Nil, ErrNotFound
		}
		if err != nil {
			return uuid.Nil, err
		}
		// The wallet also treats a pending order past its deadline as
		// expired. Settle that transition under the same owner lock.
		if _, err := tx.Exec(ctx, `UPDATE partner_orders SET status='expired'
          WHERE partner_id=$1 AND status='pending' AND expires_at<=now()`, id); err != nil {
			return uuid.Nil, err
		}
		tag, err := tx.Exec(ctx, `UPDATE partners SET archived_at=clock_timestamp(),enabled=false WHERE id=$1
			AND NOT EXISTS (SELECT FROM partner_approvals WHERE partner_id=$1 AND status='pending')
			AND NOT EXISTS (SELECT FROM partner_orders WHERE partner_id=$1 AND status IN ('pending','processing'))`, id)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() != 1 {
			return uuid.Nil, ErrConflict
		}
		if _, err = tx.Exec(ctx, `DELETE FROM partner_sessions WHERE partner_id=$1`, id); err != nil {
			return uuid.Nil, err
		}
		_, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1`, id)
		return id, err
	})
	return err
}

var ErrProRequired = errors.New("partner PRO required")

func (s *Service) Notification(ctx context.Context, id uuid.UUID, topic string, enabled bool, key string) (Partner, error) {
	pro := false
	switch topic {
	case "referral", "discovery", "seats", "billing", "pro_expiry":
		pro = true
	case "phone", "expiring", "removed", "renewal", "subscription", "quiet":
	default:
		return Partner{}, ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	c := command{Actor: id, Target: id, Kind: "notification", Topic: topic, Enabled: enabled}
	return s.apply(ctx, key, c, "", func(tx pgx.Tx) (uuid.UUID, error) {
		tag, err := tx.Exec(ctx, `UPDATE partners SET notification_settings=notification_settings || jsonb_build_object($2::text,$3::boolean)
        WHERE id=$1 AND enabled AND NOT is_demo AND archived_at IS NULL
        AND (NOT $4::boolean OR greatest(trial_until,paid_pro_until)>clock_timestamp())`, id, topic, enabled, pro)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() != 1 {
			return uuid.Nil, ErrProRequired
		}
		return id, nil
	})
}
