package apicontract

import "net/http"

type Route struct {
	Method string
	Path   string
}

const ManagerPrefix = "/api/v1/managers"

var (
	PartnerSubscription     = Route{Method: http.MethodPost, Path: "/api/v1/partners/subscription"}
	PartnerLogin            = Route{Method: http.MethodPost, Path: "/api/v1/partners/login"}
	PartnerLogout           = Route{Method: http.MethodPost, Path: "/api/v1/partners/logout"}
	PartnerTelegram         = Route{Method: http.MethodGet, Path: "/api/v1/partners/telegram"}
	PartnerTelegramCommand  = Route{Method: http.MethodPost, Path: "/api/v1/partners/telegram"}
	PartnerNotifications    = Route{Method: http.MethodPost, Path: "/api/v1/partners/notifications"}
	PartnerActivity         = Route{Method: http.MethodPost, Path: "/api/v1/partners/activity"}
	PartnerMe               = Route{Method: http.MethodGet, Path: "/api/v1/partners/me"}
	PartnerScope            = Route{Method: http.MethodGet, Path: "/api/v1/partners/scope"}
	PartnerWallet           = Route{Method: http.MethodGet, Path: "/api/v1/partners/wallet"}
	PartnerTrial            = Route{Method: http.MethodPost, Path: "/api/v1/partners/trial"}
	PartnerProTrial         = Route{Method: http.MethodPost, Path: "/api/v1/partners/pro-trial"}
	PartnerAccounting       = Route{Method: http.MethodPost, Path: "/api/v1/partners/accounting"}
	PartnerPromo            = Route{Method: http.MethodPost, Path: "/api/v1/partners/promo"}
	PartnerRequest          = Route{Method: http.MethodPost, Path: "/api/v1/partners/request"}
	PartnerOrder            = Route{Method: http.MethodPost, Path: "/api/v1/partners/order"}
	PartnerCancel           = Route{Method: http.MethodPost, Path: "/api/v1/partners/cancel"}
	ManagerPartnerOverview  = Route{Method: http.MethodGet, Path: "/api/v1/managers/partners/overview"}
	ManagerPartnerPending   = Route{Method: http.MethodGet, Path: "/api/v1/managers/partners/pending"}
	ManagerPartnerReminder  = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/reminder"}
	ManagerPartnerLegal     = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/legal"}
	ManagerPartnerArchive   = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/archive"}
	ManagerPartnerDirectory = Route{Method: http.MethodGet, Path: "/api/v1/managers/partners"}
	ManagerPartnerCreate    = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners"}
	ManagerPartnerDetail    = Route{Method: http.MethodGet, Path: "/api/v1/managers/partners/{id}"}
	ManagerPartnerUpdate    = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}"}
	ManagerPartnerTrial     = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/trial"}
	ManagerPartnerWallet    = Route{Method: http.MethodGet, Path: "/api/v1/managers/partners/{id}/wallet"}
	ManagerPartnerBonus     = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/bonus"}
	ManagerPartnerReview    = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/review"}
	ManagerPartnerPayment   = Route{Method: http.MethodPost, Path: "/api/v1/managers/partners/{id}/payment"}

	ManagerStaff               = Route{Method: http.MethodGet, Path: ManagerPrefix + "/staff"}
	ManagerStaffCreate         = Route{Method: http.MethodPost, Path: ManagerPrefix + "/staff"}
	ManagerStaffGrants         = Route{Method: http.MethodGet, Path: ManagerPrefix + "/staff/grants"}
	ManagerStaffMember         = Route{Method: http.MethodGet, Path: ManagerPrefix + "/staff/{id}"}
	ManagerStaffUpdate         = Route{Method: http.MethodPatch, Path: ManagerPrefix + "/staff/{id}"}
	ManagerInvitationReissue   = Route{Method: http.MethodPost, Path: ManagerPrefix + "/staff/{id}/invitation/reissue"}
	ManagerStaffSessionsRevoke = Route{Method: http.MethodPost, Path: ManagerPrefix + "/staff/{id}/sessions/revoke"}
	ManagerInvitationAccept    = Route{Method: http.MethodPost, Path: ManagerPrefix + "/auth/invitations/accept"}
	ManagerSecurityAudit       = Route{Method: http.MethodGet, Path: ManagerPrefix + "/security/audit"}

	ManagerLogin                            = Route{Method: http.MethodPost, Path: ManagerPrefix + "/auth/login"}
	ManagerActivity                         = Route{Method: http.MethodPost, Path: ManagerPrefix + "/auth/activity"}
	ManagerLogout                           = Route{Method: http.MethodPost, Path: ManagerPrefix + "/auth/logout"}
	ManagerOperation                        = Route{Method: http.MethodGet, Path: ManagerPrefix + "/operations/{id}"}
	ManagerDealRetry                        = Route{Method: http.MethodPost, Path: ManagerPrefix + "/installations/{id}/crm-deal/retry"}
	ManagerListWidgetDirectoryInstallations = Route{Method: http.MethodGet, Path: ManagerPrefix + "/widget-directory/installations"}
	ManagerListWidgetDirectoryAccounts      = Route{Method: http.MethodGet, Path: ManagerPrefix + "/widget-directory/accounts"}
	ManagerSearchWidgetDirectoryAccounts    = Route{Method: http.MethodPost, Path: ManagerPrefix + "/widget-directory/accounts/search"}
	ManagerGetExternalInstallation          = Route{Method: http.MethodGet, Path: ManagerPrefix + "/external-installations/{id}"}
	ManagerGetExternalAccount               = Route{Method: http.MethodGet, Path: ManagerPrefix + "/external-accounts/{id}"}
	ManagerListAccountExternalInstallations = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/external-installations"}
	ManagerReviewExternalInstallation       = Route{Method: http.MethodPut, Path: ManagerPrefix + "/external-installations/{id}/review"}
	ManagerGetProductExternalMetrics        = Route{Method: http.MethodGet, Path: ManagerPrefix + "/products/{id}/external-metrics"}
	ManagerListExternalAccountUsers         = Route{Method: http.MethodGet, Path: ManagerPrefix + "/external-accounts/{id}/users"}
	ManagerListExternalAccountWidgets       = Route{Method: http.MethodGet, Path: ManagerPrefix + "/external-accounts/{id}/widgets"}
	ManagerListExternalAccountHistory       = Route{Method: http.MethodGet, Path: ManagerPrefix + "/external-accounts/{id}/history"}

	ManagerInstallations            = Route{Method: http.MethodGet, Path: ManagerPrefix + "/installations"}
	ManagerReview                   = Route{Method: http.MethodPut, Path: ManagerPrefix + "/installations/{id}/review"}
	ManagerFeed                     = Route{Method: http.MethodGet, Path: ManagerPrefix + "/feed"}
	ManagerAccountHistory           = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/history"}
	ManagerAccounts                 = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts"}
	ManagerAccountSearch            = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/search"}
	ManagerAccount                  = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}"}
	ManagerAccountProfile           = Route{Method: http.MethodPatch, Path: ManagerPrefix + "/accounts/{id}/profile"}
	ManagerAccountSubscription      = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/subscription"}
	ManagerAccountRefresh           = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/refresh"}
	ManagerAccountCallReport        = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/call-report"}
	ManagerAccountCallReportRefresh = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/call-report/refresh"}

	ManagerSavedPipelineReports         = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/pipeline-reports"}
	ManagerPipelineCatalog              = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/pipeline-catalog"}
	ManagerDeleteSavedPipelineReport    = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/pipeline-reports/delete"}
	ManagerAccountPipelineReport        = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/pipeline-report"}
	ManagerAccountPipelineReportRefresh = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/pipeline-report/refresh"}

	ManagerAccountLicenseHistory       = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/license-history"}
	ManagerMarketSettings              = Route{Method: http.MethodGet, Path: ManagerPrefix + "/amo-market/settings"}
	ManagerMarketSettingsSet           = Route{Method: http.MethodPut, Path: ManagerPrefix + "/amo-market/settings"}
	ManagerMarketCatalog               = Route{Method: http.MethodGet, Path: ManagerPrefix + "/amo-market/widgets"}
	ManagerMarketCategoryChange        = Route{Method: http.MethodPost, Path: ManagerPrefix + "/amo-market/categories"}
	ManagerMarketPreferencesSet        = Route{Method: http.MethodPut, Path: ManagerPrefix + "/amo-market/widgets/{code}/preferences"}
	ManagerMarketAccounts              = Route{Method: http.MethodGet, Path: ManagerPrefix + "/amo-market/widgets/{code}/accounts"}
	ManagerMarketAccountWidgets        = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/amo-market-widgets"}
	ManagerAccountWidgets              = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/widgets"}
	ManagerAccountCRMUsers             = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/crm-users"}
	ManagerAccountRenewal              = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/renewals"}
	ManagerAccountPortrait             = Route{Method: http.MethodGet, Path: ManagerPrefix + "/accounts/{id}/portrait"}
	ManagerAccountPortraitUpdate       = Route{Method: http.MethodPatch, Path: ManagerPrefix + "/accounts/{id}/portrait"}
	ManagerPortraitAuditDate           = Route{Method: http.MethodPost, Path: ManagerPrefix + "/accounts/{id}/portrait/audit-dates"}
	ManagerPortraitTemplate            = Route{Method: http.MethodGet, Path: ManagerPrefix + "/portrait-template"}
	ManagerPortraitTemplateUpdate      = Route{Method: http.MethodPut, Path: ManagerPrefix + "/portrait-template"}
	ManagerPortraitNiches              = Route{Method: http.MethodGet, Path: ManagerPrefix + "/portrait-niches"}
	ManagerPortraitNicheCreate         = Route{Method: http.MethodPost, Path: ManagerPrefix + "/portrait-niches"}
	ManagerPortraitNicheUpdate         = Route{Method: http.MethodPatch, Path: ManagerPrefix + "/portrait-niches/{id}"}
	ManagerPortraitNicheDelete         = Route{Method: http.MethodDelete, Path: ManagerPrefix + "/portrait-niches/{id}"}
	ManagerPortraitNicheMerge          = Route{Method: http.MethodPost, Path: ManagerPrefix + "/portrait-niches/{id}/merge"}
	ManagerCompanyWorkflowMetadata     = Route{Method: http.MethodGet, Path: ManagerPrefix + "/company-workflow-metadata"}
	ManagerInstallationDealSettings    = Route{Method: http.MethodGet, Path: ManagerPrefix + "/installation-deal-settings"}
	ManagerInstallationDealSettingsSet = Route{Method: http.MethodPut, Path: ManagerPrefix + "/installation-deal-settings"}
	ManagerProductCompanyWorkflow      = Route{Method: http.MethodGet, Path: ManagerPrefix + "/products/{id}/company-workflow"}
	ManagerProductCompanyWorkflowSet   = Route{Method: http.MethodPut, Path: ManagerPrefix + "/products/{id}/company-workflow"}

	ManagerProducts          = Route{Method: http.MethodGet, Path: ManagerPrefix + "/products"}
	ManagerProductCreate     = Route{Method: http.MethodPost, Path: ManagerPrefix + "/products"}
	ManagerProduct           = Route{Method: http.MethodGet, Path: ManagerPrefix + "/products/{id}"}
	ManagerProductUpdate     = Route{Method: http.MethodPatch, Path: ManagerPrefix + "/products/{id}"}
	ManagerProductMetrics    = Route{Method: http.MethodGet, Path: ManagerPrefix + "/products/{id}/metrics"}
	ManagerMe                = Route{Method: http.MethodGet, Path: ManagerPrefix + "/me"}
	ConnectionCommand        = Route{Method: "POST", Path: "/api/v1/connections/{backend}/{connection_id}/commands/{command}"}
	IntegrationCreateCommand = Route{Method: "POST", Path: "/api/v1/integrations/{backend}/commands/create"}
	IntegrationCommand       = Route{Method: "POST", Path: "/api/v1/integrations/{backend}/{integration_id}/commands/{command}"}
	JobRetry                 = Route{Method: "POST", Path: "/api/v1/operations/jobs/{backend}/{job_id}/retry"}
	DeliveryRetry            = Route{Method: "POST", Path: "/api/v1/connections/{backend}/{connection_id}/deliveries/{delivery_id}/retry"}
	AdminOperations          = Route{Method: "GET", Path: "/api/v1/operations/admin"}
	AdminOperation           = Route{Method: "GET", Path: "/api/v1/operations/admin/{id}"}
	AuthLogin                = Route{Method: http.MethodPost, Path: "/api/v1/auth/login"}
	AuthLogout               = Route{Method: http.MethodPost, Path: "/api/v1/auth/logout"}
	Me                       = Route{Method: http.MethodGet, Path: "/api/v1/me"}
	MeSessions               = Route{Method: http.MethodGet, Path: "/api/v1/me/sessions"}
	MeSessionRevoke          = Route{Method: http.MethodDelete, Path: "/api/v1/me/sessions/{id}"}
	SystemEmployees          = Route{Method: http.MethodGet, Path: "/api/v1/system/employees"}
	SystemEmployeesCreate    = Route{Method: http.MethodPost, Path: "/api/v1/system/employees"}
	SystemEmployee           = Route{Method: http.MethodPatch, Path: "/api/v1/system/employees/{id}"}
	SystemEmployeeRevoke     = Route{Method: http.MethodPost, Path: "/api/v1/system/employees/{id}/sessions/revoke"}
	SystemAudit              = Route{Method: http.MethodGet, Path: "/api/v1/system/audit"}
	Accounts                 = Route{Method: http.MethodGet, Path: "/api/v1/accounts"}
	Account                  = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}"}
	AccountSubscription      = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}/subscription"}
	AccountCRMUsers          = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}/crm-users"}
	AccountJobs              = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}/jobs"}
	AccountHistory           = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}/history"}
	Connection               = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}"}
	ConnectionJobs           = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/jobs"}
	ConnectionAudit          = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/audit"}
	Catalog                  = Route{Method: http.MethodGet, Path: "/api/v1/catalog"}
	ExternalWidgets          = Route{Method: http.MethodGet, Path: "/api/v1/external-widgets"}
	AccountExternalWidgets   = Route{Method: http.MethodGet, Path: "/api/v1/accounts/{account_id}/external-widgets"}
	Integrations             = Route{Method: http.MethodGet, Path: "/api/v1/integrations"}
	Integration              = Route{Method: http.MethodGet, Path: "/api/v1/integrations/{backend}/{integration_id}"}
	OperationsJobs           = Route{Method: http.MethodGet, Path: "/api/v1/operations/jobs"}
	OperationsJob            = Route{Method: http.MethodGet, Path: "/api/v1/operations/jobs/{backend}/{job_id}"}
	NoticeJournal            = Route{Method: http.MethodGet, Path: "/api/v1/system/partner-notices"}
	SystemBackends           = Route{Method: http.MethodGet, Path: "/api/v1/system/backends"}
	ActivitySettings         = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/activity/settings"}
	ActivityStatus           = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/activity/status"}
	ActivityPanels           = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/activity/panels"}
	ActivityPanel            = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/activity/panels/{panel_id}"}
	ActivityEmployees        = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/activity/employees"}
	LeadStatusRules          = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/lead-status/rules"}
	LeadStatusRuns           = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/lead-status/runs"}
	Stats                    = Route{Method: http.MethodGet, Path: "/api/v1/stats"}
	StatsAccounts            = Route{Method: http.MethodGet, Path: "/api/v1/stats/accounts"}
	Views                    = Route{Method: http.MethodGet, Path: "/api/v1/views"}
	ViewsCreate              = Route{Method: http.MethodPost, Path: "/api/v1/views"}
	ViewPatch                = Route{Method: http.MethodPatch, Path: "/api/v1/views/{id}"}
	ViewDelete               = Route{Method: http.MethodDelete, Path: "/api/v1/views/{id}"}

	Distribution      = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/distribution"}
	DistributionTrace = Route{Method: http.MethodGet, Path: "/api/v1/connections/{backend}/{connection_id}/distribution/trace"}
	Routes            = []Route{
		PartnerSubscription, PartnerLogin, PartnerLogout, PartnerTelegram, PartnerTelegramCommand, PartnerNotifications, PartnerActivity, PartnerMe, PartnerScope, PartnerWallet, PartnerTrial, PartnerProTrial, PartnerAccounting, PartnerPromo, PartnerRequest, PartnerOrder, PartnerCancel, ManagerPartnerOverview, ManagerPartnerPending, ManagerPartnerReminder, ManagerPartnerLegal, ManagerPartnerArchive, ManagerPartnerDirectory, ManagerPartnerCreate, ManagerPartnerDetail, ManagerPartnerUpdate, ManagerPartnerTrial, ManagerPartnerWallet, ManagerPartnerBonus, ManagerPartnerReview, ManagerPartnerPayment,
		ManagerStaff, ManagerStaffCreate, ManagerStaffGrants, ManagerStaffMember, ManagerStaffUpdate, ManagerInvitationReissue, ManagerStaffSessionsRevoke, ManagerInvitationAccept, ManagerSecurityAudit,
		ManagerListWidgetDirectoryInstallations,
		ManagerListWidgetDirectoryAccounts,
		ManagerSearchWidgetDirectoryAccounts,
		ManagerGetExternalInstallation,
		ManagerGetExternalAccount,
		ManagerListAccountExternalInstallations,
		ManagerReviewExternalInstallation,
		ManagerGetProductExternalMetrics,
		ManagerListExternalAccountUsers,
		ManagerListExternalAccountWidgets,
		ManagerListExternalAccountHistory,
		ManagerLogin, ManagerActivity, ManagerLogout, ManagerMe, ManagerOperation, ManagerInstallations, ManagerReview, ManagerDealRetry,
		ManagerFeed, ManagerAccountHistory,
		ManagerAccounts,
		ManagerAccountSearch,
		ManagerAccount,
		ManagerAccountProfile,
		ManagerAccountSubscription,
		ManagerAccountRefresh,
		ManagerAccountCallReport, ManagerAccountCallReportRefresh, ManagerAccountPipelineReport, ManagerAccountPipelineReportRefresh,
		ManagerSavedPipelineReports, ManagerPipelineCatalog, ManagerDeleteSavedPipelineReport,
		ManagerAccountLicenseHistory,
		ManagerAccountWidgets,
		ManagerMarketCatalog, ManagerMarketCategoryChange, ManagerMarketPreferencesSet, ManagerMarketAccounts, ManagerMarketAccountWidgets, ManagerMarketSettings, ManagerMarketSettingsSet,
		ManagerAccountCRMUsers,
		ManagerAccountRenewal,
		ManagerAccountPortrait,
		ManagerAccountPortraitUpdate,
		ManagerPortraitAuditDate,
		ManagerPortraitTemplate,
		ManagerPortraitTemplateUpdate,
		ManagerPortraitNiches,
		ManagerPortraitNicheCreate,
		ManagerPortraitNicheUpdate,
		ManagerPortraitNicheDelete,
		ManagerPortraitNicheMerge,
		ManagerCompanyWorkflowMetadata, ManagerProductCompanyWorkflow, ManagerProductCompanyWorkflowSet, ManagerInstallationDealSettings, ManagerInstallationDealSettingsSet,
		ManagerProducts, ManagerProductCreate, ManagerProduct, ManagerProductUpdate, ManagerProductMetrics,
		Distribution, DistributionTrace,
		ConnectionCommand, IntegrationCreateCommand, IntegrationCommand, JobRetry, DeliveryRetry, AdminOperations, AdminOperation,
		AuthLogin,
		AuthLogout,
		Me,
		MeSessions,
		MeSessionRevoke,
		SystemEmployees,
		SystemEmployeesCreate,
		SystemEmployee,
		SystemEmployeeRevoke,
		SystemAudit,
		Accounts,
		Account,
		AccountHistory,
		AccountJobs,
		AccountSubscription,
		AccountCRMUsers, AccountExternalWidgets, ExternalWidgets,
		Connection,
		ConnectionJobs,
		ConnectionAudit,
		Catalog,
		Integrations,
		Integration,
		OperationsJobs,
		OperationsJob,
		NoticeJournal,
		SystemBackends,
		ActivitySettings,
		ActivityStatus,
		ActivityPanels,
		ActivityPanel,
		ActivityEmployees,
		LeadStatusRules,
		LeadStatusRuns,
		Stats,
		StatsAccounts,
		Views,
		ViewsCreate,
		ViewPatch,
		ViewDelete,
	}
)
