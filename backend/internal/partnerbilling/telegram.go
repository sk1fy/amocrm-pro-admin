package partnerbilling

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

// Return only the requested aggregate. Never request administrator details
// or write inventory history for a bot menu read.
func (s *Service) TelegramSummary(ctx context.Context, p partners.Partner, action string) (string, error) {
	if p.CabinetType == partners.Demo || !p.Enabled {
		return "", partners.ErrDemo
	}
	dbctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if action == "balance" {
		var balance int64
		err := s.pool.QueryRow(dbctx, "SELECT "+balanceSQL, p.ID).Scan(&balance)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("Доступный бонусный баланс — %d ₽", balance), nil
	}
	if action != "accounts" || s.platform == nil {
		return "", managerplatform.ErrUnavailable
	}
	if err := s.ready(ctx, p.ID); err != nil {
		return "", err
	}
	limit := 3
	if p.Pro {
		if err := s.pool.QueryRow(dbctx, `SELECT 15+coalesce(sum(places),0) FROM partner_orders WHERE partner_id=$1 AND status='paid' AND places_until>now()`, p.ID).Scan(&limit); err != nil {
			return "", err
		}
	}
	in := scopeRequest(p, "read")
	in.InventorySnapshot = p.Pro
	scope, err := s.platform.PartnerCall(ctx, in, uuid.Nil)
	if err != nil {
		return "", err
	}
	accounts := make(map[string]bool)
	for _, i := range scope.Installations {
		accounts[i.AccountID] = i.OverLimit
	}
	available := 0
	for _, locked := range accounts {
		if !locked {
			available++
		}
	}
	return fmt.Sprintf("Аккаунты amoCRM\nВсего — %d\nДоступно — %d\nЛимит — %d", len(accounts), available, limit), nil
}

// NoticeScope reads one consistent Platform projection without administrator
// data. A pending plan must reconcile before accessing customer information.
func (s *Service) NoticeScope(ctx context.Context, p partners.Partner) (managerplatform.PartnerScope, error) {
	if !p.Enabled || p.CabinetType == partners.Demo || s.platform == nil {
		return managerplatform.PartnerScope{}, managerplatform.ErrUnavailable
	}
	if err := s.ready(ctx, p.ID); err != nil {
		return managerplatform.PartnerScope{}, err
	}
	in := scopeRequest(p, "read")
	in.NoticeSnapshot = true
	if p.Pro {
		_, active, err := s.activity(ctx, p.ID)
		if err != nil {
			return managerplatform.PartnerScope{}, err
		}
		in.Active = active
	}
	return s.platform.PartnerCall(ctx, in, uuid.Nil)
}
