package managermarket

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const freshFor = 72 * time.Hour
const maxSnapshotAge = time.Hour

type Widget struct {
	Code     string  `json:"code"`
	Name     string  `json:"name"`
	Category *string `json:"category"`
	Mark     string  `json:"mark"`
}

type CatalogItem struct {
	Widget      Widget    `json:"widget"`
	FirstSeenAt time.Time `json:"first_seen_at"`
	Current     int       `json:"current"`
	Removed     int       `json:"removed"`
	Uncertain   int       `json:"uncertain"`
}

type Observation struct {
	State       string     `json:"state"`
	Source      string     `json:"source"`
	FirstSeenAt time.Time  `json:"first_seen_at"`
	Value       string     `json:"value,omitempty"`
	ObservedAt  *time.Time `json:"observed_at,omitempty"`
}

type AccountItem struct {
	ID           uuid.UUID   `json:"id"`
	AmoAccountID int64       `json:"amo_account_id,string"`
	Name         string      `json:"name"`
	Domain       string      `json:"domain"`
	Observation  Observation `json:"observation"`
}

type AccountWidget struct {
	Widget      Widget      `json:"widget"`
	Observation Observation `json:"observation"`
}

type Source struct {
	Backend    string     `json:"backend"`
	Status     string     `json:"status"`
	ObservedAt *time.Time `json:"observed_at,omitempty"`
}

type Page[T any] struct {
	Items        []T       `json:"items"`
	Revision     int64     `json:"revision"`
	AsOf         time.Time `json:"as_of"`
	AccountCount int       `json:"account_count"`
	NextCursor   *string   `json:"next_cursor"`
	Sources      []Source  `json:"sources"`
}

type WidgetAccounts struct {
	Page[AccountItem]
	Widget Widget `json:"widget"`
	Total  int    `json:"total"`
}

type AccountWidgets struct {
	Page[AccountWidget]
	Covered bool `json:"account_covered"`
}

type Snapshot struct {
	Revision int64     `json:"revision"`
	AsOf     time.Time `json:"as_of"`
}

type pagination struct {
	Snapshot
	Scope string   `json:"scope"`
	After *pageKey `json:"after,omitempty"`
}

type pageKey struct {
	Rank int64  `json:"rank"`
	Name string `json:"name,omitempty"`
	Code string `json:"code,omitempty"`
}

type List struct {
	Limit  int
	Cursor string
}

type CatalogFilter struct {
	List
	Query    string
	Category string
	Mark     string
	Sort     string
}

func preparePage(list List, selection *Snapshot, now time.Time, parts ...string) (pagination, error) {
	snapshot := Snapshot{AsOf: now}
	if selection != nil {
		snapshot = *selection
	}
	key, _ := json.Marshal(parts)
	sum := sha256.Sum256(key)
	scope := hex.EncodeToString(sum[:])
	next := pagination{Snapshot: snapshot, Scope: scope}
	if list.Limit < 1 || list.Limit > 100 || len(list.Cursor) > 2048 {
		return pagination{}, ErrInvalid
	}
	if list.Cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(list.Cursor)
		if err != nil || json.Unmarshal(raw, &next) != nil || next.After == nil || next.Scope != scope ||
			(next.After.Code != "" && !widgetCode.MatchString(next.After.Code)) ||
			(next.After.Name != "" && !validText(next.After.Name, 200)) ||
			(selection != nil && (next.Revision != snapshot.Revision || !next.AsOf.Equal(snapshot.AsOf))) {
			return pagination{}, ErrInvalid
		}
	}
	if next.AsOf.IsZero() || next.AsOf.After(now) || ((selection != nil || list.Cursor != "") && next.Revision < 1) {
		return pagination{}, ErrInvalid
	}
	if now.Sub(next.AsOf) > maxSnapshotAge {
		return pagination{}, ErrSnapshotChanged
	}
	return next, nil
}

func startRead(ctx context.Context, pool interface {
	BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error)
}, page *pagination) (pgx.Tx, int, Source, error) {
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, 0, Source{}, fmt.Errorf("start market read: %w", err)
	}
	var revision int64
	var count int
	source := Source{Backend: "platform", Status: "unknown"}
	err = tx.QueryRow(ctx, `
		SELECT COALESCE(max(revision),0), max(export_at), (SELECT count(*) FROM manager_market_accounts)
		FROM manager_market_imports`).Scan(&revision, &source.ObservedAt, &count)
	if err != nil {
		rollback(tx, ctx)
		return nil, 0, Source{}, fmt.Errorf("read market revision: %w", err)
	}
	if page.Revision != 0 && page.Revision != revision {
		rollback(tx, ctx)
		return nil, 0, Source{}, ErrSnapshotChanged
	}
	page.Revision = revision
	if source.ObservedAt != nil {
		source.Status = "fresh"
		if source.ObservedAt.Before(page.AsOf.Add(-freshFor)) {
			source.Status = "stale"
		}
	}
	return tx, count, source, nil
}

func readRows[T any](rows pgx.Rows, params pagination, limit, accounts int, source Source,
	scan func(pgx.CollectableRow) (T, pageKey, error)) (Page[T], error) {
	defer rows.Close()
	page := Page[T]{Items: make([]T, 0, limit), Revision: params.Revision, AsOf: params.AsOf, AccountCount: accounts, Sources: []Source{source}}
	var last pageKey
	for rows.Next() {
		if len(page.Items) == limit {
			params.After = &last
			raw, err := json.Marshal(params)
			if err != nil {
				return Page[T]{}, fmt.Errorf("encode market cursor: %w", err)
			}
			cursor := base64.RawURLEncoding.EncodeToString(raw)
			page.NextCursor = &cursor
			break
		}
		item, key, err := scan(rows)
		if err != nil {
			return Page[T]{}, fmt.Errorf("scan market row: %w", err)
		}
		page.Items = append(page.Items, item)
		last = key
	}
	if err := rows.Err(); err != nil {
		return Page[T]{}, fmt.Errorf("read market rows: %w", err)
	}
	return page, nil
}

const catalogQuery = `
WITH counts AS (
 SELECT w.code, w.name, w.category, w.mark, min(o.first_seen_at) AS first_seen_at,
   count(*) FILTER (WHERE o.presence='current' AND o.observed_at >= $1) AS current_count,
   count(*) FILTER (WHERE o.presence='removed') AS removed_count,
   count(*) FILTER (WHERE o.presence='unknown' OR (o.presence='current' AND o.observed_at < $1)) AS uncertain_count
 FROM manager_market_widgets w JOIN manager_market_observations o ON o.widget_code=w.code
 WHERE ($2='' OR strpos(lower(w.name),lower($2))>0 OR strpos(w.code,lower($2))>0)
   AND ($3='' OR w.category=$3) AND ($4='' OR w.mark=$4)
 GROUP BY w.id
), sorted AS (
 SELECT code, name, category, mark, first_seen_at, current_count, removed_count, uncertain_count,
   CASE $5 WHEN 'current' THEN -current_count WHEN 'removed' THEN -removed_count
     WHEN 'first_seen' THEN -((extract(epoch from first_seen_at)*1000000)::bigint) ELSE 0 END AS rank,
   CASE WHEN $5='name' THEN lower(name) ELSE '' END AS sort_name
 FROM counts
)
SELECT code, name, category, mark, first_seen_at, current_count, removed_count, uncertain_count, rank, sort_name
FROM sorted WHERE ($6::text IS NULL OR (rank,sort_name,code)>($7,$8,$6))
ORDER BY rank,sort_name,code LIMIT $9`

func (s *Store) Catalog(ctx context.Context, filter CatalogFilter) (Page[CatalogItem], error) {
	if (filter.Query != "" && !validText(filter.Query, 100)) ||
		(filter.Category != "" && !validText(filter.Category, 100)) ||
		(filter.Mark != "" && filter.Mark != "unknown" && filter.Mark != "partner" && filter.Mark != "ours") ||
		(filter.Sort != "current" && filter.Sort != "removed" && filter.Sort != "name" && filter.Sort != "first_seen") {
		return Page[CatalogItem]{}, ErrInvalid
	}
	params, err := preparePage(filter.List, nil, nowUTC(), "catalog", filter.Query, filter.Category, filter.Mark, filter.Sort)
	if err != nil {
		return Page[CatalogItem]{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, count, source, err := startRead(ctx, s.pool, &params)
	if err != nil {
		return Page[CatalogItem]{}, err
	}
	defer rollback(tx, ctx)
	var afterCode *string
	after := pageKey{}
	if params.After != nil {
		after = *params.After
		afterCode = &after.Code
	}
	rows, err := tx.Query(ctx, catalogQuery, params.AsOf.Add(-freshFor), filter.Query, filter.Category, filter.Mark, filter.Sort,
		afterCode, after.Rank, after.Name, filter.Limit+1)
	if err != nil {
		return Page[CatalogItem]{}, fmt.Errorf("read market catalog: %w", err)
	}
	return readRows(rows, params, filter.Limit, count, source, func(row pgx.CollectableRow) (CatalogItem, pageKey, error) {
		var item CatalogItem
		var key pageKey
		err := row.Scan(&item.Widget.Code, &item.Widget.Name, &item.Widget.Category, &item.Widget.Mark, &item.FirstSeenAt,
			&item.Current, &item.Removed, &item.Uncertain, &key.Rank, &key.Name)
		key.Code = item.Widget.Code
		return item, key, err
	})
}

const accountMembership = `
FROM manager_market_observations o JOIN manager_market_accounts a ON a.id=o.account_id
WHERE o.widget_code=$1 AND o.presence=$2 AND ($2='removed' OR o.observed_at >= $3)`

func (s *Store) Accounts(ctx context.Context, code, state string, selection *Snapshot, list List) (WidgetAccounts, error) {
	if !widgetCode.MatchString(code) || (state != "current" && state != "removed") {
		return WidgetAccounts{}, ErrInvalid
	}
	params, err := preparePage(list, selection, nowUTC(), "accounts", code, state)
	if err != nil {
		return WidgetAccounts{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, count, source, err := startRead(ctx, s.pool, &params)
	if err != nil {
		return WidgetAccounts{}, err
	}
	defer rollback(tx, ctx)
	var result WidgetAccounts
	err = tx.QueryRow(ctx, `SELECT code,name,category,mark FROM manager_market_widgets w WHERE code=$1 AND
	 EXISTS (SELECT 1 FROM manager_market_observations o WHERE o.widget_code=w.code)`, code).
		Scan(&result.Widget.Code, &result.Widget.Name, &result.Widget.Category, &result.Widget.Mark)
	if errors.Is(err, pgx.ErrNoRows) {
		return WidgetAccounts{}, ErrNotFound
	}
	if err != nil {
		return WidgetAccounts{}, fmt.Errorf("read market widget: %w", err)
	}
	cutoff := params.AsOf.Add(-freshFor)
	if err := tx.QueryRow(ctx, "SELECT count(*) "+accountMembership, code, state, cutoff).Scan(&result.Total); err != nil {
		return WidgetAccounts{}, fmt.Errorf("count market accounts: %w", err)
	}
	var after int64
	if params.After != nil {
		after = params.After.Rank
	}
	rows, err := tx.Query(ctx, `
	 SELECT a.id,a.amo_account_id,a.name,a.domain,o.first_seen_at,o.presence,o.observed_at`+accountMembership+
		` AND a.amo_account_id>$4 ORDER BY a.amo_account_id LIMIT $5`, code, state, cutoff, after, list.Limit+1)
	if err != nil {
		return WidgetAccounts{}, fmt.Errorf("read market accounts: %w", err)
	}
	result.Page, err = readRows(rows, params, list.Limit, count, source, func(row pgx.CollectableRow) (AccountItem, pageKey, error) {
		var item AccountItem
		o := &item.Observation
		err := row.Scan(&item.ID, &item.AmoAccountID, &item.Name, &item.Domain, &o.FirstSeenAt, &o.Value, &o.ObservedAt)
		setObservation(o, cutoff)
		return item, pageKey{Rank: item.AmoAccountID}, err
	})
	return result, err
}

func (s *Store) ForAccount(ctx context.Context, id uuid.UUID, list List) (AccountWidgets, error) {
	return s.ForAccountSnapshot(ctx, id, nil, list)
}

func (s *Store) ForAccountSnapshot(ctx context.Context, id uuid.UUID, snapshot *Snapshot, list List) (AccountWidgets, error) {
	if id == uuid.Nil {
		return AccountWidgets{}, ErrInvalid
	}
	params, err := preparePage(list, snapshot, nowUTC(), "account", id.String())
	if err != nil {
		return AccountWidgets{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, count, source, err := startRead(ctx, s.pool, &params)
	if err != nil {
		return AccountWidgets{}, err
	}
	defer rollback(tx, ctx)
	var result AccountWidgets
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM manager_market_accounts WHERE id=$1)`, id).Scan(&result.Covered); err != nil {
		return AccountWidgets{}, fmt.Errorf("read market account coverage: %w", err)
	}
	after := ""
	if params.After != nil {
		after = params.After.Code
	}
	rows, err := tx.Query(ctx, `
	 SELECT w.code,w.name,w.category,w.mark,o.first_seen_at,o.presence,o.observed_at
	 FROM manager_market_observations o JOIN manager_market_widgets w ON w.code=o.widget_code
	 WHERE o.account_id=$1 AND o.widget_code>$2 ORDER BY o.widget_code LIMIT $3`, id, after, list.Limit+1)
	if err != nil {
		return AccountWidgets{}, fmt.Errorf("read account market widgets: %w", err)
	}
	cutoff := params.AsOf.Add(-freshFor)
	result.Page, err = readRows(rows, params, list.Limit, count, source, func(row pgx.CollectableRow) (AccountWidget, pageKey, error) {
		var item AccountWidget
		w, o := &item.Widget, &item.Observation
		err := row.Scan(&w.Code, &w.Name, &w.Category, &w.Mark, &o.FirstSeenAt, &o.Value, &o.ObservedAt)
		setObservation(o, cutoff)
		return item, pageKey{Code: w.Code}, err
	})
	return result, err
}

func nowUTC() time.Time { return time.Now().UTC().Truncate(time.Microsecond) }

func setObservation(o *Observation, cutoff time.Time) {
	o.Source = "platform"
	o.State = "fresh"
	if o.ObservedAt == nil {
		o.Value = ""
		o.State = "unknown"
	} else if o.Value == "current" && o.ObservedAt.Before(cutoff) {
		o.State = "stale"
	}
}
