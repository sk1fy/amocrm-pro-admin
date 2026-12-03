package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"io"

	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/config"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/postgres"
)

func runMarketImport(args []string, input io.Reader, output io.Writer) error {
	usage := errors.New("usage: admin-cli amo-market import [--dry-run] < package.json")
	if len(args) == 0 || args[0] != "import" {
		return usage
	}
	flags := flag.NewFlagSet("amo-market import", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	dryRun := flags.Bool("dry-run", false, "validate without writing")
	if err := flags.Parse(args[1:]); err != nil || flags.NArg() != 0 {
		return usage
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
	result, err := managermarket.NewStore(pool, cfg.DatabaseTimeout).Import(context.Background(), input, *dryRun)
	if err != nil {
		if errors.Is(err, managermarket.ErrInvalid) || errors.Is(err, managermarket.ErrConflict) {
			return err
		}
		if errors.Is(err, context.DeadlineExceeded) {
			return errors.New("amoMarket import exceeded database timeout")
		}
		return errors.New("amoMarket import could not be applied to the admin database")
	}
	return json.NewEncoder(output).Encode(result)
}
