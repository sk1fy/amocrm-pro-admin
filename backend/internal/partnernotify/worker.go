package partnernotify

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type ScopeReader interface {
	NoticeScope(context.Context, partners.Partner) (mp.PartnerScope, error)
}
type Worker struct {
	Policy    Policy
	Pool      *pgxpool.Pool
	Directory *partners.Service
	Reader    ScopeReader
	Bot       string
	Now       func() time.Time
}
type route struct {
	Confirmed                     time.Time
	Partner, Binding, Destination uuid.UUID
	Paused, Group                 bool
	Changed                       time.Time
}

func (w *Worker) Run(ctx context.Context, log *slog.Logger) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		if err := w.Collect(ctx); err != nil && ctx.Err() == nil {
			log.Warn("Partner notice collection incomplete")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func (w *Worker) Collect(ctx context.Context) error {
	scan, done := context.WithTimeout(ctx, 5*time.Second)
	if _, err := w.Pool.Exec(scan, `UPDATE partner_notices n SET status='cancelled',reason='disconnected'
 WHERE status='pending' AND NOT EXISTS(SELECT FROM partner_telegram b WHERE b.id=n.binding_id AND b.confirmed_at IS NOT NULL AND NOT b.delivery_blocked)`); err != nil {
		done()
		return err
	}
	rows, err := w.Pool.Query(scan, `SELECT b.confirmed_at,b.partner_id,b.id,d.id,d.paused,d.chat_id<0,d.updated_at
 FROM partner_telegram b JOIN partner_telegram_destinations d ON d.binding_id=b.id
 JOIN partners p ON p.id=b.partner_id WHERE b.bot=$1 AND b.confirmed_at IS NOT NULL AND NOT b.delivery_blocked
 AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL ORDER BY b.id`, w.Bot)
	if err != nil {
		done()
		return err
	}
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
		if w.Policy.Partners != nil && !w.Policy.Partners[r.Partner] {
			continue
		}
		child, cancel := context.WithTimeout(ctx, 20*time.Second)
		if err := w.collect(child, r); err != nil {
			failure = err
		}
		cancel()
	}
	return failure
}

func (w *Worker) read(ctx context.Context, id uuid.UUID, platform bool) (sources, error) {
	p, err := w.Directory.Get(ctx, id)
	if err != nil {
		return sources{}, err
	}
	s := sources{p: p, now: w.Now()}
	if !p.Enabled || p.CabinetType == partners.Demo {
		return s, partners.ErrNotFound
	}
	if p.Pro {
		err = w.Pool.QueryRow(ctx, `SELECT ARRAY(SELECT places FROM partner_place_offers WHERE enabled AND p.paid_pro_until>now()) FROM partners p WHERE p.id=$1`, id).Scan(&s.offers)
		if err != nil {
			return s, err
		}
	}
	rows, err := w.Pool.Query(ctx, `SELECT id,CASE WHEN amount>0 THEN 'credit' ELSE 'debit' END,false,created_at FROM partner_bonuses WHERE partner_id=$1 AND created_at>$2
 UNION ALL SELECT id,'payment',false,paid_at FROM partner_orders WHERE partner_id=$1 AND status='paid' AND paid_at>$2
 UNION ALL SELECT id,'invoice',status<>'pending' OR coalesce(expires_at<=now(),true),issued_at FROM partner_orders WHERE partner_id=$1 AND method='invoice' AND issued_at>$2`, id, s.now.Add(-7*24*time.Hour))
	if err != nil {
		return s, err
	}
	s.payments, err = pgx.CollectRows(rows, pgx.RowToStructByPos[payment])
	if err != nil {
		return s, err
	}
	if platform {
		s.scope, err = w.Reader.NoticeScope(ctx, p)
		if err != nil || s.scope.NoticeFacts == nil {
			return s, mp.ErrUnavailable
		}
	}
	return s, nil
}

func (w *Worker) collect(ctx context.Context, r route) error {
	var old snapshot
	var rev int64
	err := w.Pool.QueryRow(ctx, "SELECT snapshot,revision FROM partner_notice_snapshots WHERE id=$1", r.Binding).Scan(&old, &rev)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	s, err := w.read(ctx, r.Partner, true)
	if err != nil && !errors.Is(err, mp.ErrUnavailable) {
		return err
	}
	if err != nil {
		s.scope = mp.PartnerScope{}
	}
	s.confirmed = r.Confirmed
	next, events := s.project(old)
	next.Destination = r.Destination

	dbErr := pgx.BeginFunc(ctx, w.Pool, func(tx pgx.Tx) error {
		tag, e := tx.Exec(ctx, `INSERT INTO partner_notice_snapshots AS current(id,snapshot,revision)
 SELECT b.id,$2::jsonb,1 FROM partner_telegram b JOIN partner_telegram_destinations d ON d.binding_id=b.id
 WHERE b.id=$1 AND d.id=$3 AND d.updated_at=$4 AND b.confirmed_at IS NOT NULL AND NOT b.delivery_blocked
 ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot,revision=current.revision+1 WHERE current.revision=$5`,
			r.Binding, next, r.Destination, r.Changed, rev)
		if e != nil || tag.RowsAffected() == 0 {
			return e
		}
		if _, e = tx.Exec(ctx, `UPDATE partner_notices SET status='cancelled',reason='route_changed'
 WHERE binding_id=$1 AND status='pending' AND NOT final AND (destination_id<>$2 OR $3)`, r.Binding, r.Destination, r.Paused); e != nil {
			return e
		}
		rows, e := tx.Query(ctx, `SELECT id,reference FROM partner_notices WHERE binding_id=$1 AND status='pending'`, r.Binding)
		if e != nil {
			return e
		}
		settings := s.p.NotificationSettings()
		obsolete := map[string][]uuid.UUID{}
		for rows.Next() {
			var id uuid.UUID
			var ref entry
			if e = rows.Scan(&id, &ref); e != nil {
				rows.Close()
				return e
			}
			if !w.Policy.permits(r.Partner, ref.Topic) || skipReason(ref, settings) == "disabled" {
				obsolete["disabled"] = append(obsolete["disabled"], id)
				continue
			}
			if s.scope.NoticeFacts == nil && ref.Topic != "pro_expiry" && ref.Topic != "billing" {
				continue
			}
			if _, valid := s.resolve(ref); !valid && !s.awaitingEvidence(ref) {
				obsolete["superseded"] = append(obsolete["superseded"], id)
			}
		}
		if e = rows.Err(); e != nil {
			return e
		}
		for reason, ids := range obsolete {
			if _, e = tx.Exec(ctx, `UPDATE partner_notices SET status='cancelled',reason=$2 WHERE id=ANY($1) AND status='pending'`, ids, reason); e != nil {
				return e
			}
		}
		batch := &pgx.Batch{}
		for _, event := range events {
			status, reason, kind := "pending", "", "private"
			if r.Group && !event.Final {
				kind = "group"
			}
			switch {
			case !w.Policy.permits(r.Partner, event.Topic):
				status, reason = "cancelled", "disabled"
			case !event.Final && (r.Paused || old.Destination != uuid.Nil && old.Destination != r.Destination && event.At.Before(r.Changed)):
				status, reason = "cancelled", "route_changed"
			case !event.Final && event.At.Before(r.Changed) && event.Topic != "renewal" && event.Topic != "expiring" && event.Topic != "pro_expiry":
				status, reason = "cancelled", "before_binding"
			default:
				if _, ok := s.resolve(event); !ok {
					status, reason = "cancelled", skipReason(event, settings)
				}
			}
			when := event.At
			// A late commit from an already reconciled interval belongs to the
			// discovery time, not to a previous morning's closed digest.
			if !when.After(old.Checked) {
				when = s.now
			}
			if event.Topic == "pro_expiry" || event.Topic == "renewal" || event.Topic == "expiring" || when.After(s.now) {
				when = s.now
			}
			due, digest := schedule(when, settings["quiet"], event.Final)
			if due.Before(s.now) {
				due = s.now
			}
			batch.Queue(`INSERT INTO partner_notices(partner_id,binding_id,destination_id,event_key,topic,reference,occurred_at,final,status,due_at,digest_at,reason,chat_kind)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
				r.Partner, r.Binding, r.Destination, event.Key, event.Topic, event, event.At, event.Final, status, due, digest, reason, kind)
		}
		if batch.Len() == 0 {
			return nil
		}
		return tx.SendBatch(ctx, batch).Close()
	})
	return errors.Join(err, dbErr)
}

func skipReason(event entry, settings map[string]bool) string {
	if !settings[event.Topic] && event.Topic != "limit" {
		return "disabled"
	}
	return "superseded"
}
