package partnernotify

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnerbilling"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type noticePlatform struct {
	source *sources
}

func (f noticePlatform) Promos(_ context.Context, in mp.PromoInput) (mp.PromoResult, error) {
	if in.PartnerID != f.source.p.ID {
		return mp.PromoResult{}, mp.ErrUnavailable
	}
	return mp.PromoResult{}, nil
}

func (f noticePlatform) PartnerCall(_ context.Context, in mp.PartnerRequest, key uuid.UUID) (mp.PartnerScope, error) {
	if !in.NoticeSnapshot || in.Action != "read" || in.IncludeAdmins || !in.Pro || in.PartnerID != f.source.p.ID || key != uuid.Nil {
		return mp.PartnerScope{}, mp.ErrUnavailable
	}
	return f.source.scope, nil
}

// Platform evidence and Telegram are simulated; the Admin DB, queue, partner
// checks, templates, handoff and receipt transitions are real.
func TestAllSourcesToReceipt(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	const topics = "referral,phone,expiring,removed,discovery,renewal,seats,subscription,billing,pro_expiry,limit"
	policy, err := Configuration("production", w.Bot, "https://part.rkrs.ru", "", s.p.ID.String(), topics)
	if err != nil {
		t.Fatal(err)
	}
	w.Policy = policy
	if _, err = w.Pool.Exec(ctx, `UPDATE partners SET phones_pending=false,plan_synced_at=now() WHERE id=$1`, s.p.ID); err != nil {
		t.Fatal(err)
	}
	w.Reader = partnerbilling.New(w.Pool, 3*time.Second, noticePlatform{source: s})
	if err = w.Directory.ConfigureRegistered(w.Bot, policy.Partners); err != nil {
		t.Fatal(err)
	}
	s.advance(time.Minute)
	s.install("1", "", false)
	collect(t, w)
	s.advance(time.Minute)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := w.Pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE partners SET paid_pro_until=$2,notification_settings='{"seats":true,"billing":true,"referral":true,"discovery":true}' WHERE id=$1`, s.p.ID, s.now.AddDate(0, 0, 14))
	exec(`INSERT INTO partner_bonuses(partner_id,amount,detail,actor,created_at) VALUES($1,10,'Test','Fixture',$2)`, s.p.ID, s.now)
	s.install("2", "referral", false)
	s.install("3", "phone", false)
	s.install("4", "phone", true)
	s.scope.NoticeFacts = append(s.scope.NoticeFacts, mp.NoticeFact{Account: "5", Product: "widget", Episode: uuid.New(), Topic: "removed", At: s.now}, mp.NoticeFact{Account: "1", Topic: "seats", Before: 3, After: 5, At: s.now, Version: 2})
	a := &s.scope.Accounts[0]
	*a.Users = 5
	a.RosterObservedAt = stamp(s.now)
	a.MarketAt = stamp(s.now)
	a.Inventory = []mp.PartnerWidget{{Code: "new", Name: "Fixture", Active: true}}
	a.LicenseFresh = true
	until := s.now.AddDate(0, 0, 14)
	a.AmoUntil = day(until).Format(time.DateOnly)
	a.LicenseHistory = []mp.PartnerLicenseChange{{ID: "fixture", ObservedAt: stamp(s.now), PreviousUntil: stamp(s.now.AddDate(0, -2, 0)), LicenseUntil: stamp(until)}}
	s.scope.Installations[0].PaidUntil = stamp(s.now.AddDate(0, 0, 3))
	collect(t, w)
	collect(t, w)
	state(t, w, "pending", 11)
	want := map[string]string{
		"Новый клиент по промокоду": "clients", "Установка виджета с вашим номером": "widgets", "Заканчивается срок виджета": "widgets", "Виджет удалён": "widgets", "Новый виджет у клиента": "widgets", "Скоро продление amoCRM": "accounts", "Изменилось число пользователей amoCRM": "accounts", "Клиенту продлили amoCRM": "accounts", "Бонусы начислены": "operations", "PRO скоро закончится": "accounts", "Подключён новый аккаунт": "accounts",
	}
	calls := 0
	d := Dispatch{Worker: w, Base: policy.Base, Send: func(_ context.Context, id uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		title, _, _ := strings.Cut(m.Text, "\n")
		section := want[title]
		delete(want, title)
		if id != s.p.ID || r.Chat != 54 || section == "" || m.URL != policy.Base+"?section="+section {
			t.Fatal("invalid handoff")
		}
		calls++
		return Result{Status: "sent"}
	}}
	for range 12 {
		once(t, d)
	}
	if calls != 11 {
		t.Fatalf("sent %d", calls)
	}
	collect(t, w)
	state(t, w, "pending", 0)
	for _, topic := range strings.Split(topics, ",") {
		var count int
		if err := w.Pool.QueryRow(ctx, `SELECT count(*) FROM partner_notices WHERE topic=$1 AND status='sent' AND attempts=1 AND chat_kind='private'`, topic).Scan(&count); err != nil || count != 1 {
			t.Fatal(topic, count, err)
		}
	}
}

func TestMissingMarketCoverage(t *testing.T) {
	s := sample(time.Now())
	s.install("1", "phone", false)
	a := &s.scope.Accounts[0]
	a.MarketCoverage = ""
	old, _ := s.project(snapshot{})
	s.advance(time.Minute)
	a.MarketAt = stamp(s.now)
	a.Inventory = []mp.PartnerWidget{{Code: "new", Active: true}}
	for _, coverage := range []string{"", "verified"} {
		a.MarketCoverage = coverage
		next, events := s.project(old)
		for _, e := range events {
			if e.Topic == "discovery" {
				t.Fatal("incomplete baseline")
			}
		}
		old = next
		s.advance(time.Minute)
		a.MarketAt = stamp(s.now)
	}
}

func TestStaleRosterRecovers(t *testing.T) {
	w, s, _ := setup(t)
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET notification_settings='{"seats":true}'`); err != nil {
		t.Fatal(err)
	}
	s.advance(time.Minute)
	s.install("1", "", false)
	s.advance(time.Minute)
	a := &s.scope.Accounts[0]
	a.RosterObservedAt = stamp(s.now)
	*a.Users = 5
	s.scope.NoticeFacts = append(s.scope.NoticeFacts, mp.NoticeFact{Account: "1", Topic: "seats", Before: 3, After: 5, At: s.now, Version: 2})
	collect(t, w)
	state(t, w, "pending", 1)
	a.RosterState = "stale"
	s.advance(time.Minute)
	collect(t, w)
	once(t, Dispatch{Worker: w, Base: testBase})
	state(t, w, "pending", 1)
	a.RosterState = "fresh"
	s.advance(time.Minute)
	collect(t, w)
	once(t, Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
		return Result{Status: "sent"}
	}})
	state(t, w, "sent", 1)
}

func TestEveningFinalSurvivesMidnight(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(10 * time.Hour)
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET paid_pro_until=$1`, s.now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partner_telegram_destinations SET chat_id=-25,group_name='Group',paused=true`); err != nil {
		t.Fatal(err)
	}
	collect(t, w)
	once(t, Dispatch{Worker: w, Base: testBase})
	state(t, w, "pending", 1)
	s.advance(11 * time.Hour)
	collect(t, w)
	once(t, Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if r.Chat != 54 || r.Group || !strings.Contains(m.Text, "завершён") {
			t.Fatal("wrong owner")
		}
		return Result{Status: "sent"}
	}})
	state(t, w, "sent", 1)
}

func TestBillingLifecycleReceipts(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	if _, err := w.Pool.Exec(ctx, `INSERT INTO partner_bonuses(partner_id,amount,detail,actor,created_at)
 VALUES($1,10,'Fixture','Test',$2),($1,-5,'Fixture','Test',$2)`, s.p.ID, s.now); err != nil {
		t.Fatal(err)
	}
	var order uuid.UUID
	if err := w.Pool.QueryRow(ctx, `INSERT INTO partner_orders(partner_id,title,price,bonus,method,status,expires_at,issued_at)
 VALUES($1,'Fixture',100,0,'invoice','pending',$2::timestamptz+interval '1 day',$2) RETURNING id`, s.p.ID, s.now).Scan(&order); err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{"Бонусы начислены": true, "Бонусы списаны": true, "Счёт выставлен": true}
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, id uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if !want[m.Text] || id != s.p.ID || r.Chat != 54 || m.URL != testBase+"?section=operations" {
			t.Fatal("unexpected billing handoff")
		}
		delete(want, m.Text)
		return Result{Status: "sent"}
	}}
	collect(t, w)
	for range 3 {
		once(t, d)
	}
	if len(want) != 0 {
		t.Fatal("incomplete invoice or bonus receipts")
	}
	s.advance(time.Minute)
	if _, err := w.Pool.Exec(ctx, `UPDATE partner_orders SET status='paid',paid_at=$1 WHERE id=$2`, s.now, order); err != nil {
		t.Fatal(err)
	}
	want["Оплата получена"] = true
	collect(t, w)
	once(t, d)
	collect(t, w)
	once(t, d)
	if len(want) != 0 {
		t.Fatal("missing payment receipt")
	}
	state(t, w, "sent", 4)
}
