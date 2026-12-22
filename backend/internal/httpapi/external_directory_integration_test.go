package httpapi

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/adapter/core"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/catalog"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
	"github.com/sk1fy/amocrm-pro-admin/internal/rbac"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestExternalWidgetDirectoryAndReview(t *testing.T) {
	const adminOrigin = "https://admin.example.invalid"
	const origin = "https://managers.example.invalid"
	const browser = "/api/v1/managers"
	const owner = "/internal/platform/v1/managers"
	const timeout = 8 * time.Second
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	staff := employees.NewStore(pool, timeout)
	audits := audit.NewStore(pool, timeout)
	managers := auth.NewManagerService(pool, timeout, time.Hour, time.Hour, true)
	technical := auth.NewService(pool, timeout, time.Hour, time.Hour, true)
	manager := createEmployee(t, ctx, staff, "ops@example.invalid", "Fixture Manager", rbac.RoleViewer)
	reader := createEmployee(t, ctx, staff, "reader@example.invalid", "Fixture Reader", rbac.RoleViewer)
	noRead := createEmployee(t, ctx, staff, "writer@example.invalid", "Fixture Write Only", rbac.RoleViewer)
	if err := employees.NewAccess(staff, technical, audits).BootstrapManager(ctx, manager.Email, audit.Event{}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO manager_grants(employee_id,grant_code) VALUES($1,'clients.read'),($1,'catalog.read'),($2,'clients.write'),($2,'stats.read')`, reader.ID, noRead.ID); err != nil {
		t.Fatal(err)
	}
	login := func(service *auth.Service, address string) string {
		t.Helper()
		token, _, err := service.Login(ctx, address, testPassword, "", "")
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	token, read, write := login(managers, manager.Email), login(managers, reader.Email), login(managers, noRead.Email)
	tech := login(technical, manager.Email)
	product, installation, account, external := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	installationPath := "/external-installations/" + installation.String()
	reviewPath := installationPath + "/review"
	accountsPath := "/external-accounts/" + external.String()
	metricPath := "/products/" + product.String() + "/external-metrics"
	linkedPath := "/accounts/" + account.String() + "/external-installations"
	type object = map[string]any
	now := time.Now().UTC().Truncate(time.Second)
	row := func() object {
		return object{
			"id": installation, "external_account_id": external, "account_id": nil, "amo_account_id": "12345678",
			"source": "widget_browser", "product_code": "sona_a5x", "product_id": product, "product_line": "FREE", "product_name": "Сона · A5X",
			"account_domain": "fixture-1.amocrm.test", "account_name": nil, "timezone": nil, "trust": "unverified", "link_state": "unlinked",
			"status": "installed_reported", "mode": "new", "started_at": now, "started_observed_at": now, "first_installed_observed_at": now,
			"installed_observed_at": now, "last_installed_at": now, "last_received_at": now, "widget_version": "1.0.7",
			"contact": object{"name": "Анна Примерова", "phone": "+70000000000"},
			"review":  object{"reviewed": false}, "version": 2, "usage_days": 1, "users_active": nil, "tariff_name": nil, "trial_end": nil,
		}
	}
	history := []object{{"kind": "reviewed", "actor_id": manager.ID, "component": nil, "observed_at": nil, "received_at": now}}
	unknown := object{"state": "unknown", "observed_at": nil, "received_at": nil, "complete": nil, "error_code": nil, "partial_at": nil}
	var mu sync.Mutex
	var command uuid.UUID
	attempts := 0
	key := uuid.NewString()
	_, cfg := startManagerPlatformPeer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		var actor wire.ManagerContext
		raw, err := base64.RawURLEncoding.DecodeString(r.Header.Get("X-Platform-Actor"))
		if err != nil || json.Unmarshal(raw, &actor) != nil || actor.Actor.SubjectId == uuid.Nil {
			t.Error("invalid delegated identity")
			w.WriteHeader(403)
			return
		}
		if r.Header.Get("Cookie") != "" || r.Header.Get("Authorization") != "" {
			t.Error("browser credentials at peer")
		}
		path := strings.TrimPrefix(r.URL.Path, owner)
		item := row()
		page := object{"items": []object{item}, "next_cursor": nil, "query_hash": strings.Repeat("c", 64), "snapshot_at": now, "external_available": true, "external_count": 1, "attempt_count": 0}
		switch path {
		case "/widget-directory/installations":
			if r.Header.Get("X-Platform-Widget-Lifecycle") != "1" {
				t.Error("missing widget lifecycle header")
			}
			page["summary"] = object{"total": 1, "reviewed": 0, "unreviewed": 1}
			page["queue_counts"] = page["summary"]
			switch r.URL.Query().Get("q") {
			case "core", "mixed":
				core := object{
					"id": uuid.New(), "account_id": account, "amo_account_id": "12345678", "product_id": product, "product_code": "rkrs_client_avatar", "product_name": "Аватар",
					"core_installation_id": uuid.New(), "generation": 1, "kind": "install", "installed_at": now, "removed_at": nil, "last_lifecycle_event": "installed",
					"lifecycle": "current", "authorization": "authorized", "activation_status": "pending", "crm_workflow": "unsupported",
					"review": object{"reviewed": true, "reviewed_by": manager.ID, "reviewed_at": now}, "version": 3,
					"access": object{"account_id": account, "product_id": product, "active": false, "valid_until": nil, "source": "none", "reason_codes": []string{}, "own_until": nil, "entitlement_version": 1, "computed_at": now},
				}
				items := []object{{"source": "core", "core": core}}
				mixed := r.URL.Query().Get("q") == "mixed"
				if mixed {
					items = append(items, item)
				}
				page["external_available"], page["external_count"] = mixed, len(items)-1
				page["items"] = items
				page["summary"] = object{"total": len(items), "reviewed": 1, "unreviewed": len(items) - 1}
				page["queue_counts"] = page["summary"]
			case "bad":
				item["access_token"] = "private"
			case "mismatch":
				item["account_id"] = account
			case "unavailable":
				w.WriteHeader(503)
				return
			case "revoke":
				if _, err := pool.Exec(r.Context(), `DELETE FROM manager_grants WHERE employee_id=$1 AND grant_code='clients.read'`, reader.ID); err != nil {
					t.Error(err)
				}
			}
			httpx.WriteJSON(w, 200, page)
		case "/widget-directory/accounts", "/widget-directory/accounts/search":
			page["summary"] = object{"total": 1}
			if r.URL.Query().Get("q") == "matched" {
				item["link_state"] = "matched"
				core := object{"account_id": account, "amo_account_id": "12345678", "current_domain": "fixture-1.amocrm.test",
					"domain_aliases": nil, "display_name": "Fixture account", "classification": nil, "active_products_count": 1,
					"version": 2, "license": object{"state": "unsupported", "source": "amo"}, "active_users": object{"state": "unknown", "source": "amo"}}
				page["items"] = []object{{"source": "core", "core": core, "external": item}}
			}
			httpx.WriteJSON(w, 200, page)
		case accountsPath, installationPath:
			httpx.WriteJSON(w, 200, object{"installation": item, "components": object{"account": unknown, "users": unknown, "license": unknown, "widgets": unknown},
				"license": object{}, "users_active": nil, "users_total": nil, "widgets_active": nil, "attempts": []object{}, "history": history})
		case accountsPath + "/users":
			httpx.WriteJSON(w, 200, object{"items": []object{{"id": "10001", "name": "Анна Примерова"}}, "total": 1})
		case accountsPath + "/widgets":
			httpx.WriteJSON(w, 200, object{"items": []object{{"code": "demo_public_notes", "is_active_in_account": true}}, "total": 1})
		case accountsPath + "/history":
			httpx.WriteJSON(w, 200, object{"items": history, "total": 1})
		case linkedPath:
			item["link_state"], item["account_id"] = "verified", account
			httpx.WriteJSON(w, 200, object{"items": []object{item}})
		case metricPath:
			httpx.WriteJSON(w, 200, object{"started": 1, "new_installations": 1, "activated_reported": 1, "with_contact": 1, "reviewed": 0,
				"observed_30d": 1, "active_usage": 0, "usage_days_required": 2, "usage_window_days": 14,
				"months": []object{{"month": "2026-12", "new_installations": 1, "existing": 0}}})
		case reviewPath:
			if actor.CommandId == nil || r.Header.Get("If-Match") != `"2"` || r.Header.Get("Idempotency-Key") != key {
				t.Error("missing intent")
				w.WriteHeader(400)
				return
			}
			attempts++
			if attempts == 1 {
				command = *actor.CommandId
				panic(http.ErrAbortHandler)
			}
			if command != *actor.CommandId {
				t.Error("repeated command changed ID")
			}
			item["review"], item["version"] = object{"reviewed": true, "reviewed_by": manager.ID, "reviewed_at": now}, 3
			w.Header().Set("ETag", `"3"`)
			httpx.WriteJSON(w, 200, item)
		case "/commands/" + command.String():
			httpx.WriteJSON(w, 200, object{"kind": "external_installation.review", "id": command, "state": "completed"})
		default:
			t.Errorf("unexpected path %q", path)
			w.WriteHeader(404)
		}
	}))
	client, err := managerplatform.NewClient(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	apiService := managerplatform.NewService(pool, timeout, audits, managers, client, logger)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Admin-Actor") != "employee:"+manager.ID.String() {
			t.Error("missing admin actor")
		}
		httpx.WriteJSON(w, 200, object{"items": []object{{"product_code": "sona_a5x", "enabled": true, "rejected": 2, "widget_version": nil, "last_received_at": now, "phone": "private"}}})
	}))
	t.Cleanup(srv.Close)
	adapter, err := core.New(core.Options{BaseURL: srv.URL, Token: "test-only"})
	if err != nil {
		t.Fatal(err)
	}
	deps := Dependencies{Employees: staff, Sessions: technical, ManagerSessions: managers, ManagerPlatform: apiService,
		Audit: audits, Limiter: auth.NewLimiter(40), Logger: logger, PublicOrigin: adminOrigin, ManagerOrigin: origin, Registry: catalog.FromBackends(adapter)}
	router := New(deps)
	do := func(method, path, cookie, body, version string, want int) *httptest.ResponseRecorder {
		t.Helper()
		host, name := origin+browser, auth.ManagerCookieName
		if strings.HasPrefix(path, "/api/v1/") {
			host, name = adminOrigin, auth.CookieName
		}
		req := httptest.NewRequest(method, host+path, strings.NewReader(body))
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: name, Value: cookie})
		}
		req.Header.Set("X-Platform-Actor", "forged")
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Origin", origin)
			req.Header.Set("X-Requested-With", "admin-ui")
		}
		if version != "" {
			req.Header.Set("If-Match", version)
			req.Header.Set("Idempotency-Key", key)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s: got %d, want %d, %s", method, path, rec.Code, want, rec.Body.String())
		}
		assertNoSecretJSONKeys(t, rec.Body.Bytes())
		if strings.Contains(rec.Body.String(), "private") {
			t.Fatal("response disclosed forbidden field")
		}
		return rec
	}
	const list = "/widget-directory/installations"
	const body = `{"reviewed":true}`
	do("GET", list, read, "", "", 404)
	do("GET", "/api/v1/external-widgets", tech, "", "", 404)
	deps.ExternalWidgets = true
	router = New(deps)
	for _, profile := range []*httptest.ResponseRecorder{do("GET", "/me", token, "", "", 200), do("GET", "/api/v1/me", tech, "", "", 200)} {
		if !strings.Contains(profile.Body.String(), `"external_widgets":true`) {
			t.Fatal("missing opt-in")
		}
	}
	do("GET", "/api/v1/external-widgets", "", "", "", 401)
	do("GET", "/api/v1/external-widgets", tech, "", "", 200)
	do("GET", "/api/v1/accounts/12345678/external-widgets", tech, "", "", 200)
	do("GET", "/api/v1/accounts/0/external-widgets", tech, "", "", 400)
	do("GET", list, "", "", "", 401)
	do("GET", list, write, "", "", 403)
	do("GET", list+"?state=removed&state=current", read, "", "", 400)
	do("GET", list+"?q=bad", read, "", "", 503)
	do("GET", list+"?q=mismatch", read, "", "", 503)
	do("GET", list+"?q=unavailable", read, "", "", 503)
	mixed := do("GET", list+"?q=mixed", read, "", "", 200).Body.String()
	if !strings.Contains(mixed, `"source":"core"`) || !strings.Contains(mixed, `"reviewed_by_name":"Fixture Manager"`) || !strings.Contains(mixed, `"source":"widget_browser"`) {
		t.Fatal("missing mixed queue rows")
	}
	fallback := do("GET", list+"?q=core", read, "", "", 200).Body.String()
	if !strings.Contains(fallback, `"external_available":false`) || !strings.Contains(fallback, `"source":"core"`) {
		t.Fatal("missing fallback")
	}
	matched := do("GET", "/widget-directory/accounts?q=matched", read, "", "", 200).Body.String()
	if !strings.Contains(matched, `"external":{"`) || !strings.Contains(matched, `"link_state":"matched"`) || !strings.Contains(matched, `"account_id":null`) {
		t.Fatal("missing profile comparison")
	}
	do("GET", accountsPath+"/users?filter=unknown", read, "", "", 400)
	do("GET", accountsPath+"/users?filter=active", read, "", "", 503)
	for _, p := range []string{list + "?line=FREE&review=unreviewed&state=current", "/widget-directory/accounts?tariff=FREE",
		installationPath, accountsPath, accountsPath + "/users?filter=all", accountsPath + "/widgets?exclude_ours=true", accountsPath + "/history", linkedPath} {
		rec := do("GET", p, read, "", "", 200)
		if strings.HasPrefix(p, "/widget-directory/") && (!strings.Contains(rec.Body.String(), `"sources":[`) || !strings.Contains(rec.Body.String(), `"source":"widget_browser"`)) {
			t.Fatal("missing source")
		}
		if strings.HasSuffix(p, "/history") && !strings.Contains(rec.Body.String(), `"actor_name":"Fixture Manager"`) {
			t.Fatal("missing actor name")
		}
	}
	const search = `{"portrait_filter":{"and":[{"condition":{"field_id":"fddde812-2f81-5bc6-befe-75368d192ec7","op":"between","value":{"from":"2026-10-01"}}}]}}`
	do("POST", "/widget-directory/accounts/search", read, search, "", 200)
	do("GET", metricPath, read, "", "", 403)
	do("GET", metricPath, write, "", "", 403)
	do("GET", metricPath, token, "", "", 200)
	do("PUT", reviewPath, read, body, `"2"`, 403)
	do("PUT", reviewPath, write, body, `"2"`, 403)
	do("PUT", reviewPath, token, "", `"2"`, 403)
	do("PUT", reviewPath, token, body, `W/"2"`, 400)
	do("PUT", reviewPath, token, `{"reviewed":true,"reviewed":false}`, `"2"`, 400)
	pending := do("PUT", reviewPath, token, body, `"2"`, 202)
	location := strings.TrimPrefix(pending.Header().Get("Location"), browser)
	if !strings.HasPrefix(location, "/operations/") {
		t.Fatal("unknown outcome must have a poll route")
	}
	do("GET", location, read, "", "", 404)
	receipt := do("GET", location, token, "", "", 200)
	if !strings.Contains(receipt.Body.String(), `"state":"completed"`) {
		t.Fatal("missing receipt")
	}
	replay := do("PUT", reviewPath, token, body, `"2"`, 200)
	if replay.Header().Get("ETag") != `"3"` || !strings.Contains(replay.Body.String(), `"reviewed_by_name":"Fixture Manager"`) {
		t.Fatalf("bad replay %s", replay.Body.String())
	}
	do("PUT", reviewPath, token, `{"reviewed":false}`, `"2"`, 409)
	var count int
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM manager_command_intents WHERE kind='external_installation.review'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("intents=%d %v", count, err)
	}
	do("GET", list+"?q=revoke", read, "", "", 403)
	deps.Registry = catalog.FromBackends()
	router = New(deps)
	do("GET", "/api/v1/external-widgets", tech, "", "", 503)
}
