package partnerbilling

import (
	"context"
	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
	"testing"
	"time"
)

type menuPlatform struct{ platformStub }

func (m *menuPlatform) PartnerCall(_ context.Context, in managerplatform.PartnerRequest, _ uuid.UUID) (managerplatform.PartnerScope, error) {
	if in.InventorySnapshot != in.Pro || in.IncludeAdmins || in.Action != "read" {
		return managerplatform.PartnerScope{}, managerplatform.ErrUnavailable
	}
	scope := managerplatform.PartnerScope{}
	limit := 3
	if in.Pro {
		limit = 18
	}
	for i := range 19 {
		inst := managerplatform.PartnerInstallation{AccountID: uuid.NewString(), OverLimit: i >= limit}
		scope.Installations = append(scope.Installations, inst, inst)
	}
	return scope, nil
}
func TestMenuTotals(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	svc := partners.NewService(pool, time.Second, time.Hour, time.Hour, true)
	p, err := svc.Save(ctx, uuid.New(), uuid.Nil, partners.Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: uuid.NewString()}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	s := New(pool, time.Second, &menuPlatform{})
	check := func(action, want string) {
		t.Helper()
		got, err := s.TelegramSummary(ctx, p, action)
		if err != nil || got != want {
			t.Fatalf("%q %v", got, err)
		}
	}
	check("accounts", "Аккаунты amoCRM\nВсего — 19\nДоступно — 3\nЛимит — 3")
	if _, err := pool.Exec(ctx, `INSERT INTO partner_orders(partner_id,title,price,bonus,method,status,places,places_until)
 VALUES($1,'fixture',3000,0,'invoice','paid',3,now()+interval '1 day'),($1,'old',5000,0,'invoice','paid',5,now()-interval '1 day')`, p.ID); err != nil {
		t.Fatal(err)
	}
	p.Pro = true
	check("accounts", "Аккаунты amoCRM\nВсего — 19\nДоступно — 18\nЛимит — 18")
	if _, err := pool.Exec(ctx, `INSERT INTO partner_bonuses(partner_id,amount,detail,actor) VALUES($1,1500,'fixture','fixture')`, p.ID); err != nil {
		t.Fatal(err)
	}
	check("balance", "Доступный бонусный баланс — 1500 ₽")
}
