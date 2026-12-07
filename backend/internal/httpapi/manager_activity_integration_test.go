package httpapi

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/rbac"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestManagerSessionModes(t *testing.T) {
	const origin = "https://managers.example.invalid"
	const timeout = 5 * time.Second
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	store := employees.NewStore(pool, timeout)
	audits := audit.NewStore(pool, timeout)
	core := auth.NewService(pool, timeout, 12*time.Hour, 2*time.Hour, true)
	sessions := auth.NewManagerService(pool, timeout, 12*time.Hour, 2*time.Hour, true)
	manager := createEmployee(t, ctx, store, "activity@example.invalid", "Manager", rbac.RoleViewer)
	if err := employees.NewAccess(store, core, audits).BootstrapManager(ctx, manager.Email, audit.Event{}); err != nil {
		t.Fatal(err)
	}
	router := managers(Dependencies{
		Employees: store, ManagerSessions: sessions, Audit: audits, Limiter: auth.NewLimiter(50),
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), ManagerOrigin: origin,
	})

	request := func(route apicontract.Route, reqOrigin, body string, cookie *http.Cookie, want int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(route.Method, origin+route.Path, strings.NewReader(body))
		req.Header.Set("Origin", reqOrigin)
		req.Header.Set("X-Requested-With", auth.RequestedWith)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s status = %d, want %d. Body: %s", route.Method, route.Path, rec.Code, want, rec.Body.String())
		}
		return rec
	}
	loginWith := func(rememberOption string, wantAge int, tracksActivity bool) (*http.Cookie, uuid.UUID) {
		t.Helper()
		body := strings.TrimSuffix(loginBody(manager.Email, testPassword), "}") + rememberOption + "}"
		rec := request(apicontract.ManagerLogin, origin, body, nil, http.StatusOK)
		assertNoSecretJSONKeys(t, rec.Body.Bytes())
		var profile managerMeDTO
		decodeBody(t, rec, &profile)
		if profile.TracksActivity != tracksActivity {
			t.Fatalf("tracks_activity = %v, want %v", profile.TracksActivity, tracksActivity)
		}
		cookies := rec.Result().Cookies()
		if len(cookies) != 1 {
			t.Fatal("expected a session cookie")
		}
		cookie := cookies[0]
		if cookie.Name != auth.ManagerCookieName || cookie.MaxAge != wantAge || !cookie.HttpOnly ||
			!cookie.Secure || cookie.SameSite != http.SameSiteStrictMode || cookie.Domain != "" ||
			(wantAge == 0 && !cookie.Expires.IsZero()) {
			t.Fatal("session cookie attributes did not match the selected mode")
		}
		principal, err := sessions.Lookup(ctx, cookie.Value)
		if err != nil {
			t.Fatal(err)
		}
		return cookie, principal.SessionID
	}
	times := func(id uuid.UUID) (time.Time, time.Time) {
		t.Helper()
		var seen, expires time.Time
		if err := pool.QueryRow(ctx, "SELECT last_seen_at, expires_at FROM sessions WHERE id=$1", id).Scan(&seen, &expires); err != nil {
			t.Fatal(err)
		}
		return seen, expires
	}
	shift := func(id uuid.UUID, duration time.Duration) {
		t.Helper()
		if _, err := pool.Exec(ctx, `UPDATE sessions SET created_at=created_at-($2 * interval '1 second'),
			last_seen_at=last_seen_at-($2 * interval '1 second'), expires_at=expires_at-($2 * interval '1 second') WHERE id=$1`,
			id, int64(duration/time.Second)); err != nil {
			t.Fatal(err)
		}
	}
	assertLifetime := func(seen, expires time.Time, want time.Duration) {
		t.Helper()
		if delta := expires.Sub(seen) - want; delta.Abs() > time.Second {
			t.Fatalf("session lifetime = %s, want %s", expires.Sub(seen), want)
		}
	}

	invalid := strings.TrimSuffix(loginBody(manager.Email, testPassword), "}") + `,"remember_device":null}`
	request(apicontract.ManagerLogin, origin, invalid, nil, http.StatusBadRequest)
	request(apicontract.ManagerActivity, origin, "", nil, http.StatusUnauthorized)

	legacy, legacyID := loginWith("", 12*3600, false)
	browser, browserID := loginWith(`,"remember_device":false`, 0, true)
	remembered, rememberedID := loginWith(`,"remember_device":true`, 30*3600, true)
	coreToken, _, err := core.Login(ctx, manager.Email, testPassword, "", "")
	if err != nil {
		t.Fatal(err)
	}
	corePrincipal, err := core.Lookup(ctx, coreToken)
	if err != nil {
		t.Fatal(err)
	}
	seen, expires := times(browserID)
	assertLifetime(seen, expires, 8*time.Hour)
	seen, expires = times(rememberedID)
	assertLifetime(seen, expires, 30*time.Hour)
	shift(legacyID, 3*time.Hour)
	shift(browserID, 3*time.Hour)
	shift(rememberedID, 29*time.Hour)
	shift(corePrincipal.SessionID, 3*time.Hour)
	if err := core.Cleanup(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := core.Lookup(ctx, coreToken); !errors.Is(err, auth.ErrUnauthenticated) {
		t.Fatal("technical session survived its existing idle timeout")
	}
	request(apicontract.ManagerActivity, origin, "", legacy, http.StatusUnauthorized)

	browserSeen, browserExpires := times(browserID)
	request(apicontract.ManagerMe, origin, "", browser, http.StatusOK)
	request(apicontract.ManagerActivity, "https://other.example.invalid", "", browser, http.StatusForbidden)
	checkSeen, checkExpires := times(browserID)
	if checkSeen != browserSeen || checkExpires != browserExpires {
		t.Fatal("a background read or a refused request changed the session clock")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := sessions.ManagerSnapshotTx(ctx, tx, browserID); err != nil {
		t.Fatalf("local command check rejected a live browser session: %v", err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	normalActivity := request(apicontract.ManagerActivity, origin, "", browser, http.StatusNoContent)
	if len(normalActivity.Result().Cookies()) != 0 {
		t.Fatal("ordinary activity issued a persistent cookie")
	}
	seen, expires = times(browserID)
	assertLifetime(seen, expires, 8*time.Hour)
	if !seen.After(browserSeen) {
		t.Fatal("foreground activity did not extend the ordinary session")
	}
	_, rememberedExpires := times(rememberedID)
	result := request(apicontract.ManagerActivity, origin, "", remembered, http.StatusNoContent)
	cookies := result.Result().Cookies()
	if len(cookies) != 1 || cookies[0].Value != remembered.Value || cookies[0].MaxAge < 30*3600-2 {
		t.Fatal("remembered activity did not renew the current cookie")
	}
	seen, expires = times(rememberedID)
	assertLifetime(seen, expires, 30*time.Hour)
	if !expires.After(rememberedExpires) {
		t.Fatal("remembered activity did not extend the server deadline")
	}
	request(apicontract.ManagerActivity, origin, "", remembered, http.StatusNoContent)
	if _, expiresAgain := times(rememberedID); expiresAgain != expires {
		t.Fatal("repeated activity outside the renewal window extended the deadline")
	}

	shift(browserID, 8*time.Hour+time.Second)
	expired := request(apicontract.ManagerActivity, origin, "", browser, http.StatusUnauthorized)
	if len(expired.Result().Cookies()) != 0 {
		t.Fatal("expired session received a cookie")
	}
	request(apicontract.ManagerLogout, origin, "", remembered, http.StatusOK)
	request(apicontract.ManagerActivity, origin, "", remembered, http.StatusUnauthorized)

	remembered, rememberedID = loginWith(`,"remember_device":true`, 30*3600, true)
	shift(rememberedID, 30*time.Hour+time.Second)
	request(apicontract.ManagerActivity, origin, "", remembered, http.StatusUnauthorized)

	remembered, rememberedID = loginWith(`,"remember_device":true`, 30*3600, true)
	shift(rememberedID, 2*time.Hour)
	tx, err = pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at=now(), revoke_reason='admin' WHERE id=$1`, rememberedID); err != nil {
		t.Fatal(err)
	}
	var blockerPID int32
	if err := tx.QueryRow(ctx, `SELECT pg_backend_pid()`).Scan(&blockerPID); err != nil {
		t.Fatal(err)
	}
	beforeSeen, beforeExpires := times(rememberedID)
	activityRequest := httptest.NewRequest(http.MethodPost, origin+apicontract.ManagerActivity.Path, nil).WithContext(ctx)
	activityRequest.Header.Set("Origin", origin)
	activityRequest.Header.Set("X-Requested-With", auth.RequestedWith)
	activityRequest.AddCookie(remembered)
	activityResponse := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, activityRequest)
		activityResponse <- response
	}()

	wait := time.NewTimer(3 * time.Second)
	defer wait.Stop()
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		var blocked bool
		if err := pool.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM pg_stat_activity
			WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid)))`, blockerPID).Scan(&blocked); err != nil {
			t.Fatal(err)
		}
		if blocked {
			break
		}
		select {
		case response := <-activityResponse:
			t.Fatalf("activity returned before waiting on revocation: %d", response.Code)
		case <-wait.C:
			t.Fatal("activity did not wait on the session row locked for revocation")
		case <-tick.C:
		}
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	response := <-activityResponse
	if response.Code != http.StatusUnauthorized || len(response.Result().Cookies()) != 0 {
		t.Fatalf("activity with concurrent session revocation: status %d, cookies %d", response.Code, len(response.Result().Cookies()))
	}
	afterSeen, afterExpires := times(rememberedID)
	if afterSeen != beforeSeen || afterExpires != beforeExpires {
		t.Fatal("concurrent activity extended the revoked session")
	}
	request(apicontract.ManagerActivity, origin, "", remembered, http.StatusUnauthorized)
}
