package partners

import (
	"context"
	"crypto/rand"
	"errors"
	"math/big"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type TelegramDestination struct {
	Destination   string     `json:"destination,omitempty"`
	DestinationID *uuid.UUID `json:"destination_id,omitempty"`
	GroupName     string     `json:"group_name,omitempty"`
	ProposedGroup string     `json:"proposed_group,omitempty"`
	ProposalID    *uuid.UUID `json:"proposal_id,omitempty"`
	GroupLink     string     `json:"group_link,omitempty"`
}

type GroupProof struct {
	Owner int64  `json:"owner"`
	Chat  int64  `json:"chat"`
	Title string `json:"title"`
	Bot   string `json:"bot"`
}

var ErrGroupRights = errors.New("group permissions changed")

type GroupVerifier func(context.Context, GroupProof) error

func (s *Service) SetGroupVerifier(verify GroupVerifier) { s.verifyGroup = verify }

var ErrDuplicateGroup = errors.New("duplicate Telegram group message")

type BotCommand struct {
	MessageID int64  `json:"message_id,omitempty"`
	EventTime int64  `json:"event_time,omitempty"`
	User      int64  `json:"user"`
	Action    string `json:"action"`
	Request   int32  `json:"request_id,omitempty"`
	Chat      int64  `json:"chat,omitempty"`
	Title     string `json:"title,omitempty"`
}
type BotOwner struct {
	Partner Partner
	Binding uuid.UUID
}

func (s *Service) BotOwner(ctx context.Context, user int64) (BotOwner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var id, binding uuid.UUID
	err := s.pool.QueryRow(ctx, `SELECT partner_id,id FROM partner_telegram WHERE confirmed_at IS NOT NULL AND bot=$1 AND telegram_id=$2`, s.telegramBot, user).Scan(&id, &binding)
	if errors.Is(err, pgx.ErrNoRows) {
		return BotOwner{}, ErrNotFound
	}
	if err != nil {
		return BotOwner{}, err
	}
	if !slices.Contains(s.telegramUsers[id], user) {
		return BotOwner{}, ErrNotFound
	}
	p, err := s.scanPartner(s.pool.QueryRow(ctx, partnerSelect+`WHERE p.id=$1 AND p.archived_at IS NULL AND EXISTS(
 SELECT FROM partner_telegram b WHERE b.partner_id=p.id AND b.id=$2 AND b.confirmed_at IS NOT NULL AND b.bot=$3 AND b.telegram_id=$4)`, id, binding, s.telegramBot, user))
	if err != nil {
		return BotOwner{}, err
	}
	if !p.Enabled || p.CabinetType == Demo {
		return BotOwner{}, ErrNotFound
	}
	return BotOwner{p, binding}, nil
}

const activePro = "COALESCE(greatest(p.trial_until,p.paid_pro_until)>clock_timestamp(),false)"

func (s *Service) GroupChoice(ctx context.Context, owner BotOwner, c BotCommand) (int32, error) {
	if s.verifyGroup == nil || !owner.Partner.Pro {
		return 0, ErrProRequired
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var request int32
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var pro bool
		if err := tx.QueryRow(ctx, `SELECT `+activePro+` FROM partners p WHERE id=$1 AND enabled AND NOT is_demo AND archived_at IS NULL FOR UPDATE`, owner.Partner.ID).Scan(&pro); err != nil {
			return err
		}
		if !pro {
			return ErrProRequired
		}
		var valid bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM partner_telegram WHERE id=$1 AND partner_id=$2 AND telegram_id=$3 AND confirmed_at IS NOT NULL AND bot=$4)`, owner.Binding, owner.Partner.ID, c.User, s.telegramBot).Scan(&valid); err != nil {
			return err
		}
		if !valid {
			return ErrConflict
		}
		if c.MessageID <= 0 {
			return ErrInvalid
		}
		seen, err := tx.Exec(ctx, `UPDATE partner_telegram SET last_group_message=$2 WHERE id=$1 AND last_group_message<$2`, owner.Binding, c.MessageID)
		if err != nil {
			return err
		}
		if seen.RowsAffected() == 0 {
			// Restore the same keyboard after an HTTP retry without rotating or
			// extending an outstanding request. Ignore older or consumed messages.
			if c.Action == "pick" {
				err := tx.QueryRow(ctx, `SELECT c.request_id FROM partner_telegram_choices c
 JOIN partner_telegram b ON b.id=c.binding_id
 WHERE c.binding_id=$1 AND b.last_group_message=$2 AND c.chat_id IS NULL AND c.expires_at>clock_timestamp()`, owner.Binding, c.MessageID).Scan(&request)
				if !errors.Is(err, pgx.ErrNoRows) {
					return err
				}
			}
			return ErrDuplicateGroup
		}
		switch c.Action {
		case "pick":
			n, err := rand.Int(rand.Reader, big.NewInt(2147483647))
			if err != nil {
				return err
			}
			return tx.QueryRow(ctx, `INSERT INTO partner_telegram_choices(binding_id,request_id) VALUES($1,$2)
 ON CONFLICT(binding_id) DO UPDATE SET id=gen_random_uuid(), request_id=excluded.request_id,
 chat_id=NULL,title=NULL,expires_at=excluded.expires_at RETURNING request_id`, owner.Binding, n.Int64()+1).Scan(&request)
		case "share":
			if c.Chat >= 0 || strings.TrimSpace(c.Title) == "" || utf8.RuneCountInString(c.Title) > 128 || strings.ContainsFunc(c.Title, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) }) {
				return ErrInvalid
			}
			tag, err := tx.Exec(ctx, `UPDATE partner_telegram_choices SET chat_id=$3,title=$4,created_at=clock_timestamp() WHERE binding_id=$1 AND request_id=$2 AND expires_at>clock_timestamp() AND chat_id IS NULL`, owner.Binding, c.Request, c.Chat, c.Title)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return ErrConflict
			}
			return nil
		}
		return ErrInvalid
	})
	return request, err
}

func (s *Service) GroupLost(ctx context.Context, chat, when int64) error {
	if chat >= 0 || when <= 0 {
		return ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Telegram timestamps have second precision. Ambiguous same-second events
		// are resolved by the periodic and pre-delivery checks, never retroactively.
		// Match the partner-row lock order used by plan changes and confirmations.
		if _, err := tx.Exec(ctx, `SELECT p.id FROM partners p WHERE EXISTS(
 SELECT FROM partner_telegram b WHERE b.partner_id=p.id AND b.bot=$1 AND b.confirmed_at IS NOT NULL
 AND (EXISTS(SELECT FROM partner_telegram_choices c WHERE c.binding_id=b.id AND c.chat_id=$2)
 OR EXISTS(SELECT FROM partner_telegram_destinations d WHERE d.binding_id=b.id AND d.chat_id=$2)))
 ORDER BY p.id FOR UPDATE`, s.telegramBot, chat); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM partner_telegram_choices c USING partner_telegram b WHERE c.binding_id=b.id AND b.bot=$1 AND c.chat_id=$2 AND c.created_at<to_timestamp($3)`, s.telegramBot, chat, when); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE partner_telegram_destinations d SET paused=true FROM partner_telegram b WHERE d.binding_id=b.id AND b.bot=$1 AND d.chat_id=$2 AND NOT d.paused AND d.created_at<to_timestamp($3)`, s.telegramBot, chat, when)
		return err
	})
}

func (s *Service) readDestination(ctx context.Context, tx pgx.Tx, out *Telegram) error {
	var pro bool
	err := tx.QueryRow(ctx, `SELECT d.id,coalesce(d.group_name,''),CASE WHEN d.chat_id>0 THEN 'private'
 WHEN d.paused OR NOT `+activePro+` THEN 'paused' ELSE 'group' END,
 c.id,coalesce(c.title,''),`+activePro+`
 FROM partner_telegram b JOIN partners p ON p.id=b.partner_id
 JOIN partner_telegram_destinations d ON d.binding_id=b.id
 LEFT JOIN partner_telegram_choices c ON c.binding_id=b.id AND c.chat_id IS NOT NULL AND c.expires_at>clock_timestamp() AND `+activePro+`
 WHERE b.id=$1`, out.ID).Scan(&out.DestinationID, &out.GroupName, &out.Destination, &out.ProposalID, &out.ProposedGroup, &pro)
	if out.GroupName != "" && s.verifyGroup == nil {
		out.Destination = "paused"
	}
	if err == nil && pro && s.verifyGroup != nil {
		out.GroupLink = "https://t.me/" + s.telegramBot + "?start=group"
	}
	return err
}

// No external calls under database locks. The transaction consumes this exact,
// single-use choice and checks the current plan and owner again.
func (s *Service) verifyChoice(ctx context.Context, partner, key, id uuid.UUID) error {
	check, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var done bool
	if err := s.pool.QueryRow(check, `SELECT EXISTS(SELECT FROM partner_telegram_actions WHERE partner_id=$1 AND command_id=$2)`, partner, key).Scan(&done); err != nil || done {
		return err
	}
	var proof GroupProof
	err := s.pool.QueryRow(check, `SELECT b.telegram_id,c.chat_id,c.title,b.bot FROM partner_telegram_choices c
 JOIN partner_telegram b ON b.id=c.binding_id JOIN partners p ON p.id=b.partner_id
 WHERE c.id=$1 AND p.id=$2 AND b.bot=$3 AND c.chat_id IS NOT NULL AND c.expires_at>clock_timestamp()
 AND b.confirmed_at IS NOT NULL AND p.enabled AND `+activePro, id, partner, s.telegramBot).Scan(&proof.Owner, &proof.Chat, &proof.Title, &proof.Bot)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if !slices.Contains(s.telegramUsers[partner], proof.Owner) || s.verifyGroup == nil {
		return ErrConflict
	}
	return s.verifyGroup(ctx, proof)
}

func (s *Service) changeDestination(ctx context.Context, tx pgx.Tx, partner uuid.UUID, in TelegramCommand) error {
	var binding uuid.UUID
	var owner int64
	var pro bool
	err := tx.QueryRow(ctx, `SELECT b.id,b.telegram_id,`+activePro+` FROM partner_telegram b JOIN partners p ON b.partner_id=p.id
 WHERE b.partner_id=$1 AND b.bot=$2 AND b.confirmed_at IS NOT NULL`, partner, s.telegramBot).Scan(&binding, &owner, &pro)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if !slices.Contains(s.telegramUsers[partner], owner) {
		return ErrConflict
	}
	if in.Action == "private" {
		if _, err := tx.Exec(ctx, `DELETE FROM partner_telegram_choices WHERE binding_id=$1`, binding); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE partner_telegram_destinations SET chat_id=$3,group_name=NULL,paused=false,id=gen_random_uuid()
 WHERE binding_id=$1 AND id=$2`, binding, in.ID, owner)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != 1 {
			return ErrConflict
		}
		return nil
	}
	if !pro {
		return ErrProRequired
	}
	var chat int64
	var title string
	err = tx.QueryRow(ctx, `DELETE FROM partner_telegram_choices WHERE binding_id=$1 AND id=$2 AND chat_id IS NOT NULL AND expires_at>clock_timestamp() RETURNING chat_id,title`, binding, in.ID).Scan(&chat, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil || in.Action == "dismiss" {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE partner_telegram_destinations SET chat_id=$2,group_name=$3,paused=false,id=gen_random_uuid(),created_at=clock_timestamp() WHERE binding_id=$1`, binding, chat, title)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}
func (s *Service) GroupsEnabled() bool { return s.verifyGroup != nil }
