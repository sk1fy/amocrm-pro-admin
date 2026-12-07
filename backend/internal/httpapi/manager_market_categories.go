package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

func managerMarketCategoryChange(store *managermarket.Store, sessions *auth.Service, audits *audit.Store, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !requireManagerGrant(w, r, auth.GrantClientsRead) || !requireManagerGrant(w, r, auth.GrantCatalogManage) {
			return
		}
		if store == nil || sessions == nil || audits == nil {
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
			return
		}
		commandID, validID := managerUUID(singleHeader(r.Header, "Idempotency-Key"))
		var body struct {
			Action     string `json:"action"`
			Revision   *int64 `json:"revision"`
			Code       string `json:"code,omitempty"`
			Name       string `json:"name,omitempty"`
			WidgetCode string `json:"widget_code,omitempty"`
		}
		if !validID || decodeJSON(r, &body) != nil || body.Revision == nil {
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket category change"))
			return
		}
		change := managermarket.CategoryChange{
			Action: body.Action, Revision: *body.Revision, Code: body.Code, Name: body.Name, WidgetCode: body.WidgetCode,
		}
		result, err := store.ChangeCategory(r.Context(), sessions, audits, managerStaffSession(r), commandID, change,
			audit.Event{RequestID: httpx.RequestIDFromContext(r.Context()), IP: auth.ClientIP(r)})
		switch {
		case err == nil:
			httpx.WriteJSON(w, http.StatusOK, result)
		case errors.Is(err, managermarket.ErrInvalid):
			httpx.WriteError(w, r, httpx.InvalidArgument("invalid amoMarket category change"))
		case errors.Is(err, auth.ErrUnauthenticated):
			httpx.WriteError(w, r, httpx.Unauthenticated("authentication required"))
		case errors.Is(err, managermarket.ErrPreferenceDenied):
			httpx.WriteError(w, r, httpx.Forbidden("amoMarket category editing unavailable"))
		case errors.Is(err, managermarket.ErrNotFound):
			httpx.WriteError(w, r, httpx.NotFound("amoMarket widget or category not found"))
		case errors.Is(err, managermarket.ErrSnapshotChanged):
			httpx.WriteErrorDetails(w, r, httpx.Conflict("amoMarket catalog changed"), map[string]any{"code": "version_conflict"})
		case errors.Is(err, managermarket.ErrCategoryInUse):
			httpx.WriteErrorDetails(w, r, httpx.Conflict("amoMarket category in use"), map[string]any{"code": "category_in_use"})
		case errors.Is(err, managermarket.ErrPreferenceReplay):
			httpx.WriteErrorDetails(w, r, httpx.Conflict("idempotency key already used"), map[string]any{"code": "idempotency_conflict"})
		case errors.Is(err, context.DeadlineExceeded):
			httpx.WriteError(w, r, httpx.BackendTimeout("amoMarket category change timed out"))
		default:
			if logger != nil {
				logger.WarnContext(r.Context(), "amoMarket category write failed", "request_id", httpx.RequestIDFromContext(r.Context()))
			}
			httpx.WriteError(w, r, httpx.BackendUnavailable("amoMarket unavailable"))
		}
	}
}
