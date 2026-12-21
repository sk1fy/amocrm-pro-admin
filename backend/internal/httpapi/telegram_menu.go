package httpapi

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/httpx"
)

type TelegramBilling interface {
	TelegramSummary(context.Context, partners.Partner, string) (string, error)
}
type menuAnswer struct {
	Text    string `json:"text"`
	Request int32  `json:"request_id,omitempty"`
	Groups  bool   `json:"groups,omitempty"`
}

func menuHandler(d *partners.Service, billing TelegramBilling, secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if len(secret) < 32 || subtle.ConstantTimeCompare([]byte(singleHeader(r.Header, "Authorization")), []byte("Bearer "+secret)) != 1 {
			w.WriteHeader(403)
			return
		}
		var c partners.BotCommand
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		if r.URL.RawQuery != "" || decodeJSON(r, &c) != nil {
			w.WriteHeader(400)
			return
		}
		ctx := r.Context()
		if c.Action == "lost" {
			if err := d.GroupLost(ctx, c.Chat, c.EventTime); err != nil {
				w.WriteHeader(503)
				return
			}
			w.WriteHeader(204)
			return
		}
		owner, err := d.BotOwner(ctx, c.User)
		if errors.Is(err, partners.ErrNotFound) {
			w.WriteHeader(403)
			return
		}
		if err != nil {
			w.WriteHeader(503)
			return
		}
		p := owner.Partner
		answer := menuAnswer{Groups: p.Pro && d.GroupsEnabled()}
		switch c.Action {
		case "menu":
			answer.Text = "Кабинет партнёра. Выберите, что показать."
		case "balance", "accounts":
			if billing == nil {
				w.WriteHeader(503)
				return
			}
			answer.Text, err = billing.TelegramSummary(ctx, p, c.Action)
			if err != nil {
				answer.Text = "Данные временно недоступны. Повторите запрос позже."
			}
		case "plan":
			answer.Text = "Базовый тариф. PRO не активен."
			if p.Pro {
				label, until := "PRO", p.PaidProUntil
				if p.CabinetType == partners.TrialPro {
					label, until = "Пробный PRO", p.TrialUntil
				}
				if until == nil {
					w.WriteHeader(503)
					return
				}
				answer.Text = label + " до " + until.In(time.FixedZone("MSK", 10800)).Format("02.01.2006 15:04") + " МСК"
			}
		case "pick", "share":
			answer.Request, err = d.GroupChoice(ctx, owner, c)
			switch {
			case errors.Is(err, partners.ErrDuplicateGroup):
				w.WriteHeader(204)
				return
			case errors.Is(err, partners.ErrProRequired):
				answer.Text = "Выбор группы доступен при активном PRO и настроенном подключении групп."
			case errors.Is(err, partners.ErrConflict) || errors.Is(err, partners.ErrInvalid):
				answer.Text = "Запрос недействителен. Выберите группу заново."
			case err != nil:
				w.WriteHeader(503)
				return
			case c.Action == "pick":
				answer.Text = "Добавьте бота в группу обычным участником. Выберите группу, которой управляете, и подтвердите её название в кабинете. На выбор есть 15 минут."
			default:
				answer.Text = "Группа выбрана. Подтвердите её в разделе «Уведомления» кабинета партнёра."
			}
		default:
			w.WriteHeader(400)
			return
		}
		// The partner can disconnect or change plan during the Platform request.
		latest, err := d.BotOwner(ctx, c.User)
		if err != nil && !errors.Is(err, partners.ErrNotFound) {
			w.WriteHeader(503)
			return
		}
		if err != nil || latest.Binding != owner.Binding || latest.Partner.CabinetType != p.CabinetType || latest.Partner.Version != p.Version || !sameDate(latest.Partner.TrialUntil, p.TrialUntil) || !sameDate(latest.Partner.PaidProUntil, p.PaidProUntil) {
			w.WriteHeader(403)
			return
		}
		httpx.WriteJSON(w, 200, answer)
	}
}
func sameDate(a, b *time.Time) bool {
	return a == nil && b == nil || a != nil && b != nil && a.Equal(*b)
}

func GroupVerifier(origin, secret string) (partners.GroupVerifier, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery ||
		(u.Scheme != "https" && (u.Scheme != "http" || u.Hostname() != "127.0.0.1")) || len(secret) < 32 {
		return nil, errors.New("invalid Telegram verifier configuration")
	}
	client := &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, proof partners.GroupProof) error {
		body, err := json.Marshal(proof)
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+"/internal/verify-group", bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+secret)
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err != nil {
			return errGroupUnavailable
		}
		defer func() { _ = res.Body.Close() }()
		if res.StatusCode == 409 {
			return partners.ErrGroupRights
		}
		if res.StatusCode != 204 {
			return errGroupUnavailable
		}
		return nil
	}, nil
}

var errGroupUnavailable = errors.New("group verification unavailable")
