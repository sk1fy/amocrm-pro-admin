package partnerbilling

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type Command struct {
	Places          int        `json:"places,omitempty"`
	PlacesUntil     *time.Time `json:"places_until,omitempty"`
	Until           *time.Time `json:"paid_until,omitempty"`
	Actor, Key      uuid.UUID  `json:"-"`
	ActorName, Kind string     `json:"-"`
	Episode         *uuid.UUID `json:"episode_id,omitempty"`
	Method          string     `json:"method,omitempty"`
	Price           int        `json:"price_rub,omitempty"`
	Bonus           int        `json:"bonus,omitempty"`
	ID              uuid.UUID  `json:"id,omitempty"`
	Action          string     `json:"action,omitempty"`
	URL             string     `json:"url,omitempty"`
	Approved        *bool      `json:"approved,omitempty"`
	Amount          int        `json:"amount,omitempty"`
	Detail          string     `json:"detail,omitempty"`
}

type quote struct {
	title    string
	price    int
	approval bool
}

func (s *Service) quote(ctx context.Context, p partners.Partner, episode *uuid.UUID) (quote, error) {
	if episode == nil {
		return quote{title: "PRO-кабинет партнёра на год", price: 20000}, nil
	}
	// Preserve the tariff when checking the place, without requesting contacts.
	if err := s.ready(ctx, p.ID); err != nil {
		return quote{}, err
	}
	in := scopeRequest(p, "read")
	in.InventorySnapshot = p.Pro
	scope, err := s.platform.PartnerCall(ctx, in, uuid.Nil)
	if err != nil {
		return quote{}, err
	}
	for _, item := range scope.Installations {
		if !item.OverLimit && item.EpisodeID == *episode && item.Price != nil && *item.Price > 0 {
			for _, product := range scope.Products {
				if product.ID == item.ProductID {
					return quote{title: product.Name + " · ID " + item.AccountID, price: *item.Price, approval: item.ApprovalRequired}, nil
				}
			}
		}
	}
	return quote{}, partners.ErrConflict
}

func (s *Service) Execute(ctx context.Context, p partners.Partner, c Command) error {
	if p.CabinetType == partners.Demo {
		return partners.ErrDemo
	}
	if c.Places != 0 || c.PlacesUntil != nil {
		if c.Kind != "order" || c.Episode != nil || c.PlacesUntil == nil || (c.Places != 3 && c.Places != 5) {
			return partners.ErrInvalid
		}
	}
	body, err := json.Marshal(c)
	if err != nil || c.Key == uuid.Nil || c.Actor == uuid.Nil {
		return partners.ErrInvalid
	}
	digest := sha256.Sum256(append([]byte(p.ID.String()+c.Kind), body...))
	// Consult the receipt before any remote call. Recheck it under the partner
	// lock below in case another delivery commits while the quote is in flight.
	if c.Kind == "order" || c.Kind == "request" {
		lookup, stop := context.WithTimeout(ctx, s.timeout)
		var prev []byte
		var target *uuid.UUID
		err = s.pool.QueryRow(lookup, `SELECT request_hash,order_id FROM partner_wallet_commands WHERE actor_id=$1 AND command_id=$2`, c.Actor, c.Key).Scan(&prev, &target)
		stop()
		if err == nil {
			if !bytes.Equal(prev, digest[:]) {
				return partners.ErrConflict
			}
			if target != nil {
				return s.fulfill(ctx, p, *target)
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	var q quote
	if (c.Kind == "order" || c.Kind == "request") && c.Places == 0 {
		q, err = s.quote(ctx, p, c.Episode)
		if err != nil {
			return err
		}
	}
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var order *uuid.UUID
	err = pgx.BeginFunc(dbctx, s.pool, func(tx pgx.Tx) error {
		if err := lockPartner(dbctx, tx, p.ID); err != nil {
			return err
		}
		var prev []byte
		err := tx.QueryRow(dbctx, `SELECT request_hash,order_id FROM partner_wallet_commands WHERE actor_id=$1 AND command_id=$2`, c.Actor, c.Key).Scan(&prev, &order)
		if err == nil {
			if !bytes.Equal(prev, digest[:]) {
				return partners.ErrConflict
			}
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		order, err = apply(dbctx, tx, p, c, q)
		if err != nil {
			return err
		}
		_, err = tx.Exec(dbctx, `INSERT INTO partner_wallet_commands(actor_id,command_id,partner_id,kind,request_hash,order_id)
  VALUES($1,$2,$3,$4,$5,$6)`, c.Actor, c.Key, p.ID, c.Kind, digest[:], order)
		return err
	})
	if err != nil {
		var pg *pgconn.PgError
		if errors.As(err, &pg) && pg.Code == "23505" {
			return partners.ErrConflict
		}
		return err
	}
	if order != nil {
		return s.fulfill(ctx, p, *order)
	}
	return nil
}

func lockPartner(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	var locked uuid.UUID
	err := tx.QueryRow(ctx, `SELECT id FROM partners WHERE id=$1 AND archived_at IS NULL AND NOT is_demo FOR UPDATE`, id).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return partners.ErrNotFound
	}
	return err
}

func changed(tag pgconn.CommandTag, err error) error {
	if err == nil && tag.RowsAffected() != 1 {
		return partners.ErrConflict
	}
	return err
}

func apply(ctx context.Context, tx pgx.Tx, p partners.Partner, c Command, q quote) (*uuid.UUID, error) {
	switch c.Kind {
	case "bonus":
		detail := strings.TrimSpace(c.Detail)
		if c.Amount <= 0 || c.Amount > 1000000 || detail == "" || utf8.RuneCountInString(detail) > 300 {
			return nil, partners.ErrInvalid
		}
		return nil, changed(tx.Exec(ctx, `INSERT INTO partner_bonuses(partner_id,amount,detail,actor) VALUES($1,$2,$3,$4)`, p.ID, c.Amount, detail, c.ActorName))
	case "request":
		if !q.approval || c.Episode == nil {
			return nil, partners.ErrInvalid
		}
		return nil, changed(tx.Exec(ctx, `INSERT INTO partner_approvals(partner_id,episode_id,title) VALUES($1,$2,$3)`, p.ID, c.Episode, q.title))
	case "review":
		if c.Approved == nil || c.Episode == nil {
			return nil, partners.ErrInvalid
		}
		return nil, changed(tx.Exec(ctx, `UPDATE partner_approvals SET status=CASE WHEN $3 THEN 'approved' ELSE 'rejected' END,reviewed_by=$4
  WHERE partner_id=$1 AND episode_id=$2 AND status='pending'`, p.ID, c.Episode, *c.Approved, c.ActorName))
	case "reminder":
		if c.Episode == nil || c.Until == nil {
			return nil, partners.ErrInvalid
		}
		return nil, changed(tx.Exec(ctx, `INSERT INTO partner_reminders(partner_id,episode_id,paid_until,actor_id,actor_name)
 SELECT p.id,$2,$3,$4,$5 FROM partners p JOIN partner_widget_snapshots s ON s.partner_id=p.id AND s.revision=p.plan_revision
 WHERE p.id=$1 AND s.observed_at>now()-interval '30 minutes' AND EXISTS (
 SELECT FROM jsonb_array_elements(s.widgets) AS w WHERE w->>'tier' IN ('TOP','PRO') AND (w->>'episode_id')::uuid=$2
 AND (w->>'paid_until')::timestamptz=$3)`, p.ID, c.Episode, c.Until, c.Actor, c.ActorName))
	case "order":
		return reserve(ctx, tx, p.ID, c, q)
	case "cancel":
		return nil, cancelOrder(ctx, tx, p.ID, c.ID)
	case "payment":
		return payment(ctx, tx, p.ID, c)
	}
	return nil, partners.ErrInvalid
}

func expiry(now time.Time, method string) time.Time {
	if method == "card" {
		return now.Add(24 * time.Hour)
	}
	t := now.In(time.FixedZone("MSK", 3*3600))
	for n := 0; n < 5; {
		t = t.AddDate(0, 0, 1)
		if t.Weekday() != time.Saturday && t.Weekday() != time.Sunday {
			n++
		}
	}
	return t.UTC()
}

func reserve(ctx context.Context, tx pgx.Tx, id uuid.UUID, c Command, q quote) (*uuid.UUID, error) {
	if c.Places != 0 {
		// Pin both price and deadline to the displayed offer under the partner lock.
		err := tx.QueryRow(ctx, `SELECT price_rub FROM partner_place_offers,partners
 WHERE partners.id=$1 AND enabled AND places=$2 AND paid_pro_until=$3 AND paid_pro_until>now()
 FOR SHARE OF partner_place_offers`, id, c.Places, c.PlacesUntil).Scan(&q.price)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, partners.ErrConflict
		}
		if err != nil {
			return nil, err
		}
		q.title = map[int]string{3: "+3 аккаунта", 5: "+5 аккаунтов"}[c.Places] + " до " + c.PlacesUntil.In(time.FixedZone("MSK", 10800)).Format("02.01.2006 15:04") + " МСК"
	}
	if c.Method != "invoice" && c.Method != "card" || c.Bonus < 0 || c.Bonus > q.price {
		return nil, partners.ErrInvalid
	}
	if c.Price != q.price {
		return nil, partners.ErrConflict
	}
	if _, err := tx.Exec(ctx, `UPDATE partner_orders SET status='expired' WHERE partner_id=$1 AND status='pending' AND least(expires_at,places_until)<=now()`, id); err != nil {
		return nil, err
	}
	var balance int64
	var approved bool
	if err := tx.QueryRow(ctx, `SELECT `+balanceSQL+`, EXISTS(SELECT 1 FROM partner_approvals WHERE partner_id=$1 AND episode_id=$2 AND status='approved')`, id, c.Episode).Scan(&balance, &approved); err != nil {
		return nil, err
	}
	if int64(c.Bonus) > balance || (q.approval && !approved) {
		return nil, partners.ErrConflict
	}
	order := uuid.New()
	status := "pending"
	if q.price == c.Bonus {
		status = "processing"
	}
	_, err := tx.Exec(ctx, `INSERT INTO partner_orders(id,partner_id,episode_id,title,price,bonus,method,expires_at,status,places,places_until)
 VALUES($1,$2,$3,$4,$5,$6,$7,NULL,$8,NULLIF($9::integer,0),$10)`, order, id, c.Episode, q.title, q.price, c.Bonus, c.Method, status, c.Places, c.PlacesUntil)
	if err != nil || status == "pending" {
		return nil, err
	}
	return &order, nil
}

func cancelOrder(ctx context.Context, tx pgx.Tx, partner, id uuid.UUID) error {
	return changed(tx.Exec(ctx, `UPDATE partner_orders SET status='cancelled' WHERE partner_id=$1 AND id=$2 AND status='pending' AND (expires_at IS NULL OR expires_at>now())`, partner, id))
}

func payment(ctx context.Context, tx pgx.Tx, partner uuid.UUID, c Command) (*uuid.UUID, error) {
	switch c.Action {
	case "cancel":
		return nil, cancelOrder(ctx, tx, partner, c.ID)
	case "link", "document":
		u, err := url.Parse(c.URL)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || len(c.URL) > 2048 {
			return nil, partners.ErrInvalid
		}
		if c.Action == "document" {
			return nil, changed(tx.Exec(ctx, `UPDATE partner_orders SET document_url=$3 WHERE partner_id=$1 AND id=$2 AND status='paid'`, partner, c.ID, c.URL))
		}
		var issued time.Time
		if err := tx.QueryRow(ctx, `SELECT statement_timestamp()`).Scan(&issued); err != nil {
			return nil, err
		}
		return nil, changed(tx.Exec(ctx, `UPDATE partner_orders SET url=$3,issued_at=coalesce(issued_at,$4),
   expires_at=least(places_until,coalesce(expires_at, CASE WHEN method='card' THEN $5::timestamptz ELSE $6::timestamptz END))
   WHERE partner_id=$1 AND id=$2 AND status='pending' AND (places IS NULL OR places_until>now())
     AND (expires_at>now() OR (expires_at IS NULL AND bonus<=(`+balanceSQL+`)))`,
			partner, c.ID, c.URL, issued, expiry(issued, "card"), expiry(issued, "invoice")))
	case "confirm":
		// Expired invoices may be settled later. Reacquire the entire original
		// discount under the owner lock, never taking another order's reservation.
		err := changed(tx.Exec(ctx, `UPDATE partner_orders o SET status='processing'
    WHERE o.partner_id=$1 AND o.id=$2 AND (o.places IS NULL OR o.status='processing' OR
 (o.places_until>now() AND EXISTS(SELECT FROM partners WHERE id=$1 AND enabled AND paid_pro_until>=o.places_until))) AND (
      o.status='processing' OR
      (o.status='pending' AND o.expires_at>now()) OR
      (o.method='invoice' AND o.status IN ('pending','expired') AND o.expires_at<=now()
       AND o.bonus <= (`+balanceSQL+`))
    )`, partner, c.ID))
		return &c.ID, err
	}
	return nil, partners.ErrInvalid
}

// The order is a durable intent. On an uncertain outcome keep the hold;
// a manager can repeat confirmation using the same Platform receipt.
func (s *Service) fulfill(ctx context.Context, p partners.Partner, id uuid.UUID) error {
	if p.CabinetType == partners.Demo {
		return partners.ErrDemo
	}
	var episode *uuid.UUID
	var price, places int
	var approved bool
	var status string
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	err := s.pool.QueryRow(dbctx, `SELECT o.episode_id,o.price,coalesce(o.places,0),o.status,coalesce(a.status='approved',false) FROM partner_orders o
 JOIN partners owner ON owner.id=o.partner_id AND NOT owner.is_demo AND owner.archived_at IS NULL
 LEFT JOIN partner_approvals a ON a.partner_id=o.partner_id AND a.episode_id=o.episode_id
 WHERE o.partner_id=$1 AND o.id=$2`, p.ID, id).Scan(&episode, &price, &places, &status, &approved)
	cancel()
	if err != nil || status == "paid" {
		return err
	}
	if status == "rejected" {
		return managerplatform.ErrPurchaseRejected
	}
	if status != "processing" {
		return partners.ErrConflict
	}
	if episode != nil {
		if err := s.ready(ctx, p.ID); err != nil {
			return err
		}
		in := scopeRequest(p, "purchase")
		in.OrderID = &id
		in.EpisodeID = episode
		in.Price = price
		in.Approved = approved
		if _, err = s.platform.PartnerCall(ctx, in, id); err != nil {
			if errors.Is(err, managerplatform.ErrPurchaseRejected) {
				// Platform serializes this refusal with successful receipts by order ID.
				// Unknown outcomes (including a generic 4xx) must keep their reservation.
				rejectCtx, stop := context.WithTimeout(ctx, s.timeout)
				defer stop()
				if dbErr := pgx.BeginFunc(rejectCtx, s.pool, func(tx pgx.Tx) error {
					if lockErr := lockPartner(rejectCtx, tx, p.ID); lockErr != nil {
						return lockErr
					}
					return changed(tx.Exec(rejectCtx, `UPDATE partner_orders SET status='rejected',rejected_at=coalesce(rejected_at,now())
        WHERE partner_id=$1 AND id=$2 AND status IN ('processing','rejected')`, p.ID, id))
				}); dbErr != nil {
					return dbErr
				}
				return managerplatform.ErrPurchaseRejected
			}
			// A generic upstream error cannot authorize another checkout.
			return managerplatform.ErrUnavailable
		}
	}
	finish, stop := context.WithTimeout(ctx, s.timeout)
	defer stop()
	return pgx.BeginFunc(finish, s.pool, func(tx pgx.Tx) error {
		if err := lockPartner(finish, tx, p.ID); err != nil {
			return err
		}
		tag, err := tx.Exec(finish, `UPDATE partner_orders SET status='paid',paid_at=now() WHERE partner_id=$1 AND id=$2 AND status='processing'`, p.ID, id)
		if err != nil || tag.RowsAffected() == 0 {
			return err
		}
		if places != 0 {
			// Publish an absolute snapshot through the existing revisioned outbox.
			if _, err = tx.Exec(finish, `UPDATE partners SET plan_revision=greatest(clock_timestamp(),plan_revision+interval '1 microsecond'),plan_synced_at=NULL WHERE id=$1`, p.ID); err != nil {
				return err
			}
		} else if episode == nil {
			if _, err = tx.Exec(finish, `UPDATE partners SET paid_pro_until=greatest(now(),paid_pro_until,trial_until)+interval '1 year' WHERE id=$1`, p.ID); err != nil {
				return err
			}
		}
		_, err = tx.Exec(finish, `INSERT INTO partner_bonuses(partner_id,order_id,amount,detail,actor)
   SELECT partner_id,id,-bonus,title,$3 FROM partner_orders WHERE partner_id=$1 AND id=$2 AND bonus>0`, p.ID, id, p.Name)
		return err
	})
}

// Claim a committed intent using a short lease. The remote call is outside
// the transaction. A concurrent manager retry uses the very same order ID.
func (s *Service) recoverOrder(ctx context.Context, directory *partners.Service, minAge time.Duration) error {
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	var owner, order uuid.UUID
	err := s.pool.QueryRow(dbctx, `WITH candidate AS (
  SELECT work.id FROM partner_orders work
  JOIN partners owner ON owner.id=work.partner_id AND NOT owner.is_demo AND owner.archived_at IS NULL
  WHERE work.status='processing' AND work.updated_at<=now()-$1::interval
  ORDER BY work.updated_at,work.id LIMIT 1 FOR UPDATE OF work SKIP LOCKED
 )
 UPDATE partner_orders o SET updated_at=now() FROM candidate c WHERE o.id=c.id
 RETURNING o.partner_id,o.id`, minAge).Scan(&owner, &order)
	cancel()
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	p, err := directory.Get(ctx, owner)
	if err != nil {
		return err
	}
	err = s.fulfill(ctx, p, order)
	if errors.Is(err, managerplatform.ErrPurchaseRejected) {
		return nil
	}
	return err
}
