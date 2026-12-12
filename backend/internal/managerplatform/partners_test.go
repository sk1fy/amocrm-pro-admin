package managerplatform

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPartnerTransport(t *testing.T) {
	id := uuid.New()
	order := uuid.New()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input map[string]any
		if r.Method != http.MethodPost || r.Header.Get("X-Request-ID") == "" || r.Header.Get("Cookie") != "" ||
			json.NewDecoder(r.Body).Decode(&input) != nil || input["partner_id"] != id.String() {
			t.Error("invalid partner request")
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/internal/platform/v1/managers/partner/scope":
			if _, exists := input["pro"]; !exists || input["action"] != "read" {
				t.Error("missing scope fields")
			}
			_, _ = w.Write([]byte(`{"observed_at":"2026-12-01T12:00:00Z","products":[],"installations":[],"accounts":[{"id":"42","domain":"example.invalid","admins":[{"name":"A"}],"tariff":"test","users":3,"widgets":["test"]}]}`))
		case "/internal/platform/v1/managers/partner/action":
			if r.Header.Get("Idempotency-Key") != order.String() || input["order_id"] != order.String() {
				t.Error("missing receipt")
			}
			_, _ = w.Write([]byte(`{"ok":true}`))
		case "/internal/platform/v1/managers/partner/promos":
			if _, exists := input["pro_until"]; exists || input["enabled"] != false || r.Header.Get("Idempotency-Key") != order.String() || input["phones"] == nil {
				t.Error("invalid optional fields")
			}
			_, _ = w.Write([]byte(`{"promos":[],"clients":[]}`))
		default:
			t.Error("unexpected private route")
			w.WriteHeader(404)
		}
	}))
	defer server.Close()
	c := &Client{origin: server.URL, httpClient: server.Client()}
	for _, pro := range []bool{false, true} {
		scope, err := c.PartnerCall(t.Context(), PartnerRequest{PartnerID: id, Action: "read", Pro: pro}, uuid.Nil)
		if err != nil || len(scope.Accounts) != 1 {
			t.Fatalf("invalid scope: %v", err)
		}
		a := scope.Accounts[0]
		if (a.Admins != nil) != pro || (a.Widgets != nil) != pro || (a.Tariff != "") != pro || (a.Users != nil) != pro {
			t.Fatal("invalid PRO boundary")
		}
	}
	if _, err := c.PartnerCall(t.Context(), PartnerRequest{PartnerID: id, Action: "purchase", OrderID: &order}, order); err != nil {
		t.Fatal(err)
	}
	off := false
	if _, err := c.Promos(t.Context(), PromoInput{PartnerID: id, Key: order, Phones: []string{"+70000000001"}, Revision: time.Now(), Action: "toggle", Code: "TEST", Enabled: &off}); err != nil {
		t.Fatal(err)
	}
}

func TestPartnerDefinitiveRefusal(t *testing.T) {
	for _, tc := range []struct {
		code   string
		status int
		want   error
	}{
		{"purchase_rejected", 422, ErrPurchaseRejected}, {"renewal_unavailable", 422, ErrUnavailable}, {"purchase_rejected", 503, ErrUnavailable},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": tc.code}})
		}))
		c := &Client{origin: server.URL, httpClient: server.Client()}
		_, err := c.PartnerCall(t.Context(), PartnerRequest{Action: "purchase"}, uuid.New())
		server.Close()
		if err != tc.want {
			t.Errorf("%s %d: %v", tc.code, tc.status, err)
		}
	}
}
