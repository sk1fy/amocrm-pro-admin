package partners

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Legal struct {
	Name      string    `json:"name"`
	KPP       string    `json:"kpp"`
	OGRN      string    `json:"ogrn"`
	Address   string    `json:"address"`
	Status    string    `json:"status"`
	UpdatedAt time.Time `json:"updated_at"`
}

type legalClient struct {
	token  string
	client *http.Client
}

// ConfigureLegal enables explicit manager lookups. Call once before serving.
func (s *Service) ConfigureLegal(token string) {
	s.legal = nil
	if token = strings.TrimSpace(token); token != "" {
		s.legal = &legalClient{token: token, client: &http.Client{
			Timeout:       s.timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}}
	}
}

// RefreshLegal stores only the fields used for billing, never the upstream
// payload. No database connection is held across the external request.
func (s *Service) RefreshLegal(ctx context.Context, actorID, id uuid.UUID, key string) (Partner, error) {
	commandID, err := uuid.Parse(key)
	if id == uuid.Nil || actorID == uuid.Nil || err != nil || commandID == uuid.Nil || key != commandID.String() {
		return Partner{}, ErrInvalid
	}
	c := command{Actor: actorID, Target: id, Kind: "legal"}
	lookup, stop := context.WithTimeout(ctx, s.timeout)
	var replay bool
	err = s.pool.QueryRow(lookup, `SELECT EXISTS(SELECT FROM partner_actions WHERE actor_id=$1 AND command_id=$2)`, actorID, commandID).Scan(&replay)
	stop()
	if err != nil {
		return Partner{}, fmt.Errorf("read legal command receipt: %w", err)
	}
	var profile Partner
	var legal Legal
	if !replay {
		if s.legal == nil {
			return Partner{}, ErrLegalUnavailable
		}
		profile, err = s.Get(ctx, id)
		if err != nil {
			return Partner{}, err
		}
		if profile.CabinetType == Demo {
			return Partner{}, ErrDemo
		}
		legal, err = s.legal.find(ctx, profile.INN)
		if err != nil {
			return Partner{}, err
		}
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	return s.apply(ctx, key, c, "", func(tx pgx.Tx) (uuid.UUID, error) {
		// Reject stale responses, even if the INN changed back to its original
		// value or another refresh completed in the meantime.
		tag, err := tx.Exec(ctx, `UPDATE partners SET legal=$2 WHERE id=$1 AND archived_at IS NULL
            AND inn=$3 AND profile_version=$4 AND legal IS NOT DISTINCT FROM $5::jsonb`, id, legal, profile.INN, profile.Version, profile.Legal)
		if err != nil {
			return uuid.Nil, err
		}
		if tag.RowsAffected() != 1 {
			return uuid.Nil, ErrConflict
		}
		return id, nil
	})
}

const partyURL = "https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party"

type suggestion struct {
	Value string `json:"value"`
	Data  struct {
		INN    string `json:"inn"`
		KPP    string `json:"kpp"`
		OGRN   string `json:"ogrn"`
		Branch string `json:"branch_type"`
		State  struct {
			Status string `json:"status"`
		} `json:"state"`
		Address struct {
			Value string `json:"value"`
		} `json:"address"`
	} `json:"data"`
}

func (c *legalClient) find(ctx context.Context, inn string) (Legal, error) {
	if !validINN(inn) {
		return Legal{}, ErrInvalid
	}
	args := map[string]any{"query": inn, "count": 1}
	if len(inn) == 10 {
		args["branch_type"] = "MAIN"
	}
	body, err := json.Marshal(args)
	if err != nil {
		return Legal{}, ErrInvalid
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, partyURL, bytes.NewReader(body))
	if err != nil {
		return Legal{}, ErrLegalUnavailable
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Token "+c.token)
	res, err := c.client.Do(req)
	if err != nil {
		return Legal{}, ErrLegalUnavailable
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return Legal{}, ErrLegalUnavailable
	}
	const limit = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	var payload struct {
		Suggestions []suggestion `json:"suggestions"`
	}
	if err != nil || len(raw) > limit || json.Unmarshal(raw, &payload) != nil || payload.Suggestions == nil {
		return Legal{}, ErrLegalUnavailable
	}
	if len(payload.Suggestions) == 0 {
		return Legal{}, ErrInvalid
	}
	p := payload.Suggestions[0]
	d := p.Data
	if d.INN != inn || d.Branch == "BRANCH" || strings.TrimSpace(p.Value) == "" || d.State.Status == "" || !decimal(d.OGRN) || len(d.OGRN) != len(inn)+3 {
		return Legal{}, ErrLegalUnavailable
	}
	return Legal{Name: p.Value, KPP: d.KPP, OGRN: d.OGRN, Address: d.Address.Value, Status: d.State.Status, UpdatedAt: time.Now().UTC()}, nil
}
