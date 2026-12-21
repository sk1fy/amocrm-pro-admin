package partners

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

var (
	ErrDemo             = errors.New("operation unavailable for demo account")
	ErrLegalUnavailable = errors.New("legal data unavailable")
	ErrInvalid          = errors.New("invalid partner input")
	ErrNotFound         = errors.New("partner not found")
	ErrConflict         = errors.New("partner conflict")
	ErrUnauthenticated  = errors.New("partner authentication failed")
	ErrRateLimited      = errors.New("partner login rate limited")
)

type Service struct {
	deliveryEnabled               bool
	verifyGroup                   GroupVerifier
	telegramBot                   string
	registeredTelegram            bool
	telegramPilot                 map[uuid.UUID]bool
	telegramUsers                 map[uuid.UUID][]int64
	pool                          *pgxpool.Pool
	timeout, absoluteTTL, idleTTL time.Duration
	cookieSecure                  bool
	limiter                       *auth.Limiter
	legal                         *legalClient
}

func NewService(pool *pgxpool.Pool, timeout, absoluteTTL, idleTTL time.Duration, cookieSecure bool) *Service {
	return &Service{pool: pool, timeout: timeout, absoluteTTL: absoluteTTL, idleTTL: idleTTL, cookieSecure: cookieSecure, limiter: auth.NewLimiter(30)}
}

type CabinetType string

const (
	Simple   CabinetType = "simple"
	Demo     CabinetType = "test"
	TrialPro CabinetType = "trial_pro"
	PaidPro  CabinetType = "pro"
)

type Partner struct {
	Notifications   map[string]bool `json:"-"`
	TracksActivity  bool            `json:"-"`
	CabinetType     CabinetType     `json:"cabinet_type"`
	ID              uuid.UUID       `json:"id"`
	Name            string          `json:"name"`
	Contact         string          `json:"contact"`
	Email           string          `json:"email"`
	INN             string          `json:"inn"`
	AccountingEmail string          `json:"accounting_email"`
	Phones          []string        `json:"phones"`
	Enabled         bool            `json:"enabled"`
	Pro             bool            `json:"pro"`
	TrialUsed       bool            `json:"trial_used"`
	TrialUntil      *time.Time      `json:"trial_until"`
	PaidProUntil    *time.Time      `json:"paid_pro_until"`
	LastLoginAt     *time.Time      `json:"last_login_at"`
	CreatedAt       time.Time       `json:"created_at"`
	Version         int64           `json:"version"`
	CredentialAt    *time.Time      `json:"credential_at"`
	CredentialBy    string          `json:"credential_by"`
	Legal           *Legal          `json:"legal"`
	LegalLookup     bool            `json:"legal_lookup"`
}

type Page struct {
	Items      []Partner `json:"items"`
	NextCursor string    `json:"next_cursor"`
}

type Input struct {
	Demo     bool     `json:"demo,omitempty"`
	Name     string   `json:"name"`
	Contact  string   `json:"contact"`
	Email    string   `json:"email"`
	INN      string   `json:"inn"`
	Phones   []string `json:"phones"`
	Enabled  bool     `json:"enabled"`
	Password string   `json:"password,omitempty"`
	Version  *int64   `json:"version,omitempty"`
}

const partnerColumns = `SELECT p.id,p.name,p.contact,p.email,p.inn,p.accounting_email,
    ARRAY(SELECT phone FROM partner_phones WHERE partner_id=p.id ORDER BY position),
    p.enabled, COALESCE(GREATEST(p.trial_until,p.paid_pro_until)>now(),false),
    p.trial_used,p.trial_until,p.paid_pro_until,p.last_login_at,p.created_at,
    p.profile_version,p.credential_at,p.credential_by,p.legal,p.is_demo,p.notification_settings`

const partnerSelect = partnerColumns + `,false FROM partners p `

func (s *Service) scanPartner(row pgx.Row) (Partner, error) {
	var demo bool
	p := Partner{LegalLookup: s.legal != nil}
	err := row.Scan(&p.ID, &p.Name, &p.Contact, &p.Email, &p.INN, &p.AccountingEmail, &p.Phones, &p.Enabled, &p.Pro, &p.TrialUsed, &p.TrialUntil, &p.PaidProUntil, &p.LastLoginAt, &p.CreatedAt,
		&p.Version, &p.CredentialAt, &p.CredentialBy, &p.Legal, &demo, &p.Notifications, &p.TracksActivity)
	if errors.Is(err, pgx.ErrNoRows) {
		return Partner{}, ErrNotFound
	}
	if err != nil {
		return Partner{}, fmt.Errorf("read partner: %w", err)
	}
	switch {
	case demo:
		p.CabinetType = Demo
		p.LegalLookup = false
	case !p.Pro:
		p.CabinetType = Simple
	case p.PaidProUntil == nil || (p.TrialUntil != nil && p.TrialUntil.After(*p.PaidProUntil)):
		p.CabinetType = TrialPro
	default:
		p.CabinetType = PaidPro
	}
	p.CreatedAt = p.CreatedAt.UTC()
	for _, v := range []*time.Time{p.TrialUntil, p.PaidProUntil, p.LastLoginAt, p.CredentialAt} {
		if v != nil {
			*v = v.UTC()
		}
	}
	return p, nil
}

func (s *Service) Get(ctx context.Context, id uuid.UUID) (Partner, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	return s.scanPartner(s.pool.QueryRow(ctx, partnerSelect+"WHERE p.id=$1 AND p.archived_at IS NULL", id))
}

func (s *Service) List(ctx context.Context, search, cursor string, limit int) (Page, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if limit == 0 {
		limit = 25
	}
	if limit < 1 || limit > 100 || len(search) > 800 || strings.ContainsRune(search, 0) {
		return Page{}, ErrInvalid
	}
	after := uuid.Nil
	if cursor != "" {
		id, err := uuid.Parse(cursor)
		if err != nil {
			return Page{}, ErrInvalid
		}
		after = id
	}
	search = strings.TrimSpace(search)
	phone := NormalizePhone(search)
	if phone == "" {
		phone = search
	}
	rows, err := s.pool.Query(ctx, partnerSelect+`
        WHERE p.archived_at IS NULL AND p.id>$1 AND ($2='' OR strpos(lower(p.name),lower($2))>0
            OR strpos(lower(p.contact),lower($2))>0 OR strpos(lower(p.email),lower($2))>0
            OR strpos(p.inn,$2)>0 OR EXISTS(SELECT 1 FROM partner_phones WHERE partner_id=p.id AND strpos(phone,$3)>0))
        ORDER BY p.id LIMIT $4`, after, search, phone, limit+1)
	if err != nil {
		return Page{}, fmt.Errorf("list partners: %w", err)
	}
	defer rows.Close()
	page := Page{Items: make([]Partner, 0, limit)}
	for rows.Next() {
		if len(page.Items) == limit {
			page.NextCursor = page.Items[limit-1].ID.String()
			break
		}
		item, err := s.scanPartner(rows)
		if err != nil {
			return Page{}, err
		}
		page.Items = append(page.Items, item)
	}
	if err := rows.Err(); err != nil {
		return Page{}, fmt.Errorf("read partners: %w", err)
	}
	return page, nil
}
