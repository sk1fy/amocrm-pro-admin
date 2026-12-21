package partnernotify

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

func TestPrivateRelay(t *testing.T) {
	key := strings.Repeat("x", 32)
	if _, err := Relay("https://example.invalid", key); err == nil {
		t.Fatal("non-local relay")
	}
	partner := uuid.New()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Partner, Text, URL, Button string
			Owner, Chat                int64
		}
		if r.URL.Path != "/internal/send" || r.Header.Get("Authorization") != "Bearer "+key || json.NewDecoder(r.Body).Decode(&in) != nil || in.Partner != partner.String() || in.Chat != -42 || in.Owner != 12 || in.Text != "Notice" || in.URL != testBase+"?section=clients" {
			t.Error("bad delivery request")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"Status":"limited","RetryAfter":76}`))
	}))
	defer server.Close()
	send, err := Relay(server.URL, key)
	if err != nil {
		t.Fatal(err)
	}
	if got := send(t.Context(), partner, partners.Delivery{Owner: 12, Chat: -42, Group: true}, partners.TelegramMessage{Text: "Notice", Button: "Открыть в кабинете", URL: testBase + "?section=clients"}); got.Status != "limited" || got.RetryAfter != 76 {
		t.Fatal(got)
	}
}

func TestUnavailableBeforeWrite(t *testing.T) {
	server := httptest.NewServer(http.NotFoundHandler())
	server.Close()
	send, err := Relay(server.URL, strings.Repeat("x", 32))
	if err != nil {
		t.Fatal(err)
	}
	if result := send(t.Context(), uuid.New(), partners.Delivery{}, partners.TelegramMessage{}); result.Status != "temporary" {
		t.Fatal(result)
	}
}
