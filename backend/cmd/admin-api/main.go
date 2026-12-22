package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/sk1fy/amocrm-pro-admin/internal/accounts"
	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/catalog"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/httpapi"
	"github.com/sk1fy/amocrm-pro-admin/internal/managermarket"
	"github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/operations"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnerbilling"
	"github.com/sk1fy/amocrm-pro-admin/internal/partnernotify"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/config"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/logging"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/migrations"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/postgres"
	"github.com/sk1fy/amocrm-pro-admin/internal/transport/httpserver"
	"github.com/sk1fy/amocrm-pro-admin/internal/views"
)

func main() {
	if err := run(); err != nil {
		slog.Error("admin-api stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.LoadAPI()
	if err != nil {
		return err
	}
	logger := logging.New(cfg.ServiceName, cfg.Environment, cfg.LogLevel)
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	databaseContext, cancel := context.WithTimeout(ctx, cfg.DatabaseTimeout)
	pool, err := postgres.Open(databaseContext, cfg.DatabaseURL, cfg.ServiceName, cfg.DBMaxConns)
	cancel()
	if err != nil {
		return err
	}
	defer pool.Close()

	schemaContext, schemaCancel := context.WithTimeout(ctx, cfg.DatabaseTimeout)
	err = migrations.New(pool, cfg.MigrationsDir).EnsureCurrent(schemaContext)
	schemaCancel()
	if err != nil {
		return err
	}

	employeeStore := employees.NewStore(pool, cfg.DatabaseTimeout)
	sessionService := auth.NewService(pool, cfg.DatabaseTimeout, cfg.SessionAbsoluteTTL, cfg.SessionIdleTTL, cfg.CookieSecure)
	auditStore := audit.NewStore(pool, cfg.DatabaseTimeout)
	limiter := auth.NewLimiter(cfg.LoginRatePerMinute)

	if cfg.BackendsFile == "" {
		return fmt.Errorf("BACKENDS_FILE is required")
	}
	registry, err := catalog.Load(cfg.BackendsFile, catalog.Options{RejectFixtures: cfg.RejectFixtureBackends})
	if err != nil {
		return err
	}
	accountService := accounts.New(registry.Backends(), auditStore)
	operationService := operations.New(operations.NewStore(pool, cfg.DatabaseTimeout, auditStore), registry, employeeStore)
	reconcileCtx, stopReconcile := context.WithCancel(ctx)
	reconcileDone := make(chan struct{})
	go func() { defer close(reconcileDone); operationService.Reconcile(reconcileCtx) }()
	defer func() { stopReconcile(); <-reconcileDone }()

	cleanupContext, stopCleanup := context.WithCancel(ctx)
	cleanupDone := make(chan struct{})
	go func() {
		defer close(cleanupDone)
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-cleanupContext.Done():
				return
			case <-ticker.C:
				if err := sessionService.Cleanup(cleanupContext); err != nil {
					logger.Error("session cleanup failed", "error", err)
				}
			}
		}
	}()
	defer func() {
		stopCleanup()
		<-cleanupDone
	}()

	var managerSessions *auth.Service
	if cfg.ManagerPublicOrigin != "" {
		managerSessions = auth.NewManagerService(pool, cfg.DatabaseTimeout, cfg.SessionAbsoluteTTL, cfg.SessionIdleTTL, cfg.CookieSecure)
	}
	marketStore := managermarket.NewStore(pool, cfg.DatabaseTimeout)
	var managerPlatform *managerplatform.Service
	var partnerClient *managerplatform.Client
	if cfg.ManagerPlatform.URL != "" {
		client, err := managerplatform.NewClient(managerplatform.ClientConfig{
			URL: cfg.ManagerPlatform.URL, CAFile: cfg.ManagerPlatform.CAFile,
			CertFile: cfg.ManagerPlatform.CertFile, KeyFile: cfg.ManagerPlatform.KeyFile, Timeout: cfg.ManagerPlatform.Timeout,
		})
		if err != nil {
			return err
		}
		defer client.Close()
		partnerClient = client
		managerPlatform = managerplatform.NewService(pool, cfg.DatabaseTimeout, auditStore, managerSessions, client, logger)
		managerCtx, stopManager := context.WithCancel(ctx)
		managerDone := make(chan struct{})
		go func() { defer close(managerDone); managerPlatform.Reconcile(managerCtx) }()
		defer func() { stopManager(); <-managerDone }()
		marketDone := make(chan struct{})
		go func() {
			defer close(marketDone)
			marketStore.ReconcileDelivery(managerCtx, client.FetchAmoMarketSnapshot, logger)
		}()
		defer func() { stopManager(); <-marketDone }()
	}
	directory := partners.NewService(pool, cfg.DatabaseTimeout, cfg.SessionAbsoluteTTL, cfg.SessionIdleTTL, cfg.CookieSecure)
	directory.ConfigureLegal(cfg.DaDataToken)
	billing := partnerbilling.New(pool, cfg.DatabaseTimeout, partnerClient)
	if partnerClient != nil {
		syncCtx, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() { defer close(done); billing.Reconcile(syncCtx, logger, directory) }()
		observations := make(chan struct{})
		go func() { defer close(observations); billing.ObserveWidgets(syncCtx, logger) }()
		defer func() { stop(); <-done; <-observations }()
	}
	configured := os.Getenv("PARTNER_TELEGRAM_BOT") != ""
	collect := configured && os.Getenv("PARTNER_TELEGRAM_COLLECT") == "true"
	deliver := configured && os.Getenv("PARTNER_TELEGRAM_DELIVER") == "true"
	public := httpapi.New(httpapi.Dependencies{
		ExternalWidgets: cfg.ExternalWidgets,
		Notices:         partnernotify.Journal{Pool: pool, Collect: collect, Deliver: deliver},
		PartnerOrigin:   cfg.PartnerPublicOrigin,
		Partners:        directory,
		PartnerBilling:  billing,
		ManagerSessions: managerSessions,
		ManagerMarket:   marketStore,
		ManagerPlatform: managerPlatform,
		ManagerOrigin:   cfg.ManagerPublicOrigin,
		Operations:      operationService,
		Employees:       employeeStore,
		Sessions:        sessionService,
		Audit:           auditStore,
		Views:           views.NewStore(pool, cfg.DatabaseTimeout),
		Limiter:         limiter,
		PublicOrigin:    cfg.AdminPublicOrigin,
		GrafanaBaseURL:  cfg.GrafanaBaseURL,
		LokiBaseURL:     cfg.LokiBaseURL,
		TrustProxy:      cfg.TrustProxy,
		Logger:          logger,
		Timeout:         cfg.DatabaseTimeout,
		Registry:        registry,
		Accounts:        accountService,
	})
	management := httpapi.Management(pool, cfg.DatabaseTimeout, logger)
	bot, relay := os.Getenv("PARTNER_TELEGRAM_BOT"), os.Getenv("PARTNER_TELEGRAM_RELAY_SECRET")
	if bot != "" || relay != "" {
		mode, routes := os.Getenv("PARTNER_TELEGRAM_MODE"), os.Getenv("PARTNER_TELEGRAM_TEST_ROUTES")
		policy, configErr := partnernotify.Configuration(mode, bot, cfg.PartnerPublicOrigin, routes, os.Getenv("PARTNER_TELEGRAM_PARTNERS"), os.Getenv("PARTNER_TELEGRAM_TOPICS"))
		if configErr != nil {
			return configErr
		}
		if mode == "production" {
			configErr = directory.ConfigureRegistered(bot, policy.Partners)
		} else {
			configErr = directory.ConfigureTelegram(bot, routes)
		}
		if len(relay) < 32 || configErr != nil {
			return fmt.Errorf("invalid partner Telegram configuration")
		}
		if origin := os.Getenv("PARTNER_TELEGRAM_VERIFY_ORIGIN"); origin != "" {
			verify, err := httpapi.GroupVerifier(origin, relay)
			if err != nil {
				return err
			}
			directory.SetGroupVerifier(verify)
			watchCtx, stopWatch := context.WithCancel(ctx)
			stopped := make(chan struct{})
			go func() { defer close(stopped); directory.WatchGroups(watchCtx, logger) }()
			defer func() { stopWatch(); <-stopped }()
		}

		directory.SetDeliveryEnabled(deliver)
		if deliver && !collect {
			return fmt.Errorf("delivery requires active collection")
		}
		if collect {
			if partnerClient == nil {
				return fmt.Errorf("notice collection requires Platform")
			}
			worker := &partnernotify.Worker{Policy: policy, Pool: pool, Directory: directory, Reader: billing, Bot: bot, Now: time.Now}
			if deliver {
				send, err := partnernotify.BotRelay(os.Getenv("PARTNER_TELEGRAM_VERIFY_ORIGIN"), relay, bot)
				if err != nil {
					return err
				}
				dispatcher := partnernotify.Dispatch{Worker: worker, Send: send, Base: policy.Base}
				sendCtx, stopSend := context.WithCancel(ctx)
				sent := make(chan struct{})
				go func() { defer close(sent); dispatcher.Run(sendCtx, logger) }()
				defer func() { stopSend(); <-sent }()
			}
			collectCtx, stop := context.WithCancel(ctx)
			done := make(chan struct{})
			go func() { defer close(done); worker.Run(collectCtx, logger) }()
			defer func() { stop(); <-done }()
		}
		management = httpapi.WithTelegram(management, directory, billing, relay)
	}

	return httpserver.RunAll(ctx, logger, cfg.ShutdownTimeout,
		httpserver.New(cfg.HTTPAddress, public),
		httpserver.New(cfg.ManagementHTTPAddress, management),
	)
}
