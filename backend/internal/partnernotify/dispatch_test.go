package partnernotify

import (
	"context"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

const testBase = "https://test-admin.rkrs.ru/part/"

func TestQuietHours(t *testing.T) {
	for _, tt := range []struct {
		h, m  int
		quiet bool
	}{{20, 59, false}, {21, 0, true}, {8, 59, true}, {9, 0, false}} {
		at := time.Date(2027, 12, 31, tt.h, tt.m, 0, 0, moscow).UTC()
		due, digest := schedule(at, true, false)
		if (digest != nil) != tt.quiet || tt.quiet && (!due.After(at) || due.In(moscow).Hour() != 9) {
			t.Fatal(tt)
		}
		if due, group := schedule(at, false, false); !due.Equal(at) || group != nil {
			t.Fatal("quiet off")
		}
		if _, group := schedule(at, true, true); group != nil {
			t.Fatal("final in digest")
		}
	}
}
func state(t *testing.T, w *Worker, want string, count int) {
	t.Helper()
	var n int
	if err := w.Pool.QueryRow(t.Context(), "SELECT count(*) FROM partner_notices WHERE status=$1", want).Scan(&n); err != nil || n != count {
		t.Fatalf("expected %d %s got %d: %v", count, want, n, err)
	}
}
func once(t *testing.T, d Dispatch) {
	t.Helper()
	if err := d.Once(t.Context()); err != nil {
		t.Fatal(err)
	}
}
func collect(t *testing.T, w *Worker) {
	t.Helper()
	if err := w.Collect(t.Context()); err != nil {
		t.Fatal(err)
	}
}
func TestDigest(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(9 * time.Hour)
	s.install("1", "phone", false)
	s.install("2", "referral", false)
	collect(t, w)
	var calls atomic.Int32
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, route partners.Delivery, m partners.TelegramMessage) Result {
		calls.Add(1)
		if route.Chat != 54 || !strings.Contains(m.Text, "События за ночь") || strings.Contains(m.Text, "Private") || strings.Contains(m.Text, "secret") {
			t.Errorf("unsafe digest %+v", m)
		}
		return Result{Status: "sent"}
	}}
	once(t, d)
	if calls.Load() != 0 {
		t.Fatal("night")
	}
	s.advance(12*time.Hour - time.Minute)
	once(t, d)
	if calls.Load() != 0 {
		t.Fatal("early")
	}
	s.advance(time.Minute)
	once(t, d)
	if calls.Load() != 0 {
		t.Fatal("digest released before morning scan")
	}
	collect(t, w)
	done := make(chan error, 2)
	for range 2 {
		go func() { done <- d.Once(t.Context()) }()
	}
	for range 2 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	once(t, d)
	state(t, w, "sent", 2)
	if calls.Load() != 1 {
		t.Fatal("duplicate digest")
	}
}
func TestDeliveryOutcomes(t *testing.T) {
	w, s, _ := setup(t)
	var calls int
	outcome := "limited"
	d := Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
		calls++
		return Result{Status: outcome, RetryAfter: 60}
	}}
	add := func() {
		s.advance(time.Minute)
		s.install(fmt.Sprint(calls), "phone", false)
		collect(t, w)
		once(t, d)
	}
	add()
	state(t, w, "pending", 1)
	s.advance(59 * time.Second)
	once(t, d)
	if calls != 1 {
		t.Fatal("ignored retry_after")
	}
	s.advance(time.Second)
	outcome = "temporary"
	once(t, d)
	s.advance(time.Minute)
	outcome = "sent"
	once(t, d)
	state(t, w, "sent", 1)
	outcome = "unknown"
	add()
	once(t, d)
	state(t, w, "unknown", 1)
	if calls != 4 {
		t.Fatal("blind retry")
	}
	outcome = "blocked"
	add()
	state(t, w, "failed", 1)
}
func TestCancelDuringNight(t *testing.T) {
	for index, change := range []string{
		`UPDATE partners SET notification_settings='{"referral":false}'`,
		`UPDATE partners SET paid_pro_until=now()-interval '1 minute'`,
		`UPDATE partner_telegram_destinations SET id=gen_random_uuid()`,
		`DELETE FROM partner_telegram`,
	} {
		t.Run(fmt.Sprint(index), func(t *testing.T) {
			w, s, _ := setup(t)
			s.advance(10 * time.Hour)
			s.install("1", "referral", false)
			collect(t, w)
			state(t, w, "pending", 1)
			if _, err := w.Pool.Exec(t.Context(), change); err != nil {
				t.Fatal(err)
			}
			s.advance(12 * time.Hour)
			collect(t, w)
			d := Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
				t.Fatal("cancelled message escaped")
				return Result{}
			}}
			once(t, d)
			state(t, w, "cancelled", 1)
		})
	}
}
func TestFinalUsesOwnerEvenWithPausedGroup(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(time.Minute)
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET paid_pro_until=$1`, s.now.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partner_telegram_destinations SET chat_id=-10,group_name='Test',paused=true`); err != nil {
		t.Fatal(err)
	}
	collect(t, w)
	state(t, w, "pending", 1)
	s.advance(2 * time.Hour)
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if r.Chat != 54 || r.Group || !strings.Contains(m.Text, "завершён") {
			t.Fatal("wrong final")
		}
		return Result{Status: "sent"}
	}}
	once(t, d)
	state(t, w, "sent", 1)
	collect(t, w)
	once(t, d)
	state(t, w, "sent", 1)
}

func TestRestartAndBoundedRetry(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	count := 0
	d := Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
		count++
		return Result{Status: "temporary"}
	}}
	if b, err := d.claim(t.Context()); err != nil || b.id == uuid.Nil {
		t.Fatal(err)
	}
	// Simulate a process that disappeared after handing off the request.
	if _, err := w.Pool.Exec(t.Context(), `ALTER TABLE partner_notices DISABLE TRIGGER partner_notices_updated;
 UPDATE partner_notices SET reason='handoff',updated_at=now()-interval '3 minutes';
 ALTER TABLE partner_notices ENABLE TRIGGER partner_notices_updated`); err != nil {
		t.Fatal(err)
	}
	once(t, d)
	state(t, w, "unknown", 1)
	if count != 0 {
		t.Fatal("replayed after crash")
	}
	s.advance(time.Minute)
	s.install("2", "phone", false)
	collect(t, w)
	for range 6 {
		once(t, d)
		s.advance(5 * time.Minute)
	}
	if count != 5 {
		t.Fatal(count)
	}
	state(t, w, "failed", 1)
}

func TestGroupAndQuietOff(t *testing.T) {
	w, s, _ := setup(t)
	w.Directory.SetGroupVerifier(func(context.Context, partners.GroupProof) error { return nil })
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET notification_settings=notification_settings||'{"quiet":false}';
 UPDATE partner_telegram_destinations SET chat_id=-25,group_name='Group'`); err != nil {
		t.Fatal(err)
	}
	s.advance(10 * time.Hour)
	s.install("1", "referral", false)
	collect(t, w)
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		if !r.Group || r.Chat != -25 || r.Owner != 54 || strings.Contains(m.Text, "Private") || strings.Contains(m.Text, "secret") || strings.Contains(m.Text, "События за ночь") {
			t.Fatal("bad group delivery")
		}
		return Result{Status: "sent"}
	}}
	once(t, d)
	state(t, w, "sent", 1)
}

func TestRestartBeforeHandoff(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	calls := 0
	d := Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
		calls++
		return Result{Status: "sent"}
	}}
	if _, err := d.claim(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := w.Pool.Exec(t.Context(), `ALTER TABLE partner_notices DISABLE TRIGGER partner_notices_updated;
 UPDATE partner_notices SET updated_at=now()-interval '3 minutes';
 ALTER TABLE partner_notices ENABLE TRIGGER partner_notices_updated`); err != nil {
		t.Fatal(err)
	}
	once(t, d)
	once(t, d)
	if calls != 1 {
		t.Fatal(calls)
	}
	state(t, w, "sent", 1)
}

func TestDisconnectBeforeHandoff(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	d := Dispatch{Worker: w, Base: testBase}
	b, err := d.claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	r, err := w.Directory.ResolveDelivery(ctx, b.partner, b.binding, b.destination, false)
	if err != nil {
		t.Fatal(err)
	}
	p, err := w.Directory.Get(ctx, b.partner)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = w.Pool.Exec(ctx, "DELETE FROM partner_telegram"); err != nil {
		t.Fatal(err)
	}
	if ok, err := d.handoff(ctx, b, r, p); ok || err != nil {
		t.Fatal("disconnected", err)
	}
}

func TestNightBoundaryAndLateEvidence(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(10 * time.Hour)
	s.install("1", "phone", false)
	collect(t, w)
	var texts []string
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, _ partners.Delivery, m partners.TelegramMessage) Result {
		texts = append(texts, m.Text)
		return Result{Status: "sent"}
	}}
	s.advance(11*time.Hour - time.Second)
	s.install("2", "phone", false)
	s.advance(time.Second)
	once(t, d)
	if len(texts) > 0 {
		t.Fatal("sent before finishing collection")
	}
	collect(t, w)
	once(t, d)
	if len(texts) != 1 || !strings.Contains(texts[0], "— 2") {
		t.Fatal(texts)
	}
	s.advance(time.Minute)
	s.install("3", "phone", false)
	s.scope.NoticeFacts[2].At = s.now.Add(-2 * time.Minute)
	collect(t, w)
	once(t, d)
	if len(texts) != 2 || strings.Contains(texts[1], "События за ночь") {
		t.Fatal(texts)
	}
}
func TestTwoNightsAfterPause(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(10 * time.Hour)
	s.install("1", "phone", false)
	collect(t, w)
	s.advance(24 * time.Hour)
	s.install("2", "phone", false)
	collect(t, w)
	var texts []string
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, _ partners.Delivery, m partners.TelegramMessage) Result {
		texts = append(texts, m.Text)
		return Result{Status: "sent"}
	}}
	once(t, d)
	s.advance(11 * time.Hour)
	collect(t, w)
	once(t, d)
	once(t, d)
	if len(texts) != 2 || !strings.Contains(strings.Join(texts, " "), "Сводка за ночь к") {
		t.Fatal(texts)
	}
}
