package httpapi

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

type testSummary func(context.Context, partners.Partner, string) (string, error)

func (f testSummary) TelegramSummary(ctx context.Context, p partners.Partner, action string) (string, error) {
	return f(ctx, p, action)
}
func TestMenuChecksOwnerAfterFetch(t *testing.T) {
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	s := partners.NewService(pool, 3*time.Second, time.Hour, time.Hour, true)
	p, err := s.Save(ctx, uuid.New(), uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ConfigureTelegram("fixture_bot", p.ID.String()+"=52"); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO partner_telegram(partner_id,bot,telegram_id,display_name,confirmed_at) VALUES($1,'fixture_bot',52,'Test',now())`, p.ID); err != nil {
		t.Fatal(err)
	}
	secret := strings.Repeat("a", 32)
	billing := testSummary(func(ctx context.Context, owner partners.Partner, action string) (string, error) {
		if owner.ID != p.ID || action != "balance" {
			t.Fatal("wrong owner")
		}
		_, err := pool.Exec(ctx, "DELETE FROM partner_telegram WHERE partner_id=$1", p.ID)
		if err != nil {
			t.Fatal(err)
		}
		return "withheld", nil
	})
	h := WithTelegram(http.NotFoundHandler(), s, billing, secret)
	for _, tc := range []struct {
		key, body string
		want      int
	}{
		{"bad", `{"user":52,"action":"menu"}`, 403},
		{secret, `{"user":53,"action":"balance"}`, 403},
		{secret, `{"user":52,"action":"plan"}`, 200},
		{secret, `{"user":52,"action":"balance"}`, 403},
		{secret, `{"user":52,"action":"menu"}`, 403},
	} {
		req := httptest.NewRequest("POST", "/internal/v1/telegram/menu", strings.NewReader(tc.body))
		req.Header.Set("Authorization", "Bearer "+tc.key)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.want || strings.Contains(w.Body.String(), "withheld") || tc.want == 200 && !strings.Contains(w.Body.String(), "Базовый") {
			t.Fatal("menu authorization", w.Code)
		}
	}
}
func TestTelegramVerifierContract(t *testing.T) {
	key := strings.Repeat("a", 32)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/internal/verify-group" || r.Header.Get("Authorization") != "Bearer "+key || !strings.Contains(string(body), `"owner":42`) {
			t.Error("wrong verifier request")
		}
		w.WriteHeader(204)
	}))
	defer server.Close()
	check, err := GroupVerifier(server.URL, key)
	if err != nil {
		t.Fatal(err)
	}
	if err := check(t.Context(), partners.GroupProof{Owner: 42}); err != nil {
		t.Fatal(err)
	}
}
