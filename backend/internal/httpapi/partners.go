package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	routes "github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnerbilling"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/metrics"
)

type partnerHandler struct {
	directory    *partners.Service
	billing      *partnerbilling.Service
	trustProxy   bool
	portalOrigin string
}

func withPartnerHost(deps Dependencies, other http.Handler) http.Handler {
	origin, _ := url.Parse(deps.PartnerOrigin)
	h := partnerHandler{directory: deps.Partners, billing: deps.PartnerBilling, trustProxy: deps.TrustProxy}
	router := chi.NewRouter()
	router.Use(httpx.RequestID, metrics.HTTPMiddleware, httpx.Recover(deps.Logger), httpx.AccessLog(deps.Logger), auth.CSRF(deps.PartnerOrigin))
	for _, route := range []routes.Route{routes.PartnerLogin, routes.PartnerLogout, routes.PartnerTelegram, routes.PartnerTelegramCommand, routes.PartnerNotifications, routes.PartnerActivity, routes.PartnerMe, routes.PartnerScope, routes.PartnerWallet, routes.PartnerTrial, routes.PartnerSubscription, routes.PartnerProTrial, routes.PartnerAccounting, routes.PartnerPromo, routes.PartnerRequest, routes.PartnerOrder, routes.PartnerCancel} {
		router.MethodFunc(route.Method, route.Path, func(w http.ResponseWriter, r *http.Request) {
			data, err := h.portal(w, r, route)
			writePartnerResponse(w, r, data, err)
		})
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !browserAuthorityMatches(r.Host, origin) {
			other.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		router.ServeHTTP(w, r)
	})
}

func registerPartnerDirectory(r chi.Router, deps Dependencies) {
	h := partnerHandler{directory: deps.Partners, billing: deps.PartnerBilling, portalOrigin: deps.PartnerOrigin}
	for _, route := range []routes.Route{routes.ManagerPartnerOverview, routes.ManagerPartnerPending, routes.ManagerPartnerLegal, routes.ManagerPartnerArchive, routes.ManagerPartnerReminder, routes.ManagerPartnerDirectory, routes.ManagerPartnerCreate, routes.ManagerPartnerDetail, routes.ManagerPartnerUpdate, routes.ManagerPartnerTrial, routes.ManagerPartnerWallet, routes.ManagerPartnerBonus, routes.ManagerPartnerReview, routes.ManagerPartnerPayment} {
		r.MethodFunc(route.Method, route.Path, func(w http.ResponseWriter, r *http.Request) {
			principal, ok := auth.PrincipalFromContext(r.Context())
			if !ok || principal.Audience != auth.Managers || !slices.Contains(principal.Account.ManagerGrants, auth.GrantIdentityManage) || !slices.Contains(principal.Account.ManagerGrants, auth.GrantClientsRenew) {
				httpx.WriteError(w, r, httpx.Forbidden("Нет доступа к партнёрам."))
				return
			}
			data, err := h.manager(r, route, principal)
			writePartnerResponse(w, r, data, err)
		})
	}
}

var errPromoUnavailable = errors.New("partner promo unavailable")

func writePartnerResponse(w http.ResponseWriter, r *http.Request, data any, err error) {
	var safe error
	switch {
	case err == nil:
		if data == nil {
			data = map[string]bool{"ok": true}
		}
		httpx.WriteJSON(w, http.StatusOK, data)
		return
	case errors.Is(err, partners.ErrGroupRights):
		safe = httpx.Conflict("Проверьте название группы и разрешение боту писать в неё. Telegram может скрывать от бота права анонимного администратора. Получатель не изменился.")
	case errors.Is(err, errGroupUnavailable):
		safe = httpx.BackendUnavailable("Telegram временно недоступен. Повторите проверку позже.")
	case errors.Is(err, errPromoUnavailable):
		safe = httpx.Conflict("Код недоступен. Проверьте написание, лимит в 10 кодов или выберите другой код.")
	case errors.Is(err, partners.ErrProRequired):
		safe = httpx.Forbidden("Для этого уведомления нужен PRO.")
	case errors.Is(err, partners.ErrDemo):
		safe = httpx.Forbidden("Действие недоступно в тестовом кабинете.")
	case errors.Is(err, partners.ErrInvalid):
		safe = httpx.InvalidArgument("Проверьте заполненные поля.")
	case errors.Is(err, partners.ErrUnauthenticated):
		safe = httpx.Unauthenticated("Нужен вход в кабинет.")
	case errors.Is(err, partners.ErrRateLimited):
		safe = httpx.RateLimited("Слишком много попыток. Повторите позже.")
	case errors.Is(err, managerplatform.ErrForbidden):
		safe = httpx.Forbidden("Для изменения промокодов нужен действующий PRO.")
	case errors.Is(err, managerplatform.ErrPurchaseRejected):
		safe = httpx.Error{Status: http.StatusConflict, Code: "purchase_rejected", Message: "Продление отклонено. Резерв бонусов снят. Если деньги уже перечислены, свяжитесь с менеджером для сверки."}
	case errors.Is(err, partners.ErrConflict), errors.Is(err, managerplatform.ErrConflict):
		safe = httpx.Conflict("Операция недоступна. Проверьте данные и обновите страницу.")
	case errors.Is(err, partners.ErrNotFound), errors.Is(err, pgx.ErrNoRows):
		safe = httpx.NotFound("Запись не найдена.")
	case errors.Is(err, partners.ErrLegalUnavailable), errors.Is(err, managerplatform.ErrUnavailable):
		safe = httpx.BackendUnavailable("Данные платформы временно недоступны.")
	default:
		safe = httpx.Internal()
	}
	httpx.WriteError(w, r, safe)
}

func partnerKey(r *http.Request) (uuid.UUID, error) {
	if r.Method == http.MethodGet {
		return uuid.Nil, nil
	}
	raw := singleHeader(r.Header, "Idempotency-Key")
	key, err := uuid.Parse(raw)
	if err != nil || key == uuid.Nil || key.String() != raw {
		return uuid.Nil, partners.ErrInvalid
	}
	return key, nil
}

func profile(p partners.Partner) any {
	legalName := ""
	if p.Legal != nil {
		legalName = p.Legal.Name
	}
	until := p.PaidProUntil
	if until == nil || p.TrialUntil != nil && p.TrialUntil.After(*until) {
		until = p.TrialUntil
	}
	return struct {
		LegalName       string               `json:"legal_name,omitempty"`
		Notifications   map[string]bool      `json:"notifications"`
		TracksActivity  bool                 `json:"tracks_activity"`
		CabinetType     partners.CabinetType `json:"cabinet_type"`
		ID              uuid.UUID            `json:"id"`
		Name            string               `json:"name"`
		Phones          []string             `json:"phones"`
		INN             string               `json:"inn"`
		AccountingEmail string               `json:"accounting_email"`
		Pro             bool                 `json:"pro"`
		Until           *time.Time           `json:"pro_until"`
		Trial           bool                 `json:"trial_available"`
	}{legalName, p.NotificationSettings(), p.TracksActivity, p.CabinetType, p.ID, p.Name, p.Phones, p.INN, p.AccountingEmail, p.Pro, until, p.CabinetType == partners.Simple && !p.TrialUsed}
}

func (h partnerHandler) portal(w http.ResponseWriter, r *http.Request, route routes.Route) (any, error) {
	ctx := r.Context()
	key, err := partnerKey(r)
	if err != nil || r.URL.RawQuery != "" {
		return nil, partners.ErrInvalid
	}
	if route == routes.PartnerLogin {
		var in struct {
			RememberDevice json.RawMessage `json:"remember_device"`
			Phone          string          `json:"phone"`
			Password       string          `json:"password"`
		}
		if decodeJSON(r, &in) != nil {
			return nil, partners.ErrInvalid
		}
		rememberDevice, valid := parseRememberDevice(in.RememberDevice)
		if !valid {
			return nil, partners.ErrInvalid
		}
		_, cookie, err := h.directory.Login(ctx, in.Phone, in.Password, (&api{trustProxy: h.trustProxy}).clientIP(r), rememberDevice)
		if err == nil {
			http.SetCookie(w, cookie)
		}
		return nil, err
	}
	cookie, err := r.Cookie(partners.CookieName)
	if err != nil {
		return nil, partners.ErrUnauthenticated
	}
	if route == routes.PartnerActivity {
		renewed, err := h.directory.Activity(ctx, cookie.Value)
		if err == nil && renewed != nil {
			http.SetCookie(w, renewed)
		}
		return nil, err
	}
	if route == routes.PartnerLogout {
		err = h.directory.Logout(ctx, cookie.Value)
		if err == nil {
			http.SetCookie(w, h.directory.ClearCookie())
		}
		return nil, err
	}
	p, err := h.directory.Lookup(ctx, cookie.Value)
	if err != nil {
		return nil, err
	}
	if p.CabinetType == partners.Demo && route != routes.PartnerMe {
		return nil, partners.ErrDemo
	}
	switch route {
	case routes.PartnerMe:
		return profile(p), nil
	case routes.PartnerScope:
		return h.billing.Scope(ctx, p)
	case routes.PartnerWallet:
		return h.billing.Wallet(ctx, p.ID, true)
	case routes.PartnerTelegram, routes.PartnerTelegramCommand:
		var in partners.TelegramCommand
		if route == routes.PartnerTelegramCommand && decodeJSON(r, &in) != nil {
			return nil, partners.ErrInvalid
		}
		return h.directory.Telegram(ctx, p.ID, cookie.Value, key, in)
	case routes.PartnerNotifications:
		var in struct {
			Topic   string `json:"topic"`
			Enabled *bool  `json:"enabled"`
		}
		if decodeJSON(r, &in) != nil || in.Enabled == nil {
			return nil, partners.ErrInvalid
		}
		_, err = h.directory.Notification(ctx, p.ID, in.Topic, *in.Enabled, key.String())
	case routes.PartnerAccounting:
		var in struct {
			Email *string `json:"email"`
		}
		if decodeJSON(r, &in) != nil || in.Email == nil {
			return nil, partners.ErrInvalid
		}
		_, err = h.directory.AccountingEmail(ctx, p.ID, *in.Email, key.String())
	case routes.PartnerProTrial:
		if decodeJSON(r, &struct{}{}) != nil {
			return nil, partners.ErrInvalid
		}
		_, err = h.directory.Trial(ctx, uuid.Nil, p.ID, 14, key.String())
	case routes.PartnerPromo:
		var in struct {
			Code    string `json:"code"`
			Enabled *bool  `json:"enabled"`
		}
		// Platform checks a prior receipt before checking the synced PRO expiry.
		// A new intent still requires PRO, even with a previously used code.
		if decodeJSON(r, &in) != nil || in.Code == "" {
			return nil, partners.ErrInvalid
		}
		action := "create"
		if in.Enabled != nil {
			action = "toggle"
		}
		_, err = h.billing.Promo(ctx, p.ID, action, strings.ToUpper(strings.TrimSpace(in.Code)), in.Enabled, key)
		if action == "create" && errors.Is(err, managerplatform.ErrConflict) {
			return nil, errPromoUnavailable
		}
	case routes.PartnerTrial, routes.PartnerSubscription, routes.PartnerRequest:
		var in struct {
			Episode uuid.UUID `json:"episode_id"`
		}
		if decodeJSON(r, &in) != nil || in.Episode == uuid.Nil {
			return nil, partners.ErrInvalid
		}
		switch route {
		case routes.PartnerTrial:
			err = h.billing.Trial(ctx, p, in.Episode, key)
		case routes.PartnerSubscription:
			err = h.billing.Subscription(ctx, p, in.Episode, key)
		default:
			err = h.billing.Execute(ctx, p, partnerbilling.Command{Actor: p.ID, Key: key, Kind: "request", Episode: &in.Episode})
		}
	case routes.PartnerOrder:
		var in struct {
			Places      *int       `json:"places"`
			PlacesUntil *time.Time `json:"places_until"`
			Episode     *uuid.UUID `json:"episode_id"`
			Price       int        `json:"price_rub"`
			Bonus       *int       `json:"bonus"`
			Method      string     `json:"method"`
		}
		if decodeJSON(r, &in) != nil || in.Bonus == nil {
			return nil, partners.ErrInvalid
		}
		places := 0
		if in.Places != nil {
			places = *in.Places
			if places != 3 && places != 5 {
				return nil, partners.ErrInvalid
			}
		}
		err = h.billing.Execute(ctx, p, partnerbilling.Command{Actor: p.ID, Key: key, Kind: "order", Places: places, PlacesUntil: in.PlacesUntil, Episode: in.Episode, Price: in.Price, Bonus: *in.Bonus, Method: in.Method})
	case routes.PartnerCancel:
		var in struct {
			ID uuid.UUID `json:"id"`
		}
		if decodeJSON(r, &in) != nil || in.ID == uuid.Nil {
			return nil, partners.ErrInvalid
		}
		err = h.billing.Execute(ctx, p, partnerbilling.Command{Actor: p.ID, Key: key, Kind: "cancel", ID: in.ID})
	default:
		return nil, partners.ErrNotFound
	}
	return nil, err
}

func (h partnerHandler) manager(r *http.Request, route routes.Route, actor auth.Principal) (any, error) {
	ctx := r.Context()
	if route == routes.ManagerPartnerPending && r.URL.RawQuery == "" {
		return h.billing.Pending(ctx)
	}
	if route == routes.ManagerPartnerOverview {
		n, err := managerStaffLimit(r)
		if err != nil || !managerStaffQueries(r, "cursor", "limit") {
			return nil, partners.ErrInvalid
		}
		page, err := h.directory.List(ctx, "", r.URL.Query().Get("cursor"), n)
		if err != nil {
			return nil, err
		}
		return h.billing.Overview(ctx, page)
	}
	if route == routes.ManagerPartnerDirectory {
		n, err := managerStaffLimit(r)
		if err != nil || !managerStaffQueries(r, "limit", "cursor", "search") {
			return nil, partners.ErrInvalid
		}
		q := r.URL.Query()
		return h.directory.List(ctx, q.Get("search"), q.Get("cursor"), n)
	}
	key, err := partnerKey(r)
	if err != nil || r.URL.RawQuery != "" {
		return nil, partners.ErrInvalid
	}
	var id uuid.UUID
	if route != routes.ManagerPartnerCreate {
		id, err = uuid.Parse(chi.URLParam(r, "id"))
		if err != nil || id == uuid.Nil {
			return nil, partners.ErrInvalid
		}
	}
	var p partners.Partner
	if route != routes.ManagerPartnerCreate && route != routes.ManagerPartnerUpdate && route != routes.ManagerPartnerArchive {
		p, err = h.directory.Get(ctx, id)
		if err != nil {
			return nil, err
		}
		if p.CabinetType == partners.Demo && route != routes.ManagerPartnerDetail {
			return nil, partners.ErrDemo
		}
	}
	switch route {
	case routes.ManagerPartnerDetail:
		report, err := h.billing.Overview(ctx, partners.Page{Items: []partners.Partner{p}})
		if err != nil {
			return nil, err
		}
		if len(report.Items) == 0 {
			return nil, partners.ErrNotFound
		}
		return struct {
			partners.Partner
			PortalOrigin  string          `json:"portal_origin"`
			Installations json.RawMessage `json:"installations"`
		}{p, h.portalOrigin, report.Items[0].Installations}, nil
	case routes.ManagerPartnerArchive, routes.ManagerPartnerLegal:
		var in struct{}
		if decodeJSON(r, &in) != nil {
			return nil, partners.ErrInvalid
		}
		if route == routes.ManagerPartnerArchive {
			return nil, h.directory.Archive(ctx, actor.EmployeeID, id, key.String())
		}
		return h.directory.RefreshLegal(ctx, actor.EmployeeID, id, key.String())
	case routes.ManagerPartnerWallet:
		wallet, err := h.billing.Wallet(ctx, id, true)
		wallet.Clients = []managerplatform.Referral{}
		return wallet, err
	case routes.ManagerPartnerCreate, routes.ManagerPartnerUpdate:
		var input struct {
			partners.Input
			Enabled *bool `json:"enabled"`
		}
		if decodeJSON(r, &input) != nil || input.Enabled == nil {
			return nil, partners.ErrInvalid
		}
		input.Input.Enabled = *input.Enabled
		return h.directory.Save(ctx, actor.EmployeeID, id, input.Input, key.String())
	case routes.ManagerPartnerTrial:
		var in struct {
			Days *int `json:"days"`
		}
		if decodeJSON(r, &in) != nil || in.Days == nil {
			return nil, partners.ErrInvalid
		}
		return h.directory.Trial(ctx, actor.EmployeeID, id, *in.Days, key.String())
	}
	cmd := partnerbilling.Command{Actor: actor.EmployeeID, ActorName: actor.Account.Name, Key: key}
	switch route {
	case routes.ManagerPartnerBonus:
		var in struct {
			Amount int    `json:"amount"`
			Detail string `json:"detail"`
		}
		if decodeJSON(r, &in) != nil {
			return nil, partners.ErrInvalid
		}
		cmd.Kind, cmd.Amount, cmd.Detail = "bonus", in.Amount, in.Detail
	case routes.ManagerPartnerReminder:
		var in struct {
			Episode uuid.UUID  `json:"episode_id"`
			Until   *time.Time `json:"paid_until"`
		}
		if decodeJSON(r, &in) != nil || in.Episode == uuid.Nil || in.Until == nil {
			return nil, partners.ErrInvalid
		}
		cmd.Kind, cmd.Episode, cmd.Until = "reminder", &in.Episode, in.Until
	case routes.ManagerPartnerReview:
		var in struct {
			Episode  uuid.UUID `json:"episode_id"`
			Approved *bool     `json:"approved"`
		}
		if decodeJSON(r, &in) != nil || in.Episode == uuid.Nil {
			return nil, partners.ErrInvalid
		}
		cmd.Kind, cmd.Episode, cmd.Approved = "review", &in.Episode, in.Approved
	case routes.ManagerPartnerPayment:
		var in struct {
			ID     uuid.UUID `json:"id"`
			Action string    `json:"action"`
			URL    string    `json:"url"`
		}
		if decodeJSON(r, &in) != nil || in.ID == uuid.Nil {
			return nil, partners.ErrInvalid
		}
		cmd.Kind, cmd.ID, cmd.Action, cmd.URL = "payment", in.ID, in.Action, in.URL
	default:
		return nil, partners.ErrInvalid
	}
	return nil, h.billing.Execute(ctx, p, cmd)
}
