package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/sk1fy/amocrm-pro-admin/internal/adapter"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

func (h *api) externalWidgetDiagnostics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.RawQuery != "" || r.URL.ForceQuery || r.ContentLength != 0 || len(r.TransferEncoding) > 0 {
		httpx.WriteError(w, r, httpx.InvalidArgument("unexpected query or body"))
		return
	}
	var accountID *int64
	if raw := chi.URLParam(r, "account_id"); raw != "" {
		id, err := parseAccountIDParam(raw)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		accountID = &id
	}
	backend, _ := h.registry.Adapter("core")
	reader, ok := backend.(adapter.ExternalWidgetReader)
	if !ok {
		httpx.WriteError(w, r, httpx.BackendUnavailable("external widget diagnostics unavailable"))
		return
	}
	rows, err := reader.ExternalWidgets(r.Context(), adminActor(r), accountID)
	if err != nil {
		httpx.WriteError(w, r, httpx.BackendUnavailable("external widget diagnostics unavailable"))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, struct {
		Items []adapter.ExternalWidget `json:"items"`
	}{Items: rows})
}
