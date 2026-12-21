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
			_, _ = w.Write([]byte(`{"observed_at":"2026-12-01T12:00:00Z","products":[],"installations":[],"accounts":[{"id":"42","domain":"example.invalid","admins":[{"name":"A"}],"license_history":[{"renewal_channel":"direct","duration_months":12}],"tariff":"test","users":3,"widgets":["test"],"inventory":[{"name":"Demo","owner":"ours","active":false,"first_seen_at":"2026-01-01T12:00:00Z","removal_observed_at":"2026-02-01T12:00:00Z"}]}]}`))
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
	for _, tc := range []struct{ pro, admins bool }{{false, false}, {false, true}, {true, false}} {
		pro := tc.pro
		scope, err := c.PartnerCall(t.Context(), PartnerRequest{PartnerID: id, Action: "read", Pro: pro, IncludeAdmins: tc.admins}, uuid.Nil)
		if err != nil || len(scope.Accounts) != 1 {
			t.Fatalf("invalid scope: %v", err)
		}
		a := scope.Accounts[0]
		if len(a.LicenseHistory) != 1 || a.LicenseHistory[0].RenewalChannel != "direct" {
			t.Fatal("missing license history")
		}
		if (a.Admins != nil) != (pro || tc.admins) || (a.Widgets != nil) != pro || a.Tariff != "test" || (a.Inventory != nil) != pro || a.Users == nil || *a.Users != 3 {
			t.Fatal("invalid PRO boundary")
		}
		if pro && (len(a.Inventory) != 1 || a.Inventory[0].FirstSeenAt != "2026-01-01T12:00:00Z" || a.Inventory[0].RemovalObservedAt != "2026-02-01T12:00:00Z") {
			t.Fatal("widget dates missing from PRO inventory")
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

func TestNoticeWire(t *testing.T) {
	id := uuid.New()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req map[string]any
		if r.URL.Path != "/internal/platform/v1/managers/partner/scope" || json.NewDecoder(r.Body).Decode(&req) != nil || req["notice_snapshot"] != true || req["partner_id"] != id.String() || req["action"] != "read" || req["include_admins"] != nil {
			t.Error("invalid snapshot request")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"observed_at":"2026-12-21T10:00:00Z","accounts":[{"id":"12","market_coverage":"v1","market_epoch":"one","license_fresh":true,"roster_state":"fresh","users":5}],"installations":[],"products":[],"notice_facts":[{"account":"12","topic":"seats","version":3,"before":2,"after":5,"at":"2026-12-21T09:59:00Z"}]}`))
	}))
	defer srv.Close()
	c := &Client{origin: srv.URL, httpClient: srv.Client()}
	scope, err := c.PartnerCall(t.Context(), PartnerRequest{Action: "read", PartnerID: id, NoticeSnapshot: true, Pro: true}, uuid.Nil)
	if err != nil || len(scope.NoticeFacts) != 1 || len(scope.Accounts) != 1 {
		t.Fatal(err)
	}
	f, a := scope.NoticeFacts[0], scope.Accounts[0]
	if f.Topic != "seats" || f.Before != 2 || f.After != 5 || f.Version != 3 || f.At.IsZero() || a.MarketCoverage != "v1" || a.MarketEpoch != "one" || !a.LicenseFresh || a.Users == nil || *a.Users != 5 {
		t.Fatal("incomplete wire mapping")
	}
}
