package httpapi

import (
	"crypto/subtle"
	"errors"
	"net/http"

	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

// WithTelegram runs only on the private management listener.
func WithTelegram(other http.Handler, directory *partners.Service, billing TelegramBilling, secret string) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/", other)
	mux.HandleFunc("POST /internal/v1/telegram/menu", menuHandler(directory, billing, secret))
	mux.HandleFunc("POST /internal/v1/telegram/start", func(w http.ResponseWriter, r *http.Request) {
		if len(secret) < 32 || subtle.ConstantTimeCompare([]byte(singleHeader(r.Header, "Authorization")), []byte("Bearer "+secret)) != 1 {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var in partners.TelegramStart
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if r.URL.RawQuery != "" || decodeJSON(r, &in) != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		err := directory.StartTelegram(r.Context(), in)
		switch {
		case err == nil:
			w.WriteHeader(http.StatusNoContent)
		case errors.Is(err, partners.ErrConflict), errors.Is(err, partners.ErrInvalid):
			w.WriteHeader(http.StatusConflict)
		default:
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	})
	return mux
}
