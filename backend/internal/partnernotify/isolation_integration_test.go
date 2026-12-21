package partnernotify

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

type isolatedScopes map[uuid.UUID]*sources

func (scopes isolatedScopes) NoticeScope(_ context.Context, p partners.Partner) (mp.PartnerScope, error) {
	return scopes[p.ID].scope, nil
}

func TestTwoPartnersConcurrentResume(t *testing.T) {
	w, a, first := setup(t)
	ctx := t.Context()
	p, err := w.Directory.Save(ctx, uuid.New(), uuid.Nil, partners.Input{Name: "Second", Contact: "B", Email: "second@example.invalid", INN: "990000001172", Phones: []string{"70000000002"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	b := sample(a.now)
	b.p.ID = p.ID
	w.Reader = isolatedScopes{p.ID: &b, a.p.ID: a}
	if err = w.Directory.ConfigureTelegram(w.Bot, a.p.ID.String()+"=54,"+p.ID.String()+"=55"); err != nil {
		t.Fatal(err)
	}
	second := uuid.New()
	if _, err = w.Pool.Exec(ctx, `INSERT INTO partner_telegram(id,partner_id,bot,telegram_id,display_name,confirmed_at) VALUES ($1,$2,'fixture_bot',55,'Second',now())`, second, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = w.Pool.Exec(ctx, `INSERT INTO partner_telegram_destinations(binding_id,chat_id) VALUES ($1,55)`, second); err != nil {
		t.Fatal(err)
	}
	var dest uuid.UUID
	if err = w.Pool.QueryRow(ctx, "SELECT id FROM partner_telegram_destinations WHERE binding_id=$1", first).Scan(&dest); err != nil {
		t.Fatal(err)
	}
	if _, err = w.Directory.ResolveDelivery(ctx, p.ID, first, dest, false); err == nil {
		t.Fatal("foreign binding accepted")
	}
	collect(t, w)
	a.advance(time.Minute)
	b.advance(time.Minute)
	a.install("1", "referral", false)
	b.install("2", "phone", false)
	b.scope.Accounts[0].Domain = "second.amocrm.test"
	collect(t, w)
	collect(t, w)
	state(t, w, "pending", 2)
	var mu sync.Mutex
	calls := map[uuid.UUID]int{}
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, id uuid.UUID, r partners.Delivery, m partners.TelegramMessage) Result {
		mu.Lock()
		defer mu.Unlock()
		calls[id]++
		if id == a.p.ID && (r.Owner != 54 || r.Chat != 54 || strings.Contains(m.Text, "second.amocrm.test")) || id == p.ID && (r.Owner != 55 || r.Chat != 55 || strings.Contains(m.Text, "fixture.amocrm.test") || strings.Contains(m.Text, "secret") || strings.Contains(m.Text, "Private")) {
			t.Error("recipient isolation failed")
		}
		return Result{Status: "sent"}
	}}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			if err := d.Once(ctx); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	collect(t, w)
	once(t, d)
	state(t, w, "sent", 2)
	if len(calls) != 2 || calls[p.ID] != 1 || calls[a.p.ID] != 1 {
		t.Fatal("duplicate or missing send")
	}
}

// An interrupted or malformed reply after handoff must not replay the
// message. An HTTP response body is never a journal category.
func TestJournalAfterAmbiguousHandoff(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(time.Minute)
	s.install("42", "referral", false)
	collect(t, w)
	state(t, w, "pending", 1)
	var calls atomic.Int32
	const marker = "raw-response-example"
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		var m partners.TelegramMessage
		if r.URL.Path != "/internal/send" || json.NewDecoder(r.Body).Decode(&m) != nil || m.URL != testBase+"?section=clients" || m.Text == "" {
			t.Error("invalid handoff")
		}
		http.Error(rw, marker, http.StatusBadGateway)
	}))
	defer server.Close()
	send, err := Relay(server.URL, strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	d := Dispatch{Worker: w, Base: testBase, Send: send}
	once(t, d)
	s.advance(10 * time.Minute)
	collect(t, w)
	once(t, d)
	report, err := (Journal{Pool: w.Pool, Collect: true, Deliver: true}).Read(t.Context(), "", nil)
	if err != nil || calls.Load() != 1 || report.Unknown != 1 || len(report.Items) != 1 || report.Items[0].Attempts != 1 || report.Items[0].Reason != "unconfirmed" {
		t.Fatal(report, err)
	}
	raw, err := json.Marshal(report)
	if err != nil {
		t.Fatal(err)
	}
	for _, sensitive := range []string{marker, "fixture.amocrm.test", "Private", "secret", "reference", "event_key", "chat_id", "telegram_id", testBase} {
		if strings.Contains(string(raw), sensitive) {
			t.Fatal("unexpected journal field")
		}
	}
}
