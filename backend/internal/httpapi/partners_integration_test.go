package httpapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	routes "github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnerbilling"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/rbac"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestPartnerHTTPDirectoryAndCheckout(t *testing.T) {
	const (
		admin    = "https://admin.example.invalid"
		managers = "https://managers.example.invalid"
		portal   = "https://partners.example.invalid"
		timeout  = 5 * time.Second
	)
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	ctx := t.Context()
	store := employees.NewStore(pool, timeout)
	audits := audit.NewStore(pool, timeout)
	sessions := auth.NewManagerService(pool, timeout, 12*time.Hour, 2*time.Hour, true)
	actor := createEmployee(t, ctx, store, "partner-manager@example.invalid", "Manager", rbac.RoleAdmin)
	if err := employees.NewAccess(store, sessions, audits).BootstrapManager(ctx, actor.Email, audit.Event{}); err != nil {
		t.Fatal(err)
	}
	// A disconnected Platform must not prevent access to the local balance.
	var disconnected *managerplatform.Client
	router := New(Dependencies{
		PublicOrigin: admin, ManagerOrigin: managers, PartnerOrigin: portal,
		Employees: store, Audit: audits, Limiter: auth.NewLimiter(30), Logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		Sessions: auth.NewService(pool, timeout, 12*time.Hour, 2*time.Hour, true), ManagerSessions: sessions,
		Partners:       partners.NewService(pool, timeout, 12*time.Hour, 2*time.Hour, true),
		PartnerBilling: partnerbilling.New(pool, timeout, disconnected),
	})
	var partner partners.Partner
	call := func(host string, route routes.Route, cookie *http.Cookie, body, key string, want int, alter ...func(*http.Request)) *httptest.ResponseRecorder {
		t.Helper()
		path := strings.ReplaceAll(route.Path, "{id}", partner.ID.String())
		req := httptest.NewRequest(route.Method, host+path, strings.NewReader(body))
		req.Header.Set("Origin", host)
		req.Header.Set("X-Requested-With", auth.RequestedWith)
		req.Header.Set("Content-Type", "application/json")
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		for _, fn := range alter {
			fn(req)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s%s: got %d, want %d", route.Method, host, path, rec.Code, want)
		}
		if rec.Code == http.StatusOK {
			assertNoSecretJSONKeys(t, rec.Body.Bytes())
			if rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("%s allows caching", path)
			}
		}
		return rec
	}
	cookie := func(rec *httptest.ResponseRecorder, name string) *http.Cookie {
		t.Helper()
		cookies := rec.Result().Cookies()
		if len(cookies) != 1 || cookies[0].Name != name {
			t.Fatalf("expected a single %s cookie", name)
		}
		c := cookies[0]
		if !c.Secure || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Domain != "" || c.Path != "/" {
			t.Fatal("unsafe session cookie")
		}
		return c
	}
	manager := cookie(call(managers, routes.ManagerLogin, nil, loginBody(actor.Email, testPassword), "", 200), auth.ManagerCookieName)
	call(managers, routes.ManagerPartnerDirectory, nil, "", "", 401)
	for _, grant := range []auth.ManagerGrant{auth.GrantClientsRenew, auth.GrantIdentityManage} {
		if _, err := pool.Exec(ctx, `DELETE FROM manager_grants WHERE employee_id=$1 AND grant_code=$2`, actor.ID, grant); err != nil {
			t.Fatal(err)
		}
		call(managers, routes.ManagerPartnerDirectory, manager, "", "", 403)
		for _, r := range []routes.Route{routes.ManagerPartnerOverview, routes.ManagerPartnerPending, routes.ManagerPartnerReminder, routes.ManagerPartnerArchive, routes.ManagerPartnerLegal} {
			call(managers, r, manager, "{}", uuid.NewString(), 403)
		}
		call(managers, routes.ManagerPartnerCreate, manager, "{}", uuid.NewString(), 403)
		if _, err := pool.Exec(ctx, `INSERT INTO manager_grants(employee_id,grant_code) VALUES ($1,$2)`, actor.ID, grant); err != nil {
			t.Fatal(err)
		}
	}
	password := uuid.NewString()
	input := `{"name":"Partner","contact":"Contact","email":"contact@example.invalid","phones":["+7 (000) 000-00-01","70000000002"],"inn":"9900000017","enabled":true,"password":"` + password + `"}`
	key := uuid.NewString()
	noHeader := func(req *http.Request) { req.Header.Del("X-Requested-With") }
	crossOrigin := func(req *http.Request) { req.Header.Set("Origin", admin) }
	call(managers, routes.ManagerPartnerCreate, manager, input, key, 403, crossOrigin)
	call(managers, routes.ManagerPartnerCreate, manager, input, "", 400)
	decodeBody(t, call(managers, routes.ManagerPartnerCreate, manager, input, key, 200), &partner)
	if partner.CabinetType != partners.Simple || partner.ID == uuid.Nil || !partner.Enabled || partner.LastLoginAt != nil || len(partner.Phones) != 2 || partner.Phones[0] != "70000000001" {
		t.Fatal("incorrect partner creation")
	}
	call(managers, routes.ManagerPartnerCreate, manager, input, key, 200)
	call(managers, routes.ManagerPartnerOverview, manager, "", "", 200)
	call(managers, routes.ManagerPartnerPending, manager, "", "", 200)
	call(managers, routes.ManagerPartnerReminder, manager, "{}", uuid.NewString(), 400)
	call(managers, routes.ManagerPartnerLegal, manager, "{}", uuid.NewString(), 503)
	var directory partners.Page
	decodeBody(t, call(managers, routes.ManagerPartnerDirectory, manager, "", "", 200, func(req *http.Request) { req.URL.RawQuery = "search=70000000002&limit=25" }), &directory)
	if len(directory.Items) != 1 || directory.Items[0].ID != partner.ID {
		t.Fatal("wrong directory search result")
	}

	login := `{"phone":"80000000001","password":"` + password + `"}`
	call(portal, routes.PartnerLogin, nil, login, uuid.NewString(), 403, crossOrigin)
	call(portal, routes.PartnerLogin, nil, login, uuid.NewString(), 403, noHeader)
	call(portal, routes.PartnerLogin, nil, strings.Replace(login, "80000000001", "70000000002", 1), uuid.NewString(), 401)
	session := cookie(call(portal, routes.PartnerLogin, nil, login, uuid.NewString(), 200), partners.CookieName)
	if session.MaxAge != 12*3600 || !strings.Contains(call(portal, routes.PartnerMe, session, "", "", 200).Body.String(), `"tracks_activity":false`) {
		t.Fatal("legacy partner session changed")
	}
	loginWith := func(choice string) string {
		return strings.TrimSuffix(login, "}") + `,"remember_device":` + choice + "}"
	}
	for _, invalid := range []string{"null", `"true"`, "1"} {
		call(portal, routes.PartnerLogin, nil, loginWith(invalid), uuid.NewString(), 400)
	}
	for choice, age := range map[string]int{"true": 30 * 3600, "false": 0} {
		c := cookie(call(portal, routes.PartnerLogin, nil, loginWith(choice), uuid.NewString(), 200), partners.CookieName)
		if c.MaxAge != age || !strings.Contains(call(portal, routes.PartnerMe, c, "", "", 200).Body.String(), `"tracks_activity":true`) {
			t.Fatal("partner login mode")
		}
		call(portal, routes.PartnerActivity, c, "", "", 400)
		call(portal, routes.PartnerActivity, c, "", uuid.NewString(), 403, crossOrigin)
		call(portal, routes.PartnerActivity, c, "", uuid.NewString(), 403, noHeader)
		call(managers, routes.PartnerActivity, c, "", uuid.NewString(), 404)
		renewed := call(portal, routes.PartnerActivity, c, "", uuid.NewString(), 200)
		if age == 0 {
			if len(renewed.Result().Cookies()) != 0 {
				t.Fatal("browser cookie became persistent")
			}
		} else if updated := cookie(renewed, partners.CookieName); updated.Value != c.Value || updated.MaxAge < age-3 || updated.MaxAge > age {
			t.Fatal("invalid remembered cookie")
		}
		call(portal, routes.PartnerLogout, c, "{}", uuid.NewString(), 200)
		call(portal, routes.PartnerActivity, c, "", uuid.NewString(), 401)
	}
	call(portal, routes.ManagerPartnerDirectory, manager, "", "", 404)
	call(portal, routes.ManagerPartnerOverview, session, "", "", 404)
	call(managers, routes.PartnerMe, session, "", "", 404)
	call(portal, routes.PartnerMe, &http.Cookie{Name: partners.CookieName, Value: manager.Value}, "", "", 401)
	call(managers, routes.ManagerPartnerDirectory, &http.Cookie{Name: auth.ManagerCookieName, Value: session.Value}, "", "", 401)
	call(admin, routes.Me, &http.Cookie{Name: auth.CookieName, Value: session.Value}, "", "", 401)
	call(portal, routes.PartnerWallet, session, "", "", 400, func(req *http.Request) { req.URL.RawQuery = "partner_id=" + uuid.NewString() })
	var me struct {
		ID    uuid.UUID  `json:"id"`
		Pro   bool       `json:"pro"`
		Trial bool       `json:"trial_available"`
		Until *time.Time `json:"pro_until"`
	}
	decodeBody(t, call(portal, routes.PartnerMe, session, "", "", 200), &me)
	if me.ID != partner.ID || me.Pro || !me.Trial {
		t.Fatal("incorrect portal profile")
	}
	key = uuid.NewString()
	notice := `{"topic":"seats","enabled":true}`
	call(portal, routes.PartnerNotifications, session, notice, uuid.NewString(), 403)
	call(portal, routes.PartnerNotifications, session, `{"topic":"unknown","enabled":true}`, uuid.NewString(), 400)
	call(portal, routes.PartnerProTrial, session, "{}", key, 403, noHeader)
	call(portal, routes.PartnerProTrial, session, "{}", key, 200)
	call(portal, routes.PartnerProTrial, session, "{}", key, 200)
	call(portal, routes.PartnerProTrial, session, "{}", uuid.NewString(), 409)
	call(portal, routes.PartnerNotifications, session, notice, uuid.NewString(), 200)
	detail := call(managers, routes.ManagerPartnerDetail, manager, "", "", 200)
	if !strings.Contains(detail.Body.String(), portal) {
		t.Fatal("partner origin not from configured environment")
	}
	decodeBody(t, detail, &partner)
	if partner.CabinetType != partners.TrialPro || partner.LastLoginAt == nil || partner.TrialUntil == nil || !partner.Pro {
		t.Fatal("missing login or trial")
	}
	key = uuid.NewString()
	bonus := `{"amount":25000,"detail":"Campaign"}`
	call(managers, routes.ManagerPartnerBonus, manager, bonus, key, 200)
	call(managers, routes.ManagerPartnerBonus, manager, bonus, key, 200)
	call(managers, routes.ManagerPartnerBonus, manager, `{"amount":1,"detail":"Campaign"}`, key, 409)
	order := `{"price_rub":20000,"method":"card","bonus":20000}`
	call(portal, routes.PartnerOrder, session, `{"price_rub":1,"method":"card","bonus":1}`, uuid.NewString(), 409)
	key = uuid.NewString()
	call(portal, routes.PartnerOrder, session, order, key, 403, crossOrigin)
	call(portal, routes.PartnerOrder, session, order, key, 200)
	call(portal, routes.PartnerOrder, session, order, key, 200)
	call(portal, routes.PartnerOrder, session, strings.Replace(order, "card", "invoice", 1), key, 409)
	decodeBody(t, call(portal, routes.PartnerMe, session, "", "", 200), &me)
	if !me.Pro || me.Trial || me.Until == nil || !me.Until.Equal(partner.TrialUntil.AddDate(1, 0, 0)) {
		t.Fatal("expected one paid year after trial")
	}
	var wallet struct {
		Balance     int  `json:"balance"`
		Unavailable bool `json:"promos_unavailable"`
		Orders      []struct {
			ID       uuid.UUID `json:"id"`
			Document string    `json:"document_url"`
			Status   string    `json:"status"`
			Amount   int       `json:"amount"`
			Bonus    int       `json:"bonus"`
		} `json:"orders"`
	}
	decodeBody(t, call(portal, routes.PartnerWallet, session, "", "", 200), &wallet)
	if !wallet.Unavailable || wallet.Balance != 5000 || len(wallet.Orders) != 1 || wallet.Orders[0].Status != "paid" || wallet.Orders[0].Amount != 0 || wallet.Orders[0].Bonus != 20000 {
		t.Fatal("incorrect wallet after replay")
	}

	if !strings.Contains(call(portal, routes.PartnerMe, session, "", "", 200).Body.String(), `"cabinet_type":"pro"`) {
		t.Fatal("paid cabinet missing")
	}
	// A mixed checkout reserves the discount only after the link has been issued.
	paidUntil := *me.Until
	mixed := `{"price_rub":20000,"method":"invoice","bonus":3000}`
	call(portal, routes.PartnerOrder, session, mixed, uuid.NewString(), 200)
	call(portal, routes.PartnerOrder, session, mixed, uuid.NewString(), 409)
	decodeBody(t, call(managers, routes.ManagerPartnerWallet, manager, "", "", 200), &wallet)
	if wallet.Balance != 5000 || len(wallet.Orders) != 2 || wallet.Orders[0].Status != "pending" || wallet.Orders[0].Amount != 17000 {
		t.Fatal("unissued order should not reserve bonuses")
	}
	orderID := wallet.Orders[0].ID.String()
	decodeBody(t, call(portal, routes.PartnerMe, session, "", "", 200), &me)
	if !me.Until.Equal(paidUntil) {
		t.Fatal("unpaid invoice extended PRO")
	}

	// Another partner may have the same name, but cannot see or cancel this order.
	otherInput := strings.NewReplacer("9900000017", "9900000024", "000-00-01", "000-00-03", "70000000002", "70000000004").Replace(input)
	call(managers, routes.ManagerPartnerCreate, manager, otherInput, uuid.NewString(), 200)
	otherLogin := strings.Replace(login, "80000000001", "80000000003", 1)
	other := cookie(call(portal, routes.PartnerLogin, nil, otherLogin, uuid.NewString(), 200), partners.CookieName)
	decodeBody(t, call(portal, routes.PartnerWallet, other, "", "", 200), &wallet)
	if wallet.Balance != 0 || len(wallet.Orders) != 0 {
		t.Fatal("wallet exposed another partner's data")
	}
	call(portal, routes.PartnerCancel, other, `{"id":"`+orderID+`"}`, uuid.NewString(), 409)

	payment := func(action, url, key string, want int) {
		t.Helper()
		body := `{"id":"` + orderID + `","action":"` + action + `","url":"` + url + `"}`
		call(managers, routes.ManagerPartnerPayment, manager, body, key, want)
	}
	payment("link", "http://pay.example.invalid/order", uuid.NewString(), 400)
	payment("link", "https://pay.example.invalid/order", uuid.NewString(), 200)
	decodeBody(t, call(managers, routes.ManagerPartnerWallet, manager, "", "", 200), &wallet)
	if wallet.Balance != 2000 {
		t.Fatal("published link must reserve bonuses")
	}
	key = uuid.NewString()
	payment("confirm", "", key, 200)
	payment("confirm", "", key, 200)
	payment("cancel", "", uuid.NewString(), 409)
	const document = "https://pay.example.invalid/document"
	payment("document", document, uuid.NewString(), 200)
	if strings.Contains(call(portal, routes.PartnerWallet, other, "", "", 200).Body.String(), document) {
		t.Fatal("foreign document exposed")
	}
	decodeBody(t, call(portal, routes.PartnerWallet, session, "", "", 200), &wallet)
	if wallet.Balance != 2000 || len(wallet.Orders) != 2 || wallet.Orders[0].Status != "paid" || wallet.Orders[0].Document != document {
		t.Fatal("incorrect wallet after manual confirmation")
	}
	decodeBody(t, call(portal, routes.PartnerMe, session, "", "", 200), &me)
	if !me.Until.Equal(paidUntil.AddDate(1, 0, 0)) {
		t.Fatal("expected one additional paid year")
	}

	call(portal, routes.PartnerLogout, session, "{}", uuid.NewString(), 403, crossOrigin)
	call(portal, routes.PartnerMe, session, "", "", 200)
	cleared := cookie(call(portal, routes.PartnerLogout, session, "{}", uuid.NewString(), 200), partners.CookieName)
	if cleared.MaxAge >= 0 || cleared.Value != "" {
		t.Fatal("logout did not clear cookie")
	}
	call(portal, routes.PartnerMe, session, "", "", 401)
	call(managers, routes.ManagerPartnerDirectory, manager, "", "", 200)
	archiveKey := uuid.NewString()
	for range 2 {
		call(managers, routes.ManagerPartnerArchive, manager, "{}", archiveKey, 200)
	}
	call(managers, routes.ManagerPartnerWallet, manager, "", "", 404)
	call(managers, routes.ManagerPartnerDetail, manager, "", "", 404)

	// A demo has an actual login but no commercial profile or Platform access.
	createDemo := `{"name":"Practice","enabled":true,"demo":true,"password":"` + password + `"}`
	demoKey := uuid.NewString()
	decodeBody(t, call(managers, routes.ManagerPartnerCreate, manager, createDemo, demoKey, 200), &partner)
	if partner.CabinetType != partners.Demo || len(partner.Phones) != 1 || !strings.HasPrefix(partner.Phones[0], "7000") {
		t.Fatal("demo identity")
	}
	call(managers, routes.ManagerPartnerCreate, manager, createDemo, demoKey, 200)
	call(managers, routes.ManagerPartnerUpdate, manager, input, uuid.NewString(), 403)
	call(managers, routes.ManagerPartnerDetail, manager, "", "", 200)
	for _, route := range []routes.Route{routes.ManagerPartnerTrial, routes.ManagerPartnerWallet, routes.ManagerPartnerBonus, routes.ManagerPartnerReview, routes.ManagerPartnerPayment, routes.ManagerPartnerReminder, routes.ManagerPartnerLegal} {
		call(managers, route, manager, "{}", uuid.NewString(), 403)
	}
	demoLogin := `{"remember_device":true,"phone":"` + partner.Phones[0] + `","password":"` + password + `"}`
	demoCookie := cookie(call(portal, routes.PartnerLogin, nil, demoLogin, uuid.NewString(), 200), partners.CookieName)
	call(portal, routes.PartnerActivity, demoCookie, "", uuid.NewString(), 200)
	rec := call(portal, routes.PartnerMe, demoCookie, "", "", 200)
	if !strings.Contains(rec.Body.String(), `"cabinet_type":"test"`) || !strings.Contains(rec.Body.String(), `"trial_available":false`) {
		t.Fatal("unexpected test profile")
	}
	for _, route := range []routes.Route{routes.PartnerNotifications, routes.PartnerScope, routes.PartnerWallet, routes.PartnerOrder, routes.PartnerPromo, routes.PartnerTrial, routes.PartnerSubscription, routes.PartnerAccounting, routes.PartnerRequest, routes.PartnerCancel, routes.PartnerProTrial} {
		call(portal, route, demoCookie, "{}", uuid.NewString(), 403)
	}
	var clean bool
	err := pool.QueryRow(ctx, `SELECT NOT phones_pending AND plan_synced_at IS NULL AND NOT trial_used AND NOT EXISTS(SELECT FROM partner_orders WHERE partner_id=$1) AND NOT EXISTS(SELECT FROM partner_bonuses WHERE partner_id=$1) FROM partners WHERE id=$1`, partner.ID).Scan(&clean)
	if err != nil || !clean {
		t.Fatalf("demo not isolated: %v", err)
	}
	call(portal, routes.PartnerLogout, demoCookie, "{}", uuid.NewString(), 200)
	call(managers, routes.ManagerPartnerArchive, manager, "{}", uuid.NewString(), 200)
}
