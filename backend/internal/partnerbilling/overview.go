package partnerbilling

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type widget struct {
	Episode   uuid.UUID `json:"episode_id"`
	AccountID string    `json:"account_id"`
	Domain    string    `json:"domain"`
	Account   string    `json:"account"`
	Widget    string    `json:"widget"`
	Tier      string    `json:"tier"`
	Status    string    `json:"status"`
	Installed string    `json:"installed_at"`
	Until     *string   `json:"paid_until"`
}

// The manager list never includes the private inventory or administrator contacts.
func widgets(scope managerplatform.PartnerScope) []widget {
	accounts := make(map[string]managerplatform.PartnerAccount)
	for _, a := range scope.Accounts {
		accounts[a.ID] = a
	}
	products := make(map[string]managerplatform.PartnerProduct)
	for _, p := range scope.Products {
		products[p.ID] = p
	}
	items := make([]widget, 0, len(scope.Installations))
	for _, i := range scope.Installations {
		a, p := accounts[i.AccountID], products[i.ProductID]
		row := widget{Episode: i.EpisodeID, AccountID: i.AccountID, Domain: a.Domain, Account: a.Name, Widget: p.Name, Tier: p.Tier, Status: i.Status, Installed: i.InstalledAt}
		if i.PaidUntil != "" {
			row.Until = &i.PaidUntil
		}
		items = append(items, row)
	}
	return items
}

// Bound the rate independently of directory size and web requests. Do not
// block the order recovery loop if Platform is slow.
func (s *Service) ObserveWidgets(ctx context.Context, log *slog.Logger) {
	var group sync.WaitGroup
	for range 2 {
		group.Go(func() { s.observeLoop(ctx, log) })
	}
	group.Wait()
}
func (s *Service) observeLoop(ctx context.Context, log *slog.Logger) {
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.observeNext(ctx); err != nil && ctx.Err() == nil {
				log.Warn("partner widget snapshot unavailable")
			}
		}
	}
}

func (s *Service) observeNext(ctx context.Context) error {
	var in managerplatform.PartnerRequest
	var revision, lease time.Time
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	// Claim a single revision before calling Platform. After a timeout only
	// the newest lease can publish or invalidate the observed data.
	err := s.pool.QueryRow(dbctx, `WITH candidate AS (
 SELECT p.id,p.plan_revision
 FROM partners p LEFT JOIN partner_widget_snapshots w ON w.partner_id=p.id
 WHERE NOT p.is_demo AND p.archived_at IS NULL AND p.plan_synced_at IS NOT NULL AND NOT p.phones_pending
 AND (w.revision IS DISTINCT FROM p.plan_revision OR w.retry_at<=now())
 ORDER BY w.retry_at NULLS FIRST,p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED
 ), claimed AS (
 INSERT INTO partner_widget_snapshots AS old(partner_id,revision,retry_at)
 SELECT id,plan_revision,clock_timestamp()+interval '1 minute' FROM candidate
 ON CONFLICT(partner_id) DO UPDATE SET retry_at=excluded.retry_at,revision=excluded.revision,
 observed_at=CASE WHEN old.revision=excluded.revision THEN old.observed_at END,
 inventory=CASE WHEN old.revision=excluded.revision THEN old.inventory ELSE '{}'::jsonb END,
 widgets=CASE WHEN old.revision=excluded.revision THEN old.widgets END
 WHERE old.revision<excluded.revision OR (old.revision=excluded.revision AND old.retry_at<=now())
 RETURNING partner_id,revision,retry_at
 )
 SELECT c.partner_id,c.revision,c.retry_at,
 EXISTS(SELECT FROM partners p WHERE p.id=c.partner_id AND p.enabled
 AND greatest(p.trial_until,p.paid_pro_until)>now()),
 ARRAY(SELECT '+'||phone FROM partner_phones WHERE partner_id=c.partner_id ORDER BY position)
 FROM claimed c`).Scan(&in.PartnerID, &revision, &lease, &in.Pro, &in.Phones)
	cancel()
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	in.Action = "read"
	in.InventorySnapshot = in.Pro
	scope, fetchErr := s.platform.PartnerCall(ctx, in, uuid.Nil)
	var data []widget
	var observed *time.Time
	if fetchErr == nil {
		when, err := time.Parse(time.RFC3339Nano, scope.ObservedAt)
		if err != nil {
			fetchErr = err
		} else {
			observed = &when
			data = widgets(scope)
		}
	}
	dbctx, stop := context.WithTimeout(ctx, s.timeout)
	defer stop()
	_, err = s.pool.Exec(dbctx, `UPDATE partner_widget_snapshots
 SET inventory=CASE WHEN $3::timestamptz IS NULL THEN inventory
 WHEN $6 THEN inventory || $7::jsonb ELSE '{}'::jsonb END,
 observed_at=$3,widgets=$4,retry_at=now()+CASE WHEN $3::timestamptz IS NULL THEN interval '1 minute' ELSE interval '5 minutes' END
 WHERE partner_id=$1 AND revision=$2 AND retry_at=$5
 AND ($3::timestamptz IS NULL OR observed_at IS NULL OR observed_at<=$3)
 AND EXISTS(SELECT FROM partners WHERE id=$1 AND plan_revision=$2 AND archived_at IS NULL AND NOT is_demo)`,
		in.PartnerID, revision, observed, data, lease, in.Pro, inventorySnapshots(scope))
	return errors.Join(err, fetchErr)
}

type Summary struct {
	Partner           partners.Partner `json:"partner"`
	Revenue           int64            `json:"revenue"`
	Payments          int              `json:"payments"`
	LastPayment       *time.Time       `json:"last_payment"`
	LastAmount        *int             `json:"last_amount"`
	LastWidgetPayment *time.Time       `json:"last_widget_payment"`
	TopUntil          *time.Time       `json:"top_until"`
	ObservedAt        *time.Time       `json:"observed_at"`
	Installations     json.RawMessage  `json:"installations"`
	Requests          json.RawMessage  `json:"requests"`
}
type Overview struct {
	Items []Summary `json:"items"`
	Next  string    `json:"next_cursor"`
}

func (s *Service) Pending(ctx context.Context) (map[string]int, error) {
	ctx, stop := context.WithTimeout(ctx, s.timeout)
	defer stop()
	var n int
	err := s.pool.QueryRow(ctx, `SELECT count(*) FROM partner_approvals a JOIN partners p ON p.id=a.partner_id WHERE a.status='pending' AND NOT p.is_demo AND p.archived_at IS NULL`).Scan(&n)
	return map[string]int{"pending": n}, err
}

// One aggregate query per keyset page. A null widget list is an unavailable
// observation, whereas an empty array confirms no current installations.
func (s *Service) Overview(ctx context.Context, page partners.Page) (Overview, error) {
	ctx, stop := context.WithTimeout(ctx, s.timeout)
	defer stop()
	out := Overview{Items: make([]Summary, 0, len(page.Items)), Next: page.NextCursor}
	ids := make([]uuid.UUID, 0, len(page.Items))
	byID := make(map[uuid.UUID]partners.Partner)
	for _, p := range page.Items {
		ids = append(ids, p.ID)
		byID[p.ID] = p
	}
	rows, err := s.pool.Query(ctx, `SELECT p.id,coalesce(pay.total,0),pay.n,pay.last_at,pay.amount,pay.widget_at,
 CASE WHEN p.enabled AND greatest(p.trial_until,p.paid_pro_until)>now() AND pay.widget_at>=now()-interval '2 months'
 THEN least(greatest(p.trial_until,p.paid_pro_until),pay.widget_at+interval '2 months') END,
 s.observed_at, CASE WHEN s.observed_at IS NOT NULL THEN coalesce(inst.rows,'[]') END,
 coalesce(req.rows,'[]')
 FROM partners p
 LEFT JOIN partner_widget_snapshots s ON NOT p.is_demo AND s.partner_id=p.id AND s.revision=p.plan_revision
 AND s.observed_at>now()-interval '30 minutes'
 LEFT JOIN LATERAL (SELECT sum(price-bonus) AS total,count(*) AS n,max(paid_at) AS last_at,
 (array_agg(price-bonus ORDER BY paid_at DESC,id))[1] AS amount,
 max(paid_at) FILTER(WHERE episode_id IS NOT NULL) AS widget_at
 FROM partner_orders WHERE NOT p.is_demo AND partner_id=p.id AND status='paid' AND price>bonus) pay ON true
 LEFT JOIN LATERAL (SELECT jsonb_agg(i.value||jsonb_build_object('reminded_at',r.created_at,'reminded_by',r.actor_name)
 ORDER BY i.ord) AS rows FROM jsonb_array_elements(s.widgets) WITH ORDINALITY i(value,ord)
 LEFT JOIN LATERAL (SELECT created_at,actor_name FROM partner_reminders WHERE partner_id=p.id
 AND episode_id=(i.value->>'episode_id')::uuid AND paid_until=(i.value->>'paid_until')::timestamptz
 ORDER BY created_at DESC LIMIT 1) r ON true) inst ON true
 LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('episode_id',episode_id,'created_at',created_at,
 'title',title,'status',status,'reviewed_at',CASE WHEN status!='pending' THEN updated_at END,'reviewed_by',reviewed_by)
 ORDER BY created_at DESC) AS rows FROM partner_approvals WHERE NOT p.is_demo AND partner_id=p.id) req ON true
 WHERE p.id=ANY($1) AND p.archived_at IS NULL ORDER BY p.id`, ids)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var item Summary
		var id uuid.UUID
		if err := rows.Scan(&id, &item.Revenue, &item.Payments, &item.LastPayment, &item.LastAmount, &item.LastWidgetPayment, &item.TopUntil, &item.ObservedAt, &item.Installations, &item.Requests); err != nil {
			return out, err
		}
		item.Partner = byID[id]
		out.Items = append(out.Items, item)
	}
	return out, rows.Err()
}
