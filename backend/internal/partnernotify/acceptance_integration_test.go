package partnernotify

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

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
	calls := 0
	d := Dispatch{Worker: w, Base: policy.Base, Send: func(_ context.Context, id uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if id != s.p.ID || r.Chat != 54 || !strings.HasPrefix(m.URL, policy.Base+"?section=") || m.Text == "" {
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
