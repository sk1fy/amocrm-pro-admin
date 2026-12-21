package partners

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

// SetDeliveryEnabled is called during composition before serving any requests.
func (s *Service) SetDeliveryEnabled(enabled bool) { s.deliveryEnabled = enabled }

type Telegram struct {
	DeliveryEnabled bool `json:"delivery_enabled"`
	TelegramDestination
	CanReconnect bool       `json:"can_reconnect,omitempty"`
	Replacing    bool       `json:"replacing,omitempty"`
	State        string     `json:"state"`
	ID           *uuid.UUID `json:"id,omitempty"`
	Observed     time.Time  `json:"observed_at"`
	Expires      *time.Time `json:"expires_at,omitempty"`
	Name         string     `json:"name,omitempty"`
	Username     string     `json:"username,omitempty"`
	Link         string     `json:"link,omitempty"`
}
type TelegramCommand struct {
	Action string    `json:"action"`
	ID     uuid.UUID `json:"id"`
}
type TelegramStart struct {
	Challenge string `json:"challenge"`
	User      int64  `json:"user"`
	Name      string `json:"name"`
	Username  string `json:"username"`
}

var telegramName = regexp.MustCompile("^[A-Za-z0-9_]{1,32}$")

func (s *Service) ConfigureTelegram(bot, routes string) error {
	return s.configureTelegram(bot, routes, false, nil)
}

func (s *Service) ConfigureRegistered(bot string, pilot map[uuid.UUID]bool) error {
	if strings.EqualFold(bot, "rkrs_partners_testik_bot") {
		return ErrInvalid
	}
	return s.configureTelegram(bot, "", true, pilot)
}
func (s *Service) registered(id uuid.UUID) bool {
	return s.registeredTelegram && id != uuid.Nil && (s.telegramPilot == nil || s.telegramPilot[id])
}
func (s *Service) eligible(id uuid.UUID) bool {
	return s.registered(id) || len(s.telegramUsers[id]) != 0
}
func (s *Service) allowsOwner(id uuid.UUID, user int64) bool {
	return user > 0 && (s.registered(id) || slices.Contains(s.telegramUsers[id], user))
}
func (s *Service) configureTelegram(bot, routes string, registered bool, pilot map[uuid.UUID]bool) error {
	if len(bot) < 5 || !telegramName.MatchString(bot) || !strings.HasSuffix(strings.ToLower(bot), "bot") {
		return ErrInvalid
	}
	users := make(map[uuid.UUID][]int64)
	if !registered {
		for pair := range strings.SplitSeq(routes, ",") {
			owner, value, ok := strings.Cut(strings.TrimSpace(pair), "=")
			partner, err := uuid.Parse(owner)
			user, parseErr := strconv.ParseInt(value, 10, 64)
			if !ok || err != nil || partner == uuid.Nil || parseErr != nil || user <= 0 || slices.Contains(users[partner], user) {
				return ErrInvalid
			}
			users[partner] = append(users[partner], user)
		}
	}
	s.registeredTelegram, s.telegramPilot = registered, pilot
	s.telegramUsers = users
	s.telegramBot = bot
	return nil
}

// Only the issuing browser can reconstruct a link. The DB stores its digest.
func challenge(cookie string, id uuid.UUID) string {
	mac := hmac.New(sha256.New, []byte(cookie))
	mac.Write([]byte("partner-telegram-v1:" + id.String()))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *Service) Telegram(ctx context.Context, partner uuid.UUID, cookie string, key uuid.UUID, in TelegramCommand) (Telegram, error) {
	digest, err := auth.HashToken(cookie)
	if err != nil {
		return Telegram{}, ErrUnauthenticated
	}
	if (key == uuid.Nil) != (in.Action == "") {
		return Telegram{}, ErrInvalid
	}
	if in.Action == "group" {
		if err := s.verifyChoice(ctx, partner, key, in.ID); err != nil {
			return Telegram{}, err
		}
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var out Telegram
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var session uuid.UUID
		// Serialize commands per partner, including the first issue from two tabs.
		if key == uuid.Nil {
			var active bool
			if err := tx.QueryRow(ctx, "SELECT enabled AND NOT is_demo AND archived_at IS NULL FROM partners WHERE id=$1 FOR SHARE", partner).Scan(&active); err != nil {
				return err
			}
			if !active {
				return ErrUnauthenticated
			}
		} else {
			var active bool
			if err := tx.QueryRow(ctx, "SELECT enabled AND NOT is_demo AND archived_at IS NULL FROM partners WHERE id=$1 FOR UPDATE", partner).Scan(&active); err != nil {
				return err
			}
			if !active {
				return ErrUnauthenticated
			}
		}
		if err := tx.QueryRow(ctx, `SELECT id FROM partner_sessions WHERE partner_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() FOR SHARE`, partner, digest).Scan(&session); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrUnauthenticated
			}
			return err
		}
		if key != uuid.Nil {
			if err := s.telegramCommand(ctx, tx, partner, session, cookie, key, in); err != nil {
				return err
			}
		}
		out.DeliveryEnabled = s.deliveryEnabled
		out.State = "disconnected"
		if !s.eligible(partner) {
			out.State = "disabled"
		}
		out.Observed = time.Now().UTC()
		var id uuid.UUID
		var confirmed, own, expired, permitted bool
		var bot, name, username string
		var expires *time.Time
		err := tx.QueryRow(ctx, `SELECT id,bot,confirmed_at IS NOT NULL,COALESCE(session_id=$2,false),
 coalesce(expires_at<=clock_timestamp(),false),expires_at,display_name,username,(NOT delivery_blocked AND ($5 OR telegram_id IS NULL OR coalesce(telegram_id=ANY($3::bigint[]),false)))
  ,(confirmed_at IS NULL AND EXISTS(SELECT FROM partner_telegram current_binding WHERE current_binding.partner_id=$1 AND current_binding.confirmed_at IS NOT NULL))
 FROM partner_telegram WHERE partner_id=$1
 ORDER BY CASE WHEN confirmed_at IS NULL AND session_id=$2 AND expires_at>clock_timestamp() AND bot=$4
 AND ($5 OR ((telegram_id IS NULL OR telegram_id=ANY($3::bigint[])) AND cardinality($3::bigint[])>0)) THEN 0
 WHEN confirmed_at IS NOT NULL THEN 1 ELSE 2 END LIMIT 1`, partner, session, s.telegramUsers[partner], s.telegramBot, s.registered(partner)).Scan(&id, &bot, &confirmed, &own, &expired, &expires, &name, &username, &permitted, &out.Replacing)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		out.ID = &id
		switch {
		case confirmed && (!permitted || bot != s.telegramBot || !s.eligible(partner)):
			out.State = "reconnect"
			out.CanReconnect = s.eligible(partner)
		case confirmed:
			out.State = "connected"
			out.Name = name
			out.Username = username
			return s.readDestination(ctx, tx, &out)
		case !s.eligible(partner):
			out.ID = nil
		case !permitted || !own || expired || bot != s.telegramBot:
			out.State = "expired"
		case name != "":
			out.State = "confirm"
			out.Name = name
			out.Username = username
			out.Expires = expires
		default:
			out.State = "pending"
			out.Expires = expires
			out.Link = "https://t.me/" + bot + "?start=" + challenge(cookie, id)
		}
		return nil
	})
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23505" {
		return Telegram{}, ErrConflict
	}
	return out, err
}

func (s *Service) telegramCommand(ctx context.Context, tx pgx.Tx, partner, session uuid.UUID, cookie string, key uuid.UUID, in TelegramCommand) error {
	switch in.Action {
	case "issue", "confirm", "cancel", "disconnect", "group", "dismiss", "private":
	default:
		return ErrInvalid
	}
	if in.Action != "issue" && in.ID == uuid.Nil {
		return ErrInvalid
	}
	tag, err := tx.Exec(ctx, `INSERT INTO partner_telegram_actions(partner_id,session_id,command_id,action,target)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, partner, session, key, in.Action, in.ID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var same bool
		if err := tx.QueryRow(ctx, `SELECT session_id=$2 AND action=$4 AND target=$5 FROM partner_telegram_actions WHERE partner_id=$1 AND command_id=$3`, partner, session, key, in.Action, in.ID).Scan(&same); err != nil {
			return err
		}
		if !same {
			return ErrConflict
		}
		return nil
	}
	switch in.Action {
	case "group", "dismiss", "private":
		return s.changeDestination(ctx, tx, partner, in)
	case "issue":
		if !s.eligible(partner) {
			return ErrConflict
		}
		id := uuid.New()
		hash := sha256.Sum256([]byte(challenge(cookie, id)))
		// The partner row lock serializes issue, replacement, cancellation and confirmation.
		var valid bool
		if err := tx.QueryRow(ctx, `SELECT CASE WHEN $2::uuid='00000000-0000-0000-0000-000000000000'
 THEN NOT EXISTS(SELECT FROM partner_telegram WHERE partner_id=$1)
 ELSE EXISTS(SELECT FROM partner_telegram WHERE partner_id=$1 AND id=$2) END`, partner, in.ID).Scan(&valid); err != nil {
			return err
		}
		if !valid {
			return ErrConflict
		}
		if _, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1 AND confirmed_at IS NULL`, partner); err != nil {
			return err
		}
		tag, err = tx.Exec(ctx, `INSERT INTO partner_telegram(id,partner_id,session_id,bot,challenge_hash,expires_at)
 VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '15 minutes')`, id, partner, session, s.telegramBot, hash[:])
	case "confirm":
		// Roll back both the old destination and owner if the pending link is invalid.
		if _, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1 AND confirmed_at IS NOT NULL`, partner); err != nil {
			return err
		}
		tag, err = tx.Exec(ctx, `UPDATE partner_telegram SET confirmed_at=clock_timestamp(),session_id=NULL,expires_at=NULL
 WHERE partner_id=$1 AND id=$2 AND session_id=$3 AND bot=$4 AND telegram_id>0 AND ($6 OR telegram_id=ANY($5::bigint[])) AND expires_at>clock_timestamp()`, partner, in.ID, session, s.telegramBot, s.telegramUsers[partner], s.registered(partner))
		if err == nil && tag.RowsAffected() == 1 {
			_, err = tx.Exec(ctx, `INSERT INTO partner_telegram_destinations(binding_id,chat_id)
 SELECT id,telegram_id FROM partner_telegram WHERE id=$1`, in.ID)
		}
	case "disconnect":
		if _, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1 AND confirmed_at IS NULL`, partner); err != nil {
			return err
		}
		tag, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1 AND id=$2 AND confirmed_at IS NOT NULL`, partner, in.ID)
	case "cancel":
		tag, err = tx.Exec(ctx, `DELETE FROM partner_telegram WHERE partner_id=$1 AND id=$2 AND confirmed_at IS NULL AND session_id=$3`, partner, in.ID, session)
	}
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}

// StartTelegram consumes a pending link but never activates a recipient.
func (s *Service) StartTelegram(ctx context.Context, in TelegramStart) error {
	in.Name = strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, in.Name))
	if s.telegramBot == "" || len(in.Challenge) != 43 || in.User <= 0 || in.Name == "" || utf8.RuneCountInString(in.Name) > 256 || (in.Username != "" && !telegramName.MatchString(in.Username)) {
		return ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	hash := sha256.Sum256([]byte(in.Challenge))
	var owner uuid.UUID
	err := s.pool.QueryRow(ctx, `SELECT partner_id FROM partner_telegram WHERE challenge_hash=$1`, hash[:]).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	if !s.allowsOwner(owner, in.User) {
		return ErrConflict
	}
	tag, err := s.pool.Exec(ctx, `UPDATE partner_telegram t SET telegram_id=$2,display_name=$3,username=$4,challenge_hash=NULL
 FROM partners p, partner_sessions s WHERE p.id=t.partner_id AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL
 AND s.id=t.session_id AND s.partner_id=p.id AND s.expires_at>clock_timestamp()
 AND t.partner_id=$6 AND t.bot=$5 AND t.challenge_hash=$1 AND t.expires_at>clock_timestamp() AND t.confirmed_at IS NULL`, hash[:], in.User, in.Name, in.Username, s.telegramBot, owner)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrConflict
	}
	return nil
}
