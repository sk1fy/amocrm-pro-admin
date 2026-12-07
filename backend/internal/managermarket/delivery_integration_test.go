package managermarket

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestAmoMarketDeliveryUsesOneRevisionAndPreservesPriorFacts(t *testing.T) {
	pool := testkit.Postgres(t)
	ctx := t.Context()
	const reset = `TRUNCATE manager_market_category_assignments, manager_market_accounts, manager_market_widgets,
		manager_market_observations, manager_market_imports RESTART IDENTITY;
		UPDATE manager_market_delivery SET position=0`
	if _, err := pool.Exec(ctx, reset); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer cancel()
		if _, err := pool.Exec(cleanup, reset); err != nil {
			t.Error(err)
		}
	})
	store := NewStore(pool, 5*time.Second)
	first := time.Now().UTC().Truncate(time.Second).Add(-time.Hour)
	snapshot := deliveredSnapshot{
		Account: uuid.New(), AmoAccount: "9007199254740994", Name: "Fixture account",
		Domain: "fixture-delivery.amocrm.test", SourceEpoch: strings.Repeat("a", 64),
		Coverage: "fixture-v1:" + strings.Repeat("b", 64),
	}
	fact := deliveredFact{
		Widget: Widget{Code: "public-code", Name: "Fixture widget", Mark: "partner"}, FirstSeenAt: first,
	}
	send := func(position int, observedAt time.Time, active *bool) ([]byte, error) {
		t.Helper()
		snapshot.ID, snapshot.Position, snapshot.ObservedAt = uuid.New(), strconv.Itoa(position), observedAt
		snapshot.Facts = []deliveredFact{}
		if active != nil {
			fact.Active, fact.ObservedAt = active, observedAt
			snapshot.Facts = append(snapshot.Facts, fact)
		}
		raw, err := json.Marshal(snapshot)
		if err != nil {
			t.Fatal(err)
		}
		return raw, store.ApplyDelivery(ctx, raw)
	}
	present, removed := true, false
	assert := func(state string, revision int64) {
		t.Helper()
		catalog, err := store.Catalog(ctx, CatalogFilter{List: List{Limit: 25}, Sort: "current"})
		if err != nil || len(catalog.Items) != 1 || catalog.Revision != revision {
			t.Fatalf("catalog = %+v, %v", catalog, err)
		}
		if state == "current" && catalog.Items[0].Current != 1 || state == "removed" && catalog.Items[0].Removed != 1 {
			t.Fatalf("catalog lost %s state: %+v", state, catalog)
		}
		selection := &Snapshot{Revision: catalog.Revision, AsOf: catalog.AsOf}
		detail, err := store.ForAccountSnapshot(ctx, snapshot.Account, selection, List{Limit: 25})
		if err != nil || len(detail.Items) != 1 || detail.Revision != revision ||
			detail.Items[0].Observation.Value != state || !detail.Items[0].Observation.FirstSeenAt.Equal(first) {
			t.Fatalf("card = %+v, %v", detail, err)
		}
	}
	raw, err := send(1, first, &present)
	if err != nil {
		t.Fatal(err)
	}
	assert("current", 1)
	if err := store.ApplyDelivery(ctx, raw); err != nil {
		t.Fatal(err)
	}
	assert("current", 1)
	if _, err := pool.Exec(ctx, "UPDATE manager_market_delivery SET position=0"); err != nil {
		t.Fatal(err)
	}
	formatted := append([]byte("\n  "), raw...)
	if err := store.ApplyDelivery(ctx, formatted); err != nil {
		t.Fatalf("replay after cursor reset: %v", err)
	}
	assert("current", 1)
	var cursor int64
	if err := pool.QueryRow(ctx, "SELECT position FROM manager_market_delivery WHERE id").Scan(&cursor); err != nil || cursor != 1 {
		t.Fatalf("restored cursor = %d, %v", cursor, err)
	}
	var changed deliveredSnapshot
	if err := json.Unmarshal(raw, &changed); err != nil {
		t.Fatal(err)
	}
	changed.Name = "Reused snapshot ID"
	conflicting, err := json.Marshal(changed)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ApplyDelivery(ctx, conflicting); !errors.Is(err, ErrConflict) {
		t.Fatalf("reused snapshot ID = %v, want conflict", err)
	}
	if _, err := send(2, first.Add(time.Minute), nil); err != nil {
		t.Fatal(err)
	}
	assert("current", 2)
	if _, err := send(3, first.Add(2*time.Minute), &removed); err != nil {
		t.Fatal(err)
	}
	assert("removed", 3)
	if _, err := store.ForAccountSnapshot(ctx, snapshot.Account, &Snapshot{Revision: 2, AsOf: time.Now().UTC()}, List{Limit: 25}); !errors.Is(err, ErrSnapshotChanged) {
		t.Fatalf("card accepted changed revision: %v", err)
	}
	if _, err := send(4, first.Add(3*time.Minute), &present); err != nil {
		t.Fatal(err)
	}
	assert("current", 4)
	if err := store.ApplyDelivery(ctx, raw); err != nil {
		t.Fatal(err)
	}
	assert("current", 4)
	snapshot.ExcludedCodes = []string{fact.Code}
	if _, err := send(5, first.Add(4*time.Minute), &present); !errors.Is(err, ErrInvalid) {
		t.Fatalf("conflicting inclusion and exclusion = %v", err)
	}
	exclusion, err := send(5, first.Add(4*time.Minute), nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ApplyDelivery(ctx, exclusion); err != nil {
		t.Fatal(err)
	}
	card, err := store.ForAccount(ctx, snapshot.Account, List{Limit: 25})
	if err != nil || len(card.Items) != 0 {
		t.Fatalf("excluded widget visible in account: %+v, %v", card, err)
	}
	catalog, err := store.Catalog(ctx, CatalogFilter{List: List{Limit: 25}, Sort: "current"})
	if err != nil || len(catalog.Items) != 0 || catalog.Revision != 5 {
		t.Fatalf("excluded widget visible in catalogue: %+v, %v", catalog, err)
	}
	snapshot.ExcludedCodes = nil
	if _, err := send(6, first.Add(5*time.Minute), &present); err != nil {
		t.Fatal(err)
	}
	if err := store.ApplyDelivery(ctx, exclusion); err != nil {
		t.Fatal(err)
	}
	assert("current", 6)

}
