package partnernotify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

// Only the local bot holds Telegram credentials. A proxy failure is not
// evidence that Telegram rejected the message.
func Relay(origin, secret string) (Sender, error) {
	return BotRelay(origin, secret, "")
}
func BotRelay(origin, secret, bot string) (Sender, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" || u.Port() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery || len(secret) < 32 {
		return nil, errors.New("invalid private delivery relay")
	}
	client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, id uuid.UUID, d partners.Delivery, m partners.TelegramMessage) Result {
		payload := struct {
			Partner     string
			Owner, Chat int64
			partners.TelegramMessage
		}{id.String(), d.Owner, d.Chat, m}
		raw, err := json.Marshal(payload)
		if err != nil {
			return Result{Status: "rejected"}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, origin+"/internal/send", bytes.NewReader(raw))
		if err != nil {
			return Result{Status: "rejected"}
		}
		req.Header.Set("Authorization", "Bearer "+secret)
		if bot != "" && bot != TestBot {
			req.Header.Set("X-Partner-Bot", bot)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			var network *net.OpError
			if errors.As(err, &network) && network.Op == "dial" {
				return Result{Status: "temporary"}
			}
			return Result{Status: "unknown"}
		}
		defer func() { _ = resp.Body.Close() }()
		var result Result
		if resp.StatusCode == 403 || resp.StatusCode == 404 {
			return Result{Status: "rejected"}
		}
		if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&result) != nil {
			return Result{Status: "unknown"}
		}
		return result
	}, nil
}
