package httpapi

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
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

func TestManagerMarketPreferencesAreVersionedAndIndependentOfDelivery(t *testing.T) {
	const origin = "https://managers.example.invalid"
	const catalog = "/api/v1/managers/amo-market/widgets"
	const timeout = 5 * time.Second
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	clearMarket := func() {
		t.Helper()
		if _, err := pool.Exec(ctx, `TRUNCATE manager_market_preferences,manager_market_owned_codes,
			manager_market_preference_receipts,manager_market_accounts,manager_market_widgets,
			manager_market_observations,manager_market_imports RESTART IDENTITY;
			UPDATE manager_market_preferences_state SET enabled=false,revision=0;
			UPDATE manager_market_delivery SET position=0`); err != nil {
			t.Fatal(err)
		}
	}
	clearMarket()
	defer clearMarket()
	staff := employees.NewStore(pool, timeout)
	audits := audit.NewStore(pool, timeout)
	sessions := auth.NewManagerService(pool, timeout, time.Hour, time.Hour, true)
	writer := createEmployee(t, ctx, staff, "market-writer@example.invalid", "Fixture Writer", rbac.RoleViewer)
	viewer := createEmployee(t, ctx, staff, "market-reader@example.invalid", "Fixture Reader", rbac.RoleViewer)
	if _, err := pool.Exec(ctx, `INSERT INTO manager_grants(employee_id,grant_code)
		VALUES($1,'clients.read'),($1,'catalog.manage'),($2,'clients.read')`, writer.ID, viewer.ID); err != nil {
		t.Fatal(err)
	}
	login := func(email string) string {
		t.Helper()
		token, _, err := sessions.Login(ctx, email, testPassword, "", "")
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	token, reader := login(writer.Email), login(viewer.Email)
	store := managermarket.NewStore(pool, timeout)
	router := managers(Dependencies{
		Employees: staff, Audit: audits, ManagerSessions: sessions, ManagerOrigin: origin,
		ManagerMarket: store, Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
	request := func(method, path, cookie, key, body string, version, want int) []byte {
		t.Helper()
		r := httptest.NewRequest(method, origin+path, strings.NewReader(body))
		if cookie != "" {
			r.AddCookie(&http.Cookie{Name: auth.ManagerCookieName, Value: cookie})
		}
		if method == http.MethodPut {
			r.Header.Set("Origin", origin)
			r.Header.Set("X-Requested-With", "admin-ui")
			r.Header.Set("Idempotency-Key", key)
			r.Header.Set("If-Match", strconv.Quote(strconv.Itoa(version)))
		}
		out := httptest.NewRecorder()
		router.ServeHTTP(out, r)
		if out.Code != want {
			t.Fatalf("%s %s = %d, want %d: %s", method, path, out.Code, want, out.Body)
		}
		return out.Body.Bytes()
	}

	account := uuid.New()
	now := time.Now().UTC().Truncate(time.Second).Add(-time.Minute)
	owned, legacy, unknown := "fixture-own", "fixture-legacy", "fixture-new"
	widgets := []any{
		map[string]any{"code": owned, "name": "Owned", "mark": "unknown"},
		map[string]any{"code": legacy, "name": "Legacy", "mark": "partner"},
		map[string]any{"code": unknown, "name": "New", "mark": "ours"},
	}
	var facts []any
	for _, code := range []string{owned, legacy, unknown} {
		facts = append(facts, map[string]any{"account_id": account, "widget_code": code, "first_seen_at": now, "observed_at": now})
	}
	raw, err := json.Marshal(map[string]any{
		"version": 1, "id": uuid.New(), "source": "platform", "export_at": now,
		"accounts": []any{map[string]any{"id": account, "amo_account_id": "101", "name": "Account", "domain": "fixture-mkt.amocrm.test"}},
		"widgets":  widgets, "observations": facts,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw)); err != nil {
		t.Fatal(err)
	}
	readCatalog := func() managermarket.CatalogWidgets {
		t.Helper()
		var result managermarket.CatalogWidgets
		body := request(http.MethodGet, catalog+"?limit=1", reader, "", "", 0, http.StatusOK)
		if err := json.Unmarshal(body, &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	initial := readCatalog()
	if initial.EditingEnabled || initial.NextCursor == nil || initial.MarkCounts.Ours != 1 {
		t.Fatalf("initial read-only catalog: %+v", initial)
	}
	set := func(code, cookie, key, body string, version, want int) []byte {
		t.Helper()
		return request(http.MethodPut, catalog+"/"+code+"/preferences", cookie, key, body, version, want)
	}
	set(unknown, token, uuid.NewString(), `{"mark":"partner"}`, 1, http.StatusForbidden)
	set(unknown, reader, uuid.NewString(), `{"mark":"partner"}`, 1, http.StatusForbidden)
	apply := func(manifest string) (managermarket.CatalogPolicyResult, error) {
		return store.ApplyCatalogPolicy(ctx, strings.NewReader(manifest), audits, audit.Event{EmployeeID: &writer.ID, ActorEmail: writer.Email})
	}
	if _, err := apply(`{"version":1,"approval":"fixture-review","owned_codes":["not-observed"],"verified_legacy_partner_codes":[]}`); err != managermarket.ErrNotFound {
		t.Fatalf("accepted an unobserved code: %v", err)
	}
	if result, err := apply(`{"version":1,"approval":"fixture-review","owned_codes":["fixture-own"],"verified_legacy_partner_codes":["fixture-legacy"]}`); err != nil || !result.Changed || result.LegacyPartners != 1 {
		t.Fatalf("reviewed manifest: %+v %v", result, err)
	}
	updated := readCatalog()
	if !updated.EditingEnabled || updated.Revision <= initial.Revision ||
		updated.MarkCounts != (managermarket.MarkCounts{Unknown: 1, Partner: 1, Ours: 1}) {
		t.Fatalf("catalog after confirmation: %+v", updated)
	}
	request(http.MethodGet, catalog+"?limit=1&cursor="+url.QueryEscape(*initial.NextCursor), reader, "", "", 0, http.StatusConflict)
	set(owned, token, uuid.NewString(), `{"mark":"unknown"}`, 2, http.StatusBadRequest)
	set("not-observed", token, uuid.NewString(), `{"mark":"partner"}`, 1, http.StatusNotFound)
	set(unknown, token, uuid.NewString(), `{"in_portrait":true}`, 1, http.StatusBadRequest)
	set(unknown, token, uuid.NewString(), `{"mark":"partner","in_portrait":true}`, 1, http.StatusBadRequest)
	set(unknown, token, uuid.NewString(), `{"mark":"partner"}`, 1, http.StatusOK)
	key := uuid.NewString()
	first := set(unknown, token, key, `{"in_portrait":true}`, 2, http.StatusOK)
	replayed := set(unknown, token, key, `{"in_portrait":true}`, 2, http.StatusOK)
	if !bytes.Equal(first, replayed) {
		t.Fatalf("different receipt on repeat")
	}
	set(unknown, token, key, `{"in_portrait":false}`, 2, http.StatusConflict)
	conflict := set(unknown, token, uuid.NewString(), `{"in_portrait":false}`, 2, http.StatusConflict)
	var envelope struct {
		Error struct {
			Details struct {
				Code    string                    `json:"code"`
				Version int64                     `json:"current_version"`
				Current managermarket.Preferences `json:"current"`
			} `json:"details"`
		} `json:"error"`
	}
	if err := json.Unmarshal(conflict, &envelope); err != nil {
		t.Fatal(err)
	}
	state := envelope.Error.Details
	if state.Code != "version_conflict" || state.Version != 3 ||
		state.Current != (managermarket.Preferences{Mark: "partner", InPortrait: true, Version: 3}) {
		t.Fatalf("preference conflict lacks the saved state: %+v", state)
	}
	var writes int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM admin_audit_log WHERE action='amo_market.preference.set'").Scan(&writes); err != nil || writes != 2 {
		t.Fatalf("writes audit count = %d: %v", writes, err)
	}

	card := "/api/v1/managers/accounts/" + account.String() + "/amo-market-widgets"
	check := func(path string, count, removed int) managermarket.AccountWidgets {
		t.Helper()
		var result managermarket.AccountWidgets
		body := request(http.MethodGet, path, reader, "", "", 0, http.StatusOK)
		if err := json.Unmarshal(body, &result); err != nil {
			t.Fatal(err)
		}
		if result.Summary.Current != count || result.Summary.Removed != removed || result.Summary.Status != "fresh" {
			t.Fatalf("account summary: %+v", result.Summary)
		}
		return result
	}
	tracking := check(card+"?in_portrait=true", 1, 0)
	if len(tracking.Items) != 1 || tracking.Items[0].Widget.Code != unknown {
		t.Fatalf("tracked widgets %+v", tracking.Items)
	}
	firstPage := check(card+"?limit=1", 3, 0)
	if len(firstPage.Items) != 1 || firstPage.NextCursor == nil {
		t.Fatalf("unexpected first page %+v", firstPage)
	}
	observe := func(position string, active bool, after time.Time) error {
		t.Helper()
		delivery, err := json.Marshal(map[string]any{
			"id": uuid.New(), "position": position, "account_id": account, "amo_account_id": "101",
			"name": "Account", "domain": "fixture-mkt.amocrm.test", "observed_at": after,
			"source_epoch": strings.Repeat("a", 64), "coverage": "fixture:" + strings.Repeat("a", 64),
			"facts": []any{map[string]any{
				"code": unknown, "name": "New", "mark": "unknown", "first_seen_at": now,
				"observed_at": after, "active": active,
			}},
		})
		if err != nil {
			return err
		}
		return store.ApplyDelivery(ctx, delivery)
	}
	if err := observe("1", true, now.Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	stillTracked := check(card+"?in_portrait=true", 1, 0)
	if stillTracked.Items[0].Widget.Mark != "partner" || stillTracked.Revision <= tracking.Revision {
		t.Fatalf("delivery changed the chosen label or missed revision: %+v", stillTracked)
	}
	if err := observe("2", false, now.Add(2*time.Second)); err != nil {
		t.Fatal(err)
	}
	removed := check(card+"?presence=removed", 2, 1)
	if len(removed.Items) != 1 || removed.Items[0].Widget.Code != unknown {
		t.Fatalf("removed widget not visible: %+v", removed)
	}
	if snapshot := check(card+"?in_portrait=true", 0, 1); len(snapshot.Items) != 0 {
		t.Fatalf("removed widget leaked into portrait: %+v", snapshot)
	}
	set(unknown, token, uuid.NewString(), `{"mark":"unknown"}`, 3, http.StatusOK)
	set(unknown, token, uuid.NewString(), `{"mark":"partner"}`, 4, http.StatusOK)
	if snapshot := check(card+"?in_portrait=true", 0, 0); len(snapshot.Items) != 0 {
		t.Fatalf("portrait preference reactivated: %+v", snapshot)
	}
	if err := sessions.RevokeAll(ctx, writer.ID, "fixture revoked"); err != nil {
		t.Fatal(err)
	}
	set(unknown, token, uuid.NewString(), `{"mark":"unknown"}`, 5, http.StatusUnauthorized)
}
