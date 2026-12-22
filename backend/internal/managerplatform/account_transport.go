package managerplatform

import (
	"bytes"
	"context"
	openapi_types "github.com/oapi-codegen/runtime/types"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"github.com/google/uuid"

	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func (c *Client) callAccount(ctx context.Context, action accountAction, actor string, target uuid.UUID,
	query url.Values, body []byte, item intent,
) (*http.Response, error) {
	const media = "application/json"
	etag := strconv.Quote(strconv.FormatInt(item.Version, 10))
	editQuery := func(_ context.Context, request *http.Request) error {
		request.URL.RawQuery = query.Encode()
		return nil
	}
	switch action {
	case "listWidgetDirectoryInstallations":
		return c.wire.ListWidgetDirectoryInstallations(ctx, &wire.ListWidgetDirectoryInstallationsParams{XPlatformActor: actor, XPlatformWidgetLifecycle: new("1")}, editQuery)
	case "listWidgetDirectoryAccounts":
		return c.wire.ListWidgetDirectoryAccounts(ctx, &wire.ListWidgetDirectoryAccountsParams{XPlatformActor: actor}, editQuery)
	case "searchWidgetDirectoryAccounts":
		return c.wire.SearchWidgetDirectoryAccountsWithBody(ctx, &wire.SearchWidgetDirectoryAccountsParams{XPlatformActor: actor}, media, bytes.NewReader(body), editQuery)
	case "getExternalInstallation":
		return c.wire.GetExternalInstallation(ctx, target, &wire.GetExternalInstallationParams{XPlatformActor: actor}, editQuery)
	case "getExternalAccount":
		return c.wire.GetExternalAccount(ctx, target, &wire.GetExternalAccountParams{XPlatformActor: actor}, editQuery)
	case "listAccountExternalInstallations":
		return c.wire.ListAccountExternalInstallations(ctx, target, &wire.ListAccountExternalInstallationsParams{XPlatformActor: actor}, editQuery)
	case "reviewExternalInstallation":
		return c.wire.ReviewExternalInstallationWithBody(ctx, target, &wire.ReviewExternalInstallationParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "getProductExternalMetrics":
		return c.wire.GetProductExternalMetrics(ctx, target, &wire.GetProductExternalMetricsParams{XPlatformActor: actor}, editQuery)
	case "listExternalAccountUsers":
		return c.wire.ListExternalAccountUsers(ctx, target, &wire.ListExternalAccountUsersParams{XPlatformActor: actor}, editQuery)
	case "listExternalAccountWidgets":
		return c.wire.ListExternalAccountWidgets(ctx, target, &wire.ListExternalAccountWidgetsParams{XPlatformActor: actor}, editQuery)
	case "listExternalAccountHistory":
		return c.wire.ListExternalAccountHistory(ctx, target, &wire.ListExternalAccountHistoryParams{XPlatformActor: actor}, editQuery)
	case "listFeed":
		return c.wire.ListFeed(ctx, &wire.ListFeedParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor}, editQuery)
	case "listAccountHistory":
		return c.wire.ListAccountHistory(ctx, target, &wire.ListAccountHistoryParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor}, editQuery)
	case "getCompanyWorkflowMetadata":
		return c.wire.GetCompanyWorkflowMetadata(ctx, &wire.GetCompanyWorkflowMetadataParams{XPlatformActor: actor}, editQuery)
	case "getAmoMarketSettings":
		return c.wire.GetAmoMarketSettings(ctx, &wire.GetAmoMarketSettingsParams{XPlatformActor: actor}, editQuery)
	case "setAmoMarketSettings":
		return c.wire.SetAmoMarketSettingsWithBody(ctx, &wire.SetAmoMarketSettingsParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "getInstallationDealSettings":
		return c.wire.GetInstallationDealSettings(ctx, &wire.GetInstallationDealSettingsParams{XPlatformActor: actor}, editQuery)
	case "setInstallationDealSettings":
		return c.wire.SetInstallationDealSettingsWithBody(ctx, &wire.SetInstallationDealSettingsParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "getProductCompanyWorkflow":
		return c.wire.GetProductCompanyWorkflow(ctx, target, &wire.GetProductCompanyWorkflowParams{XPlatformActor: actor}, editQuery)
	case "setProductCompanyWorkflow":
		return c.wire.SetProductCompanyWorkflowWithBody(ctx, target, &wire.SetProductCompanyWorkflowParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)

	case "listProducts":
		return c.wire.ListProducts(ctx, &wire.ListProductsParams{XPlatformActor: actor}, editQuery)
	case "getProduct":
		return c.wire.GetProduct(ctx, target, &wire.GetProductParams{XPlatformActor: actor}, editQuery)
	case "getProductMetrics":
		return c.wire.GetProductMetrics(ctx, target, &wire.GetProductMetricsParams{XPlatformActor: actor}, editQuery)
	case "createProduct":
		return c.wire.CreateProductWithBody(ctx, &wire.CreateProductParams{XPlatformActor: actor, IdempotencyKey: item.Key}, media, bytes.NewReader(body), editQuery)
	case "updateProduct":
		return c.wire.UpdateProductWithBody(ctx, target, &wire.UpdateProductParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)

	case "listAccounts":
		return c.wire.ListAccounts(ctx, &wire.ListAccountsParams{XPlatformActor: actor}, editQuery)
	case "searchAccounts":
		return c.wire.SearchAccountsWithBody(ctx, &wire.SearchAccountsParams{XPlatformActor: actor}, media, bytes.NewReader(body), editQuery)
	case "getAccount":
		return c.wire.GetAccount(ctx, target, &wire.GetAccountParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor}, editQuery)
	case "updateAccountProfile":
		return c.wire.UpdateAccountProfileWithBody(ctx, target, &wire.UpdateAccountProfileParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "changeAccountSubscription":
		return c.wire.ChangeAccountSubscriptionWithBody(ctx, target, &wire.ChangeAccountSubscriptionParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "requestAccountRefresh":
		return c.wire.RequestAccountRefreshWithBody(ctx, target, &wire.RequestAccountRefreshParams{XPlatformActor: actor, IdempotencyKey: item.Key}, media, bytes.NewReader(body), editQuery)
	case "listSavedPipelineReports":
		return c.wire.ListSavedPipelineReports(ctx, target, &wire.ListSavedPipelineReportsParams{XPlatformActor: actor}, editQuery)
	case "getPipelineCatalog":
		return c.wire.GetPipelineCatalog(ctx, target, &wire.GetPipelineCatalogParams{XPlatformActor: actor})
	case "deleteSavedPipelineReport":
		return c.wire.DeleteSavedPipelineReportWithBody(ctx, target, &wire.DeleteSavedPipelineReportParams{XPlatformActor: actor, IdempotencyKey: item.Key}, media, bytes.NewReader(body))
	case "getAccountPipelineReport":
		from, fromErr := time.Parse(time.DateOnly, query.Get("from"))
		to, toErr := time.Parse(time.DateOnly, query.Get("to"))
		if fromErr != nil || toErr != nil {
			return nil, ErrInvalid
		}
		return c.wire.GetAccountPipelineReport(ctx, target, &wire.GetAccountPipelineReportParams{
			XPlatformActor: actor, From: openapi_types.Date{Time: from}, To: openapi_types.Date{Time: to}})
	case "requestAccountPipelineReport":
		return c.wire.RequestAccountPipelineReportWithBody(ctx, target, &wire.RequestAccountPipelineReportParams{XPlatformActor: actor, IdempotencyKey: item.Key}, media, bytes.NewReader(body), editQuery)
	case "getAccountCallReport":
		return c.wire.GetAccountCallReport(ctx, target, &wire.GetAccountCallReportParams{XPlatformActor: actor}, editQuery)
	case "requestAccountCallReport":
		return c.wire.RequestAccountCallReport(ctx, target, &wire.RequestAccountCallReportParams{XPlatformActor: actor, IdempotencyKey: item.Key}, editQuery)
	case "getAccountLicenseHistory":
		return c.wire.GetAccountLicenseHistory(ctx, target, &wire.GetAccountLicenseHistoryParams{XPlatformActor: actor}, editQuery)
	case "listAccountWidgets":
		return c.wire.ListAccountWidgets(ctx, target, &wire.ListAccountWidgetsParams{XPlatformWidgetLifecycle: new("1"), XPlatformActor: actor}, editQuery)
	case "getAccountCRMUsers":
		return c.wire.GetAccountCRMUsers(ctx, target, &wire.GetAccountCRMUsersParams{XPlatformActor: actor}, editQuery)
	case "createAccountRenewal":
		return c.wire.CreateAccountRenewalWithBody(ctx, target, &wire.CreateAccountRenewalParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "getAccountPortrait":
		return c.wire.GetAccountPortrait(ctx, target, &wire.GetAccountPortraitParams{XPlatformActor: actor}, editQuery)
	case "updateAccountPortrait":
		return c.wire.UpdateAccountPortraitWithBody(ctx, target, &wire.UpdateAccountPortraitParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "createPortraitAuditDate":
		return c.wire.CreatePortraitAuditDateWithBody(ctx, target, &wire.CreatePortraitAuditDateParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "getPortraitTemplate":
		return c.wire.GetPortraitTemplate(ctx, &wire.GetPortraitTemplateParams{XPlatformActor: actor}, editQuery)
	case "setPortraitTemplate":
		return c.wire.SetPortraitTemplateWithBody(ctx, &wire.SetPortraitTemplateParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "listPortraitNiches":
		return c.wire.ListPortraitNiches(ctx, &wire.ListPortraitNichesParams{XPlatformActor: actor}, editQuery)
	case "createPortraitNiche":
		return c.wire.CreatePortraitNicheWithBody(ctx, &wire.CreatePortraitNicheParams{XPlatformActor: actor, IdempotencyKey: item.Key}, media, bytes.NewReader(body), editQuery)
	case "updatePortraitNiche":
		return c.wire.UpdatePortraitNicheWithBody(ctx, target, &wire.UpdatePortraitNicheParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	case "deletePortraitNiche":
		return c.wire.DeletePortraitNiche(ctx, target, &wire.DeletePortraitNicheParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, editQuery)
	case "mergePortraitNiche":
		return c.wire.MergePortraitNicheWithBody(ctx, target, &wire.MergePortraitNicheParams{XPlatformActor: actor, IdempotencyKey: item.Key, IfMatch: etag}, media, bytes.NewReader(body), editQuery)
	default:
		return nil, ErrInvalid
	}
}
