package httpapi

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnernotify"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

func noticeJournal(j partnernotify.Journal) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		invalid := func() {
			httpx.WriteError(w, r, httpx.InvalidArgument("Проверьте фильтры журнала."))
		}
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err != nil {
			invalid()
			return
		}
		var cursor *uuid.UUID
		for key, v := range q {
			if len(v) != 1 || (key != "cursor" && key != "status") {
				invalid()
				return
			}
			if key == "cursor" {
				id, e := uuid.Parse(v[0])
				if e != nil || id.String() != v[0] || id == uuid.Nil {
					invalid()
					return
				}
				cursor = &id
			}
		}
		report, err := j.Read(r.Context(), q.Get("status"), cursor)
		if errors.Is(err, partnernotify.ErrFilter) {
			invalid()
			return
		}
		if err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		httpx.WriteJSON(w, 200, report)
	}
}
