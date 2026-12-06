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
	"log/slog"
	"regexp"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type deliveredSnapshot struct {
	ID            uuid.UUID       `json:"id"`
	Position      string          `json:"position"`
	Account       uuid.UUID       `json:"account_id"`
	AmoAccount    string          `json:"amo_account_id"`
	Name          string          `json:"name"`
	Domain        string          `json:"domain"`
	ObservedAt    time.Time       `json:"observed_at"`
	SourceEpoch   string          `json:"source_epoch"`
	Coverage      string          `json:"coverage"`
	Facts         []deliveredFact `json:"facts"`
	ExcludedCodes []string        `json:"excluded_codes,omitempty"`
}

type deliveredFact struct {
	Widget
	Active      *bool     `json:"active"`
	FirstSeenAt time.Time `json:"first_seen_at"`
	ObservedAt  time.Time `json:"observed_at"`
}

var (
	deliveredEpoch    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	deliveredCoverage = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}:[0-9a-f]{64}$`)
)

func decimalID(value string) (int64, bool) {
	parsed, err := strconv.ParseInt(value, 10, 64)
	return parsed, err == nil && parsed > 0 && strconv.FormatInt(parsed, 10) == value
}

func parseDeliveredSnapshot(raw json.RawMessage, now time.Time) (deliveredSnapshot, int64, int64, error) {
	var snapshot deliveredSnapshot
	if len(raw) > 512<<10 {
		return snapshot, 0, 0, ErrInvalid
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&snapshot) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
		return snapshot, 0, 0, ErrInvalid
	}
	position, positionOK := decimalID(snapshot.Position)
	amoID, amoOK := decimalID(snapshot.AmoAccount)
	if !positionOK || !amoOK || snapshot.Account == uuid.Nil || snapshot.ID == uuid.Nil ||
		!validDate(snapshot.ObservedAt, now.Add(time.Minute)) || !validText(snapshot.Name, 200) ||
		!accountDomain.MatchString(snapshot.Domain) || !deliveredEpoch.MatchString(snapshot.SourceEpoch) ||
		!deliveredCoverage.MatchString(snapshot.Coverage) || snapshot.Facts == nil || len(snapshot.Facts)+len(snapshot.ExcludedCodes) > maxWidgets {
		return snapshot, 0, 0, ErrInvalid
	}
	seen := make(map[string]bool, len(snapshot.Facts))
	for _, fact := range snapshot.Facts {
		if !widgetCode.MatchString(fact.Code) || seen[fact.Code] || !validText(fact.Name, 200) ||
			(fact.Category != nil && !validText(*fact.Category, 100)) ||
			(fact.Mark != "unknown" && fact.Mark != "partner" && fact.Mark != "ours") ||
			fact.Active == nil || !validDate(fact.FirstSeenAt, fact.ObservedAt) || !validDate(fact.ObservedAt, snapshot.ObservedAt) ||
			(!*fact.Active && !fact.FirstSeenAt.Before(fact.ObservedAt)) {
			return snapshot, 0, 0, ErrInvalid
		}
		seen[fact.Code] = true
	}
	for _, code := range snapshot.ExcludedCodes {
		if !widgetCode.MatchString(code) || seen[code] {
			return snapshot, 0, 0, ErrInvalid
		}
		seen[code] = true
	}
	return snapshot, position, amoID, nil
}

// ApplyDelivery advances the durable delivery position in the same transaction
// that updates account, widget and observation rows and publishes the revision.
func (s *Store) ApplyDelivery(ctx context.Context, raw json.RawMessage) error {
	snapshot, position, amoID, err := parseDeliveredSnapshot(raw, time.Now().UTC())
	if err != nil {
		return err
	}
	canonical, err := json.Marshal(snapshot)
	if err != nil {
		return fmt.Errorf("encode canonical amoMarket snapshot: %w", err)
	}
	digest := sha256.Sum256(canonical)
	fingerprint := hex.EncodeToString(digest[:])
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin amoMarket delivery: %w", err)
	}
	defer rollback(tx, ctx)
	if _, err := tx.Exec(ctx, "LOCK TABLE manager_market_imports IN SHARE ROW EXCLUSIVE MODE"); err != nil {
		return fmt.Errorf("serialize amoMarket delivery: %w", err)
	}
	var cursor int64
	if err := tx.QueryRow(ctx, "SELECT position FROM manager_market_delivery WHERE id FOR UPDATE").Scan(&cursor); err != nil {
		return fmt.Errorf("read amoMarket delivery position: %w", err)
	}
	var previous string
	err = tx.QueryRow(ctx, "SELECT fingerprint FROM manager_market_imports WHERE id=$1", snapshot.ID).Scan(&previous)
	switch {
	case err == nil && previous != fingerprint:
		return ErrConflict
	case err != nil && !errors.Is(err, pgx.ErrNoRows):
		return fmt.Errorf("read amoMarket delivery fingerprint: %w", err)
	}
	if position <= cursor {
		return nil
	}
	if err == nil {
		return commitDeliveryPosition(ctx, tx, position)
	}
	var conflict bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM manager_market_accounts
		WHERE (id=$1 OR amo_account_id=$2) AND (id,amo_account_id) IS DISTINCT FROM ($1,$2))`,
		snapshot.Account, amoID).Scan(&conflict); err != nil {
		return fmt.Errorf("check delivered amoMarket identity: %w", err)
	}
	if conflict {
		return ErrConflict
	}
	if _, err := tx.Exec(ctx, `INSERT INTO manager_market_accounts(id,amo_account_id,name,domain,export_at)
		VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET name=excluded.name,domain=excluded.domain,export_at=excluded.export_at
		WHERE manager_market_accounts.export_at<excluded.export_at`,
		snapshot.Account, amoID, snapshot.Name, snapshot.Domain, snapshot.ObservedAt); err != nil {
		return fmt.Errorf("apply delivered amoMarket account: %w", err)
	}
	canonicalFacts, err := json.Marshal(snapshot.Facts)
	if err != nil {
		return fmt.Errorf("encode delivered amoMarket facts: %w", err)
	}
	if _, err := tx.Exec(ctx, mergeDeliveredWidgets, canonicalFacts); err != nil {
		return fmt.Errorf("apply delivered amoMarket widgets: %w", err)
	}
	if _, err := tx.Exec(ctx, mergeDeliveredObservations, snapshot.Account, canonicalFacts); err != nil {
		return fmt.Errorf("apply delivered amoMarket facts: %w", err)
	}
	if len(snapshot.ExcludedCodes) > 0 {
		if _, err := tx.Exec(ctx, `DELETE FROM manager_market_observations
			WHERE account_id=$1 AND widget_code=ANY($2::text[])
			AND (observed_at IS NULL OR observed_at<=$3)`, snapshot.Account, snapshot.ExcludedCodes, snapshot.ObservedAt); err != nil {
			return fmt.Errorf("withdraw excluded amoMarket facts: %w", err)
		}
	}
	if _, err := tx.Exec(ctx, `INSERT INTO manager_market_imports
		(id,fingerprint,export_at,account_count,widget_count,observation_count,complete_count)
		VALUES ($1,$2,$3,1,$4,$4,0)`,
		snapshot.ID, fingerprint, snapshot.ObservedAt, len(snapshot.Facts)); err != nil {
		return fmt.Errorf("record delivered amoMarket revision: %w", err)
	}
	return commitDeliveryPosition(ctx, tx, position)
}

func commitDeliveryPosition(ctx context.Context, tx pgx.Tx, position int64) error {
	if _, err := tx.Exec(ctx, "UPDATE manager_market_delivery SET position=$1 WHERE id", position); err != nil {
		return fmt.Errorf("advance amoMarket delivery position: %w", err)
	}
	return tx.Commit(ctx)
}

const mergeDeliveredWidgets = `
INSERT INTO manager_market_widgets (code,name,category,mark,export_at)
SELECT code,name,category,mark,observed_at FROM jsonb_to_recordset($1::jsonb)
	AS fact(code text,name text,category text,mark text,observed_at timestamptz)
ON CONFLICT (code) DO UPDATE SET name=excluded.name,category=excluded.category,mark=excluded.mark,export_at=excluded.export_at
WHERE manager_market_widgets.export_at<excluded.export_at`

const mergeDeliveredObservations = `
INSERT INTO manager_market_observations (account_id,widget_code,first_seen_at,presence,observed_at)
SELECT $1,code,first_seen_at,CASE WHEN active THEN 'current' ELSE 'removed' END,observed_at
FROM jsonb_to_recordset($2::jsonb) AS fact(code text,first_seen_at timestamptz,active boolean,observed_at timestamptz)
ON CONFLICT (account_id,widget_code) DO UPDATE SET
	first_seen_at=least(manager_market_observations.first_seen_at,excluded.first_seen_at),
	presence=CASE WHEN manager_market_observations.observed_at IS NULL OR manager_market_observations.observed_at<excluded.observed_at
		THEN excluded.presence ELSE manager_market_observations.presence END,
	observed_at=greatest(manager_market_observations.observed_at,excluded.observed_at)
WHERE manager_market_observations.first_seen_at>excluded.first_seen_at OR
	manager_market_observations.observed_at IS NULL OR manager_market_observations.observed_at<excluded.observed_at`

type FetchSnapshot func(context.Context, int64) (json.RawMessage, error)

func (s *Store) ReconcileDelivery(ctx context.Context, fetch FetchSnapshot, logger *slog.Logger) {
	delay := time.Second
	var previouslyFailed bool
	for {
		available, err := s.pullSnapshot(ctx, fetch)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			if !previouslyFailed {
				logger.WarnContext(ctx, "amoMarket snapshot delivery interrupted")
			}
			previouslyFailed = true
			delay = min(delay*2, time.Minute)
		} else {
			if previouslyFailed {
				logger.InfoContext(ctx, "amoMarket snapshot delivery resumed")
			}
			previouslyFailed = false
			delay = 2 * time.Second
			if available {
				delay = 100 * time.Millisecond
			}
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

func (s *Store) pullSnapshot(ctx context.Context, fetch FetchSnapshot) (bool, error) {
	readCtx, cancel := context.WithTimeout(ctx, s.timeout)
	var cursor int64
	err := s.pool.QueryRow(readCtx, "SELECT position FROM manager_market_delivery WHERE id").Scan(&cursor)
	cancel()
	if err != nil {
		return false, err
	}
	raw, err := fetch(ctx, cursor)
	if err != nil || raw == nil {
		return false, err
	}
	return true, s.ApplyDelivery(ctx, raw)
}
