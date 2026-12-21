package httpapi

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnernotify"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

type emptyNoticeScope struct{}

func (emptyNoticeScope) NoticeScope(context.Context, partners.Partner) (managerplatform.PartnerScope, error) {
	return managerplatform.PartnerScope{NoticeFacts: []managerplatform.NoticeFact{}, ObservedAt: time.Now().UTC().Format(time.RFC3339Nano)}, nil
}

// Run separately on disposable Postgres. Fixed-size alternating batches keep
// cold start, changing mixes of requests and outside Telegram traffic out.
func TestNoticeQueueLatency(t *testing.T) {
	if os.Getenv("NOTICE_LOAD_TEST") != "1" {
		t.Skip("opt-in load check")
	}
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	dir := partners.NewService(pool, 5*time.Second, time.Hour, time.Hour, true)
	pass := uuid.NewString()
	p, err := dir.Save(ctx, uuid.New(), uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "load@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: pass}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	_, cookie, err := dir.Login(ctx, p.Phones[0], pass, "127.0.0.1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = dir.ConfigureTelegram("fixture_bot", p.ID.String()+"=52"); err != nil {
		t.Fatal(err)
	}
	binding := uuid.New()
	if _, err = pool.Exec(ctx, `INSERT INTO partner_telegram(id,partner_id,bot,telegram_id,display_name,confirmed_at) VALUES ($1,$2,'fixture_bot',52,'Test',now())`, binding, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, "INSERT INTO partner_telegram_destinations(binding_id,chat_id) VALUES($1,52)", binding); err != nil {
		t.Fatal(err)
	}
	const origin = "https://partners.example.invalid"
	router := withPartnerHost(Dependencies{PartnerOrigin: origin, Partners: dir, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}, http.NotFoundHandler())
	w := &partnernotify.Worker{Pool: pool, Directory: dir, Reader: emptyNoticeScope{}, Bot: "fixture_bot", Now: time.Now}
	d := partnernotify.Dispatch{Worker: w, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) partnernotify.Result {
		t.Error("unexpected send")
		return partnernotify.Result{Status: "rejected"}
	}}
	if err = w.Collect(ctx); err != nil {
		t.Fatal(err)
	}
	var failed atomic.Int64
	run := func(n int) []time.Duration {
		samples := make([]time.Duration, n)
		var wg sync.WaitGroup
		for i := range 4 {
			wg.Go(func() {
				for j := i; j < n; j += 4 {
					path := "/api/v1/partners/me"
					if (j/4+i)%2 == 1 {
						path = "/api/v1/partners/telegram"
					}
					req := httptest.NewRequest(http.MethodGet, origin+path, nil)
					req.AddCookie(cookie)
					rec := httptest.NewRecorder()
					start := time.Now()
					router.ServeHTTP(rec, req)
					samples[j] = time.Since(start)
					if rec.Code != 200 {
						failed.Add(1)
					}
				}
			})
		}
		wg.Wait()
		return samples
	}
	run(200)
	var samples [2][]time.Duration
	var cycles int
	for _, mode := range []int{0, 1, 1, 0, 1, 0, 0, 1} {
		stop := make(chan struct{})
		var bg sync.WaitGroup
		if mode == 1 {
			bg.Go(func() {
				for {
					if err := w.Collect(ctx); err != nil {
						t.Error(err)
						return
					}
					if err := d.Once(ctx); err != nil {
						t.Error(err)
						return
					}
					cycles++
					select {
					case <-stop:
						return
					case <-time.After(100 * time.Millisecond):
					}
				}
			})
		}
		samples[mode] = append(samples[mode], run(1000)...)
		close(stop)
		bg.Wait()
	}
	if failed.Load() != 0 || cycles < 4 {
		t.Fatalf("errors=%d cycles=%d", failed.Load(), cycles)
	}
	for mode, v := range samples {
		slices.Sort(v)
		t.Logf("queue=%d n=%d p50=%s p95=%s p99=%s", mode, len(v), v[len(v)/2-1], v[len(v)*95/100-1], v[len(v)*99/100-1])
	}
	t.Logf("completed cycles=%d errors=%d", cycles, failed.Load())
}
