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
	Widget      Widget       `json:"widget"`
	FirstSeenAt time.Time    `json:"first_seen_at"`
	Current     int          `json:"current"`
	Removed     int          `json:"removed"`
	Uncertain   int          `json:"uncertain"`
	Preferences *Preferences `json:"preferences,omitempty"`
}

type Preferences struct {
	Mark       string `json:"mark"`
	InPortrait bool   `json:"in_portrait"`
	Version    int64  `json:"version"`
}

type MarkCounts struct {
	Unknown int `json:"unknown"`
	Partner int `json:"partner"`
	Ours    int `json:"ours"`
}

type CatalogWidgets struct {
	Page[CatalogItem]
	Categories     []Category `json:"categories"`
	EditingEnabled bool       `json:"editing_enabled"`
	MarkCounts     MarkCounts `json:"mark_counts"`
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
	Total        int       `json:"total"`
	NextCursor   *string   `json:"next_cursor"`
	Sources      []Source  `json:"sources"`
}

type WidgetAccounts struct {
	Page[AccountItem]
	Widget Widget `json:"widget"`
}

type AccountWidgets struct {
	Page[AccountWidget]
	Covered bool                 `json:"account_covered"`
	Summary AccountWidgetSummary `json:"summary"`
}

type AccountWidgetSummary struct {
	Current    int        `json:"current"`
	Removed    int        `json:"removed"`
	Uncertain  int        `json:"uncertain"`
	Status     string     `json:"status"`
	ObservedAt *time.Time `json:"observed_at,omitempty"`
}

type AccountWidgetFilter struct {
	List
	Presence    string
	Portrait    bool
	ExcludeOurs bool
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
	Page   int
}

// pageStart resolves a page boundary after filters have been applied.
func (list List) pageStart(total int) (int64, error) {
	if list.Page <= 1 {
		return 0, nil
	}
	start := int64(list.Page-1) * int64(list.Limit)
	if start >= int64(total) {
		return 0, ErrSnapshotChanged
	}
	return start, nil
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
	if list.Limit < 1 || list.Limit > 100 || len(list.Cursor) > 2048 ||
		list.Page < 0 || list.Page > 2147483647 || (list.Page > 1 && list.Cursor == "" && selection == nil) {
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

const marketRevision = `greatest(COALESCE(max(revision),0),(SELECT revision FROM manager_market_preferences_state))`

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
		SELECT `+marketRevision+`,
		  max(export_at), (SELECT count(*) FROM manager_market_accounts)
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

func readRows[T any](rows pgx.Rows, params pagination, limit, accounts, total int, source Source,
	scan func(pgx.CollectableRow) (T, pageKey, error)) (Page[T], error) {
	defer rows.Close()
	page := Page[T]{Items: make([]T, 0, limit), Revision: params.Revision, AsOf: params.AsOf, AccountCount: accounts, Total: total, Sources: []Source{source}}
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

const catalogSelector = `
 WHERE ($2='' OR strpos(lower(w.name),lower($2))>0 OR strpos(w.code,lower($2))>0)
   AND ($3='' OR w.category=$3)`

const catalogSorted = `
WITH counts AS (
 SELECT w.code, w.name, w.category, w.mark, w.in_portrait, w.version, min(o.first_seen_at) AS first_seen_at,
   count(*) FILTER (WHERE o.presence='current' AND o.observed_at >= $1) AS current_count,
   count(*) FILTER (WHERE o.presence='removed') AS removed_count,
   count(*) FILTER (WHERE o.presence='unknown' OR (o.presence='current' AND o.observed_at < $1)) AS uncertain_count
 FROM manager_market_effective_widgets w JOIN manager_market_observations o ON o.widget_code=w.code
` + catalogSelector + ` AND ($4='' OR w.mark=$4)
 GROUP BY w.code,w.name,w.category,w.mark,w.in_portrait,w.version
), sorted AS (
 SELECT code, name, category, mark, in_portrait, version, first_seen_at, current_count, removed_count, uncertain_count,
   CASE $5 WHEN 'current' THEN -current_count WHEN 'removed' THEN -removed_count
     WHEN 'first_seen' THEN -((extract(epoch from first_seen_at)*1000000)::bigint) ELSE 0 END AS rank,
   CASE WHEN $5='name' THEN lower(name) ELSE '' END AS sort_name
 FROM counts
)`

const catalogColumns = `code, name, category, mark, in_portrait, version, first_seen_at,
 current_count, removed_count, uncertain_count, rank, sort_name`

const catalogQuery = catalogSorted + `
SELECT ` + catalogColumns + `
FROM sorted WHERE ($6::text IS NULL OR (rank,sort_name,code)>($7,$8,$6))
ORDER BY rank,sort_name,code LIMIT $9`

const catalogNumberedQuery = catalogSorted + `, ranked AS (
 SELECT code, rank, sort_name, row_number() OVER (ORDER BY rank,sort_name,code) AS ordinal FROM sorted
)
SELECT ` + catalogColumns + `
FROM sorted WHERE (rank,sort_name,code) > (SELECT rank,sort_name,code FROM ranked WHERE ordinal=$6)
ORDER BY rank,sort_name,code LIMIT $7`

func (s *Store) Catalog(ctx context.Context, filter CatalogFilter) (CatalogWidgets, error) {
	var result CatalogWidgets
	if (filter.Query != "" && !validText(filter.Query, 100)) ||
		(filter.Category != "" && !validText(filter.Category, 100)) ||
		(filter.Mark != "" && filter.Mark != "unknown" && filter.Mark != "partner" && filter.Mark != "ours") ||
		(filter.Sort != "current" && filter.Sort != "removed" && filter.Sort != "name" && filter.Sort != "first_seen") {
		return result, ErrInvalid
	}
	params, err := preparePage(filter.List, nil, nowUTC(), "catalog", filter.Query, filter.Category, filter.Mark, filter.Sort)
	if err != nil {
		return result, err
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, count, source, err := startRead(ctx, s.pool, &params)
	if err != nil {
		return result, err
	}
	defer rollback(tx, ctx)
	if err := tx.QueryRow(ctx, `SELECT (SELECT enabled FROM manager_market_preferences_state),
		count(*) FILTER (WHERE w.mark='unknown'),count(*) FILTER (WHERE w.mark='partner'),
		count(*) FILTER (WHERE w.mark='ours')
		FROM manager_market_effective_widgets w WHERE ($1='' OR strpos(lower(w.name),lower($1))>0 OR strpos(w.code,lower($1))>0)
		  AND ($2='' OR w.category=$2)
		  AND EXISTS (SELECT 1 FROM manager_market_observations o WHERE o.widget_code=w.code)`,
		filter.Query, filter.Category).Scan(&result.EditingEnabled, &result.MarkCounts.Unknown,
		&result.MarkCounts.Partner, &result.MarkCounts.Ours); err != nil {
		return result, fmt.Errorf("read market classification counts: %w", err)
	}
	total := result.MarkCounts.Unknown + result.MarkCounts.Partner + result.MarkCounts.Ours
	switch filter.Mark {
	case "unknown":
		total = result.MarkCounts.Unknown
	case "partner":
		total = result.MarkCounts.Partner
	case "ours":
		total = result.MarkCounts.Ours
	}
	cutoff := params.AsOf.Add(-freshFor)
	start, err := filter.pageStart(total)
	if err != nil {
		return result, err
	}
	var rows pgx.Rows
	if start > 0 {
		rows, err = tx.Query(ctx, catalogNumberedQuery, cutoff, filter.Query, filter.Category,
			filter.Mark, filter.Sort, start, filter.Limit+1)
	} else {
		var afterCode *string
		after := pageKey{}
		if filter.Page == 0 && params.After != nil {
			after = *params.After
			afterCode = &after.Code
		}
		rows, err = tx.Query(ctx, catalogQuery, cutoff, filter.Query, filter.Category, filter.Mark,
			filter.Sort, afterCode, after.Rank, after.Name, filter.Limit+1)
	}
	if err != nil {
		return result, fmt.Errorf("read market catalog: %w", err)
	}
	result.Page, err = readRows(rows, params, filter.Limit, count, total, source, func(row pgx.CollectableRow) (CatalogItem, pageKey, error) {
		var item CatalogItem
		var key pageKey
		var pref Preferences
		err := row.Scan(&item.Widget.Code, &item.Widget.Name, &item.Widget.Category, &item.Widget.Mark,
			&pref.InPortrait, &pref.Version, &item.FirstSeenAt,
			&item.Current, &item.Removed, &item.Uncertain, &key.Rank, &key.Name)
		if result.EditingEnabled {
			pref.Mark = item.Widget.Mark
			item.Preferences = &pref
		}
		key.Code = item.Widget.Code
		return item, key, err
	})
	if err != nil {
		return result, err
	}
	result.Categories, err = readCategories(ctx, tx)
	if err != nil {
		return result, fmt.Errorf("read market categories: %w", err)
	}
	return result, nil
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
	err = tx.QueryRow(ctx, `SELECT code,name,category,mark FROM manager_market_effective_widgets w WHERE code=$1 AND
	 EXISTS (SELECT 1 FROM manager_market_observations o WHERE o.widget_code=w.code)`, code).
		Scan(&result.Widget.Code, &result.Widget.Name, &result.Widget.Category, &result.Widget.Mark)
	if errors.Is(err, pgx.ErrNoRows) {
		return WidgetAccounts{}, ErrNotFound
	}
	if err != nil {
		return WidgetAccounts{}, fmt.Errorf("read market widget: %w", err)
	}
	cutoff := params.AsOf.Add(-freshFor)
	var total int
	if err := tx.QueryRow(ctx, "SELECT count(*) "+accountMembership, code, state, cutoff).Scan(&total); err != nil {
		return WidgetAccounts{}, fmt.Errorf("count market accounts: %w", err)
	}
	var after int64
	start, err := list.pageStart(total)
	if err != nil {
		return WidgetAccounts{}, err
	}
	if start > 0 {
		err := tx.QueryRow(ctx, `SELECT amo_account_id FROM (
			SELECT a.amo_account_id,row_number() OVER (ORDER BY a.amo_account_id) AS ordinal `+accountMembership+`
		) ranked WHERE ordinal=$4`, code, state, cutoff, start).Scan(&after)
		if err != nil {
			return WidgetAccounts{}, fmt.Errorf("locate market widget clients page: %w", err)
		}
	} else if list.Page == 0 && params.After != nil {
		after = params.After.Rank
	}
	rows, err := tx.Query(ctx, `
	 SELECT a.id,a.amo_account_id,a.name,a.domain,o.first_seen_at,o.presence,o.observed_at`+accountMembership+
		` AND a.amo_account_id>$4 ORDER BY a.amo_account_id LIMIT $5`, code, state, cutoff, after, list.Limit+1)
	if err != nil {
		return WidgetAccounts{}, fmt.Errorf("read market accounts: %w", err)
	}
	result.Page, err = readRows(rows, params, list.Limit, count, total, source, func(row pgx.CollectableRow) (AccountItem, pageKey, error) {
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
	return s.FilterAccountSnapshot(ctx, id, snapshot, AccountWidgetFilter{List: list})
}

const accountWidgetMembership = `
 FROM manager_market_observations o JOIN manager_market_effective_widgets w ON w.code=o.widget_code
 WHERE o.account_id=$1
   AND (NOT $2::boolean OR (w.in_portrait AND o.presence='current' AND o.observed_at >= $3))
   AND ($4='' OR (o.presence=$4 AND ($4='removed' OR o.observed_at >= $3)))
   AND (NOT $5::boolean OR w.mark<>'ours')`

func (s *Store) FilterAccountSnapshot(ctx context.Context, id uuid.UUID, snapshot *Snapshot, filter AccountWidgetFilter) (AccountWidgets, error) {
	if filter.Presence == "all" {
		filter.Presence = ""
	}
	if id == uuid.Nil || (filter.Presence != "" && filter.Presence != "current" && filter.Presence != "removed") ||
		(filter.Portrait && filter.Presence != "") {
		return AccountWidgets{}, ErrInvalid
	}
	scope := []string{"account", id.String()}
	if filter.Presence != "" || filter.Portrait {
		scope = append(scope, filter.Presence, "filtered", fmt.Sprint(filter.Portrait))
	}
	if filter.ExcludeOurs {
		scope = append(scope, "exclude_ours")
	}
	params, err := preparePage(filter.List, snapshot, nowUTC(), scope...)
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
	cutoff := params.AsOf.Add(-freshFor)
	summary := &result.Summary
	if err := tx.QueryRow(ctx, `SELECT (SELECT export_at FROM manager_market_accounts WHERE id=$1),
		count(*) FILTER (WHERE o.presence='current' AND o.observed_at >= $2),
		count(*) FILTER (WHERE o.presence='removed'),
		count(*) FILTER (WHERE o.presence='unknown' OR (o.presence='current' AND o.observed_at < $2))
		FROM manager_market_observations o JOIN manager_market_effective_widgets w ON w.code=o.widget_code
		WHERE o.account_id=$1 AND (NOT $3::boolean OR w.in_portrait)
		AND (NOT $4::boolean OR w.mark<>'ours')`, id, cutoff, filter.Portrait, filter.ExcludeOurs).
		Scan(&summary.ObservedAt, &summary.Current, &summary.Removed, &summary.Uncertain); err != nil {
		return AccountWidgets{}, fmt.Errorf("read market account coverage: %w", err)
	}
	result.Covered = summary.ObservedAt != nil
	summary.Status = "unknown"
	if result.Covered {
		summary.Status = "fresh"
		if summary.ObservedAt.Before(cutoff) {
			summary.Status = "stale"
		}
	}
	var total int
	if err := tx.QueryRow(ctx, "SELECT count(*) "+accountWidgetMembership, id, filter.Portrait, cutoff, filter.Presence, filter.ExcludeOurs).Scan(&total); err != nil {
		return AccountWidgets{}, fmt.Errorf("count account market widgets: %w", err)
	}
	start, err := filter.pageStart(total)
	if err != nil {
		return AccountWidgets{}, err
	}
	after := ""
	if start > 0 {
		err := tx.QueryRow(ctx, `SELECT widget_code FROM (
			SELECT o.widget_code,row_number() OVER (ORDER BY o.widget_code) AS ordinal `+accountWidgetMembership+`
		) ranked WHERE ordinal=$6`, id, filter.Portrait, cutoff, filter.Presence, filter.ExcludeOurs, start).Scan(&after)
		if err != nil {
			return AccountWidgets{}, fmt.Errorf("locate account market widgets page: %w", err)
		}
	} else if filter.Page == 0 && params.After != nil {
		after = params.After.Code
	}
	rows, err := tx.Query(ctx, `
	 SELECT w.code,w.name,w.category,w.mark,o.first_seen_at,o.presence,o.observed_at`+accountWidgetMembership+`
	 AND o.widget_code>$6 ORDER BY o.widget_code LIMIT $7`, id, filter.Portrait, cutoff, filter.Presence, filter.ExcludeOurs, after, filter.Limit+1)
	if err != nil {
		return AccountWidgets{}, fmt.Errorf("read account market widgets: %w", err)
	}
	result.Page, err = readRows(rows, params, filter.Limit, count, total, source, func(row pgx.CollectableRow) (AccountWidget, pageKey, error) {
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
