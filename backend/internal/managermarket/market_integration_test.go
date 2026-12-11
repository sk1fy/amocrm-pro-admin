package managermarket

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestNumberedMarketPagesUseFilteredSnapshot(t *testing.T) {
	pool := testkit.Postgres(t)
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `TRUNCATE manager_market_category_assignments, manager_market_accounts, manager_market_widgets, manager_market_observations, manager_market_imports RESTART IDENTITY`); err != nil {
		t.Fatal(err)
	}
	store := NewStore(pool, 5*time.Second)
	now := time.Now().UTC().Add(-time.Minute).Truncate(time.Second)
	input := importPackage{Version: 1, ID: uuid.New(), Source: "platform", ExportAt: now}
	for i := 1; i <= 5; i++ {
		code := fmt.Sprintf("fixture-%d", i)
		id := uuid.New()
		input.Widgets = append(input.Widgets, Widget{Code: code, Name: code, Mark: "partner"})
		input.Accounts = append(input.Accounts, importAccount{ID: id, AmoAccountID: int64(i), Name: code, Domain: code + ".amocrm.test"})
		input.Observations = append(input.Observations, importObservation{
			AccountID: id, WidgetCode: "fixture-1", FirstSeenAt: now, ObservedAt: &now,
		})
		if i > 1 {
			input.Observations = append(input.Observations, importObservation{
				AccountID: input.Accounts[0].ID, WidgetCode: code, FirstSeenAt: now, ObservedAt: &now,
			})
		}
	}
	apply := func() {
		t.Helper()
		raw, err := json.Marshal(input)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw)); err != nil {
			t.Fatal(err)
		}
	}
	apply()

	catalog := func(list List) CatalogWidgets {
		t.Helper()
		result, err := store.Catalog(ctx, CatalogFilter{List: list, Sort: "name", Mark: "partner"})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := catalog(List{Limit: 2})
	if first.Total != 5 || len(first.Items) != 2 || first.NextCursor == nil {
		t.Fatalf("market catalog first page: %+v", first.Page)
	}
	last := catalog(List{Limit: 2, Cursor: *first.NextCursor, Page: 3})
	if last.Total != 5 || len(last.Items) != 1 || last.Items[0].Widget.Code != "fixture-5" ||
		last.NextCursor != nil || !last.AsOf.Equal(first.AsOf) {
		t.Fatalf("market catalog last page: %+v", last.Page)
	}
	again := catalog(List{Limit: 2, Cursor: *first.NextCursor, Page: 1})
	if len(again.Items) != 2 || again.Items[0].Widget.Code != first.Items[0].Widget.Code {
		t.Fatalf("market catalog return to first page: %+v", again.Page)
	}
	if _, err := store.Catalog(ctx, CatalogFilter{List: List{Limit: 2, Cursor: *first.NextCursor, Page: 3}, Sort: "current", Mark: "partner"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("cursor from another sort returned %v", err)
	}

	version := &Snapshot{Revision: first.Revision, AsOf: first.AsOf}
	clients, err := store.Accounts(ctx, "fixture-1", "current", version, List{Limit: 2, Page: 3})
	if err != nil || clients.Total != 5 || len(clients.Items) != 1 || clients.Items[0].AmoAccountID != 5 || clients.NextCursor != nil {
		t.Fatalf("market clients last page: %+v: %v", clients.Page, err)
	}
	widgets, err := store.FilterAccountSnapshot(ctx, input.Accounts[0].ID, version,
		AccountWidgetFilter{List: List{Limit: 2, Page: 2}, Presence: "current"})
	if err != nil || widgets.Total != 5 || len(widgets.Items) != 2 ||
		widgets.Items[0].Widget.Code != "fixture-3" || widgets.NextCursor == nil {
		t.Fatalf("account widgets middle page: %+v: %v", widgets.Page, err)
	}
	input.ID = uuid.New()
	input.ExportAt = now.Add(time.Second)
	input.Widgets[2].Mark = "ours"
	apply()
	filtered, err := store.FilterAccountSnapshot(ctx, input.Accounts[0].ID, nil,
		AccountWidgetFilter{List: List{Limit: 2}, Presence: "current", ExcludeOurs: true})
	if err != nil || filtered.Total != 4 || filtered.Summary.Current != 4 || filtered.NextCursor == nil {
		t.Fatalf("filtered widget summary and page: %+v: %v", filtered, err)
	}
	secondPage, err := store.FilterAccountSnapshot(ctx, input.Accounts[0].ID, nil,
		AccountWidgetFilter{List: List{Limit: 2, Cursor: *filtered.NextCursor, Page: 2}, Presence: "current", ExcludeOurs: true})
	if err != nil || len(secondPage.Items) != 2 || secondPage.Items[0].Widget.Code != "fixture-4" {
		t.Fatalf("filtered widget second page: %+v: %v", secondPage, err)
	}
	if _, err := store.FilterAccountSnapshot(ctx, input.Accounts[0].ID, nil,
		AccountWidgetFilter{List: List{Limit: 2, Cursor: *filtered.NextCursor}, Presence: "current"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("cursor reused without widget exclusion: %v", err)
	}
	if _, err := store.Catalog(ctx, CatalogFilter{List: List{Limit: 2, Cursor: *first.NextCursor, Page: 3}, Sort: "name", Mark: "partner"}); !errors.Is(err, ErrSnapshotChanged) {
		t.Fatalf("stale numbered page returned %v", err)
	}
}

func TestPlatformSnapshotPreservesConfirmedPresenceAndSnapshotMembership(t *testing.T) {
	pool := testkit.Postgres(t)
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `TRUNCATE manager_market_category_assignments, manager_market_accounts, manager_market_widgets, manager_market_observations, manager_market_imports RESTART IDENTITY`); err != nil {
		t.Fatal(err)
	}
	store := NewStore(pool, 5*time.Second)
	now := time.Now().UTC().Truncate(time.Second)
	first := now.Add(-time.Hour)
	seen := now.Add(-30 * time.Minute)
	missing := now.Add(-20 * time.Minute)
	later := now.Add(-10 * time.Minute)
	code := "fixture-calendar"
	accountIDs := []uuid.UUID{uuid.New(), uuid.New(), uuid.New(), uuid.New()}
	initial := importPackage{
		Version: 1, ID: uuid.New(), Source: "platform", ExportAt: now,
		Widgets: []Widget{{Code: code, Name: "Календарь пилота", Mark: "partner"}, {Code: "undetected", Name: "Без записей", Mark: "unknown"}},
		Accounts: []importAccount{
			{ID: accountIDs[0], AmoAccountID: 101, Name: "Pilot A", Domain: "fixture-a.amocrm.test"},
			{ID: accountIDs[1], AmoAccountID: 102, Name: "Pilot B", Domain: "fixture-b.amocrm.test"},
			{ID: accountIDs[2], AmoAccountID: 103, Name: "Pilot C", Domain: "fixture-c.amocrm.test"},
			{ID: accountIDs[3], AmoAccountID: 104, Name: "Pilot D", Domain: "fixture-d.amocrm.test"},
		},
		Observations: []importObservation{
			{AccountID: accountIDs[0], WidgetCode: code, FirstSeenAt: first, ObservedAt: &seen},
			{AccountID: accountIDs[1], WidgetCode: code, FirstSeenAt: first, ObservedAt: &seen},
			{AccountID: accountIDs[2], WidgetCode: code, FirstSeenAt: first, ObservedAt: &seen},
			{AccountID: accountIDs[3], WidgetCode: code, FirstSeenAt: first},
		},
		Complete: []importComplete{{AccountID: accountIDs[2], CheckedAt: missing, WidgetCodes: []string{}}},
	}
	apply := func(p importPackage) (SnapshotResult, error) {
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		return store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw))
	}
	catalog := func() CatalogWidgets {
		t.Helper()
		data, err := store.Catalog(ctx, CatalogFilter{List: List{Limit: 25}, Sort: "current", Query: "пилота"})
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	legacy := initial
	legacy.Source = "ssd"
	if _, err := apply(legacy); !errors.Is(err, ErrInvalid) {
		t.Fatalf("legacy source returned %v", err)
	}
	if data := catalog(); data.Revision != 0 || len(data.Items) != 0 || data.Sources[0].Status != "unknown" {
		t.Fatalf("initial projection: %+v", data)
	}
	accepted, err := apply(initial)
	if err != nil || accepted.Revision != 1 {
		t.Fatalf("import = %+v: %v", accepted, err)
	}
	if result, err := apply(initial); err != nil || !result.Replayed || result.Revision != accepted.Revision {
		t.Fatalf("replay = %+v: %v", result, err)
	}
	data := catalog()
	if len(data.Items) != 1 || data.AccountCount != 4 || data.Items[0].Current != 2 || data.Items[0].Removed != 1 || data.Items[0].Uncertain != 1 {
		t.Fatalf("unexpected membership: %+v", data)
	}
	snapshot := &Snapshot{Revision: data.Revision, AsOf: data.AsOf}
	active, err := store.Accounts(ctx, code, "current", snapshot, List{Limit: 1})
	if err != nil || active.Total != 2 || len(active.Items) != 1 || active.Items[0].ID != accountIDs[0] || active.NextCursor == nil {
		t.Fatalf("first page = %+v: %v", active, err)
	}
	b, err := store.Accounts(ctx, code, "current", snapshot, List{Limit: 1, Cursor: *active.NextCursor})
	if err != nil || b.Total != 2 || len(b.Items) != 1 || b.Items[0].ID != accountIDs[1] || b.NextCursor != nil {
		t.Fatalf("next page = %+v: %v", b, err)
	}
	if _, err := store.Accounts(ctx, code, "removed", snapshot, List{Limit: 1, Cursor: *active.NextCursor}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("other scope cursor returned %v", err)
	}
	removed, err := store.Accounts(ctx, code, "removed", snapshot, List{Limit: 25})
	if err != nil || removed.Total != 1 || len(removed.Items) != 1 || removed.Items[0].ID != accountIDs[2] ||
		!removed.Items[0].Observation.ObservedAt.Equal(missing) {
		t.Fatalf("removed = %+v: %v", removed, err)
	}
	unknown, err := store.ForAccount(ctx, accountIDs[3], List{Limit: 25})
	if err != nil || !unknown.Covered || len(unknown.Items) != 1 || unknown.Items[0].Observation.State != "unknown" {
		t.Fatalf("unknown = %+v: %v", unknown, err)
	}
	conflict := initial
	conflict.Widgets = []Widget{{Code: code, Name: "Новый заголовок", Mark: "partner"}}
	if _, err := apply(conflict); !errors.Is(err, ErrConflict) {
		t.Fatalf("different content reused id: %v", err)
	}
	conflict.ID = uuid.New()
	conflict.Complete = nil
	conflict.Accounts = append([]importAccount{}, initial.Accounts...)
	conflict.Accounts[1].AmoAccountID = 901
	if _, err := apply(conflict); !errors.Is(err, ErrConflict) {
		t.Fatalf("changed identity: %v", err)
	}
	if unchanged := catalog(); unchanged.Revision != data.Revision || unchanged.Items[0].Widget.Name != data.Items[0].Widget.Name {
		t.Fatalf("conflict changed data: %+v", unchanged)
	}

	partial := initial
	partial.ID = uuid.New()
	partial.Complete = nil
	partial.Accounts = initial.Accounts[2:3]
	partial.Observations = initial.Observations[2:3]
	if _, err := apply(partial); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Accounts(ctx, code, "current", snapshot, List{Limit: 1}); !errors.Is(err, ErrSnapshotChanged) {
		t.Fatalf("superseded snapshot returned %v", err)
	}
	if next := catalog(); next.Items[0].Current != 2 || next.Items[0].Removed != 1 {
		t.Fatalf("late or partial data changed observations: %+v", next)
	}
	partial.ID = uuid.New()
	partial.Observations = []importObservation{{AccountID: accountIDs[2], WidgetCode: code, FirstSeenAt: later, ObservedAt: &later}}
	var parallel sync.WaitGroup
	results := make(chan SnapshotResult, 2)
	errs := make(chan error, 2)
	for range 2 {
		parallel.Add(1)
		go func() {
			defer parallel.Done()
			result, err := apply(partial)
			results <- result
			errs <- err
		}()
	}
	parallel.Wait()
	close(results)
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	replayed := 0
	for result := range results {
		if result.Replayed {
			replayed++
		}
	}
	if replayed != 1 {
		t.Fatalf("replays = %d", replayed)
	}
	reinstalled, err := store.ForAccount(ctx, accountIDs[2], List{Limit: 25})
	if err != nil || len(reinstalled.Items) != 1 || reinstalled.Items[0].Observation.Value != "current" ||
		!reinstalled.Items[0].Observation.FirstSeenAt.Equal(first) {
		t.Fatalf("return = %+v: %v", reinstalled, err)
	}

	stale := initial
	stale.ID = uuid.New()
	stale.Accounts = []importAccount{{ID: uuid.New(), AmoAccountID: 105, Name: "Pilot E", Domain: "fixture-e.amocrm.test"}}
	stale.Complete = nil
	old := now.Add(-freshFor - time.Minute)
	stale.Observations = []importObservation{{AccountID: stale.Accounts[0].ID, WidgetCode: code, FirstSeenAt: old, ObservedAt: &old}}
	if _, err := apply(stale); err != nil {
		t.Fatal(err)
	}
	if next := catalog(); next.Items[0].Current != 3 || next.Items[0].Uncertain != 2 {
		t.Fatalf("stale data affected active count: %+v", next)
	}
}

func TestRejectsUntrustedShapeBeforeConnecting(t *testing.T) {
	now := time.Now().UTC()
	for _, raw := range []string{
		`{}`,
		`{"version":1,"access_token":"value"}`,
		`{"version":1}{}`,
	} {
		if _, _, err := readPackage(bytes.NewBufferString(raw), now); !errors.Is(err, ErrInvalid) {
			t.Fatalf("invalid package returned %v", err)
		}
	}
}

func TestFullChecksAndPositiveFactsHaveTheSameResultInAnyDeliveryOrder(t *testing.T) {
	pool := testkit.Postgres(t)
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `TRUNCATE manager_market_category_assignments, manager_market_accounts, manager_market_widgets, manager_market_observations, manager_market_imports RESTART IDENTITY`); err != nil {
		t.Fatal(err)
	}
	store := NewStore(pool, 5*time.Second)
	now := time.Now().UTC().Truncate(time.Second)
	dates := []time.Time{now.Add(-3 * time.Hour), now.Add(-2 * time.Hour), now.Add(-time.Hour)}
	type scenario struct {
		name  string
		order [3]int
	}
	orders := []scenario{
		{"forward", [3]int{0, 1, 2}},
		{"old-positive-last", [3]int{1, 2, 0}},
		{"reverse", [3]int{2, 1, 0}},
		{"old-absence-last", [3]int{0, 2, 1}},
		{"new-absence-first", [3]int{2, 0, 1}},
		{"old-absence-first", [3]int{1, 0, 2}},
	}
	for i, scenario := range orders {
		t.Run(scenario.name, func(t *testing.T) {
			accountID := uuid.New()
			account := importAccount{ID: accountID, AmoAccountID: int64(200 + i), Name: scenario.name, Domain: "fixture-order.amocrm.test"}
			code, fullCode := "observed-first", "complete-first"
			apply := func(event int) {
				t.Helper()
				snapshot := importPackage{Version: 1, ID: uuid.New(), Source: "platform", ExportAt: dates[event],
					Accounts:     []importAccount{account},
					Widgets:      []Widget{{Code: code, Name: "Ordinary positive", Mark: "unknown"}, {Code: fullCode, Name: "Complete positive", Mark: "unknown"}},
					Observations: []importObservation{},
					Complete:     []importComplete{{AccountID: accountID, CheckedAt: dates[event], WidgetCodes: []string{}}},
				}
				if event == 0 {
					snapshot.Observations = []importObservation{{AccountID: accountID, WidgetCode: code, FirstSeenAt: dates[0], ObservedAt: &dates[0]}}
					snapshot.Complete[0].WidgetCodes = []string{code, fullCode}
				}
				raw, err := json.Marshal(snapshot)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw)); err != nil {
					t.Fatal(err)
				}
			}
			for _, event := range scenario.order {
				apply(event)
			}
			// Verify the earliest positive event and latest complete absence are preserved.
			page, err := store.ForAccount(ctx, accountID, List{Limit: 25})
			if err != nil || len(page.Items) != 2 {
				t.Fatalf("read account = %+v: %v", page, err)
			}
			for _, item := range page.Items {
				if o := item.Observation; o.Value != "removed" || !o.ObservedAt.Equal(dates[2]) || !o.FirstSeenAt.Equal(dates[0]) {
					t.Fatalf("delivery order changed %s: %+v", item.Widget.Code, o)
				}
			}
			// A positive at the same timestamp takes conservative precedence.
			tie := importPackage{Version: 1, ID: uuid.New(), Source: "platform", ExportAt: now, Accounts: []importAccount{account},
				Widgets:      []Widget{{Code: code, Name: "Ordinary positive", Mark: "unknown"}},
				Observations: []importObservation{{AccountID: accountID, WidgetCode: code, FirstSeenAt: dates[2], ObservedAt: &dates[2]}},
			}
			raw, err := json.Marshal(tie)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := store.ApplyPlatformSnapshot(ctx, bytes.NewReader(raw)); err != nil {
				t.Fatal(err)
			}
			page, err = store.ForAccount(ctx, accountID, List{Limit: 25})
			if err != nil || len(page.Items) != 2 || page.Items[1].Observation.Value != "current" ||
				!page.Items[1].Observation.FirstSeenAt.Equal(dates[0]) {
				t.Fatalf("same-time positive did not survive: %+v: %v", page, err)
			}
		})
	}
}
