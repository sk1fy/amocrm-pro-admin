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

	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

func registerManagerMarket(router chi.Router, store *managermarket.Store, logger *slog.Logger) {
	// Manager client access is domain-wide under clients.read.
	for _, route := range []apicontract.Route{
		apicontract.ManagerMarketCatalog, apicontract.ManagerMarketAccounts, apicontract.ManagerMarketAccountWidgets,
	} {
		router.Method(route.Method, route.Path, managerMarketRead(store, logger, route))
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
		if len(values) != 1 || (key != "limit" && key != "cursor" && !slices.Contains(allowed, key)) {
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
	return managermarket.List{Limit: limit, Cursor: query.Get("cursor")}, nil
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
		list, err := marketList(query, "revision", "as_of")
		if err != nil {
			return nil, err
		}
		snapshot, err := requestedMarketSnapshot(query)
		if err != nil {
			return nil, err
		}
		return store.ForAccountSnapshot(r.Context(), id, snapshot, list)
	}
}
