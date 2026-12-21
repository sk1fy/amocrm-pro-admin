package partnerbilling

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

type platformStub struct {
	overLimit   bool
	lastRead    managerplatform.PartnerRequest
	episode     uuid.UUID
	approval    bool
	firstKey    uuid.UUID
	calls       int
	unavailable bool
	reject      bool
	synced      []managerplatform.PromoInput
}

func (p *platformStub) PartnerCall(_ context.Context, in managerplatform.PartnerRequest, key uuid.UUID) (managerplatform.PartnerScope, error) {
	if p.unavailable {
		return managerplatform.PartnerScope{}, managerplatform.ErrUnavailable
	}
	price := 5000
	if in.Action == "read" {
		p.lastRead = in
		return managerplatform.PartnerScope{
			Products:      []managerplatform.PartnerProduct{{ID: "fixture", Name: "Тест"}},
			Installations: []managerplatform.PartnerInstallation{{EpisodeID: p.episode, OverLimit: p.overLimit, AccountID: "123", ProductID: "fixture", Price: &price, ApprovalRequired: p.approval}},
		}, nil
	}
	if in.Action != "purchase" || in.OrderID == nil || *in.OrderID != key || in.EpisodeID == nil || *in.EpisodeID != p.episode || in.Price != price || (p.approval && !in.Approved) || in.Phones[0] != "+70000000001" {
		return managerplatform.PartnerScope{}, errors.New("invalid scope")
	}
	p.calls++
	if p.reject {
		return managerplatform.PartnerScope{}, managerplatform.ErrPurchaseRejected
	}
	if p.calls == 1 {
		p.firstKey = key
		return managerplatform.PartnerScope{}, managerplatform.ErrUnavailable
	}
	if key != p.firstKey {
		return managerplatform.PartnerScope{}, errors.New("receipt changed")
	}
	return managerplatform.PartnerScope{}, nil
}
func (p *platformStub) Promos(_ context.Context, in managerplatform.PromoInput) (managerplatform.PromoResult, error) {
	if in.Action == "sync" || in.Action == "toggle" {
		p.synced = append(p.synced, in)
		return managerplatform.PromoResult{}, nil
	}
	return managerplatform.PromoResult{}, managerplatform.ErrUnavailable
}

func TestHoldAndConfirmedPurchase(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	svc := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	actor := uuid.New()
	partner, err := svc.Save(ctx, actor, uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	stub := &platformStub{episode: uuid.New(), approval: true}
	s := New(pool, 5*time.Second, stub)
	run := func(cmd Command, want error) {
		t.Helper()
		if err := s.Execute(ctx, partner, cmd); !errors.Is(err, want) {
			t.Fatalf("%s: got %v, want %v", cmd.Kind, err, want)
		}
	}
	wallet := func(balance int64) []struct {
		ID     uuid.UUID
		Status string
	} {
		t.Helper()
		data, err := s.Wallet(ctx, partner.ID, true)
		if err != nil || !data.Unavailable || data.Balance != balance {
			t.Fatalf("wallet: %v %+v", err, data)
		}
		var orders []struct {
			ID     uuid.UUID
			Status string
		}
		if err := json.Unmarshal(data.Orders, &orders); err != nil {
			t.Fatal(err)
		}
		return orders
	}
	grant := Command{Kind: "bonus", Key: uuid.New(), Actor: actor, ActorName: "Manager", Amount: 4000, Detail: "Подарок"}
	run(grant, nil)
	run(grant, nil)
	grant.Amount++
	run(grant, partners.ErrConflict)
	wallet(4000)
	stub.overLimit = true
	partner.Pro = true
	run(Command{Kind: "request", Actor: partner.ID, Key: uuid.New(), Episode: &stub.episode}, partners.ErrConflict)
	if !stub.lastRead.Pro || !stub.lastRead.InventorySnapshot || stub.lastRead.IncludeAdmins {
		t.Fatal("quote lost PRO or fetched contacts")
	}
	stub.overLimit = false
	partner.Pro = false
	order := Command{Kind: "order", Actor: partner.ID, Key: uuid.New(), Episode: &stub.episode, Price: 5000, Bonus: 3000, Method: "invoice"}
	run(order, partners.ErrConflict)
	run(Command{Kind: "request", Actor: partner.ID, Key: uuid.New(), Episode: &stub.episode}, nil)
	yes := true
	run(Command{Kind: "review", Actor: actor, Key: uuid.New(), Episode: &stub.episode, Approved: &yes}, nil)
	order.Price = 1
	run(order, partners.ErrConflict)
	order.Price = 5000
	run(order, nil)
	run(order, nil)
	id := wallet(4000)[0].ID
	run(Command{Kind: "cancel", Actor: partner.ID, Key: uuid.New(), ID: id}, nil)
	wallet(4000)
	order.Key = uuid.New()
	run(order, nil)
	id = wallet(4000)[0].ID
	run(Command{Kind: "payment", Action: "link", ID: id, URL: "https://pay.example.invalid/order", Actor: actor, Key: uuid.New()}, nil)
	cmd := Command{Kind: "payment", Action: "confirm", ID: id, Actor: actor, Key: uuid.New()}
	run(cmd, managerplatform.ErrUnavailable)
	if wallet(1000)[0].Status != "processing" {
		t.Fatal("lost hold")
	}
	run(Command{Kind: "cancel", Actor: partner.ID, Key: uuid.New(), ID: id}, partners.ErrConflict)
	if err := s.recoverOrder(ctx, svc, 0); err != nil {
		t.Fatal(err)
	}
	stub.unavailable = true
	run(cmd, nil)
	run(order, nil)
	stub.unavailable = false
	if stub.calls != 2 || wallet(1000)[0].Status != "paid" {
		t.Fatal("duplicate charge")
	}
	if _, active, err := s.activity(ctx, partner.ID); err != nil || !active {
		t.Fatal("payment must count for active partner")
	}
	for _, tc := range []struct {
		age   string
		bonus int
		want  bool
	}{
		{"2 months - 1 minute", 3000, true}, {"2 months 1 minute", 3000, false}, {"1 day", 5000, false}, {"1 day", 3000, true},
	} {
		if _, err := pool.Exec(ctx, `UPDATE partner_orders SET paid_at=now()-$1::interval,bonus=$2 WHERE id=$3`, tc.age, tc.bonus, id); err != nil {
			t.Fatal(err)
		}
		last, active, err := s.activity(ctx, partner.ID)
		if err != nil || active != tc.want || (last == nil) != (tc.bonus == 5000) {
			t.Fatal("wrong activity", tc, last, err)
		}
	}
	// Independent commands cannot reserve the same remaining bonus twice.
	var wg sync.WaitGroup
	outcomes := make(chan error, 2)
	for range 2 {
		wg.Go(func() {
			outcomes <- s.Execute(ctx, partner, Command{Kind: "order", Actor: partner.ID, Key: uuid.New(), Price: 20000, Method: "card", Bonus: 1000})
		})
	}
	wg.Wait()
	a, b := <-outcomes, <-outcomes
	if a != nil {
		a, b = b, a
	}
	if a != nil || !errors.Is(b, partners.ErrConflict) {
		t.Fatalf("duplicate holds: %v %v", a, b)
	}
	card := wallet(1000)[0].ID
	run(Command{Kind: "payment", Action: "link", ID: card, Actor: actor, Key: uuid.New(), URL: "https://pay.example.invalid/card"}, nil)
	wallet(0)
	if _, err := pool.Exec(ctx, `UPDATE partner_orders SET expires_at=now()-interval '1 hour' WHERE status='pending'`); err != nil {
		t.Fatal(err)
	}
	wallet(1000)
	run(Command{Kind: "payment", Action: "confirm", ID: wallet(1000)[0].ID, Actor: actor, Key: uuid.New()}, partners.ErrConflict)
	// A definitive rejection of a fully bonus-funded checkout releases the hold.
	stub.reject = true
	run(Command{Kind: "bonus", Actor: actor, ActorName: "Manager", Amount: 4000, Detail: "Campaign", Key: uuid.New()}, nil)
	order.Key = uuid.New()
	order.Bonus = 5000
	run(order, managerplatform.ErrPurchaseRejected)
	if wallet(5000)[0].Status != "rejected" {
		t.Fatal("rejected order retained reservation")
	}
	stub.unavailable = true
	run(order, managerplatform.ErrPurchaseRejected)
	if stub.calls != 3 {
		t.Fatal("replayed terminal failure reached Platform")
	}
}

func TestPartnerPlacePackages(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	defer func() {
		if _, err := pool.Exec(ctx, `DELETE FROM partner_place_offers`); err != nil {
			t.Errorf("clean up test offers: %v", err)
		}
	}()
	directory := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	actor := uuid.New()
	partner, err := directory.Save(ctx, actor, uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	stub := &platformStub{}
	s := New(pool, 5*time.Second, stub)
	run := func(cmd Command, want error) {
		t.Helper()
		if err := s.Execute(ctx, partner, cmd); !errors.Is(err, want) {
			t.Fatalf("%s %v want %v", cmd.Kind, err, want)
		}
	}
	var until time.Time
	if err := pool.QueryRow(ctx, `SELECT now()+interval '90 days'`).Scan(&until); err != nil {
		t.Fatal(err)
	}
	cmd := Command{Kind: "order", Actor: partner.ID, Key: uuid.New(), Method: "invoice", Price: 3000, Places: 3, PlacesUntil: &until}
	run(cmd, partners.ErrConflict)
	if _, err := pool.Exec(ctx, `INSERT INTO partner_place_offers VALUES(3,3000),(5,5000) ON CONFLICT(places) DO UPDATE SET price_rub=excluded.price_rub`); err != nil {
		t.Fatal(err)
	}
	run(cmd, partners.ErrConflict)
	if _, err := pool.Exec(ctx, `UPDATE partners SET paid_pro_until=$1 WHERE id=$2`, until, partner.ID); err != nil {
		t.Fatal(err)
	}
	for _, size := range []int{1, 4, 6} {
		cmd.Places = size
		run(cmd, partners.ErrInvalid)
	}
	for _, size := range []int{3, 5} {
		cmd.Key, cmd.Places, cmd.Price = uuid.New(), size, 1
		run(cmd, partners.ErrConflict)
		cmd.Price = size * 1000
		run(cmd, nil)
		run(cmd, nil)
		var id uuid.UUID
		if err := pool.QueryRow(ctx, `SELECT id FROM partner_orders WHERE status='pending'`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		run(Command{Kind: "payment", Action: "link", ID: id, Actor: actor, Key: uuid.New(), URL: "https://example.invalid/pay"}, nil)
		pay := Command{Kind: "payment", Action: "confirm", ID: id, Actor: actor, Key: uuid.New()}
		run(pay, nil)
		run(pay, nil)
		if err := s.ready(ctx, partner.ID); err != nil {
			t.Fatal(err)
		}
	}
	var grants []struct{ Places int }
	last := stub.synced[len(stub.synced)-1]
	if json.Unmarshal(last.Grants, &grants) != nil || len(grants) != 2 || grants[0].Places+grants[1].Places != 8 || !last.Until.Equal(until) {
		t.Fatalf("unexpected plan %+v", last)
	}
	// Replay a historic revision after expiry: both grants must still be sent.
	if _, err := pool.Exec(ctx, `UPDATE partners SET plan_revision=now()-interval '2 days',plan_synced_at=NULL WHERE id=$1`, partner.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE partner_orders SET places_until=now()-interval '1 day' WHERE partner_id=$1`, partner.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.ready(ctx, partner.ID); err != nil {
		t.Fatal(err)
	}
	replay := stub.synced[len(stub.synced)-1]
	if err := json.Unmarshal(replay.Grants, &grants); err != nil || len(grants) != 2 {
		t.Fatal("snapshot lost grants after expiry", err)
	}
	if _, active, err := s.activity(ctx, partner.ID); err != nil || active {
		t.Fatal("places must not count as widget payments")
	}
}

func TestExpiry(t *testing.T) {
	start := time.Date(2026, 12, 11, 19, 0, 0, 0, time.UTC)
	if expiry(start, "invoice").Sub(start) != 7*24*time.Hour || expiry(start, "card").Sub(start) != 24*time.Hour {
		t.Fatal("invalid checkout deadline")
	}
}

func TestPartnerLatePaymentAndDirectorySync(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	directory := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	actor := uuid.New()
	input := partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}
	p, err := directory.Save(ctx, actor, uuid.Nil, input, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	stub := &platformStub{}
	s := New(pool, 5*time.Second, stub)
	if _, err = s.Scope(ctx, p); err != nil || len(stub.synced) != 1 || stub.synced[0].Phones[0] != "+70000000001" {
		t.Fatalf("initial directory sync %v: %+v", err, stub.synced)
	}
	input.Name = "Renamed"
	input.Phones = []string{"70000000003"}
	p, err = directory.Save(ctx, actor, p.ID, input, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	enabled := false
	key := uuid.New()
	if _, err = s.Promo(ctx, p.ID, "toggle", "EXAMPLE", &enabled, key); err != nil {
		t.Fatal(err)
	}
	if len(stub.synced) != 3 || stub.synced[1].PartnerName != "Renamed" || stub.synced[2].PartnerName != "" || stub.synced[1].Phones[0] != "+70000000003" || !stub.synced[1].Revision.After(stub.synced[0].Revision) || stub.synced[2].Key != key {
		t.Fatal("stale directory or missing promo key")
	}
	run := func(c Command, want error) {
		t.Helper()
		c.Key = uuid.New()
		if err := s.Execute(ctx, p, c); !errors.Is(err, want) {
			t.Fatalf("%s: %v, want %v", c.Action, err, want)
		}
	}
	run(Command{Kind: "bonus", Actor: actor, Amount: 3000, ActorName: "Manager", Detail: "Award"}, nil)
	run(Command{Kind: "order", Actor: p.ID, Method: "invoice", Price: 20000, Bonus: 3000}, nil)
	var id uuid.UUID
	var expiryTime *time.Time
	if err = pool.QueryRow(ctx, `SELECT id,expires_at FROM partner_orders WHERE partner_id=$1`, p.ID).Scan(&id, &expiryTime); err != nil || expiryTime != nil {
		t.Fatalf("unexpected initial expiry %v %v", expiryTime, err)
	}
	pay := Command{Kind: "payment", Actor: actor, ID: id, Action: "confirm"}
	run(pay, partners.ErrConflict)
	publish := Command{Kind: "payment", Actor: actor, ID: id, Action: "link", URL: "https://pay.example.invalid/one"}
	run(publish, nil)
	var issued, deadline time.Time
	read := func() {
		t.Helper()
		if err := pool.QueryRow(ctx, `SELECT issued_at,expires_at FROM partner_orders WHERE id=$1`, id).Scan(&issued, &deadline); err != nil {
			t.Fatal(err)
		}
	}
	read()
	if !expiry(issued, "invoice").Equal(deadline) {
		t.Fatal("not five business days")
	}
	first := deadline
	publish.URL = "https://pay.example.invalid/two"
	run(publish, nil)
	read()
	if !deadline.Equal(first) {
		t.Fatal("link edit extended deadline")
	}
	if _, err := pool.Exec(ctx, `UPDATE partner_orders SET expires_at=now()-interval '1 hour' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	// An unrelated hold consumes the released discount. Late confirmation must not overdraw it.
	other := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO partner_orders(id,partner_id,episode_id,title,price,bonus,method)
 VALUES($1,$2,$3,'Other',5000,3000,'card')`, other, p.ID, uuid.New()); err != nil {
		t.Fatal(err)
	}
	otherLink := Command{Kind: "payment", Action: "link", ID: other, Actor: actor, URL: "https://pay.example.invalid/card"}
	run(otherLink, nil)
	run(pay, partners.ErrConflict)
	run(Command{Kind: "cancel", Actor: p.ID, ID: other}, nil)
	run(pay, nil)
	run(pay, partners.ErrConflict)
	w, err := s.Wallet(ctx, p.ID, false)
	if err != nil || w.Balance != 0 {
		t.Fatalf("incorrect late payment: %d %v", w.Balance, err)
	}
}
