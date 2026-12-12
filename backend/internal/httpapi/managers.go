package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/metrics"
)

func managers(deps Dependencies) http.Handler {
	h := &api{
		access:     employees.NewAccess(deps.Employees, deps.ManagerSessions, deps.Audit),
		sessions:   deps.ManagerSessions,
		audit:      deps.Audit,
		limiter:    deps.Limiter,
		trustProxy: deps.TrustProxy,
	}
	router := chi.NewRouter()
	router.Use(httpx.RequestID)
	router.Use(metrics.HTTPMiddleware)
	router.Use(httpx.Recover(deps.Logger))
	router.Use(httpx.AccessLog(deps.Logger))
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			next.ServeHTTP(w, r)
		})
	})
	router.Use(auth.CSRF(deps.ManagerOrigin))
	router.NotFound(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, httpx.NotFound("not found"))
	})
	router.MethodNotAllowed(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, httpx.InvalidArgument("method not allowed"))
	})
	staff := managerStaffHandler{access: h.access, origin: deps.ManagerOrigin}
	router.Method(apicontract.ManagerInvitationAccept.Method, apicontract.ManagerInvitationAccept.Path, staff.accept(deps.Limiter, deps.TrustProxy))
	router.Method(apicontract.ManagerLogin.Method, apicontract.ManagerLogin.Path, http.HandlerFunc(h.managerLogin))
	router.Group(func(r chi.Router) {
		r.Use(deps.ManagerSessions.Middleware)
		r.Method(apicontract.ManagerActivity.Method, apicontract.ManagerActivity.Path, http.HandlerFunc(h.managerActivity))
		r.Method(apicontract.ManagerLogout.Method, apicontract.ManagerLogout.Path, http.HandlerFunc(h.logout))
		r.Method(apicontract.ManagerMe.Method, apicontract.ManagerMe.Path, http.HandlerFunc(managerMe))
		r.Method(apicontract.ManagerInstallations.Method, apicontract.ManagerInstallations.Path, managerInstallations(deps.ManagerPlatform, deps.Employees))
		r.Method(apicontract.ManagerReview.Method, apicontract.ManagerReview.Path, managerInstallationReview(deps.ManagerPlatform))
		r.Method(apicontract.ManagerDealRetry.Method, apicontract.ManagerDealRetry.Path, managerInstallationDealRetry(deps.ManagerPlatform))
		r.Method(apicontract.ManagerOperation.Method, apicontract.ManagerOperation.Path, managerOperation(deps.ManagerPlatform))
		registerManagerAccounts(r, deps.ManagerPlatform)
		registerManagerMarket(r, deps.ManagerMarket, deps.ManagerSessions, deps.Audit, deps.Logger)
		registerManagerStaff(r, staff)
		if deps.Partners != nil && deps.PartnerBilling != nil {
			registerPartnerDirectory(r, deps)
		}
	})
	return router
}

func (h *api) managerLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		loginRequest
		RememberDevice json.RawMessage `json:"remember_device"`
	}
	if err := decodeJSON(r, &body); err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	var rememberDevice *bool
	switch string(body.RememberDevice) {
	case "":
	case "true", "false":
		remember := string(body.RememberDevice) == "true"
		rememberDevice = &remember
	default:
		httpx.WriteError(w, r, httpx.InvalidArgument("invalid request body"))
		return
	}
	h.loginEmployee(w, r, body.loginRequest, rememberDevice)
}

func (h *api) managerActivity(w http.ResponseWriter, r *http.Request) {
	principal, _ := auth.PrincipalFromContext(r.Context())
	if !principal.TracksActivity {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	expiresAt, err := h.sessions.ManagerActivity(r.Context(), principal.SessionID)
	if errors.Is(err, auth.ErrUnauthenticated) {
		httpx.WriteError(w, r, httpx.Unauthenticated("authentication required"))
		return
	}
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	if !expiresAt.IsZero() {
		cookie, err := r.Cookie(auth.ManagerCookieName)
		if err != nil {
			httpx.WriteError(w, r, httpx.Unauthenticated("authentication required"))
			return
		}
		h.sessions.SetManagerActivityCookie(w, cookie.Value, expiresAt)
	}
	w.WriteHeader(http.StatusNoContent)
}

func managerMe(w http.ResponseWriter, r *http.Request) {
	principal, _ := auth.PrincipalFromContext(r.Context())
	profile := toManagerMeDTO(principal.Account)
	profile.TracksActivity = principal.TracksActivity
	httpx.WriteJSON(w, http.StatusOK, profile)
}

func browserHosts(adminOrigin, managerOrigin string, admin, manager http.Handler) http.Handler {
	adminURL, _ := url.Parse(adminOrigin)
	managerURL, _ := url.Parse(managerOrigin)
	reject := httpx.RequestID(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		httpx.WriteError(w, r, httpx.NotFound("not found"))
	}))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case browserAuthorityMatches(r.Host, adminURL):
			admin.ServeHTTP(w, r)
		case browserAuthorityMatches(r.Host, managerURL):
			manager.ServeHTTP(w, r)
		default:
			reject.ServeHTTP(w, r)
		}
	})
}

func browserAuthorityMatches(authority string, origin *url.URL) bool {
	if origin == nil || origin.Host == "" {
		return false
	}
	if strings.EqualFold(authority, origin.Host) {
		return true
	}
	if origin.Port() != "" {
		return false
	}
	switch origin.Scheme {
	case "https":
		return strings.EqualFold(authority, origin.Host+":443")
	case "http":
		return strings.EqualFold(authority, origin.Host+":80")
	default:
		return false
	}
}
