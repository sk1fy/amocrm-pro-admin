package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/rbac"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestManagerMarketRequiresSessionAndClientGrant(t *testing.T) {
	const origin = "https://managers.example.invalid"
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	const timeout = 5 * time.Second
	staff := employees.NewStore(pool, timeout)
	audits := audit.NewStore(pool, timeout)
	sessions := auth.NewManagerService(pool, timeout, time.Hour, time.Hour, true)
	staffReader := createEmployee(t, ctx, staff, "market-reader@example.invalid", "Fixture Reader", rbac.RoleViewer)
	staffDenied := createEmployee(t, ctx, staff, "market-denied@example.invalid", "Fixture No Grant", rbac.RoleViewer)
	if _, err := pool.Exec(ctx, `INSERT INTO manager_grants(employee_id,grant_code) VALUES($1,'clients.read'),($2,'catalog.read')`, staffReader.ID, staffDenied.ID); err != nil {
		t.Fatal(err)
	}
	login := func(email string) string {
		t.Helper()
		value, _, err := sessions.Login(ctx, email, testPassword, "", "")
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
	reader := login(staffReader.Email)
	noRead := login(staffDenied.Email)
	store := managermarket.NewStore(pool, timeout)
	deps := Dependencies{
		Employees: staff, Audit: audits, ManagerSessions: sessions, ManagerOrigin: origin, ManagerMarket: store,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	router := managers(deps)
	request := func(handler http.Handler, path, session string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, origin+path, nil)
		if session != "" {
			r.AddCookie(&http.Cookie{Name: auth.ManagerCookieName, Value: session})
		}
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, r)
		if out.Code != status {
			t.Fatalf("GET %s = %d, want %d: %s", path, out.Code, status, out.Body)
		}
		return out
	}
	accountID := uuid.New()
	now := time.Now().UTC().Truncate(time.Second)
	raw, err := json.Marshal(map[string]any{
		"version": 1, "id": uuid.New(), "source": "platform", "export_at": now,
		"accounts":     []any{map[string]any{"id": accountID, "amo_account_id": "9007199254740993", "name": "Fixture account", "domain": "fixture-mkt.amocrm.test"}},
		"widgets":      []any{map[string]any{"code": "fixture-portal", "name": "Fixture connector", "mark": "ours"}},
		"observations": []any{map[string]any{"account_id": accountID, "widget_code": "fixture-portal", "first_seen_at": now, "observed_at": now}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw)); err != nil {
		t.Fatal(err)
	}
	catalog := "/api/v1/managers/amo-market/widgets"
	accountList := catalog + "/fixture-portal/accounts?state=current"
	card := "/api/v1/managers/accounts/" + accountID.String() + "/amo-market-widgets"
	for _, path := range []string{catalog, accountList, card} {
		request(router, path, "", http.StatusUnauthorized)
		request(router, path, noRead, http.StatusForbidden)
		response := request(router, path, reader, http.StatusOK)
		if !bytes.Contains(response.Body.Bytes(), []byte("fixture-portal")) || bytes.Contains(response.Body.Bytes(), []byte("token")) {
			t.Fatalf("unexpected response for %s: %s", path, response.Body)
		}
	}
	filtered := request(router, card+"?exclude_ours=true", reader, http.StatusOK)
	var widgets managermarket.AccountWidgets
	if err := json.Unmarshal(filtered.Body.Bytes(), &widgets); err != nil {
		t.Fatal(err)
	}
	if !widgets.Covered || len(widgets.Items) != 0 || widgets.Total != 0 || widgets.Summary.Current != 0 {
		t.Fatalf("owned widget remained in the filtered response: %s", filtered.Body)
	}
	request(router, card+"?exclude_ours=false", reader, http.StatusBadRequest)
	response := request(router, accountList, reader, http.StatusOK)
	if !bytes.Contains(response.Body.Bytes(), []byte(`"amo_account_id":"9007199254740993"`)) {
		t.Fatalf("account ID lost precision: %s", response.Body)
	}
	request(router, catalog+"?limit=0", reader, http.StatusBadRequest)
	request(router, catalog+"?limit=1&limit=2", reader, http.StatusBadRequest)
	request(router, accountList+"&revision=999&as_of="+now.Format(time.RFC3339), reader, http.StatusConflict)
	request(router, catalog+"/no-data/accounts?state=current", reader, http.StatusNotFound)
	deps.ManagerMarket = nil
	request(managers(deps), catalog, reader, http.StatusServiceUnavailable)
}
