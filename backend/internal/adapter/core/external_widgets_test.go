package core

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/sk1fy/amocrm-pro-admin/internal/adapter"
)

func TestExternalWidgetsDiagnostics(t *testing.T) {
	actor := adapter.Actor{Value: "employee:11111111-1111-4111-8111-111111111111"}
	const one = `{"items":[{"enabled":true,"product_code":"sona_a5x","rejected":3,"last_received_at":"2026-12-22T10:00:00Z","widget_version":"1.0.7","contact":"private"}]}`
	for _, tc := range []struct {
		name, body string
		accountID  *int64
		want       int
	}{
		{"status", one, nil, 1},
		{"not linked", `{"items":[]}`, new(int64(12345678)), 0},
		{"disabled", `{"items":[{"enabled":false,"product_code":"sona_a5x","rejected":0,"last_received_at":null,"widget_version":null}]}`, nil, 1},
		{"unknown source", strings.ReplaceAll(one, "sona_a5x", "other"), nil, -1},
		{"missing status", strings.ReplaceAll(one, `"enabled":true,`, ""), nil, -1},
		{"missing count", strings.ReplaceAll(one, `"rejected":3,`, ""), nil, -1},
		{"missing time", strings.ReplaceAll(one, `"last_received_at":"2026-12-22T10:00:00Z",`, ""), nil, -1},
		{"missing list", `{}`, nil, -1},
		{"missing aggregate", `{"items":[]}`, nil, -1},
		{"negative", strings.ReplaceAll(one, ":3,", ":-1,"), nil, -1},
		{"failure", "", nil, -1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				want := "/admin/v1/external-widgets"
				if tc.accountID != nil {
					want = "/admin/v1/accounts/12345678/external-widgets"
				}
				if r.URL.RequestURI() != want || r.Method != "GET" || r.Header.Get("X-Admin-Actor") != actor.Value || r.Header.Get("Authorization") != "Bearer test-token" {
					t.Error("unexpected diagnostics request")
				}
				if tc.body == "" {
					w.WriteHeader(503)
					return
				}
				_, _ = io.WriteString(w, tc.body)
			}))
			t.Cleanup(srv.Close)
			got, err := testClient(t, srv.URL).ExternalWidgets(t.Context(), actor, tc.accountID)
			if tc.want < 0 {
				if !errors.Is(err, adapter.ErrUnavailable) {
					t.Fatalf("expected unavailable, got %v", err)
				}
				return
			}
			out, marshalErr := json.Marshal(got)
			if err != nil || marshalErr != nil || len(got) != tc.want || got == nil || strings.Contains(string(out), "private") {
				t.Fatalf("diagnostics: %s (%v)", out, err)
			}
		})
	}
	t.Run("timeout", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-r.Context().Done() }))
		t.Cleanup(srv.Close)
		ctx, cancel := context.WithTimeout(t.Context(), 30*time.Millisecond)
		defer cancel()
		if _, err := testClient(t, srv.URL).ExternalWidgets(ctx, actor, nil); !errors.Is(err, adapter.ErrTimeout) {
			t.Fatalf("want timeout: %v", err)
		}
	})
}
