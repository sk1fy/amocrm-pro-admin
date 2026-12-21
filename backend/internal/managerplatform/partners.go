package managerplatform

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
)

var ErrPurchaseRejected = errors.New("purchase definitively rejected")

type PartnerRequest struct {
	NoticeSnapshot    bool       `json:"notice_snapshot,omitempty"`
	InventorySnapshot bool       `json:"inventory_snapshot,omitempty"`
	IncludeAdmins     bool       `json:"include_admins,omitempty"`
	Active            bool       `json:"active,omitempty"`
	PartnerID         uuid.UUID  `json:"partner_id"`
	Phones            []string   `json:"phones"`
	Pro               bool       `json:"pro"`
	Action            string     `json:"action"`
	EpisodeID         *uuid.UUID `json:"episode_id,omitempty"`
	OrderID           *uuid.UUID `json:"order_id,omitempty"`
	Price             int        `json:"price_rub,omitempty"`
	Approved          bool       `json:"approved,omitempty"`
}

type PartnerProduct struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Tier           string `json:"tier"`
	Category       string `json:"category,omitempty"`
	Description    string `json:"description,omitempty"`
	Price          *int   `json:"price_rub,omitempty"`
	TrialDays      *int   `json:"trial_days,omitempty"`
	InstallURL     string `json:"install_url,omitempty"`
	InstructionURL string `json:"instruction_url,omitempty"`
}

type PartnerInstallation struct {
	OverLimit        bool      `json:"over_limit,omitempty"`
	AccessSource     string    `json:"access_source,omitempty"`
	EpisodeID        uuid.UUID `json:"episode_id"`
	ProductID        string    `json:"product_id"`
	AccountID        string    `json:"account_id"`
	InstalledAt      string    `json:"installed_at"`
	PaidUntil        string    `json:"paid_until,omitempty"`
	Status           string    `json:"status,omitempty"`
	Price            *int      `json:"price_rub,omitempty"`
	Renewal          bool      `json:"renewal"`
	TrialAvailable   bool      `json:"trial_available"`
	ApprovalRequired bool      `json:"approval_required"`
}

type PartnerAdmin struct {
	Name  string `json:"name"`
	Email string `json:"email,omitempty"`
	Phone string `json:"phone,omitempty"`
}

type PartnerWidget struct {
	Code              string `json:"code,omitempty"`
	StatusUnknown     bool   `json:"status_unknown,omitempty"`
	FirstSeenAt       string `json:"first_seen_at,omitempty"`
	RemovalObservedAt string `json:"removal_observed_at,omitempty"`
	Name              string `json:"name"`
	Owner             string `json:"owner"`
	Active            bool   `json:"active"`
}

type PartnerLicenseChange struct {
	ID             string `json:"id"`
	ObservedAt     string `json:"observed_at"`
	PreviousUntil  string `json:"previous_until"`
	LicenseUntil   string `json:"license_until"`
	DurationMonths *int   `json:"duration_months,omitempty"`
	RenewalChannel string `json:"renewal_channel"`
}

type PartnerRemoval struct {
	ProductID string `json:"product_id"`
	Name      string `json:"name"`
	Installed string `json:"installed_at"`
	Removed   string `json:"removed_at"`
}

type PartnerAccount struct {
	MarketEpoch           string                 `json:"market_epoch,omitempty"`
	MarketCoverage        string                 `json:"market_coverage,omitempty"`
	MarketExclusions      []string               `json:"market_exclusions,omitempty"`
	LicenseFresh          bool                   `json:"license_fresh,omitempty"`
	SubscriptionUntil     *time.Time             `json:"subscription_until,omitempty"`
	SubscriptionSeats     int                    `json:"subscription_seats,omitempty"`
	SuspensionAt          *time.Time             `json:"suspension_at,omitempty"`
	OverLimit             bool                   `json:"over_limit,omitempty"`
	RosterState           string                 `json:"roster_state,omitempty"`
	RosterObservedAt      string                 `json:"roster_observed_at,omitempty"`
	OwnHistory            []PartnerRemoval       `json:"own_history,omitempty"`
	HistoryComplete       *bool                  `json:"history_complete,omitempty"`
	HasWidgetSource       *bool                  `json:"has_widget_source,omitempty"`
	InventoryStale        bool                   `json:"inventory_stale,omitempty"`
	ArchivedInventory     bool                   `json:"archived_inventory,omitempty"`
	LicenseHistory        []PartnerLicenseChange `json:"license_history"`
	DataAt                string                 `json:"data_at,omitempty"`
	MarketAt              string                 `json:"market_at,omitempty"`
	RenewalMonths         *int                   `json:"renewal_months,omitempty"`
	RenewalChannel        string                 `json:"renewal_channel,omitempty"`
	Inventory             []PartnerWidget        `json:"inventory,omitempty"`
	SubscriptionAvailable bool                   `json:"subscription_available,omitempty"`
	ID                    string                 `json:"id"`
	Domain                string                 `json:"domain"`
	Name                  string                 `json:"name,omitempty"`
	Tariff                string                 `json:"tariff,omitempty"`
	AmoUntil              string                 `json:"amo_until,omitempty"`
	Users                 *int                   `json:"users,omitempty"`
	Admins                []PartnerAdmin         `json:"admins,omitempty"`
	Widgets               []string               `json:"widgets,omitempty"`
	Reason                string                 `json:"subscription_reason,omitempty"`
}

type NoticeFact struct {
	Connected                              time.Time
	Before, After                          int
	Episode                                uuid.UUID
	Account, Product, Topic, Client, Phone string
	At                                     time.Time
	Version                                int64
}

type PartnerScope struct {
	NoticeFacts   []NoticeFact          `json:"notice_facts,omitempty"`
	LastPaymentAt *time.Time            `json:"last_payment_at,omitempty"`
	PaymentActive *bool                 `json:"payment_active,omitempty"`
	ObservedAt    string                `json:"observed_at"`
	Products      []PartnerProduct      `json:"products"`
	Installations []PartnerInstallation `json:"installations"`
	Accounts      []PartnerAccount      `json:"accounts"`
}

func (c *Client) PartnerCall(ctx context.Context, input PartnerRequest, key uuid.UUID) (PartnerScope, error) {
	var result PartnerScope
	path := "scope"
	if input.Action != "read" {
		path = "action"
	}
	if path == "action" {
		var ack struct {
			OK bool `json:"ok"`
		}
		err := c.partnerPost(ctx, path, input, key, &ack)
		if err != nil {
			return result, err
		}
		if !ack.OK {
			return result, ErrUnavailable
		}
		return result, nil
	}
	if err := c.partnerPost(ctx, path, input, key, &result); err != nil {
		return result, err
	}
	if (input.NoticeSnapshot && result.NoticeFacts == nil) || result.ObservedAt == "" || result.Products == nil || result.Accounts == nil || result.Installations == nil {
		return PartnerScope{}, ErrUnavailable
	}
	if !input.Pro {
		for i, a := range result.Accounts {
			result.Accounts[i] = PartnerAccount{ID: a.ID, Domain: a.Domain, Name: a.Name, LicenseFresh: a.LicenseFresh,
				OverLimit: a.OverLimit, Users: a.Users, RosterState: a.RosterState, RosterObservedAt: a.RosterObservedAt,
				OwnHistory: a.OwnHistory, HistoryComplete: a.HistoryComplete,
				LicenseHistory: a.LicenseHistory,
				DataAt:         a.DataAt, Tariff: a.Tariff, AmoUntil: a.AmoUntil, RenewalMonths: a.RenewalMonths, RenewalChannel: a.RenewalChannel}
			if input.IncludeAdmins {
				result.Accounts[i].Admins = a.Admins
			}
		}
	}
	return result, nil
}

func (c *Client) partnerPost(ctx context.Context, path string, input any, key uuid.UUID, dest any) error {
	if c == nil {
		return ErrUnavailable
	}
	raw, err := json.Marshal(input)
	if err != nil {
		return ErrInvalid
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimSuffix(c.origin, "/")+"/internal/platform/v1/managers/partner/"+path, bytes.NewReader(raw))
	if err != nil {
		return ErrUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Request-ID", uuid.NewString())
	if key != uuid.Nil {
		req.Header.Set("Idempotency-Key", key.String())
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return ErrUnavailable
	}
	defer func() { _ = resp.Body.Close() }()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusUnprocessableEntity:
		// Only this specific persisted outcome allows the ledger to release a hold.
		if in, ok := input.(PartnerRequest); ok && in.Action == "purchase" {
			var result struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			if jsonMedia(resp) && json.NewDecoder(resp.Body).Decode(&result) == nil && result.Error.Code == "purchase_rejected" {
				return ErrPurchaseRejected
			}
			return ErrUnavailable
		}
		return ErrConflict
	case http.StatusForbidden:
		if path == "promos" {
			return ErrForbidden
		}
		return ErrConflict
	case http.StatusBadRequest, http.StatusConflict:
		return ErrConflict
	default:
		return ErrUnavailable
	}
	if !jsonMedia(resp) {
		return ErrUnavailable
	}

	if json.NewDecoder(resp.Body).Decode(dest) != nil {
		return ErrUnavailable
	}
	return nil
}

type PromoInput struct {
	Grants      json.RawMessage `json:"place_grants,omitempty"`
	PartnerName string          `json:"partner_name,omitempty"`
	Key         uuid.UUID       `json:"-"`
	Phones      []string        `json:"phones"`
	PartnerID   uuid.UUID       `json:"partner_id"`
	Action      string          `json:"action"`
	Code        string          `json:"code,omitempty"`
	Enabled     *bool           `json:"enabled,omitempty"`
	Revision    time.Time       `json:"revision"`
	Until       *time.Time      `json:"pro_until,omitempty"`
}

type Promo struct {
	Code      string    `json:"code"`
	Enabled   bool      `json:"enabled"`
	CreatedAt time.Time `json:"created_at"`
	Accounts  int       `json:"accounts"`
	Clients   int       `json:"clients"`
}

type Referral struct {
	OverLimit bool      `json:"over_limit,omitempty"`
	Source    string    `json:"source,omitempty"`
	Tier      string    `json:"tier,omitempty"`
	Name      string    `json:"name"`
	Phone     string    `json:"phone"`
	CreatedAt time.Time `json:"created_at"`
	AccountID string    `json:"account_id"`
	Domain    string    `json:"domain"`
	Widget    string    `json:"widget"`
	Code      string    `json:"code"`
}

type PromoResult struct {
	Promos  []Promo    `json:"promos"`
	Clients []Referral `json:"clients"`
}

func (c *Client) Promos(ctx context.Context, in PromoInput) (PromoResult, error) {
	var out PromoResult
	err := c.partnerPost(ctx, "promos", in, in.Key, &out)
	if err == nil && (out.Promos == nil || out.Clients == nil) {
		err = ErrUnavailable
	}
	return out, err
}
