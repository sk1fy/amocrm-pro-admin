package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

func registerManagerMarket(router chi.Router, store *managermarket.Store, sessions *auth.Service, audits *audit.Store, logger *slog.Logger) {
	// Manager client access is domain-wide under clients.read.
	for _, route := range []apicontract.Route{
		apicontract.ManagerMarketCatalog, apicontract.ManagerMarketAccounts, apicontract.ManagerMarketAccountWidgets,
	} {
		router.Method(route.Method, route.Path, managerMarketRead(store, logger, route))
	}
	route := apicontract.ManagerMarketPreferencesSet
	router.Method(route.Method, route.Path, managerMarketPreferencesSet(store, sessions, audits, logger))
	route = apicontract.ManagerMarketCategoryChange
	router.Method(route.Method, route.Path, managerMarketCategoryChange(store, sessions, audits, logger))
}

func managerMarketPreferencesSet(store *managermarket.Store, sessions *auth.Service, audits *audit.Store, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireManagerGrant(w, r, auth.GrantClientsRead) || !requireManagerGrant(w, r, auth.GrantCatalogManage) {
			return
		}
		if store == nil || audits == nil {
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
			return
		}
		version, validVersion := managerReviewVersion(singleHeader(r.Header, "If-Match"))
		key, err := uuid.Parse(singleHeader(r.Header, "Idempotency-Key"))
		var patch managermarket.PreferencePatch
		if !validVersion || err != nil || key == uuid.Nil || decodeJSON(r, &patch) != nil {
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket preference"))
			return
		}
		result, err := store.SetPreferences(r.Context(), sessions, audits, managermarket.PreferenceCommand{
			Code: chi.URLParam(r, "code"), SessionID: managerStaffSession(r), ID: key, Version: version, Patch: patch,
			Event: audit.Event{RequestID: httpx.RequestIDFromContext(r.Context()), IP: auth.ClientIP(r)},
		})
		switch {
		case err == nil:
			w.Header().Set("ETag", `"`+strconv.FormatInt(result.Version, 10)+`"`)
			httpx.WriteJSON(w, http.StatusOK, result)
		case errors.Is(err, managermarket.ErrInvalid):
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket preference"))
		case errors.Is(err, auth.ErrUnauthenticated):
			httpx.WriteError(w, r, httpx.Unauthenticated("authentication required"))
		case errors.Is(err, managermarket.ErrPreferenceDenied), errors.Is(err, managermarket.ErrPreferencesDisabled):
			httpx.WriteError(w, r, httpx.Forbidden("amoMarket preference editing unavailable"))
		case errors.Is(err, managermarket.ErrNotFound):
			httpx.WriteError(w, r, httpx.NotFound("amoMarket widget not found"))
		case errors.Is(err, managermarket.ErrPreferenceVersion):
			httpx.WriteErrorDetails(w, r, httpx.Conflict("amoMarket preference changed"), map[string]any{
				"code": "version_conflict", "current_version": result.Version, "current": result,
			})
		case errors.Is(err, managermarket.ErrPreferenceReplay):
			httpx.WriteErrorDetails(w, r, httpx.Conflict("idempotency key already used"), map[string]any{"code": "idempotency_conflict"})
		case errors.Is(err, context.DeadlineExceeded):
			httpx.WriteError(w, r, httpx.BackendTimeout("amoMarket preference timed out"))
		default:
			if logger != nil {
				logger.WarnContext(r.Context(), "amoMarket preference write failed", "request_id", httpx.RequestIDFromContext(r.Context()))
			}
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
		}
	}
}

func managerMarketRead(store *managermarket.Store, logger *slog.Logger, route apicontract.Route) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireManagerGrant(w, r, auth.GrantClientsRead) {
			return
		}
		if store == nil {
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
			return
		}
		query, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket filters"))
			return
		}
		data, err := readManagerMarket(r, route, store, query)
		switch {
		case err == nil:
			httpx.WriteJSON(w, http.StatusOK, data)
		case errors.Is(err, managermarket.ErrInvalid):
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket filters"))
		case errors.Is(err, managermarket.ErrSnapshotChanged):
			httpx.WriteError(w, r, httpx.Conflict("amoMarket snapshot changed"))
		case errors.Is(err, managermarket.ErrNotFound):
			httpx.WriteError(w, r, httpx.NotFound("amoMarket widget not found"))
		case errors.Is(err, context.DeadlineExceeded):
			httpx.WriteError(w, r, httpx.BackendTimeout("amoMarket read timed out"))
		default:
			if logger != nil {
				logger.WarnContext(r.Context(), "amoMarket read failed", "route", route.Path, "request_id", httpx.RequestIDFromContext(r.Context()))
			}
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
		}
	}
}

func marketList(query url.Values, allowed ...string) (managermarket.List, error) {
	for key, values := range query {
		if len(values) != 1 || (key != "limit" && key != "cursor" && key != "page" && !slices.Contains(allowed, key)) {
			return managermarket.List{}, managermarket.ErrInvalid
		}
	}
	limit := 25
	if query.Has("limit") {
		value, err := strconv.Atoi(query.Get("limit"))
		if err != nil || value < 1 || value > 100 {
			return managermarket.List{}, managermarket.ErrInvalid
		}
		limit = value
	}
	list := managermarket.List{Limit: limit, Cursor: query.Get("cursor")}
	if query.Has("page") {
		page, err := strconv.ParseInt(query.Get("page"), 10, 32)
		if err != nil || page < 1 {
			return managermarket.List{}, managermarket.ErrInvalid
		}
		list.Page = int(page)
	}
	return list, nil
}

func requestedMarketSnapshot(query url.Values) (*managermarket.Snapshot, error) {
	if !query.Has("as_of") && !query.Has("revision") {
		return nil, nil
	}
	revision, revErr := strconv.ParseInt(query.Get("revision"), 10, 64)
	asOf, dateErr := time.Parse(time.RFC3339Nano, query.Get("as_of"))
	if revErr != nil || dateErr != nil || revision < 1 {
		return nil, managermarket.ErrInvalid
	}
	return &managermarket.Snapshot{Revision: revision, AsOf: asOf}, nil
}

func readManagerMarket(r *http.Request, route apicontract.Route, store *managermarket.Store, query url.Values) (any, error) {
	switch route {
	case apicontract.ManagerMarketCatalog:
		list, err := marketList(query, "q", "category", "mark", "sort")
		if err != nil {
			return nil, err
		}
		sort := query.Get("sort")
		if sort == "" {
			sort = "current"
		}
		return store.Catalog(r.Context(), managermarket.CatalogFilter{
			List: list, Query: strings.TrimSpace(query.Get("q")), Category: query.Get("category"),
			Mark: query.Get("mark"), Sort: sort,
		})
	case apicontract.ManagerMarketAccounts:
		list, err := marketList(query, "state", "revision", "as_of")
		if err != nil {
			return nil, err
		}
		snapshot, err := requestedMarketSnapshot(query)
		if err != nil {
			return nil, err
		}
		return store.Accounts(r.Context(), chi.URLParam(r, "code"), query.Get("state"), snapshot, list)
	default:
		id, ok := managerUUID(chi.URLParam(r, "id"))
		if !ok {
			return nil, managermarket.ErrInvalid
		}
		list, err := marketList(query, "revision", "as_of", "presence", "in_portrait", "exclude_ours")
		if err != nil {
			return nil, err
		}
		snapshot, err := requestedMarketSnapshot(query)
		if err != nil {
			return nil, err
		}
		portrait := query.Get("in_portrait")
		excludeOurs := query.Get("exclude_ours")
		if (query.Has("in_portrait") && portrait != "true") || (query.Has("exclude_ours") && excludeOurs != "true") {
			return nil, managermarket.ErrInvalid
		}
		return store.FilterAccountSnapshot(r.Context(), id, snapshot, managermarket.AccountWidgetFilter{
			List: list, Presence: query.Get("presence"), Portrait: portrait == "true", ExcludeOurs: excludeOurs == "true",
		})
	}
}
