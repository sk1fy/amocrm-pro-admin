package partnerbilling

import (
	"context"
	"errors"
	"sort"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
)

// Keep only the partner's own historical inventory, never contacts, license
// details, permissions or data fetched after the account left the scope.
type inventorySnapshot struct {
	Domain   string                          `json:"domain"`
	MarketAt string                          `json:"market_at"`
	Items    []managerplatform.PartnerWidget `json:"items"`
}

func inventorySnapshots(scope managerplatform.PartnerScope) map[string]inventorySnapshot {
	result := make(map[string]inventorySnapshot)
	for _, a := range scope.Accounts {
		if len(a.Inventory) > 0 {
			result[a.ID] = inventorySnapshot{Domain: a.Domain, MarketAt: a.MarketAt, Items: a.Inventory}
		}
	}
	return result
}

func (s *Service) withInventoryHistory(ctx context.Context, id uuid.UUID, scope managerplatform.PartnerScope) (managerplatform.PartnerScope, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var previous map[string]inventorySnapshot
	err := s.pool.QueryRow(ctx, `SELECT w.inventory FROM partner_widget_snapshots w
 JOIN partners p ON p.id=w.partner_id AND p.plan_revision=w.revision
 WHERE w.partner_id=$1 AND p.enabled AND NOT p.is_demo AND p.archived_at IS NULL
 AND NOT p.phones_pending AND greatest(p.trial_until,p.paid_pro_until)>now()`, id).Scan(&previous)
	if errors.Is(err, pgx.ErrNoRows) {
		return scope, nil
	}
	if err != nil {
		return managerplatform.PartnerScope{}, err
	}
	for _, a := range scope.Accounts {
		delete(previous, a.ID)
	}
	archived := make([]managerplatform.PartnerAccount, 0, len(previous))
	for account, old := range previous {
		archived = append(archived, managerplatform.PartnerAccount{
			ID: account, Domain: old.Domain, Inventory: old.Items, MarketAt: old.MarketAt,
			ArchivedInventory: true, InventoryStale: true,
		})
	}
	sort.Slice(archived, func(i, j int) bool { return archived[i].ID < archived[j].ID })
	scope.Accounts = append(scope.Accounts, archived...)
	return scope, nil
}
