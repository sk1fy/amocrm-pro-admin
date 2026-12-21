package partnernotify

import (
	"context"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

// A hot binding is the worst case for competing workers. Exercise the actual
// DB claims, not the two-second production poll timer or external Telegram.
func TestLoadedResume(t *testing.T) {
	w, s, _ := setup(t)
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	const size = 500
	s.advance(time.Minute)
	if _, err := w.Pool.Exec(ctx, `INSERT INTO partner_bonuses(partner_id,amount,detail,actor,created_at)
 SELECT $1,1,'Fixture','Test',$2 FROM generate_series(1,$3::int)`, s.p.ID, s.now, size); err != nil {
		t.Fatal(err)
	}
	collect(t, w)
	collect(t, w)
	state(t, w, "pending", size)
	report, err := (Journal{Pool: w.Pool, Collect: true}).Read(ctx, "pending", nil)
	if err != nil || report.Pending != size || report.Deliver || len(report.Items) != 25 {
		t.Fatal("paused journal", err)
	}
	var calls atomic.Int64
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, id uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if id != s.p.ID || r.Chat != 54 || m.Text != "Бонусы начислены" {
			t.Error("wrong delivery")
		}
		calls.Add(1)
		return Result{Status: "sent"}
	}}
	start := time.Now()
	var workers sync.WaitGroup
	for range 4 {
		workers.Go(func() {
			for calls.Load() < size {
				if err := d.Once(ctx); err != nil {
					t.Error(err)
					cancel()
					return
				}
				time.Sleep(2 * time.Millisecond)
			}
		})
	}
	workers.Wait()
	elapsed := time.Since(start)
	if t.Failed() {
		return
	}
	collect(t, w)
	once(t, d)
	state(t, w, "sent", size)
	var n int
	if err := w.Pool.QueryRow(ctx, `SELECT count(DISTINCT event_key) FROM partner_notices WHERE attempts=1 AND status='sent'`).Scan(&n); err != nil || n != size || calls.Load() != size {
		t.Fatal("duplicate or lost handoff", n, calls.Load(), err)
	}
	t.Logf("%d unique handoffs, four workers, elapsed %s", n, elapsed)
}

func TestGroupLossDuringNight(t *testing.T) {
	w, s, _ := setup(t)
	w.Directory.SetGroupVerifier(func(context.Context, partners.GroupProof) error { return nil })
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partner_telegram_destinations SET chat_id=-25,group_name='Group'`); err != nil {
		t.Fatal(err)
	}
	s.advance(10 * time.Hour)
	s.install("1", "referral", false)
	s.install("2", "phone", false)
	collect(t, w)
	state(t, w, "pending", 2)
	s.advance(11 * time.Hour)
	if err := w.Directory.GroupLost(t.Context(), -25, s.now.Unix()); err != nil {
		t.Fatal(err)
	}
	collect(t, w)
	once(t, Dispatch{Worker: w, Base: testBase})
	state(t, w, "cancelled", 2)
}

func TestMixedPolicyDigest(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(10 * time.Hour)
	s.install("1", "referral", false)
	s.install("2", "phone", false)
	collect(t, w)
	s.advance(11 * time.Hour)
	collect(t, w)
	w.Policy.Topics = map[string]bool{"phone": true}
	calls := 0
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if r.Chat != 54 || !strings.Contains(m.Text, "Установка виджета") || strings.Contains(m.Text, "промокоду") || strings.Contains(m.Text, "Private") {
			t.Fatal("unexpected digest")
		}
		calls++
		return Result{Status: "sent"}
	}}
	once(t, d)
	once(t, d)
	if calls != 1 {
		t.Fatal(calls)
	}
	state(t, w, "sent", 1)
	state(t, w, "cancelled", 1)
}
