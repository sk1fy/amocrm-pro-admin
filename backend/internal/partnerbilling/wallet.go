// Package partnerbilling owns partner checkout, holds, promo codes and the bonus ledger.
package partnerbilling

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type Platform interface {
	Promos(context.Context, managerplatform.PromoInput) (managerplatform.PromoResult, error)
	PartnerCall(context.Context, managerplatform.PartnerRequest, uuid.UUID) (managerplatform.PartnerScope, error)
}

type Service struct {
	pool     *pgxpool.Pool
	timeout  time.Duration
	platform Platform
}

func New(pool *pgxpool.Pool, timeout time.Duration, platform Platform) *Service {
	return &Service{pool: pool, timeout: timeout, platform: platform}
}

func scopeRequest(p partners.Partner, action string) managerplatform.PartnerRequest {
	in := managerplatform.PartnerRequest{PartnerID: p.ID, Action: action, Pro: p.Pro}
	for _, phone := range p.Phones {
		in.Phones = append(in.Phones, "+"+phone)
	}
	return in
}

func (s *Service) Scope(ctx context.Context, p partners.Partner) (managerplatform.PartnerScope, error) {
	if p.CabinetType == partners.Demo {
		return managerplatform.PartnerScope{}, partners.ErrDemo
	}
	if err := s.ready(ctx, p.ID); err != nil {
		return managerplatform.PartnerScope{}, err
	}
	in := scopeRequest(p, "read")
	in.IncludeAdmins = !p.Pro
	var last *time.Time
	if p.Pro {
		var err error
		last, in.Active, err = s.activity(ctx, p.ID)
		if err != nil {
			return managerplatform.PartnerScope{}, err
		}
	}
	scope, err := s.platform.PartnerCall(ctx, in, uuid.Nil)
	if err != nil || !p.Pro {
		return scope, err
	}
	scope.LastPaymentAt, scope.PaymentActive = last, &in.Active
	return s.withInventoryHistory(ctx, p.ID, scope)
}

func (s *Service) Trial(ctx context.Context, p partners.Partner, episode, key uuid.UUID) error {
	if p.CabinetType == partners.Demo {
		return partners.ErrDemo
	}
	if episode == uuid.Nil {
		return partners.ErrInvalid
	}
	if err := s.ready(ctx, p.ID); err != nil {
		return err
	}
	in := scopeRequest(p, "trial")
	in.EpisodeID = &episode
	_, err := s.platform.PartnerCall(ctx, in, key)
	return err
}

const balanceSQL = `(SELECT coalesce(sum(amount),0) FROM partner_bonuses WHERE partner_id=$1)
 - (SELECT coalesce(sum(bonus),0) FROM partner_orders WHERE partner_id=$1 AND
  (status='processing' OR (status='pending' AND expires_at>now())))`

// One snapshot prevents a concurrent payment appearing as both a hold and a debit.
const walletSQL = `SELECT jsonb_build_object(
 'place_offers',coalesce((SELECT jsonb_agg(jsonb_build_object('places',places,'price_rub',price_rub,'places_until',paid_pro_until) ORDER BY places)
 FROM partner_place_offers WHERE enabled AND paid_pro_until>now()),'[]'),
 'balance',` + balanceSQL + `,
 'requests',coalesce((SELECT jsonb_agg(jsonb_build_object('episode_id',episode_id,'status',status,
 'title',title,'created_at',created_at) ORDER BY created_at DESC) FROM partner_approvals WHERE partner_id=$1),'[]'),
 'orders',coalesce((SELECT jsonb_agg((CASE WHEN places IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('places',places,'places_until',places_until) END)||jsonb_build_object('id',id,'episode_id',episode_id,'title',title,
 'amount',price-bonus,'bonus',bonus,'status',CASE WHEN status='pending' AND least(expires_at,places_until)<=now() THEN 'expired' ELSE status END,
 'method',method,'created_at',created_at,'paid_at',paid_at,'issued_at',issued_at,'rejected_at',rejected_at,'expires_at',expires_at,'url',CASE WHEN status='pending' AND (places_until IS NULL OR places_until>now()) AND (expires_at IS NULL OR expires_at>now()) THEN url END,
 'document_url',CASE WHEN status='paid' AND price>bonus THEN document_url END) ORDER BY created_at DESC) FROM partner_orders WHERE partner_id=$1),'[]'),
 'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('title',CASE WHEN order_id IS NULL THEN 'Начисление бонусов' ELSE 'Скидка бонусами' END,
 'amount',amount,'detail',detail,'actor',CASE WHEN order_id IS NULL THEN 'Менеджер Ракурса' ELSE 'Партнёр' END,'created_at',created_at) ORDER BY created_at DESC)
 FROM partner_bonuses WHERE partner_id=$1),'[]')
 ) FROM partners WHERE id=$1 AND NOT is_demo`

type Wallet struct {
	PlaceOffers json.RawMessage `json:"place_offers"`
	managerplatform.PromoResult
	Unavailable bool            `json:"promos_unavailable"`
	Balance     int64           `json:"balance"`
	Orders      json.RawMessage `json:"orders"`
	Operations  json.RawMessage `json:"operations"`
	Requests    json.RawMessage `json:"requests"`
}

func (s *Service) Wallet(ctx context.Context, id uuid.UUID, includePromos bool) (Wallet, error) {
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	var out Wallet
	err := s.pool.QueryRow(dbctx, walletSQL, id).Scan(&out)
	cancel()
	if err != nil {
		return out, err
	}
	out.Promos = []managerplatform.Promo{}
	out.Clients = []managerplatform.Referral{}
	if includePromos {
		promos, err := s.Promo(ctx, id, "read", "", nil, uuid.Nil)
		if err != nil {
			out.Unavailable = true
		} else {
			out.PromoResult = promos
		}
	}
	return out, nil
}

func (s *Service) Promo(ctx context.Context, id uuid.UUID, action, code string, enabled *bool, key uuid.UUID) (managerplatform.PromoResult, error) {
	in := managerplatform.PromoInput{Key: key, PartnerID: id, Action: action, Code: code, Enabled: enabled}
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	var pending bool
	// Replay the same grants if Platform accepted the revision but its ACK was lost.
	// Platform evaluates the actual expiration at read time.
	err := s.pool.QueryRow(dbctx, `SELECT name,plan_revision,CASE WHEN enabled THEN greatest(trial_until,paid_pro_until) END,
  ARRAY(SELECT '+'||phone FROM partner_phones WHERE partner_id=$1 ORDER BY phone),plan_synced_at IS NULL,
 (SELECT jsonb_agg(jsonb_build_object('places',places,'until',places_until) ORDER BY id) FROM partner_orders
 WHERE partner_id=$1 AND status='paid' AND places IS NOT NULL AND places_until>partners.plan_revision)
  FROM partners WHERE id=$1 AND NOT is_demo`, id).Scan(&in.PartnerName, &in.Revision, &in.Until, &in.Phones, &pending, &in.Grants)
	cancel()
	if err != nil {
		return managerplatform.PromoResult{}, err
	}
	if action != "sync" && pending {
		sync := in
		sync.Action, sync.Key, sync.Code, sync.Enabled = "sync", uuid.Nil, "", nil
		if err := s.pushPlan(ctx, sync); err != nil {
			return managerplatform.PromoResult{}, err
		}
	}
	if action == "sync" {
		return managerplatform.PromoResult{}, s.pushPlan(ctx, in)
	}
	in.PartnerName = ""
	in.Grants = nil
	return s.platform.Promos(ctx, in)
}

func (s *Service) pushPlan(ctx context.Context, in managerplatform.PromoInput) error {
	_, err := s.platform.Promos(ctx, in)
	if err == nil {
		dbctx, stop := context.WithTimeout(ctx, s.timeout)
		defer stop()
		_, err = s.pool.Exec(dbctx, `UPDATE partners SET plan_synced_at=clock_timestamp(),phones_pending=false WHERE id=$1 AND plan_revision=$2 AND plan_synced_at IS NULL`, in.PartnerID, in.Revision)
	}
	return err
}

// A later installation may belong to the referrer only if its phone is not
// registered to a different partner. Fail closed during directory changes.
func (s *Service) ready(ctx context.Context, id uuid.UUID) error {
	pending := func() ([]uuid.UUID, error) {
		dbctx, cancel := context.WithTimeout(ctx, s.timeout)
		defer cancel()
		var ids []uuid.UUID
		err := s.pool.QueryRow(dbctx, `SELECT ARRAY(SELECT id FROM partners
   WHERE NOT is_demo AND (phones_pending OR (id=$1 AND plan_synced_at IS NULL))
   ORDER BY plan_revision LIMIT 8)`, id).Scan(&ids)
		return ids, err
	}
	ids, err := pending()
	if err != nil || len(ids) == 0 {
		return err
	}
	for _, target := range ids {
		if _, err := s.Promo(ctx, target, "sync", "", nil, uuid.Nil); err != nil {
			return managerplatform.ErrUnavailable
		}
	}
	ids, err = pending()
	if err != nil || len(ids) > 0 {
		return managerplatform.ErrUnavailable
	}
	return nil
}

// Reconcile retries committed plan changes independently of browser traffic.
func (s *Service) Reconcile(ctx context.Context, log *slog.Logger, directory *partners.Service) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			dbctx, cancel := context.WithTimeout(ctx, s.timeout)
			var ids []uuid.UUID
			err := s.pool.QueryRow(dbctx, `SELECT ARRAY(SELECT id FROM partners WHERE NOT is_demo AND plan_synced_at IS NULL ORDER BY plan_revision LIMIT 100)`).Scan(&ids)
			cancel()
			if err != nil {
				log.Warn("partner plan queue unavailable")
				continue
			}
			if err := s.recoverOrder(ctx, directory, time.Minute); err != nil {
				log.Warn("partner order receipt pending")
			}
			for _, id := range ids {
				if _, err := s.Promo(ctx, id, "sync", "", nil, uuid.Nil); err != nil {
					log.Warn("partner plan sync pending")
					if ctx.Err() != nil {
						return
					}
				}
			}
		}
	}
}

func (s *Service) activity(ctx context.Context, id uuid.UUID) (*time.Time, bool, error) {
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var last *time.Time
	var active bool
	err := s.pool.QueryRow(dbctx, `SELECT max(paid_at),coalesce(max(paid_at)>=now()-interval '2 months',false)
 FROM partner_orders WHERE partner_id=$1 AND status='paid' AND price>bonus AND episode_id IS NOT NULL AND paid_at<=now()`, id).Scan(&last, &active)
	return last, active, err
}

func (s *Service) Subscription(ctx context.Context, p partners.Partner, episode, key uuid.UUID) error {
	if p.CabinetType == partners.Demo {
		return partners.ErrDemo
	}
	if !p.Pro || episode == uuid.Nil {
		return partners.ErrInvalid
	}
	_, active, err := s.activity(ctx, p.ID)
	if err != nil {
		return err
	}
	if !active {
		return partners.ErrConflict
	}
	if err := s.ready(ctx, p.ID); err != nil {
		return err
	}
	in := scopeRequest(p, "subscription")
	in.EpisodeID = &episode
	in.Active = true
	_, err = s.platform.PartnerCall(ctx, in, key)
	return err
}
