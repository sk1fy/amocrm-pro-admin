package partnernotify

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type Result struct {
	Status     string
	RetryAfter int
}

type Sender func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result
type Dispatch struct {
	*Worker
	Send Sender
	Base string
}

type batch struct {
	id, partner, binding, destination uuid.UUID
	digest                            *time.Time
	final                             bool
	attempts                          int
	events                            []entry
}

func (d Dispatch) Run(ctx context.Context, log *slog.Logger) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		one, cancel := context.WithTimeout(ctx, 35*time.Second)
		if err := d.Once(one); err != nil && ctx.Err() == nil {
			log.Warn("Partner delivery incomplete")
		}
		cancel()
	}
}

// Claim a whole night at once. The short partner row lock prevents two
// workers from ever splitting a digest. No lock spans an external call.
func (d Dispatch) claim(ctx context.Context) (batch, error) {
	var b batch
	now := d.Now()
	err := pgx.BeginFunc(ctx, d.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE partner_notices SET status=CASE WHEN reason='preparing' THEN 'pending' ELSE 'unknown' END,claim=NULL,reason='interrupted'
 WHERE status='sending' AND updated_at<clock_timestamp()-interval '2 minutes'`); err != nil {
			return err
		}
		var first uuid.UUID
		err := tx.QueryRow(ctx, `SELECT n.id,n.partner_id,n.binding_id,n.destination_id,n.digest_at,n.final,n.attempts
 FROM partner_notices n JOIN partners p ON p.id=n.partner_id
 WHERE n.status='pending' AND n.due_at<=$1
 AND (n.digest_at IS NULL OR EXISTS(SELECT FROM partner_notice_snapshots snap WHERE snap.id=n.binding_id
 AND ((snap.snapshot->>'Checked')::timestamptz>=n.digest_at OR
 ((snap.snapshot->>'Collected')::timestamptz>=n.digest_at AND NOT EXISTS(
 SELECT FROM partner_notices sibling WHERE sibling.binding_id=n.binding_id AND sibling.digest_at=n.digest_at
 AND sibling.status='pending' AND sibling.topic NOT IN ('billing','pro_expiry'))))))
 AND NOT EXISTS(SELECT FROM partner_telegram b WHERE b.id=n.binding_id AND b.delivery_after>$1)
 AND NOT EXISTS(SELECT FROM partner_notices running WHERE running.binding_id=n.binding_id AND running.status='sending')
 ORDER BY n.due_at,n.id LIMIT 1 FOR UPDATE OF p,n SKIP LOCKED`, now).Scan(&first, &b.partner, &b.binding, &b.destination, &b.digest, &b.final, &b.attempts)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if b.digest != nil {
			var closed bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM partner_notices WHERE binding_id=$1 AND destination_id=$2 AND digest_at=$3 AND status IN ('sent','unknown','failed'))`, b.binding, b.destination, b.digest).Scan(&closed); err != nil {
				return err
			}
			if closed {
				_, err = tx.Exec(ctx, `UPDATE partner_notices SET digest_at=NULL,reason='late_confirmation' WHERE binding_id=$1 AND destination_id=$2 AND digest_at=$3 AND status='pending'`, b.binding, b.destination, b.digest)
				return err
			}
		}
		b.id = uuid.New()
		rows, err := tx.Query(ctx, `UPDATE partner_notices SET status='sending',reason='preparing',claim=$1 WHERE status='pending' AND
 (id=$2 OR (binding_id=$3 AND destination_id=$4 AND digest_at=$5 AND due_at<=$6)) RETURNING reference`, b.id, first, b.binding, b.destination, b.digest, now)
		if err != nil {
			return err
		}
		b.events, err = pgx.CollectRows(rows, pgx.RowTo[entry])
		return err
	})
	return b, err
}

func (d Dispatch) finish(ctx context.Context, b batch, state, reason string, wait time.Duration) error {
	ctx, done := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer done()
	if state == "pending" && b.attempts >= 4 {
		state = "failed"
	}
	_, err := d.Pool.Exec(ctx, `UPDATE partner_notices SET status=$2,reason=$3,due_at=$4,attempts=attempts+1,claim=NULL WHERE claim=$1 AND status='sending'`, b.id, state, reason, d.Now().Add(wait))
	return err
}

func (d Dispatch) Once(ctx context.Context) error {
	b, err := d.claim(ctx)
	if err != nil || b.id == uuid.Nil {
		return err
	}
	retry := func(reason string, wait time.Duration) error {
		return d.finish(ctx, b, "pending", reason, max(wait, time.Second*15<<min(b.attempts, 4)))
	}
	cancel := func(reason string) error { return d.finish(ctx, b, "cancelled", reason, 0) }
	var kept []entry
	var blocked []string
	for _, e := range b.events {
		if d.Policy.permits(b.partner, e.Topic) {
			kept = append(kept, e)
		} else {
			blocked = append(blocked, e.Key)
		}
	}
	if len(kept) == 0 {
		return cancel("disabled")
	}
	if len(blocked) > 0 {
		if _, err = d.Pool.Exec(ctx, `UPDATE partner_notices SET status='cancelled',claim=NULL,reason='disabled',attempts=attempts+1 WHERE claim=$1 AND status='sending' AND event_key=ANY($2)`, b.id, blocked); err != nil {
			return err
		}
		b.events = kept
	}
	platform := false
	for _, e := range b.events {
		if e.Topic != "pro_expiry" && e.Topic != "billing" {
			platform = true
		}
	}
	s, err := d.read(ctx, b.partner, platform)
	if errors.Is(err, partners.ErrNotFound) {
		return cancel("inactive")
	}
	if errors.Is(err, mp.ErrUnavailable) && s.p.ID == b.partner {
		// Local preferences remain authoritative while Platform is offline.
		// Only still-enabled siblings in a digest should consume a retry.
		var disabled []string
		settings := s.p.NotificationSettings()
		for _, event := range b.events {
			if skipReason(event, settings) == "disabled" {
				disabled = append(disabled, event.Key)
			}
		}
		if len(disabled) == len(b.events) {
			return cancel("disabled")
		}
		if len(disabled) > 0 {
			if _, e := d.Pool.Exec(ctx, `UPDATE partner_notices SET status='cancelled',claim=NULL,reason='disabled',attempts=attempts+1 WHERE claim=$1 AND status='sending' AND event_key=ANY($2)`, b.id, disabled); e != nil {
				return e
			}
		}
	}
	if err != nil {
		return retry("source", 0)
	}
	route, err := d.Directory.ResolveDelivery(ctx, b.partner, b.binding, b.destination, b.final)
	if errors.Is(err, partners.ErrConflict) || errors.Is(err, partners.ErrNotFound) || errors.Is(err, partners.ErrGroupRights) {
		return cancel("route_changed")
	}
	if err != nil {
		return retry("verification", 0)
	}
	current, err := d.Directory.Get(ctx, b.partner)
	if errors.Is(err, partners.ErrNotFound) {
		return cancel("inactive")
	}
	if err != nil {
		return retry("profile", 0)
	}
	if current.Version != s.p.Version || current.Pro != s.p.Pro {
		return retry("changed", 0)
	}
	s.p, s.now = current, d.Now()
	if !current.Enabled || current.CabinetType == partners.Demo {
		return cancel("inactive")
	}
	settings := current.NotificationSettings()
	if due, digest := schedule(s.now, settings["quiet"], b.final); due.After(s.now) {
		_, err = d.Pool.Exec(ctx, `UPDATE partner_notices SET status='pending',claim=NULL,reason='',due_at=$2,digest_at=coalesce(digest_at,$3) WHERE claim=$1 AND status='sending'`, b.id, due, digest)
		return err
	}
	// Wait together for one digest. On exhaustion fail only the stale
	// entries and allow the remaining confirmed events to proceed.
	var stale []string
	var valid []partners.Notice
	var excluded, reasons []string
	for _, e := range b.events {
		n, ok := s.resolve(e)
		if !ok {
			if settings[e.Topic] && s.awaitingEvidence(e) {
				stale = append(stale, e.Key)
				continue
			}
			excluded = append(excluded, e.Key)
			reasons = append(reasons, skipReason(e, settings))
			continue
		}
		valid = append(valid, n)
	}
	if len(excluded) > 0 {
		if _, err = d.Pool.Exec(ctx, `UPDATE partner_notices n SET status='cancelled',claim=NULL,reason=x.reason,
 attempts=attempts+1 FROM unnest($2::text[],$3::text[]) AS x(k,reason)
 WHERE n.claim=$1 AND n.status='sending' AND n.event_key=x.k`, b.id, excluded, reasons); err != nil {
			return err
		}
	}
	if len(stale) > 0 {
		if b.attempts < 4 {
			return retry("source", time.Minute)
		}
		if _, err = d.Pool.Exec(ctx, `UPDATE partner_notices SET status='failed',claim=NULL,reason='source',attempts=attempts+1 WHERE claim=$1 AND status='sending' AND event_key=ANY($2)`, b.id, stale); err != nil {
			return err
		}
	}
	if len(valid) == 0 {
		return nil
	}
	var m partners.TelegramMessage
	var ok bool
	if b.digest != nil {
		m, ok = route.RenderDigest(d.Base, current, valid)
		if ok && !day(*b.digest).Equal(day(s.now)) {
			m.Text = "Сводка за ночь к " + b.digest.In(moscow).Format("02.01.2006") + "\n" + m.Text
		}
	} else {
		m, ok = route.RenderNotice(d.Base, current, valid[0])
	}
	if !ok {
		return cancel("ineligible")
	}
	// Recheck the binding after potentially slow verification and rendering.
	allowed, err := d.handoff(ctx, b, route, current)
	if err != nil {
		return retry("authorization", 0)
	}
	if !allowed {
		return cancel("changed")
	}
	// A lost response may mean Telegram has already accepted the message.
	result := d.Send(ctx, b.partner, route, m)
	switch result.Status {
	case "sent":
		return d.finish(ctx, b, "sent", "", 0)
	case "limited", "temporary":
		wait := time.Duration(min(max(result.RetryAfter, 0), 2147483647)) * time.Second
		if result.Status == "limited" {
			if _, err = d.Pool.Exec(ctx, `UPDATE partner_telegram SET delivery_after=greatest(delivery_after,$2) WHERE id=$1`, b.binding, d.Now().Add(max(wait, 15*time.Second))); err != nil {
				return err
			}
		}
		return retry(result.Status, wait)
	case "blocked":
		if route.Group {
			_, err = d.Pool.Exec(ctx, `UPDATE partner_telegram_destinations SET paused=true WHERE binding_id=$1 AND id=$2 AND chat_id<0`, b.binding, b.destination)
		} else {
			_, err = d.Pool.Exec(ctx, `UPDATE partner_telegram SET delivery_blocked=true WHERE id=$1 AND telegram_id=$2`, b.binding, route.Owner)
		}
		if err != nil {
			return err
		}
		return d.finish(ctx, b, "failed", "blocked", 0)
	case "rejected":
		return d.finish(ctx, b, "failed", result.Status, 0)
	default:
		return d.finish(ctx, b, "unknown", "unconfirmed", 0)
	}
}

func (d Dispatch) handoff(ctx context.Context, b batch, route partners.Delivery, p partners.Partner) (bool, error) {
	// Serialize the irreversible handoff with directory commands. Commit
	// before network I/O, and never hold an employee or partner lock over HTTP.
	var permitted bool
	err := pgx.BeginFunc(ctx, d.Pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SELECT id FROM partners WHERE id=$1 FOR UPDATE", p.ID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "SELECT id FROM partner_telegram_destinations WHERE binding_id=$1 FOR UPDATE", b.binding); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE partner_notices SET reason='handoff' WHERE claim=$13 AND status='sending' AND reason='preparing' AND EXISTS(
 SELECT FROM partner_telegram b JOIN partners p ON p.id=b.partner_id
 JOIN partner_telegram_destinations dest ON dest.binding_id=b.id
 WHERE b.id=$1 AND p.id=$2 AND b.bot=$3 AND b.telegram_id=$4 AND b.confirmed_at IS NOT NULL AND NOT b.delivery_blocked
 AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL AND p.profile_version=$5
 AND p.notification_settings=$6::jsonb AND p.trial_until IS NOT DISTINCT FROM $7::timestamptz
 AND p.paid_pro_until IS NOT DISTINCT FROM $8::timestamptz
 AND COALESCE(greatest(p.trial_until,p.paid_pro_until)>clock_timestamp(),false)=$9
 AND (($10::boolean AND b.telegram_id=$11) OR (NOT $10 AND dest.id=$12 AND dest.chat_id=$11 AND NOT dest.paused))
 )`,
			b.binding, p.ID, d.Bot, route.Owner, p.Version, p.Notifications, p.TrialUntil, p.PaidProUntil, p.Pro, b.final, route.Chat, b.destination, b.id)
		permitted = tag.RowsAffected() > 0
		return err
	})
	return permitted, err
}
