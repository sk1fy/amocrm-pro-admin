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

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
	"github.com/sk1fy/amocrm-pro-admin/internal/rbac"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestManagerClientWorkspaceAcrossOwnerBoundary(t *testing.T) {
	const origin = "https://managers.example.invalid"
	const browser = "/api/v1/managers"
	const owner = "/internal/platform/v1/managers"
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	const dbTimeout = 8 * time.Second
	employeesStore := employees.NewStore(pool, dbTimeout)
	audits := audit.NewStore(pool, dbTimeout)
	sessions := auth.NewManagerService(pool, dbTimeout, time.Hour, time.Hour, true)
	core := auth.NewService(pool, dbTimeout, time.Hour, time.Hour, true)
	writer := createEmployee(t, ctx, employeesStore, "clients-writer@example.invalid", "Fixture Writer", rbac.RoleViewer)
	reader := createEmployee(t, ctx, employeesStore, "clients-reader@example.invalid", "Fixture Reader", rbac.RoleViewer)
	if err := employees.NewAccess(employeesStore, core, audits).BootstrapManager(ctx, writer.Email, audit.Event{}); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO manager_grants(employee_id,grant_code) VALUES($1,'clients.read')", reader.ID); err != nil {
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
	writerCookie, readerCookie := login(writer.Email), login(reader.Email)
	accountID, foreignAccountID := uuid.New(), uuid.New()
	profileKey, staleKey, refreshKey, callsKey := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	offerKey, offerID, offerProduct := uuid.New(), uuid.New(), uuid.New()
	now := time.Now().UTC().Round(time.Second)
	var mu sync.Mutex
	var profileID, refreshID, callReportID uuid.UUID
	var profileAttempts, refreshAttempts, callRefreshAttempts, readCalls int
	var includeReportPrivateField, forgetCallReportReceipt bool
	var revokeReadOnPoll bool
	var auditRecorded bool
	const auditDay = "2026-10-01"
	const errorSecret = "private upstream diagnostic"
	problem := func(w http.ResponseWriter, status int, code string, version int) {
		errorBody := map[string]any{"code": code, "message": errorSecret, "request_id": uuid.New(), "retryable": false}
		if version > 0 {
			errorBody["current_version"] = version
		}
		httpx.WriteJSON(w, status, map[string]any{"error": errorBody})
	}
	summary := func() map[string]any {
		return map[string]any{
			"account_id": accountID, "amo_account_id": "9007199254740993", "current_domain": "fixture.amocrm.test",
			"domain_aliases": nil, "display_name": "Fixture account", "classification": nil, "active_products_count": 1,
			"version": 2, "license": map[string]any{"state": "unsupported", "source": "amo"},
			"license_ends_on": auditDay,
			"amo_license_status": map[string]any{"state": "expired_pending", "source": "widget",
				"observed_at": now.Add(-time.Hour), "trial_end": now.Add(-time.Minute)},
			"active_users": map[string]any{"state": "unknown", "source": "amo"},
		}
	}
	detail := func() map[string]any {
		data := summary()
		data["note"], data["region"], data["time_zone"] = "saved", nil, nil
		data["amostart"] = map[string]any{"state": "unsupported", "source": "amo"}
		data["capabilities"] = []any{}
		return data
	}
	operation := func(id uuid.UUID) map[string]any {
		return map[string]any{"id": id, "kind": "account.refresh", "state": "accepted",
			"target": map[string]any{"kind": "account", "id": accountID}, "created_at": now, "updated_at": now,
			"error": map[string]any{"error": map[string]any{"code": "internal", "message": errorSecret, "request_id": uuid.New(), "retryable": false}}}
	}
	_, cfg := startManagerPlatformPeer(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		raw, err := base64.RawURLEncoding.DecodeString(r.Header.Get("X-Platform-Actor"))
		var actor wire.ManagerContext
		if err != nil || json.Unmarshal(raw, &actor) != nil || actor.Actor.SessionId == uuid.Nil ||
			!actor.DeadlineAt.After(actor.IssuedAt) || r.TLS == nil || len(r.TLS.PeerCertificates) != 1 ||
			r.TLS.PeerCertificates[0].URIs[0].String() != "spiffe://amocrm-pro/manager-bff" {
			t.Error("request lacked a certified bounded manager actor")
			return
		}
		path := strings.TrimPrefix(r.URL.Path, owner)
		if strings.Contains(path, foreignAccountID.String()) {
			problem(w, http.StatusNotFound, "resource_not_found", 0)
			return
		}
		switch path {
		case "/accounts", "/accounts/search":
			readCalls++
			if actor.CommandId != nil || r.Header.Get("Idempotency-Key") != "" || actor.Actor.SubjectId != reader.ID {
				t.Error("public read sent an intent or wrong subject")
			}
			if q := r.URL.Query().Get("q"); q == "grants-version" {
				if _, err := pool.Exec(r.Context(), "UPDATE employees SET manager_grants_version=manager_grants_version+1 WHERE id=$1", reader.ID); err != nil {
					t.Error(err)
				}
			} else if filters := r.URL.Query(); q != "account" || filters.Get("limit") != "1" ||
				len(filters["classification"]) != 2 || filters["classification"][1] != "unclassified" ||
				filters.Get("data_group") != "expired" || filters.Get("license_from") != auditDay ||
				filters.Get("license_to") != "2026-10-31" {
				t.Errorf("dropped confirmed filters: %s", r.URL.RawQuery)
			}
			if path == "/accounts/search" {
				var body struct {
					Filter struct {
						And []struct {
							Condition struct{ Op string } `json:"condition"`
						} `json:"and"`
					} `json:"portrait_filter"`
				}
				if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Filter.And) != 2 ||
					body.Filter.And[0].Condition.Op != "between" || body.Filter.And[1].Condition.Op != "contains" {
					t.Error("portrait date/text clauses were not delivered to Platform")
				}
			}
			httpx.WriteJSON(w, http.StatusOK, map[string]any{
				"items": []any{summary()}, "next_cursor": "sample-cursor", "snapshot_at": now,
				"query_hash": strings.Repeat("d", 64), "summary": map[string]int{"total": 2},
			})
		case "/accounts/" + accountID.String() + "/history":
			if r.Header.Get("X-Platform-Widget-Lifecycle") != "1" || actor.Actor.SubjectId != reader.ID {
				t.Error("BFF did not request the internal lifecycle contract")
			}
			httpx.WriteJSON(w, http.StatusOK, map[string]any{
				"items": []any{map[string]any{
					"id": uuid.New(), "kind": "access_renewed", "actor_id": writer.ID, "account_id": accountID,
					"occurred_at": now, "recorded_at": now, "summary": "Fixture renewal", "related_refs": []any{},
				}},
				"next_cursor": nil, "snapshot_at": now, "query_hash": strings.Repeat("b", 64),
			})
		case "/accounts/" + accountID.String() + "/crm-users":
			if r.URL.Query().Get("active") == "true" {
				httpx.WriteJSON(w, http.StatusOK, map[string]any{"state": "stale", "source": "amo", "observed_at": now.Add(-time.Hour),
					"fresh_until": now.Add(-time.Minute), "value": []any{map[string]any{"id": "99", "name": "Fixture Staff", "is_active": true, "is_admin": false}}})
			} else {
				httpx.WriteJSON(w, http.StatusOK, map[string]any{"state": "stale", "source": "amo", "observed_at": now.Add(-time.Hour),
					"fresh_until": now.Add(-time.Minute), "value": []any{map[string]any{"id": "99", "name": "Fixture Staff", "is_active": true, "is_admin": false, "email": "fixture@example.invalid"}}})
			}
		case "/accounts/" + accountID.String() + "/call-report":
			if r.Method != http.MethodGet || actor.CommandId != nil || actor.Actor.SubjectId != reader.ID {
				t.Error("call report read sent an intent or wrong actor")
			}
			first := map[string]any{"from": "2026-08-01", "until": "2026-09-01", "calls_count": 101, "calls_time_seconds": 6089}
			if includeReportPrivateField {
				first["phone"] = errorSecret
			}
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"state": "stale", "source": "amocrm", "error_code": "source_incomplete",
				"value": map[string]any{"time_zone": "Europe/Moscow", "observed_at": now, "months": []any{
					first,
					map[string]any{"from": "2026-09-01", "until": "2026-10-01", "calls_count": 0, "calls_time_seconds": 0},
					map[string]any{"from": "2026-10-01", "until": "2026-11-01", "calls_count": 104, "calls_time_seconds": 6269},
				}, "average": map[string]any{"calls_count": 68, "display_minutes": 69}}})
		case "/accounts/" + accountID.String() + "/call-report/refresh":
			callRefreshAttempts++
			if r.Method != http.MethodPost || actor.CommandId == nil || actor.Actor.SubjectId != writer.ID ||
				r.Header.Get("Idempotency-Key") != callsKey.String() || r.ContentLength != 0 ||
				(callReportID != uuid.Nil && callReportID != *actor.CommandId) {
				t.Error("call report refresh sent an invalid command envelope")
				return
			}
			callReportID = *actor.CommandId
			httpx.WriteJSON(w, http.StatusAccepted, operation(callReportID))
		case "/accounts/" + accountID.String() + "/subscription":
			if actor.Actor.SubjectId != writer.ID || actor.CommandId == nil || r.Header.Get("If-Match") != `"1"` {
				t.Error("subscription actor/version missing")
				return
			}
			response := detail()
			response["subscription"] = map[string]any{"plan": "top", "ends_on": "2030-12-31", "state": "active", "deal_id": "123", "seats": 3, "changed_at": now, "seats_warning": true}
			w.Header().Set("ETag", `"2"`)
			httpx.WriteJSON(w, http.StatusOK, response)
		case "/accounts/" + accountID.String() + "/profile":
			if actor.Actor.SubjectId != writer.ID || actor.CommandId == nil || r.Header.Get("If-Match") != "\"1\"" {
				t.Error("profile command had the wrong subject or precondition")
				return
			}
			if r.Header.Get("Idempotency-Key") == staleKey.String() {
				problem(w, http.StatusConflict, "version_conflict", 2)
				return
			}
			if r.Header.Get("Idempotency-Key") == offerKey.String() {
				var submitted struct {
					Reason string `json:"reason"`
					Offer  struct {
						ID       uuid.UUID `json:"offer_id"`
						Product  uuid.UUID `json:"product_id"`
						Decision string    `json:"decision"`
					} `json:"offer_confirmation"`
				}
				if r.Header.Get("X-Platform-Widget-Lifecycle") != "1" ||
					json.NewDecoder(r.Body).Decode(&submitted) != nil || submitted.Reason != "fixture" ||
					submitted.Offer.ID != offerID || submitted.Offer.Product != offerProduct || submitted.Offer.Decision != "confirmed" {
					t.Error("offer decision lost its identity, reason or contract")
				}
				w.Header().Set("ETag", `"2"`)
				httpx.WriteJSON(w, http.StatusOK, detail())
				return
			}
			rawBody, err := io.ReadAll(r.Body)
			if err != nil || string(rawBody) != `{"note":null,"reason":"fixture"}` || r.Header.Get("Idempotency-Key") != profileKey.String() {
				t.Errorf("profile dispatch changed body or key: %v", err)
				return
			}
			profileAttempts++
			if profileAttempts == 1 {
				profileID = *actor.CommandId
				var count int
				err := pool.QueryRow(r.Context(), "SELECT count(*) FROM manager_command_intents WHERE id=$1 AND kind='account.profile' AND expected_version=1", profileID).Scan(&count)
				if err != nil || count != 1 {
					t.Errorf("missing durable intent at dispatch: %d, %v", count, err)
				}
				panic(http.ErrAbortHandler)
			}
			if *actor.CommandId != profileID {
				t.Error("repeat changed command ID")
			}
			w.Header().Set("ETag", "\"2\"")
			httpx.WriteJSON(w, http.StatusOK, detail())
		case "/accounts/" + accountID.String() + "/refresh":
			if actor.CommandId == nil || r.Header.Get("Idempotency-Key") != refreshKey.String() || r.Header.Get("If-Match") != "" {
				t.Error("refresh lost one part of its identity")
				return
			}
			refreshAttempts++
			refreshID = *actor.CommandId
			w.Header().Set("Location", owner+"/operations/"+refreshID.String())
			httpx.WriteJSON(w, http.StatusAccepted, operation(refreshID))
		case "/accounts/" + accountID.String() + "/portrait/audit-dates":
			var request wire.CreatePortraitAuditDateJSONRequestBody
			if actor.CommandId == nil || json.NewDecoder(r.Body).Decode(&request) != nil || request.Date.Format(time.DateOnly) != auditDay {
				t.Error("audit date command lost its actor or date")
				return
			}
			if auditRecorded {
				if r.Header.Get("If-Match") != `"2"` {
					t.Error("duplicate audit date did not use the current version")
				}
				problem(w, http.StatusConflict, "state_conflict", 2)
				return
			}
			auditRecorded = true
			w.Header().Set("ETag", `"2"`)
			httpx.WriteJSON(w, http.StatusOK, map[string]any{
				"account_id": accountID, "version": 2, "template_version": 1,
				"company": map[string]any{}, "maturity_signals": []any{}, "topics": []any{},
				"audit_dates": []any{map[string]any{"id": uuid.New(), "date": auditDay, "note": nil}},
			})
		case "/commands/" + profileID.String():
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"id": profileID, "kind": "account.profile", "state": "completed"})
		case "/commands/" + refreshID.String():
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"id": refreshID, "kind": "account.refresh", "state": "accepted", "operation_id": refreshID})
		case "/operations/" + refreshID.String():
			if revokeReadOnPoll {
				revokeReadOnPoll = false
				if _, err := pool.Exec(r.Context(), `DELETE FROM manager_grants
					WHERE employee_id=$1 AND grant_code='clients.read'`, writer.ID); err != nil {
					t.Error(err)
				}
			}
			httpx.WriteJSON(w, http.StatusOK, operation(refreshID))
		case "/commands/" + callReportID.String():
			if forgetCallReportReceipt {
				forgetCallReportReceipt = false
				problem(w, http.StatusNotFound, "resource_not_found", 0)
				return
			}
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"id": callReportID, "kind": "account.refresh", "state": "accepted", "operation_id": callReportID})
		case "/operations/" + callReportID.String():
			httpx.WriteJSON(w, http.StatusOK, operation(callReportID))
		case "/portrait-template":
			if actor.CommandId == nil || r.Header.Get("If-Match") != "\"1\"" {
				t.Error("configuration command missing version")
				return
			}
			w.Header().Set("ETag", "\"2\"")
			httpx.WriteJSON(w, http.StatusOK, map[string]any{"version": 2, "topics": []any{}})
		default:
			t.Errorf("unexpected Platform target %s", path)
			problem(w, http.StatusNotFound, "resource_not_found", 0)
		}
	}))
	client, err := managerplatform.NewClient(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	service := managerplatform.NewService(pool, dbTimeout, audits, sessions, client, logger)
	router := New(Dependencies{Employees: employeesStore, Sessions: core, ManagerSessions: sessions, ManagerPlatform: service,
		Audit: audits, Limiter: auth.NewLimiter(50), Logger: logger, PublicOrigin: "https://admin.example.invalid", ManagerOrigin: origin})
	call := func(method, path, cookie, body string, key uuid.UUID, etag string, csrf bool, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, origin+browser+path, strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: auth.ManagerCookieName, Value: cookie})
		req.Header.Set("X-Platform-Actor", "forged browser actor")
		if csrf {
			req.Header.Set("X-Requested-With", "admin-ui")
			req.Header.Set("Origin", origin)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if key != uuid.Nil {
			req.Header.Set("Idempotency-Key", key.String())
		}
		if etag != "" {
			req.Header.Set("If-Match", etag)
		}
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != want || res.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s %s got %d want %d; %s", method, path, res.Code, want, res.Body.String())
		}
		if strings.Contains(res.Body.String(), errorSecret) {
			t.Fatal("owner diagnostic escaped into browser response")
		}
		return res
	}
	const filters = "?q=account&limit=1&classification=one&classification=unclassified&data_group=expired&license_from=" + auditDay + "&license_to=2026-10-31"
	browserList := call(http.MethodGet, "/accounts"+filters, readerCookie, "", uuid.Nil, "", false, http.StatusOK)
	if !strings.Contains(browserList.Body.String(), `"summary":{"total":2}`) ||
		!strings.Contains(browserList.Body.String(), `"backend":"platform"`) ||
		!strings.Contains(browserList.Body.String(), `"license_ends_on":"`+auditDay+`"`) ||
		!strings.Contains(browserList.Body.String(), `"state":"expired_pending"`) {
		t.Fatalf("account list lost authoritative totals or source: %s", browserList.Body.String())
	}
	const searchBody = `{"portrait_filter":{"and":[
	  {"condition":{"field_id":"fddde812-2f81-5bc6-befe-75368d192ec7","op":"between","value":{"from":"2026-10-01"}}},
	  {"condition":{"field_id":"0d6a0525-8644-5635-8e13-b8c9ad928362","op":"contains","value":"Tilda"}}
	]}}`
	call(http.MethodPost, "/accounts/search"+filters, readerCookie, searchBody, uuid.Nil, "", false, http.StatusForbidden)
	call(http.MethodPost, "/accounts/search"+filters, readerCookie, searchBody, uuid.Nil, "", true, http.StatusOK)
	var intents int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM manager_command_intents").Scan(&intents); err != nil || intents != 0 {
		t.Fatalf("read search created an intent: %d %v", intents, err)
	}
	call(http.MethodGet, "/accounts/"+foreignAccountID.String(), readerCookie, "", uuid.Nil, "", false, http.StatusNotFound)
	accountPath := "/accounts/" + accountID.String()
	history := call(http.MethodGet, accountPath+"/history", readerCookie, "", uuid.Nil, "", false, http.StatusOK)
	if !strings.Contains(history.Body.String(), `"actor_display":"Fixture Writer"`) ||
		strings.Contains(history.Body.String(), writer.ID.String()) || strings.Contains(history.Body.String(), "actor_id") {
		t.Fatalf("unexpected public renewal actor %s", history.Body.String())
	}
	call(http.MethodGet, accountPath+"/crm-users?active=true", readerCookie, "", uuid.Nil, "", false, http.StatusOK)
	call(http.MethodGet, accountPath+"/crm-users", readerCookie, "", uuid.Nil, "", false, http.StatusServiceUnavailable)
	call(http.MethodGet, "/accounts?q=grants-version", readerCookie, "", uuid.Nil, "", false, http.StatusServiceUnavailable)

	const grantSubscription = `{"action":"grant","plan":"top","ends_on":"2030-12-31","seats":3,"deal_id":"123"}`
	call(http.MethodPost, accountPath+"/subscription", readerCookie, grantSubscription, uuid.New(), `"1"`, true, http.StatusForbidden)
	granted := call(http.MethodPost, accountPath+"/subscription", writerCookie, grantSubscription, uuid.New(), `"1"`, true, http.StatusOK)
	if !strings.Contains(granted.Body.String(), `"ends_on":"2030-12-31"`) ||
		!strings.Contains(granted.Body.String(), `"seats_warning":true`) {
		t.Fatalf("subscription lost in manager response: %s", granted.Body.String())
	}
	if !strings.Contains(granted.Body.String(), `"state":"expired_pending"`) ||
		!strings.Contains(granted.Body.String(), `"trial_end":"`+now.Add(-time.Minute).Format(time.RFC3339)+`"`) {
		t.Fatalf("amoCRM license status lost in manager response: %s", granted.Body.String())
	}

	offer := `{"reason":"fixture","offer_confirmation":{"offer_id":"` + offerID.String() + `","product_id":"` + offerProduct.String() + `","decision":"confirmed"}}`
	call(http.MethodPatch, accountPath+"/profile", readerCookie, offer, uuid.New(), `"2"`, true, http.StatusForbidden)
	call(http.MethodPatch, accountPath+"/profile", writerCookie, strings.Replace(offer, `"reason"`, `"note":null,"reason"`, 1), uuid.New(), `"2"`, true, http.StatusBadRequest)
	call(http.MethodPatch, accountPath+"/profile", writerCookie, strings.Replace(offer, "confirmed", "charged", 1), uuid.New(), `"2"`, true, http.StatusBadRequest)

	call(http.MethodPatch, accountPath+"/profile", writerCookie, offer, offerKey, `"1"`, true, http.StatusOK)

	const patch = `{"reason":"fixture","note":null}`
	call(http.MethodPatch, accountPath+"/profile", readerCookie, patch, profileKey, "\"1\"", true, http.StatusForbidden)
	call(http.MethodPatch, accountPath+"/profile", writerCookie, `{"note":"first","note":null,"reason":"fixture"}`, profileKey, "\"1\"", true, http.StatusBadRequest)
	lost := call(http.MethodPatch, accountPath+"/profile", writerCookie, patch, profileKey, "\"1\"", true, http.StatusAccepted)
	var unknown managerOperationResponse
	if err := json.Unmarshal(lost.Body.Bytes(), &unknown); err != nil || unknown.ID == uuid.Nil || unknown.State != managerplatform.UnknownOutcome {
		t.Fatalf("lost command was not recoverable: %s", lost.Body.String())
	}
	if lost.Header().Get("Location") != browser+"/operations/"+unknown.ID.String() {
		t.Fatalf("wrong recovery Location: %s", lost.Header().Get("Location"))
	}
	replayed := call(http.MethodPatch, accountPath+"/profile", writerCookie, `{"note":null,"reason":"fixture"}`, profileKey, "\"1\"", true, http.StatusOK)
	if replayed.Header().Get("ETag") != "\"2\"" {
		t.Fatal("exact retry lost the resource version")
	}
	conflict := call(http.MethodPatch, accountPath+"/profile", writerCookie, patch, staleKey, "\"1\"", true, http.StatusConflict)
	if !strings.Contains(conflict.Body.String(), `"current_version":2`) || !strings.Contains(conflict.Body.String(), `"code":"version_conflict"`) {
		t.Fatalf("unsafe or incomplete conflict: %s", conflict.Body.String())
	}
	const auditBody = `{"date":"` + auditDay + `"}`
	call(http.MethodPost, accountPath+"/portrait/audit-dates", writerCookie, auditBody, uuid.New(), `"1"`, true, http.StatusOK)
	duplicate := call(http.MethodPost, accountPath+"/portrait/audit-dates", writerCookie, auditBody, uuid.New(), `"2"`, true, http.StatusConflict)
	if !strings.Contains(duplicate.Body.String(), `"current_version":2`) || !strings.Contains(duplicate.Body.String(), `"code":"state_conflict"`) {
		t.Fatalf("duplicate audit date lost the typed state conflict: %s", duplicate.Body.String())
	}
	const refreshBody = `{"components":["users"],"reason":"fixture refresh"}`
	ack := call(http.MethodPost, accountPath+"/refresh", writerCookie, refreshBody, refreshKey, "", true, http.StatusAccepted)
	var accepted managerOperationResponse
	if err := json.Unmarshal(ack.Body.Bytes(), &accepted); err != nil || accepted.State != managerplatform.PlatformResult ||
		accepted.Operation == nil || accepted.Operation.TargetID != accountID || ack.Header().Get("Location") != browser+"/operations/"+accepted.ID.String() {
		t.Fatalf("refresh lost owner identity or local poll link: %s", ack.Body.String())
	}
	call(http.MethodGet, "/operations/"+accepted.ID.String(), readerCookie, "", uuid.Nil, "", false, http.StatusNotFound)
	call(http.MethodGet, "/operations/"+accepted.ID.String(), writerCookie, "", uuid.Nil, "", false, http.StatusOK)
	callsPath := accountPath + "/call-report"
	report := call(http.MethodGet, callsPath, readerCookie, "", uuid.Nil, "", false, http.StatusOK)
	if !strings.Contains(report.Body.String(), `"calls_time_seconds":0`) || !strings.Contains(report.Body.String(), `"display_minutes":69`) {
		t.Fatalf("report lost empty month or average: %s", report.Body.String())
	}
	mu.Lock()
	includeReportPrivateField = true
	mu.Unlock()
	call(http.MethodGet, callsPath, readerCookie, "", uuid.Nil, "", false, http.StatusServiceUnavailable)
	call(http.MethodPost, callsPath+"/refresh", readerCookie, "", callsKey, "", true, http.StatusForbidden)
	call(http.MethodPost, callsPath+"/refresh", writerCookie, "", callsKey, "", false, http.StatusForbidden)
	call(http.MethodPost, callsPath+"/refresh", writerCookie, "{}", callsKey, "", true, http.StatusBadRequest)
	callsAck := call(http.MethodPost, callsPath+"/refresh", writerCookie, "", callsKey, "", true, http.StatusAccepted)
	var callsAccepted managerOperationResponse
	where := callsAck.Header().Get("Location")
	if err := json.Unmarshal(callsAck.Body.Bytes(), &callsAccepted); err != nil || callsAccepted.ID == uuid.Nil ||
		where != browser+"/operations/"+callsAccepted.ID.String() {
		t.Fatalf("invalid call report polling location: %q", where)
	}
	call(http.MethodGet, strings.TrimPrefix(where, browser), writerCookie, "", uuid.Nil, "", false, http.StatusOK)
	callsReplay := call(http.MethodPost, callsPath+"/refresh", writerCookie, "", callsKey, "", true, http.StatusAccepted)
	if callsReplay.Header().Get("Location") != callsAck.Header().Get("Location") {
		t.Fatalf("call report replay changed operation: %s", callsReplay.Body.String())
	}
	mu.Lock()
	forgetCallReportReceipt = true
	mu.Unlock()
	afterOwnerRollback := call(http.MethodPost, callsPath+"/refresh", writerCookie, "", callsKey, "", true, http.StatusAccepted)
	if afterOwnerRollback.Header().Get("Location") != where {
		t.Fatalf("resubmitting after owner rollback changed operation: %s", afterOwnerRollback.Body.String())
	}
	call(http.MethodGet, strings.TrimPrefix(where, browser), writerCookie, "", uuid.Nil, "", false, http.StatusOK)
	call(http.MethodPost, accountPath+"/refresh", writerCookie, refreshBody, callsKey, "", true, http.StatusConflict)
	call(http.MethodPut, "/portrait-template", writerCookie, `{"topics":[]}`, uuid.New(), "\"1\"", true, http.StatusOK)
	mu.Lock()
	revokeReadOnPoll = true
	mu.Unlock()
	call(http.MethodGet, "/operations/"+accepted.ID.String(), writerCookie, "", uuid.Nil, "", false, http.StatusForbidden)
	call(http.MethodGet, "/operations/"+accepted.ID.String(), writerCookie, "", uuid.Nil, "", false, http.StatusForbidden)
	deniedKey := uuid.New()
	call(http.MethodPatch, accountPath+"/profile", writerCookie, offer, deniedKey, `"1"`, true, http.StatusForbidden)
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM manager_command_intents WHERE idempotency_key=$1", deniedKey).Scan(&intents); err != nil || intents != 0 {
		t.Fatalf("offer without clients.read created an intent: %d %v", intents, err)
	}
	if _, err := pool.Exec(ctx, "INSERT INTO manager_grants(employee_id,grant_code) VALUES($1,'clients.read')", writer.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "DELETE FROM manager_grants WHERE employee_id=$1 AND grant_code='clients.write'", writer.ID); err != nil {
		t.Fatal(err)
	}
	call(http.MethodGet, "/operations/"+accepted.ID.String(), writerCookie, "", uuid.Nil, "", false, http.StatusForbidden)
	mu.Lock()
	defer mu.Unlock()
	if readCalls != 3 || profileAttempts != 2 || refreshAttempts != 1 || callRefreshAttempts != 2 {
		t.Fatalf("owner call counts reads=%d profiles=%d refresh=%d calls=%d", readCalls, profileAttempts, refreshAttempts, callRefreshAttempts)
	}
}
