package partnerbilling

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

type overviewSource struct {
	platformStub
	until  time.Time
	during func()
}

func (f *overviewSource) PartnerCall(_ context.Context, in managerplatform.PartnerRequest, _ uuid.UUID) (managerplatform.PartnerScope, error) {
	if f.during != nil {
		f.during()
	}
	if f.unavailable || in.Pro != in.InventorySnapshot || in.IncludeAdmins || in.Action != "read" || len(in.Phones) != 1 || in.Phones[0] != "+70000000001" {
		return managerplatform.PartnerScope{}, managerplatform.ErrUnavailable
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	return managerplatform.PartnerScope{
		ObservedAt: now, Accounts: []managerplatform.PartnerAccount{{ID: "100", Domain: "fixture", MarketAt: now, Inventory: []managerplatform.PartnerWidget{{Name: "Snapshot widget", Active: true}}, Admins: []managerplatform.PartnerAdmin{{Email: "not-for-export@example.invalid"}}}},
		Products:      []managerplatform.PartnerProduct{{ID: "sample", Name: "Widget", Tier: "TOP"}},
		Installations: []managerplatform.PartnerInstallation{{AccountID: "100", EpisodeID: f.episode, ProductID: "sample", InstalledAt: now, PaidUntil: f.until.Format(time.RFC3339Nano)}},
	}, nil
}

func TestManagerOverview(t *testing.T) {
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	d := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	actor := uuid.New()
	p, err := d.Save(ctx, actor, uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	stub := &overviewSource{platformStub: platformStub{episode: uuid.New()}, until: time.Now().UTC().Add(24 * time.Hour).Truncate(time.Second)}
	s := New(pool, 5*time.Second, stub)
	summary := func() Summary {
		t.Helper()
		page, err := d.List(ctx, "", "", 25)
		if err != nil {
			t.Fatal(err)
		}
		result, err := s.Overview(ctx, page)
		if err != nil || len(result.Items) != 1 {
			t.Fatalf("overview %v", err)
		}
		return result.Items[0]
	}
	if summary().Installations != nil {
		t.Fatal("not-yet-observed installs must be unknown")
	}
	if _, err := d.Trial(ctx, actor, p.ID, 14, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Promo(ctx, p.ID, "sync", "", nil, uuid.Nil); err != nil {
		t.Fatal(err)
	}
	if err := s.observeNext(ctx); err != nil {
		t.Fatal(err)
	}
	history, err := s.withInventoryHistory(ctx, p.ID, managerplatform.PartnerScope{})
	if err != nil || len(history.Accounts) != 1 || !history.Accounts[0].ArchivedInventory || !history.Accounts[0].InventoryStale ||
		len(history.Accounts[0].Inventory) != 1 || history.Accounts[0].Admins != nil {
		t.Fatalf("invalid inventory archive: %v", err)
	}
	live, err := s.withInventoryHistory(ctx, p.ID, managerplatform.PartnerScope{Accounts: []managerplatform.PartnerAccount{{ID: "100"}}})
	if err != nil || len(live.Accounts) != 1 || live.Accounts[0].ArchivedInventory {
		t.Fatal("archive shadowed current account")
	}
	otherHistory, err := s.withInventoryHistory(ctx, uuid.New(), managerplatform.PartnerScope{})
	if err != nil || len(otherHistory.Accounts) > 0 {
		t.Fatal("inventory crossed partner boundary")
	}
	var contactLeak bool
	if err := pool.QueryRow(ctx, "SELECT inventory::text LIKE '%not-for-export%' FROM partner_widget_snapshots WHERE partner_id=$1", p.ID).Scan(&contactLeak); err != nil || contactLeak {
		t.Fatal("contacts in inventory")
	}
	if _, err := pool.Exec(ctx, `INSERT INTO partner_orders(partner_id,episode_id,title,price,bonus,method,status,paid_at)
 VALUES($1,$2,'Widget',6000,1000,'invoice','paid',now()),($1,NULL,'PRO',20000,20000,'card','paid',now())`, p.ID, stub.episode); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO partner_approvals(partner_id,episode_id,title) VALUES($1,$2,'Widget')`, p.ID, stub.episode); err != nil {
		t.Fatal(err)
	}
	item := summary()
	if item.Revenue != 5000 || item.Payments != 1 || item.TopUntil == nil || item.LastAmount == nil || *item.LastAmount != 5000 || strings.Contains(string(item.Installations), "not-for-export") {
		t.Fatal("incorrect aggregate or private contact")
	}
	if n, err := s.Pending(ctx); err != nil || n["pending"] != 1 {
		t.Fatalf("pending %v %v", n, err)
	}
	decision := true
	c := Command{Actor: actor, ActorName: "Reviewer", Kind: "review", Episode: &stub.episode, Approved: &decision, Key: uuid.New()}
	if err := s.Execute(ctx, p, c); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(summary().Requests), "Reviewer") {
		t.Fatal("decision author missing")
	}
	c = Command{Actor: actor, ActorName: "Caller", Kind: "reminder", Episode: &stub.episode, Until: &stub.until, Key: uuid.New()}
	for range 2 {
		if err := s.Execute(ctx, p, c); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM partner_reminders").Scan(&count); err != nil || count != 1 {
		t.Fatalf("duplicate reminder %d %v", count, err)
	}
	var list []struct {
		By string `json:"reminded_by"`
	}
	if json.Unmarshal(summary().Installations, &list) != nil || len(list) != 1 || list[0].By != "Caller" {
		t.Fatal("reminder not visible")
	}
	next := stub.until.Add(time.Hour)
	c.Until = &next
	c.Key = uuid.New()
	if err := s.Execute(ctx, p, c); !errors.Is(err, partners.ErrConflict) {
		t.Fatalf("wrong term: %v", err)
	}
	if _, err := pool.Exec(ctx, "UPDATE partner_widget_snapshots SET retry_at=now()"); err != nil {
		t.Fatal(err)
	}
	// Once a lease expires a different worker may publish a newer snapshot.
	// A late failure from the previous worker must not clear that observation.
	newer := &overviewSource{platformStub: platformStub{episode: stub.episode}, until: next}
	other := New(pool, 5*time.Second, newer)
	stub.during = func() {
		if _, err := pool.Exec(ctx, "UPDATE partner_widget_snapshots SET retry_at=now()"); err != nil {
			t.Fatal(err)
		}
		if err := other.observeNext(ctx); err != nil {
			t.Fatal(err)
		}
	}
	stub.unavailable = true
	if err := s.observeNext(ctx); !errors.Is(err, managerplatform.ErrUnavailable) {
		t.Fatal(err)
	}
	if !strings.Contains(string(summary().Installations), next.Format(time.RFC3339)) {
		t.Fatal("late failure erased a newer snapshot")
	}
	stub.during = nil
	if _, err := pool.Exec(ctx, "UPDATE partner_widget_snapshots SET retry_at=now()"); err != nil {
		t.Fatal(err)
	}
	stub.unavailable = true
	if err := s.observeNext(ctx); !errors.Is(err, managerplatform.ErrUnavailable) {
		t.Fatalf("expected unavailable %v", err)
	}
	if summary().Installations != nil {
		t.Fatal("outage returned previous widgets")
	}
	if _, err := pool.Exec(ctx, "UPDATE partners SET enabled=enabled WHERE id=$1", p.ID); err != nil {
		t.Fatal(err)
	}
	reset, err := s.withInventoryHistory(ctx, p.ID, managerplatform.PartnerScope{})
	if err != nil || len(reset.Accounts) > 0 {
		t.Fatal("inventory crossed revision boundary")
	}
}

func TestDemoNeverEntersPlatformQueues(t *testing.T) {
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	directory := partners.NewService(pool, time.Second*5, time.Hour, time.Hour, true)
	actor := uuid.New()
	pass := uuid.NewString()
	p, err := directory.Save(ctx, actor, uuid.Nil, partners.Input{Demo: true, Name: "Practice", Enabled: true, Password: pass}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	stub := &platformStub{}
	service := New(pool, 5*time.Second, stub)
	if err := service.ready(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Promo(ctx, p.ID, "sync", "", nil, uuid.Nil); err == nil {
		t.Fatal("test number must not be synced")
	}
	if _, err := service.Scope(ctx, p); !errors.Is(err, partners.ErrDemo) {
		t.Fatalf("scope %v", err)
	}
	if _, err := service.Wallet(ctx, p.ID, true); err == nil {
		t.Fatal("live wallet for demo")
	}
	if err := service.Execute(ctx, p, Command{Actor: actor, Key: uuid.New(), Kind: "bonus", Amount: 100, Detail: "test"}); !errors.Is(err, partners.ErrDemo) {
		t.Fatalf("real credit %v", err)
	}
	if err := service.observeNext(ctx); err != nil {
		t.Fatal(err)
	}
	order := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO partner_orders(id,partner_id,episode_id,title,price,bonus,method,status) VALUES ($1,$2,$3,'guard',5000,0,'card','processing')`, order, p.ID, uuid.New()); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO partner_approvals(partner_id,episode_id,title) VALUES ($1,$2,'ignored')`, p.ID, uuid.New()); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO partner_orders(partner_id,episode_id,title,price,bonus,method,status,paid_at) VALUES ($1,$2,'ignored',5000,0,'card','paid',now())`, p.ID, uuid.New()); err != nil {
		t.Fatal(err)
	}
	if n, err := service.Pending(ctx); err != nil || n["pending"] != 0 {
		t.Fatalf("demo leaked into pending: %v", err)
	}
	result, err := service.Overview(ctx, partners.Page{Items: []partners.Partner{p}})
	if err != nil || len(result.Items) != 1 || result.Items[0].Revenue != 0 || string(result.Items[0].Requests) != "[]" {
		t.Fatalf("demo leaked into overview: %v", err)
	}
	if err := service.fulfill(ctx, p, order); !errors.Is(err, partners.ErrDemo) {
		t.Fatalf("demo order executed: %v", err)
	}
	if err := service.recoverOrder(ctx, directory, 0); err != nil {
		t.Fatalf("selected demo in recovery: %v", err)
	}
	if len(stub.synced) > 0 || stub.calls > 0 {
		t.Fatal("sent a demo plan or order")
	}
	update := partners.Input{Name: p.Name, Contact: p.Contact, Email: p.Email, INN: p.INN, Phones: p.Phones, Enabled: true, Password: uuid.NewString()}
	updated, err := directory.Save(ctx, actor, p.ID, update, uuid.NewString())
	if err != nil || updated.CabinetType != partners.Demo {
		t.Fatalf("lost demo on credential change: %v", err)
	}
	var pending bool
	if err := pool.QueryRow(ctx, "SELECT phones_pending FROM partners WHERE id=$1", p.ID).Scan(&pending); err != nil || pending {
		t.Fatalf("queued demo phone %v", err)
	}
}
