package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/config"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/postgres"
)

func runMarketPolicy(args []string, input io.Reader, output io.Writer) error {
	flags := flag.NewFlagSet("amo-market-policy", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	actor := flags.String("actor", "", "employee email for audit")
	confirmed := flags.Bool("confirm", false, "apply the reviewed catalogue policy")
	if flags.Parse(args) != nil || flags.NArg() != 0 || !*confirmed || auth.NormalizeEmail(*actor) == "" {
		return errUsage
	}
	cfg, err := config.LoadCLI()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), cfg.DatabaseTimeout)
	defer cancel()
	pool, err := postgres.Open(ctx, cfg.DatabaseURL, "admin-cli", 1)
	if err != nil {
		return errors.New("connect admin database failed")
	}
	defer pool.Close()

	staff := employees.NewStore(pool, cfg.DatabaseTimeout)
	employee, err := staff.GetByEmail(ctx, auth.NormalizeEmail(*actor))
	if err != nil || employee.Status != auth.StatusActive {
		return errors.New("amoMarket approval actor must be an active employee")
	}
	audits := audit.NewStore(pool, cfg.DatabaseTimeout)
	market := managermarket.NewStore(pool, cfg.DatabaseTimeout)
	result, err := market.ApplyCatalogPolicy(ctx, input, audits, audit.Event{EmployeeID: &employee.ID, ActorEmail: employee.Email})
	switch {
	case errors.Is(err, managermarket.ErrInvalid):
		return errors.New("invalid amoMarket policy manifest")
	case errors.Is(err, managermarket.ErrNotFound):
		return errors.New("manifest includes a code missing from the observed public projection or the legacy partner list")
	case err != nil:
		return errors.New("apply amoMarket policy failed")
	}
	return json.NewEncoder(output).Encode(result)
}
