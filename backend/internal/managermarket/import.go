package managermarket

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	maxBytes    = 16 << 20
	maxRows     = 50000
	maxAccounts = 10000
	maxWidgets  = 10000
)

var (
	ErrInvalid         = errors.New("invalid amoMarket request")
	ErrConflict        = errors.New("amoMarket import conflicts with recorded data")
	ErrSnapshotChanged = errors.New("amoMarket snapshot changed")
	ErrNotFound        = errors.New("amoMarket widget not found")
	widgetCode         = regexp.MustCompile(`^[a-z0-9_-]{1,100}$`)
	accountDomain      = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}\.(amocrm\.ru|amocrm\.com|kommo\.com|amocrm\.test)$`)
)

type Store struct {
	pool    *pgxpool.Pool
	timeout time.Duration
}

func NewStore(pool *pgxpool.Pool, timeout time.Duration) *Store {
	return &Store{pool: pool, timeout: timeout}
}

type importPackage struct {
	Version      int                 `json:"version"`
	ID           uuid.UUID           `json:"id"`
	Source       string              `json:"source"`
	ExportAt     time.Time           `json:"export_at"`
	Accounts     []importAccount     `json:"accounts"`
	Widgets      []Widget            `json:"widgets"`
	Observations []importObservation `json:"observations"`
	Complete     []importComplete    `json:"complete"`
}

type importAccount struct {
	ID           uuid.UUID `json:"id"`
	AmoAccountID int64     `json:"amo_account_id,string"`
	Name         string    `json:"name"`
	Domain       string    `json:"domain"`
}

type importObservation struct {
	AccountID   uuid.UUID  `json:"account_id"`
	WidgetCode  string     `json:"widget_code"`
	FirstSeenAt time.Time  `json:"first_seen_at"`
	ObservedAt  *time.Time `json:"observed_at"`
}

type importComplete struct {
	AccountID   uuid.UUID `json:"account_id"`
	CheckedAt   time.Time `json:"checked_at"`
	WidgetCodes []string  `json:"widget_codes"`
}

type ImportResult struct {
	Revision     int64 `json:"revision"`
	Accounts     int   `json:"accounts"`
	Widgets      int   `json:"widgets"`
	Observations int   `json:"observations"`
	Complete     int   `json:"complete"`
	DryRun       bool  `json:"dry_run"`
	Replayed     bool  `json:"replayed"`
}

func validText(value string, maximum int) bool {
	return strings.TrimSpace(value) == value && value != "" && utf8.RuneCountInString(value) <= maximum &&
		strings.IndexFunc(value, unicode.IsControl) == -1
}

func readPackage(input io.Reader, now time.Time) (importPackage, []byte, error) {
	var data importPackage
	raw, err := io.ReadAll(io.LimitReader(input, maxBytes+1))
	if err != nil || len(raw) > maxBytes || !utf8.Valid(raw) {
		return data, nil, fmt.Errorf("%w: input unreadable or too large", ErrInvalid)
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&data); err != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
		return data, nil, fmt.Errorf("%w: expected one versioned JSON package", ErrInvalid)
	}
	if err := data.validate(now); err != nil {
		return data, nil, err
	}
	// Marshal the validated shape before passing any input to SQL.
	canonical, err := json.Marshal(data)
	return data, canonical, err
}

func (p importPackage) validate(now time.Time) error {
	if p.Version != 1 || p.ID == uuid.Nil || p.Source != "ssd" || !validDate(p.ExportAt, now) ||
		len(p.Accounts) == 0 || len(p.Accounts) > maxAccounts || p.Widgets == nil || len(p.Widgets) > maxWidgets ||
		p.Observations == nil || len(p.Observations) > maxRows || len(p.Complete) > len(p.Accounts) {
		return fmt.Errorf("%w: invalid package metadata or collection sizes", ErrInvalid)
	}
	accounts := make(map[uuid.UUID]struct{}, len(p.Accounts))
	amoAccounts := make(map[int64]struct{}, len(p.Accounts))
	for i, a := range p.Accounts {
		_, duplicateID := accounts[a.ID]
		_, duplicateAmoID := amoAccounts[a.AmoAccountID]
		if a.ID == uuid.Nil || a.AmoAccountID < 1 ||
			!validText(a.Name, 200) || !accountDomain.MatchString(a.Domain) || duplicateID || duplicateAmoID {
			return fmt.Errorf("%w: invalid or duplicate account at row %d", ErrInvalid, i+1)
		}
		accounts[a.ID] = struct{}{}
		amoAccounts[a.AmoAccountID] = struct{}{}
	}
	widgets := make(map[string]struct{}, len(p.Widgets))
	for i, w := range p.Widgets {
		_, duplicate := widgets[w.Code]
		if !widgetCode.MatchString(w.Code) || !validText(w.Name, 200) || duplicate ||
			(w.Category != nil && !validText(*w.Category, 100)) ||
			(w.Mark != "unknown" && w.Mark != "partner" && w.Mark != "ours") {
			return fmt.Errorf("%w: invalid or duplicate widget at row %d", ErrInvalid, i+1)
		}
		widgets[w.Code] = struct{}{}
	}
	full := make(map[uuid.UUID]time.Time, len(p.Complete))
	codes := make(map[uuid.UUID]map[string]struct{}, len(p.Complete))
	completeRows := 0
	for i, scan := range p.Complete {
		_, known := accounts[scan.AccountID]
		_, duplicate := full[scan.AccountID]
		completeRows += len(scan.WidgetCodes)
		if !known || duplicate || scan.WidgetCodes == nil || completeRows > maxRows || !validDate(scan.CheckedAt, p.ExportAt) {
			return fmt.Errorf("%w: invalid or duplicate complete check at row %d", ErrInvalid, i+1)
		}
		codes[scan.AccountID] = make(map[string]struct{}, len(scan.WidgetCodes))
		full[scan.AccountID] = scan.CheckedAt
		for _, code := range scan.WidgetCodes {
			_, known := widgets[code]
			_, duplicate := codes[scan.AccountID][code]
			if !known || duplicate {
				return fmt.Errorf("%w: invalid code in complete check at row %d", ErrInvalid, i+1)
			}
			codes[scan.AccountID][code] = struct{}{}
		}
	}
	type pair struct {
		account uuid.UUID
		code    string
	}
	observed := make(map[pair]struct{}, len(p.Observations))
	for i, row := range p.Observations {
		key := pair{row.AccountID, row.WidgetCode}
		_, duplicate := observed[key]
		_, accountKnown := accounts[row.AccountID]
		_, widgetKnown := widgets[row.WidgetCode]
		if !accountKnown || !widgetKnown || duplicate || !validDate(row.FirstSeenAt, p.ExportAt) ||
			(row.ObservedAt != nil && (!validDate(*row.ObservedAt, p.ExportAt) || row.ObservedAt.Before(row.FirstSeenAt))) {
			return fmt.Errorf("%w: invalid or duplicate observation at row %d", ErrInvalid, i+1)
		}
		if row.ObservedAt != nil && row.ObservedAt.Equal(full[row.AccountID]) {
			if _, present := codes[row.AccountID][row.WidgetCode]; !present {
				return fmt.Errorf("%w: conflicting observations at row %d", ErrInvalid, i+1)
			}
		}
		observed[key] = struct{}{}
	}
	return nil
}

func validDate(value, maximum time.Time) bool {
	// PostgreSQL stores microseconds. Reject extra precision so comparisons
	// in validation and merge agree.
	return value.Year() >= 2000 && !value.After(maximum) && value.Nanosecond()%1000 == 0
}

// Import validates and atomically applies a versioned snapshot. A dry-run
// exercises database conflict checks without applying writes.
func (s *Store) Import(ctx context.Context, input io.Reader, dryRun bool) (ImportResult, error) {
	snapshot, canonical, err := readPackage(input, time.Now().UTC())
	if err != nil {
		return ImportResult{}, err
	}
	result := ImportResult{
		Accounts: len(snapshot.Accounts), Widgets: len(snapshot.Widgets),
		Observations: len(snapshot.Observations), Complete: len(snapshot.Complete), DryRun: dryRun,
	}
	fingerprint := sha256.Sum256(canonical)
	hash := hex.EncodeToString(fingerprint[:])
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return ImportResult{}, fmt.Errorf("begin market import: %w", err)
	}
	defer rollback(tx, ctx)
	if _, err := tx.Exec(ctx, "LOCK TABLE manager_market_imports IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return ImportResult{}, fmt.Errorf("serialize market import: %w", err)
	}
	var storedHash string
	err = tx.QueryRow(ctx, `SELECT revision, fingerprint FROM manager_market_imports WHERE id=$1`, snapshot.ID).
		Scan(&result.Revision, &storedHash)
	switch {
	case err == nil:
		if hash != storedHash {
			return ImportResult{}, ErrConflict
		}
		result.Replayed = true
		return result, nil
	case !errors.Is(err, pgx.ErrNoRows):
		return ImportResult{}, fmt.Errorf("read market import: %w", err)
	}
	if err := checkImportIdentity(ctx, tx, canonical); err != nil {
		return ImportResult{}, err
	}
	if dryRun {
		return result, nil
	}
	if err := applyPackage(ctx, tx, canonical); err != nil {
		return ImportResult{}, err
	}
	if err := tx.QueryRow(ctx, `
		INSERT INTO manager_market_imports (id, fingerprint, export_at, account_count, widget_count, observation_count, complete_count)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING revision`,
		snapshot.ID, hash, snapshot.ExportAt, result.Accounts, result.Widgets, result.Observations, result.Complete).
		Scan(&result.Revision); err != nil {
		return ImportResult{}, fmt.Errorf("record market import: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return ImportResult{}, fmt.Errorf("commit market import: %w", err)
	}
	return result, nil
}

func rollback(tx pgx.Tx, ctx context.Context) {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	_ = tx.Rollback(cleanup)
}

func checkImportIdentity(ctx context.Context, tx pgx.Tx, data []byte) error {
	var changedIdentity bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
		 SELECT 1 FROM jsonb_to_recordset($1::jsonb->'accounts') AS incoming(id uuid, amo_account_id bigint)
		 JOIN manager_market_accounts AS existing ON existing.id=incoming.id OR existing.amo_account_id=incoming.amo_account_id
		 WHERE (existing.id, existing.amo_account_id) IS DISTINCT FROM (incoming.id, incoming.amo_account_id)
		)`, data).Scan(&changedIdentity); err != nil {
		return fmt.Errorf("check market identity: %w", err)
	}
	if changedIdentity {
		return ErrConflict
	}
	return nil
}

func applyPackage(ctx context.Context, tx pgx.Tx, data []byte) error {
	for _, step := range []struct{ name, sql string }{
		{"accounts", mergeAccounts},
		{"widgets", mergeWidgets},
		{"observations", mergeObservations},
		{"complete presence", completePresence},
		{"complete absence", completeAbsence},
		{"complete watermark", completeWatermark},
	} {
		if _, err := tx.Exec(ctx, step.sql, data); err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				return ErrConflict
			}
			return fmt.Errorf("merge market %s: %w", step.name, err)
		}
	}
	return nil
}
