package partners

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Delivery selects a single recipient after the caller has checked event,
// account and topic access. Never reuse text across destinations.
type Delivery struct {
	partner     uuid.UUID
	final       bool
	Owner       int64
	Chat        int64
	Group       bool
	Destination uuid.UUID
}
type NoticeFacts struct{ Event, Account, Widget, Deadline, Client, Phone, Amount, Balance string }

func (d Delivery) Fields(f NoticeFacts, allowContact bool) NoticeFacts {
	if d.Chat == 0 {
		return NoticeFacts{}
	}
	out := NoticeFacts{Event: f.Event, Account: f.Account, Widget: f.Widget, Deadline: f.Deadline}
	if d.Chat > 0 && !d.Group {
		if allowContact {
			out.Client = f.Client
			out.Phone = f.Phone
		}
		out.Amount = f.Amount
		out.Balance = f.Balance
	}
	return out
}

// The caller supplies the version captured when queuing, never a chat ID.
// Only the final PRO reminder bypasses a paused group for its current owner.
func (s *Service) ResolveDelivery(parent context.Context, partner, binding, version uuid.UUID, final bool) (Delivery, error) {
	ctx, cancel := context.WithTimeout(parent, s.timeout)
	defer cancel()
	var d Delivery
	var proof GroupProof
	var paused bool
	err := s.pool.QueryRow(ctx, `SELECT d.id,d.chat_id,coalesce(d.group_name,''),b.telegram_id,b.bot,
 d.paused OR NOT `+activePro+` FROM partner_telegram_destinations d
 JOIN partner_telegram b ON b.id=d.binding_id JOIN partners p ON p.id=b.partner_id
 WHERE p.id=$1 AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL AND b.id=$2 AND b.bot=$3 AND b.confirmed_at IS NOT NULL AND NOT b.delivery_blocked`, partner, binding, s.telegramBot).Scan(&d.Destination, &d.Chat, &proof.Title, &proof.Owner, &proof.Bot, &paused)
	if errors.Is(err, pgx.ErrNoRows) {
		return Delivery{}, ErrNotFound
	}
	if err != nil {
		return Delivery{}, err
	}
	if !slices.Contains(s.telegramUsers[partner], proof.Owner) {
		return Delivery{}, ErrNotFound
	}
	d.partner, d.final, d.Owner = partner, final, proof.Owner
	if final {
		d.Chat = proof.Owner
		return d, nil
	}
	if d.Destination != version {
		return Delivery{}, ErrConflict
	}
	if d.Chat > 0 {
		if d.Chat != proof.Owner {
			return Delivery{}, ErrConflict
		}
		return d, nil
	}
	if paused || s.verifyGroup == nil {
		return Delivery{}, ErrConflict
	}
	d.Group = true
	proof.Chat = d.Chat
	verifyErr := s.verifyGroup(parent, proof)
	refreshed, finish := context.WithTimeout(parent, s.timeout)
	defer finish()
	if err := verifyErr; err != nil {
		if errors.Is(err, ErrGroupRights) {
			if _, dbErr := s.pool.Exec(refreshed, "UPDATE partner_telegram_destinations SET paused=true WHERE id=$1 AND binding_id=$2", version, binding); dbErr != nil {
				return Delivery{}, dbErr
			}
		}
		return Delivery{}, err
	}
	var active bool
	err = s.pool.QueryRow(refreshed, `SELECT EXISTS(SELECT FROM partner_telegram_destinations d JOIN partner_telegram b ON b.id=d.binding_id
 JOIN partners p ON p.id=b.partner_id WHERE d.id=$1 AND NOT d.paused AND p.enabled AND p.archived_at IS NULL AND `+activePro+")", version).Scan(&active)
	if err != nil {
		return Delivery{}, err
	}
	if !active {
		return Delivery{}, ErrConflict
	}
	return d, nil
}

// Group defaults and human administrator rights can change without a
// my_chat_member update. Recheck even when there is no event to deliver.
func (s *Service) WatchGroups(ctx context.Context, logger *slog.Logger) {
	ticker := time.NewTicker(5 * time.Minute)
	defer ticker.Stop()
	for {
		if err := s.checkGroups(ctx); err != nil && ctx.Err() == nil {
			logger.Warn("Telegram group verification incomplete")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Service) checkGroups(ctx context.Context) error {
	scan, done := context.WithTimeout(ctx, s.timeout)
	rows, err := s.pool.Query(scan, `SELECT b.partner_id,b.id,d.id FROM partner_telegram_destinations d
 JOIN partner_telegram b ON b.id=d.binding_id JOIN partners p ON p.id=b.partner_id
 WHERE b.bot=$1 AND b.confirmed_at IS NOT NULL AND d.chat_id<0 AND NOT d.paused
 AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL AND `+activePro, s.telegramBot)
	if err != nil {
		done()
		return err
	}
	type route struct{ Partner, Binding, Version uuid.UUID }
	routes, err := pgx.CollectRows(rows, pgx.RowToStructByPos[route])
	done()
	if err != nil {
		return err
	}
	var failure error
	for _, r := range routes {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if _, err := s.ResolveDelivery(ctx, r.Partner, r.Binding, r.Version, false); err != nil && !errors.Is(err, ErrGroupRights) && !errors.Is(err, ErrConflict) && !errors.Is(err, ErrNotFound) {
			failure = err
		}
	}
	return failure
}
