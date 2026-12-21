package partnernotify

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func stamp(t time.Time) string { return t.Format(time.RFC3339Nano) }
func sample(at time.Time) sources {
	s := sources{now: at, p: partners.Partner{ID: uuid.New(), Enabled: true, Pro: true, CabinetType: partners.PaidPro, Notifications: map[string]bool{"seats": true, "billing": true, "discovery": true, "referral": true}}}
	s.scope = mp.PartnerScope{ObservedAt: stamp(at), NoticeFacts: []mp.NoticeFact{}, Products: []mp.PartnerProduct{{ID: "widget", Name: "Тест"}}}
	return s
}
func (s *sources) install(id, topic string, locked bool) {
	ep := uuid.New()
	s.scope.NoticeFacts = append(s.scope.NoticeFacts, mp.NoticeFact{Episode: ep, Connected: s.now, Account: id, Product: "widget", Topic: topic, At: s.now, Client: "Private", Phone: "secret", Version: 1})
	s.scope.Installations = append(s.scope.Installations, mp.PartnerInstallation{EpisodeID: ep, ProductID: "widget", AccountID: id, OverLimit: locked})
	users, ok := 3, true
	s.scope.Accounts = append(s.scope.Accounts, mp.PartnerAccount{ID: id, Domain: "fixture.amocrm.test", RosterState: "fresh", RosterObservedAt: stamp(s.now), Users: &users, OverLimit: locked, HasWidgetSource: &ok, MarketEpoch: "source", MarketCoverage: "fixture", MarketAt: stamp(s.now)})
}
func (s *sources) advance(d time.Duration) { s.now = s.now.Add(d); s.scope.ObservedAt = stamp(s.now) }
func find(t *testing.T, events []entry, topic string) entry {
	t.Helper()
	for _, e := range events {
		if e.Topic == topic {
			return e
		}
	}
	t.Fatalf("missing %s: %v", topic, events)
	return entry{}
}
func TestProjection(t *testing.T) {
	s := sample(time.Date(2028, 2, 29, 12, 0, 0, 0, moscow))
	s.install("1", "phone", false)
	old, init := s.project(snapshot{})
	if len(init) != 0 {
		t.Fatal("historical import")
	}
	s.advance(time.Minute)
	s.install("2", "referral", false)
	s.install("3", "phone", false)
	a := &s.scope.Accounts[0]
	*a.Users = 5
	s.scope.NoticeFacts = append(s.scope.NoticeFacts, mp.NoticeFact{Account: "1", Topic: "seats", Before: 3, After: 5, At: s.now, Version: 2})
	a.RosterObservedAt = stamp(s.now)
	a.MarketAt = stamp(s.now)
	a.Inventory = []mp.PartnerWidget{{Code: "w", Name: "Public", Active: true}}
	a.LicenseFresh = true
	a.AmoUntil = "2028-03-31"
	a.LicenseHistory = []mp.PartnerLicenseChange{{ID: "1", ObservedAt: stamp(s.now), PreviousUntil: stamp(s.now.AddDate(0, -2, 0)), LicenseUntil: "2028-03-31T10:00:00Z"}}
	s.scope.Installations[0].PaidUntil = stamp(s.now.AddDate(0, 0, 3))
	s.payments = []payment{{ID: uuid.New(), Operation: "credit", At: s.now}}
	until := s.now.AddDate(0, 0, 14)
	s.p.PaidProUntil = &until
	next, events := s.project(old)
	for _, topic := range []string{"phone", "referral", "seats", "discovery", "renewal", "subscription", "expiring", "billing", "pro_expiry"} {
		e := find(t, events, topic)
		if _, ok := s.resolve(e); !ok {
			t.Fatalf("reject %s", topic)
		}
	}
	raw, _ := json.Marshal([]any{next, events})
	for _, token := range []string{"Private", "secret", "fixture.amocrm", "Public"} {
		if strings.Contains(string(raw), token) {
			t.Fatal("PII in checkpoint")
		}
	}
	a.RosterState = "stale"
	a.InventoryStale = true
	a.LicenseFresh = false
	s.p.Pro = false
	s.scope.Installations[0].PaidUntil = stamp(s.now.AddDate(0, 0, 30))
	s.scope.Accounts[2].OverLimit = true
	extended := until.AddDate(0, 1, 0)
	s.p.PaidProUntil = &extended
	for _, e := range events {
		if _, ok := s.resolve(e); ok {
			t.Fatalf("still eligible %s", e.Topic)
		}
	}
	s.advance(time.Minute)
	s.scope.NoticeFacts[0].Topic = "removed"
	s.scope.NoticeFacts[0].At = s.now
	s.scope.Accounts = s.scope.Accounts[1:]
	s.scope.Installations = s.scope.Installations[1:]
	_, events = s.project(next)
	e := find(t, events, "removed")
	if n, ok := s.resolve(e); !ok || !n.Deleted || n.Facts.Account != "" {
		t.Fatal("closure")
	}
	s.scope.NoticeFacts = s.scope.NoticeFacts[1:]
	if _, ok := s.resolve(e); ok {
		t.Fatal("unverified closure")
	}
}
func TestPlaceLimits(t *testing.T) {
	for _, limit := range []int{3, 15, 18, 20} {
		s := sample(time.Now())
		for i := range limit {
			s.install(fmt.Sprint(i), "phone", false)
		}
		prev, _ := s.project(snapshot{})
		s.advance(time.Minute)
		s.install("new", "referral", true)
		next, events := s.project(prev)
		e := find(t, events, "limit")
		if n, ok := s.resolve(e); !ok || !n.OverLimit || n.Facts.Client != "" || len(events) != 1 {
			t.Fatal("limit")
		}
		s.advance(time.Minute)
		s.scope.Accounts[limit].OverLimit = false
		s.scope.Installations[limit].OverLimit = false
		s.scope.Accounts[0].OverLimit = true
		if _, ok := s.resolve(e); ok {
			t.Fatal("slot released")
		}
		if _, events = s.project(next); len(events) != 0 {
			t.Fatal("limit change sent retroactive notice")
		}
	}
}

type fixtureReader struct{ data *sources }

func (r fixtureReader) NoticeScope(context.Context, partners.Partner) (mp.PartnerScope, error) {
	return r.data.scope, nil
}

func setup(t *testing.T) (*Worker, *sources, uuid.UUID) {
	t.Helper()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	dir := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	p, err := dir.Save(ctx, uuid.New(), uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if err = dir.ConfigureTelegram("fixture_bot", p.ID.String()+"=54"); err != nil {
		t.Fatal(err)
	}
	b := uuid.New()
	for _, q := range []string{
		`UPDATE partners SET paid_pro_until=now()+interval '100 days',notification_settings='{"referral":true,"billing":true}' WHERE id=$1 AND $2::uuid IS NOT NULL`,
		`INSERT INTO partner_telegram(id,partner_id,bot,telegram_id,display_name,confirmed_at) VALUES($2,$1,'fixture_bot',54,'Test',now())`,
		`INSERT INTO partner_telegram_destinations(binding_id,chat_id) SELECT $2,54 WHERE $1::uuid IS NOT NULL`,
	} {
		if _, err = pool.Exec(ctx, q, p.ID, b); err != nil {
			t.Fatal(err)
		}
	}
	s := sample(day(time.Now()).Add(36 * time.Hour))
	s.p.ID = p.ID
	w := &Worker{Pool: pool, Directory: dir, Reader: fixtureReader{&s}, Bot: "fixture_bot", Now: func() time.Time { return s.now }}
	if err = w.Collect(ctx); err != nil {
		t.Fatal(err)
	}
	return w, &s, b
}

func TestDurableCollection(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	s.install("demo", "referral", false)
	done := make(chan error, 2)
	for range 2 {
		go func() { done <- w.Collect(ctx) }()
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := w.Pool.QueryRow(ctx, `SELECT count(*) FROM partner_notices WHERE status='pending' AND topic='referral' AND reference::text NOT LIKE '%Private%'`).Scan(&count); err != nil || count != 1 {
		t.Fatal(err, count)
	}
}

func TestSchedulesAndExpiration(t *testing.T) {
	for _, trial := range []bool{true, false} {
		for _, d := range []int{14, 7, 3, 2, 0} {
			s := sample(time.Date(2027, 1, 3, 12, 0, 0, 0, moscow))
			deadline := s.now.AddDate(0, 0, d)
			if trial {
				s.p.TrialUntil = &deadline
			} else {
				s.p.PaidProUntil = &deadline
			}
			_, events := s.project(snapshot{Started: s.now.Add(-time.Hour)})
			want := d != 2 && (!trial || d <= 3)
			if (len(events) == 1) != want {
				t.Fatalf("trial=%v days=%d got %d", trial, d, len(events))
			}
			if want && events[0].Final != (d == 0) {
				t.Fatal("wrong final")
			}
		}
	}
	s := sample(time.Now())
	s.install("1", "phone", false)
	s.scope.Installations[0].PaidUntil = stamp(s.now.Add(time.Minute))
	old, _ := s.project(snapshot{})
	s.advance(2 * time.Minute)
	_, events := s.project(old)
	expired := find(t, events, "removed")
	if n, ok := s.resolve(expired); !ok || n.Deleted {
		t.Fatal("expiration")
	}
	s.scope.NoticeFacts[0].Version++
	if _, ok := s.resolve(expired); ok {
		t.Fatal("changed entitlement")
	}
}

func TestBillingAndLimit(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	s.install("4", "phone", true)
	if _, err := w.Pool.Exec(ctx, `INSERT INTO partner_bonuses(partner_id,amount,detail,actor,created_at) VALUES($1,10,'Test','Fixture',$2)`, s.p.ID, s.now); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := w.Collect(ctx); err != nil {
			t.Fatal(err)
		}
	}
	var topics []string
	if err := w.Pool.QueryRow(ctx, `SELECT array_agg(topic ORDER BY topic) FROM partner_notices WHERE status='pending'`).Scan(&topics); err != nil || strings.Join(topics, ",") != "billing,limit" {
		t.Fatal(topics, err)
	}
}

func TestLateConfirmationAndSeatTransitions(t *testing.T) {
	s := sample(time.Now())
	s.install("1", "phone", false)
	start, _ := s.project(snapshot{})
	s.advance(time.Minute)
	previous, _ := s.project(start)
	s.advance(time.Minute)
	s.install("2", "phone", false)
	s.scope.NoticeFacts[1].At = previous.Observed.Add(-time.Second)
	a := &s.scope.Accounts[0]
	a.RosterObservedAt = stamp(s.now)
	s.scope.NoticeFacts = append(s.scope.NoticeFacts, mp.NoticeFact{Account: "1", Topic: "seats", Before: 3, After: 4, At: s.now.Add(-time.Second), Version: 2}, mp.NoticeFact{Account: "1", Topic: "seats", Before: 4, After: 3, At: s.now, Version: 3})
	a.Inventory = []mp.PartnerWidget{{Active: true, Code: "x"}}
	a.MarketAt = stamp(s.now)
	a.MarketEpoch = "replacement"
	next, events := s.project(previous)
	find(t, events, "phone")
	if len(events) != 3 {
		t.Fatal(events)
	}
	for _, e := range events {
		if _, ok := s.resolve(e); !ok || e.Topic == "discovery" {
			t.Fatal(e)
		}
	}
	s.advance(time.Minute)
	if _, events = s.project(next); len(events) != 2 || events[0].Topic != "seats" {
		t.Fatal(events)
	}
}
func TestPurchaseAndCancellation(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	s.install("4", "phone", true)
	if _, err := w.Pool.Exec(ctx, `INSERT INTO partner_orders(partner_id,title,price,bonus,method,status,expires_at,issued_at,paid_at)
 VALUES($1,'Fixture',100,0,'invoice','paid',$2::timestamptz+interval '1 day',$2::timestamptz-interval '1 second',$2)`, s.p.ID, s.now); err != nil {
		t.Fatal(err)
	}
	if err := w.Collect(ctx); err != nil {
		t.Fatal(err)
	}
	s.advance(time.Minute)
	s.scope.Accounts[0].OverLimit = false
	s.scope.Installations[0].OverLimit = false
	if err := w.Collect(ctx); err != nil {
		t.Fatal(err)
	}
	var statuses []string
	if err := w.Pool.QueryRow(ctx, `SELECT array_agg(topic||'/'||status ORDER BY topic,status) FROM partner_notices`).Scan(&statuses); err != nil || strings.Join(statuses, ",") != "billing/cancelled,billing/pending,limit/cancelled" {
		t.Fatal(err, statuses)
	}
}

func TestExpiredPackage(t *testing.T) {
	s := sample(time.Now())
	s.install("1", "phone", false)
	i := &s.scope.Installations[0]
	i.AccessSource = "subscription"
	i.PaidUntil = stamp(s.now.Add(time.Hour))
	prev, _ := s.project(snapshot{})
	s.advance(2 * time.Hour)
	i.AccessSource, i.PaidUntil = "", ""
	_, events := s.project(prev)
	e := find(t, events, "removed")
	if n, ok := s.resolve(e); !ok || n.Deleted {
		t.Fatal("package expiration missing")
	}
	i.PaidUntil = stamp(s.now.Add(time.Hour))
	if _, ok := s.resolve(e); ok {
		t.Fatal("replaced term")
	}
}

func TestLateFinalAndExclusions(t *testing.T) {
	now := time.Date(2027, 1, 5, 12, 0, 0, 0, moscow)
	s := sample(now)
	s.p.Pro = false
	until := now.Add(-time.Hour)
	s.confirmed = until.Add(-time.Hour)
	s.p.TrialUntil = &until
	_, events := s.project(snapshot{})
	e := find(t, events, "pro_expiry")
	if n, ok := s.resolve(e); !ok || !n.Expired || !n.Final {
		t.Fatal("missed late final")
	}
	s.advance(24 * time.Hour)
	if _, ok := s.resolve(e); ok {
		t.Fatal("late replay")
	}
	s = sample(now)
	s.install("1", "phone", false)
	first, _ := s.project(snapshot{})
	s.advance(time.Minute)
	a := &s.scope.Accounts[0]
	a.MarketAt = stamp(s.now)
	a.MarketExclusions = []string{"old"}
	a.Inventory = []mp.PartnerWidget{{Code: "old", StatusUnknown: true, Active: true}, {Code: "current", Active: true}}
	_, events = s.project(first)
	if len(events) != 1 || events[0].Code != "current" {
		t.Fatal("invalid market exclusions", events)
	}
}
