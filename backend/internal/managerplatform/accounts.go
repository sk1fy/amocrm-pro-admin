package managerplatform

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/getkin/kin-openapi/openapi3"
	"github.com/google/uuid"

	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/employees"
	"github.com/sk1fy/amocrm-pro-admin/internal/platform/jsonbody"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

type AccountResponse struct {
	Status int
	ETag   string
	Data   any
}

type accountAction string

type AccountEndpoint struct {
	Route     apicontract.Route
	action    accountAction
	kind      commandKind
	readGrant auth.ManagerGrant
	status    int
	model     func() any
}

func (e AccountEndpoint) BodyLimit() int64 {
	if e.kind == kindExternalReview {
		return 1024
	}
	if e.kind == kindCreateProduct || e.kind == kindUpdateProduct {
		return 512 << 10
	}
	return 32 << 10
}

func (e AccountEndpoint) Mutates() bool         { return e.kind != "" }
func (e AccountEndpoint) ExpectedVersion() bool { return e.kind.policy().version }
func (e AccountEndpoint) Grant() auth.ManagerGrant {
	if e.Mutates() {
		return e.kind.policy().grant
	}
	return e.readGrant
}

func newManagerModel[T any]() any { return new(T) }

func AccountEndpoints() []AccountEndpoint {
	return []AccountEndpoint{
		{apicontract.ManagerFeed, "listFeed", "", auth.GrantFeedRead, http.StatusOK, newManagerModel[wire.EventList]},
		{apicontract.ManagerAccountHistory, "listAccountHistory", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.EventList]},
		{apicontract.ManagerCompanyWorkflowMetadata, "getCompanyWorkflowMetadata", "", auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.CompanyWorkflowMetadata]},
		{apicontract.ManagerMarketSettings, "getAmoMarketSettings", "", auth.GrantConfigurationManage, http.StatusOK, newManagerModel[wire.AmoMarketSettings]},
		{apicontract.ManagerMarketSettingsSet, "setAmoMarketSettings", kindAmoMarketSettings, auth.GrantConfigurationManage, http.StatusOK, newManagerModel[wire.AmoMarketSettings]},
		{apicontract.ManagerInstallationDealSettings, "getInstallationDealSettings", "", auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.InstallationDealSettings]},
		{apicontract.ManagerInstallationDealSettingsSet, "setInstallationDealSettings", kindInstallationDealSettings, auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.InstallationDealSettings]},
		{apicontract.ManagerProductCompanyWorkflow, "getProductCompanyWorkflow", "", auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.ProductCompanyWorkflow]},
		{apicontract.ManagerProductCompanyWorkflowSet, "setProductCompanyWorkflow", kindCompanyWorkflow, auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.ProductCompanyWorkflow]},
		{apicontract.ManagerProducts, "listProducts", "", auth.GrantCatalogRead, http.StatusOK, newManagerModel[wire.ProductList]},
		{apicontract.ManagerProduct, "getProduct", "", auth.GrantCatalogRead, http.StatusOK, newManagerModel[wire.Product]},
		{apicontract.ManagerProductMetrics, "getProductMetrics", "", auth.GrantStatsRead, http.StatusOK, newManagerModel[wire.ProductMetrics]},
		{apicontract.ManagerProductCreate, "createProduct", kindCreateProduct, auth.GrantCatalogManage, http.StatusCreated, newManagerModel[wire.Product]},
		{apicontract.ManagerProductUpdate, "updateProduct", kindUpdateProduct, auth.GrantCatalogManage, http.StatusOK, newManagerModel[wire.Product]},
		{apicontract.ManagerAccounts, "listAccounts", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountList]},
		{apicontract.ManagerAccountSearch, "searchAccounts", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountList]},
		{apicontract.ManagerAccount, "getAccount", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountDetail]},
		{apicontract.ManagerAccountProfile, "updateAccountProfile", kindProfile, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountDetail]},
		{apicontract.ManagerAccountSubscription, "changeAccountSubscription", kindSubscription, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountDetail]},
		{apicontract.ManagerAccountRefresh, "requestAccountRefresh", kindRefresh, auth.GrantClientsRead, http.StatusAccepted, newManagerModel[wire.Operation]},
		{apicontract.ManagerSavedPipelineReports, "listSavedPipelineReports", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.SavedPipelineReports]},
		{apicontract.ManagerPipelineCatalog, "getPipelineCatalog", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.PipelineCatalog]},
		{apicontract.ManagerDeleteSavedPipelineReport, "deleteSavedPipelineReport", kindDeletePipelineReport, auth.GrantClientsRead, http.StatusNoContent, nil},
		{apicontract.ManagerAccountPipelineReport, "getAccountPipelineReport", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountPipelineReport]},
		{apicontract.ManagerAccountPipelineReportRefresh, "requestAccountPipelineReport", kindRefresh, auth.GrantClientsRead, http.StatusAccepted, newManagerModel[wire.Operation]},
		{apicontract.ManagerAccountCallReport, "getAccountCallReport", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.AccountCallReport]},
		{apicontract.ManagerAccountCallReportRefresh, "requestAccountCallReport", kindRefresh, auth.GrantClientsRead, http.StatusAccepted, newManagerModel[wire.Operation]},
		{apicontract.ManagerAccountLicenseHistory, "getAccountLicenseHistory", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.LicenseEvidenceList]},
		{apicontract.ManagerAccountWidgets, "listAccountWidgets", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.InstallationList]},
		{apicontract.ManagerAccountCRMUsers, "getAccountCRMUsers", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ObservationCRMUsers]},
		{apicontract.ManagerAccountRenewal, "createAccountRenewal", kindRenewal, auth.GrantClientsRead, http.StatusCreated, newManagerModel[wire.Renewal]},
		{apicontract.ManagerAccountPortrait, "getAccountPortrait", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.Portrait]},
		{apicontract.ManagerAccountPortraitUpdate, "updateAccountPortrait", kindPortrait, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.Portrait]},
		{apicontract.ManagerPortraitAuditDate, "createPortraitAuditDate", kindAuditDate, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.Portrait]},
		{apicontract.ManagerPortraitTemplate, "getPortraitTemplate", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.PortraitTemplate]},
		{apicontract.ManagerPortraitTemplateUpdate, "setPortraitTemplate", kindTemplate, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.PortraitTemplate]},
		{apicontract.ManagerPortraitNiches, "listPortraitNiches", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.NicheList]},
		{apicontract.ManagerPortraitNicheCreate, "createPortraitNiche", kindCreateNiche, auth.GrantClientsRead, http.StatusCreated, newManagerModel[wire.Niche]},
		{apicontract.ManagerPortraitNicheUpdate, "updatePortraitNiche", kindUpdateNiche, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.Niche]},
		{apicontract.ManagerPortraitNicheDelete, "deletePortraitNiche", kindDeleteNiche, auth.GrantClientsRead, http.StatusNoContent, nil},
		{apicontract.ManagerPortraitNicheMerge, "mergePortraitNiche", kindMergeNiche, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.Niche]},
	}
}

func (c *Client) accountContract(endpoint AccountEndpoint) *openapi3.Operation {
	path := "/internal/platform/v1/managers" + strings.TrimPrefix(endpoint.Route.Path, apicontract.ManagerPrefix)
	item := c.contract.Paths.Find(path)
	if item == nil {
		return nil
	}
	return item.GetOperation(endpoint.Route.Method)
}

func accountQuery(operation *openapi3.Operation, raw string) (url.Values, error) {
	if len(raw) > 4096 {
		return nil, ErrInvalid
	}
	values, err := url.ParseQuery(raw)
	if err != nil {
		return nil, ErrInvalid
	}
	for key, entries := range values {
		param := operation.Parameters.GetByInAndName("query", key)
		if param == nil || param.Schema == nil || len(entries) == 0 || len(entries) > 30 {
			return nil, ErrInvalid
		}
		schema := param.Schema.Value
		if schema.Type.Is("array") {
			items := make([]any, 0, len(entries))
			for _, value := range entries {
				if !validQueryText(value, false) {
					return nil, ErrInvalid
				}
				items = append(items, value)
			}
			if schema.VisitJSON(items, openapi3.EnableFormatValidation()) != nil {
				return nil, ErrInvalid
			}
			continue
		}
		if len(entries) != 1 || !validQueryText(entries[0], key == "q") {
			return nil, ErrInvalid
		}
		value := entries[0]
		var decoded any = value
		switch {
		case schema.Format == "uuid":
			id, err := uuid.Parse(value)
			if err != nil || id == uuid.Nil || !strings.EqualFold(id.String(), value) {
				return nil, ErrInvalid
			}
		case schema.Type.Is("integer"):
			number, err := strconv.Atoi(value)
			if err != nil || number < 0 || number > MaxVersion || strconv.Itoa(number) != value {
				return nil, ErrInvalid
			}
			decoded = float64(number)
		case schema.Type.Is("boolean"):
			if value != "true" && value != "false" {
				return nil, ErrInvalid
			}
			decoded = value == "true"
		}
		if schema.VisitJSON(decoded, openapi3.EnableFormatValidation()) != nil {
			return nil, ErrInvalid
		}
	}
	for _, ref := range operation.Parameters {
		if param := ref.Value; param != nil && param.In == "query" && param.Required && len(values[param.Name]) == 0 {
			return nil, ErrInvalid
		}
	}
	return values, nil
}

func validQueryText(value string, empty bool) bool {
	return (empty || value != "") && len(value) <= 1024 && utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

func accountBody(operation *openapi3.Operation, raw []byte) ([]byte, error) {
	if operation.RequestBody == nil {
		if len(bytes.TrimSpace(raw)) != 0 {
			return nil, ErrInvalid
		}
		return nil, nil
	}
	if !validManagerJSON(raw) {
		return nil, ErrInvalid
	}
	normalized, err := jsonbody.CanonicalObject(raw)
	if err != nil {
		return nil, ErrInvalid
	}
	var value any
	if json.Unmarshal(normalized, &value) != nil {
		return nil, ErrInvalid
	}
	content := operation.RequestBody.Value.Content.Get("application/json")
	if content == nil || content.Schema == nil || content.Schema.Value.VisitJSON(value, openapi3.EnableFormatValidation()) != nil {
		return nil, ErrInvalid
	}
	return normalized, nil
}

func validManagerJSON(raw []byte) bool {
	if !utf8.Valid(raw) {
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	if !readUniqueJSONValue(decoder, 0) {
		return false
	}
	_, err := decoder.Token()
	return errors.Is(err, io.EOF)
}

func readUniqueJSONValue(decoder *json.Decoder, depth int) bool {
	if depth > 16 {
		return false
	}
	token, err := decoder.Token()
	if err != nil {
		return false
	}
	switch token {
	case json.Delim('{'):
		seen := make(map[string]bool)
		for decoder.More() {
			key, err := decoder.Token()
			name, ok := key.(string)
			if err != nil || !ok || strings.ContainsRune(name, 0) || seen[name] || !readUniqueJSONValue(decoder, depth+1) {
				return false
			}
			seen[name] = true
		}
		_, err = decoder.Token()
	case json.Delim('['):
		for decoder.More() {
			if !readUniqueJSONValue(decoder, depth+1) {
				return false
			}
		}
		_, err = decoder.Token()
	default:
		if value, ok := token.(string); ok {
			return !strings.ContainsRune(value, 0)
		}
	}
	return err == nil
}

func (s *Service) ReadAccount(ctx context.Context, endpoint AccountEndpoint, target uuid.UUID, rawQuery string, raw []byte) (AccountResponse, error) {
	if endpoint.Mutates() {
		return AccountResponse{}, ErrInvalid
	}
	ctx, cancel := context.WithTimeout(ctx, maxTimeout)
	defer cancel()
	identity, ok := auth.PrincipalFromContext(ctx)
	if !ok || identity.Audience != auth.Managers {
		return AccountResponse{}, auth.ErrUnauthenticated
	}
	actor, err := s.snapshot(ctx, identity.SessionID, identity.EmployeeID, endpoint.Grant())
	if err != nil {
		return AccountResponse{}, err
	}
	operation := s.client.accountContract(endpoint)
	if operation == nil {
		return AccountResponse{}, ErrUnavailable
	}
	query, err := accountQuery(operation, rawQuery)
	if err != nil {
		return AccountResponse{}, err
	}
	if endpoint.action == "getProductExternalMetrics" && !hasGrant(actor, auth.GrantCatalogRead) {
		return AccountResponse{}, ErrForbidden
	}
	if endpoint.action == "listProducts" && query.Get("overview") == "true" &&
		(!hasGrant(actor, auth.GrantStatsRead) || !hasGrant(actor, auth.GrantClientsRead)) {
		return AccountResponse{}, ErrForbidden
	}
	body, err := accountBody(operation, raw)
	if err != nil {
		return AccountResponse{}, err
	}
	response, err := s.client.clientAccountRequest(ctx, actor, operation, endpoint, target, query, body, intent{})
	if page, ok := response.Data.(*wire.EventList); ok {
		resolveRenewalActors(ctx, page, employees.NewStore(s.pool, s.timeout).DisplayNames)
	}
	current, accessErr := s.snapshot(context.WithoutCancel(ctx), actor.SessionID, actor.EmployeeID, endpoint.Grant())
	if accessErr != nil {
		return AccountResponse{}, accessErr
	}
	if current.Account.ManagerGrantsVersion != actor.Account.ManagerGrantsVersion {
		if query.Has("cursor") {
			return AccountResponse{}, &PeerError{Status: http.StatusBadRequest, Code: "invalid_cursor"}
		}
		return AccountResponse{}, ErrUnavailable
	}
	if page, ok := response.Data.(*wire.AccountList); ok &&
		query.Has("activation_episode_id") != (page.ActivationPhone != nil) {
		return AccountResponse{}, ErrUnavailable
	}
	return response, err
}

func (s *Service) MutateAccount(ctx context.Context, endpoint AccountEndpoint, meta CommandMeta, raw []byte) (Result, error) {
	if !endpoint.Mutates() {
		return Result{}, ErrInvalid
	}
	operation := s.client.accountContract(endpoint)
	if operation == nil {
		return Result{}, ErrUnavailable
	}
	body, err := accountBody(operation, raw)
	if err != nil {
		return Result{}, err
	}
	requiresClientRead := endpoint.kind == kindExternalReview
	if endpoint.kind == kindProfile {
		var fields map[string]json.RawMessage
		if json.Unmarshal(body, &fields) != nil {
			return Result{}, ErrInvalid
		}
		if _, ok := fields["offer_confirmation"]; ok {
			// A decision cannot be combined with an edit that changes its eligibility.
			if len(fields) != 2 {
				return Result{}, ErrInvalid
			}
			// Reject before creating an intent, then recheck the current grants at dispatch.
			identity, ok := auth.PrincipalFromContext(ctx)
			if !ok || identity.Audience != auth.Managers {
				return Result{}, auth.ErrUnauthenticated
			}
			if !hasGrant(identity, auth.GrantClientsRead) {
				return Result{}, ErrForbidden
			}
			requiresClientRead = true
		}
	}
	if endpoint.kind.policy().related {
		var targets struct {
			ProductID uuid.UUID `json:"product_id"`
			TargetID  uuid.UUID `json:"target_id"`
		}
		if json.Unmarshal(body, &targets) != nil {
			return Result{}, ErrInvalid
		}
		meta.RelatedID = targets.ProductID
		if endpoint.kind == kindMergeNiche {
			meta.RelatedID = targets.TargetID
		}
	}
	hashBody := json.RawMessage(body)
	if len(hashBody) == 0 {
		hashBody = json.RawMessage("{}")
	}
	return s.send(ctx, endpoint.kind, meta, hashBody, func(ctx context.Context, actor auth.Principal, item intent) (Result, error) {
		if requiresClientRead && !hasGrant(actor, auth.GrantClientsRead) {
			return Result{}, ErrForbidden
		}
		response, err := s.client.clientAccountRequest(ctx, actor, operation, endpoint, meta.TargetID, nil, body, item)
		result := Result{ID: item.ID, State: ReceiptDone, Response: response}
		if op, ok := response.Data.(*wire.Operation); ok {
			result.State, result.Operation = PlatformResult, op
		}
		return result, err
	})
}

func (c *Client) clientAccountRequest(ctx context.Context, principal auth.Principal, operation *openapi3.Operation,
	endpoint AccountEndpoint, target uuid.UUID, query url.Values, body []byte, item intent,
) (AccountResponse, error) {
	actor, err := c.actor(ctx, principal, nullableManagerID(item.ID))
	if err != nil {
		return AccountResponse{}, err
	}
	response, err := c.callAccount(ctx, endpoint.action, actor, target, query, body, item)
	if err != nil {
		return AccountResponse{}, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	defer func() { _ = response.Body.Close() }()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		return AccountResponse{}, fmt.Errorf("%w: %w", ErrUnavailable, err)
	}
	if response.StatusCode != endpoint.status {
		return AccountResponse{}, peerError(response, raw)
	}
	if response.StatusCode == http.StatusNoContent && len(raw) == 0 {
		return AccountResponse{Status: http.StatusNoContent}, nil
	}
	if !jsonMedia(response) {
		return AccountResponse{}, ErrUnavailable
	}
	res := operation.Responses.Status(endpoint.status)
	if res == nil {
		return AccountResponse{}, ErrUnavailable
	}
	content := res.Value.Content.Get("application/json")
	var generic any
	if content == nil || content.Schema == nil || !validManagerJSON(raw) || json.Unmarshal(raw, &generic) != nil ||
		content.Schema.Value.VisitJSON(generic, openapi3.EnableFormatValidation()) != nil {
		return AccountResponse{}, ErrUnavailable
	}
	dto := endpoint.model()
	if json.Unmarshal(raw, dto) != nil || !validManagerAccountDTO(dto, target, query, raw, response, item) {
		return AccountResponse{}, ErrUnavailable
	}
	if !validateExternalResponse(endpoint.action, dto, target, query, body, item) {
		return AccountResponse{}, ErrUnavailable
	}
	if detail, ok := dto.(*wire.AccountDetail); ok && !hasGrant(principal, auth.GrantClientsRead) &&
		(detail.FreeWidgetProfile != nil || detail.WidgetLicense != nil) {
		return AccountResponse{}, ErrUnavailable
	}
	if page, ok := dto.(*wire.EventList); ok && !hasGrant(principal, auth.GrantClientsRead) {
		for _, event := range page.Items {
			if event.AccountSubdomain != nil || event.ProductDisplayName != nil || event.ActorId != nil || event.ActorDisplay != nil {
				return AccountResponse{}, ErrUnavailable
			}
		}
	}
	if endpoint.kind == kindCreateProduct {
		var submitted struct {
			Code string `json:"code"`
		}
		if json.Unmarshal(body, &submitted) != nil || dto.(*wire.Product).Code != submitted.Code {
			return AccountResponse{}, ErrUnavailable
		}
	}
	var etag string
	if version := accountResponseVersion(dto); version != 0 {
		etag = strconv.Quote(strconv.Itoa(version))
		if tags := response.Header.Values("ETag"); len(tags) != 1 || tags[0] != etag {
			return AccountResponse{}, ErrUnavailable
		}
	}
	return AccountResponse{Status: response.StatusCode, ETag: etag, Data: dto}, nil
}

func accountResponseVersion(value any) int {
	switch model := value.(type) {
	case *wire.ExternalInstallation:
		return model.Version
	case *wire.AmoMarketSettings:
		return model.Version
	case *wire.InstallationDealSettings:
		return model.Version
	case *wire.ProductCompanyWorkflow:
		return model.Version
	case *wire.Product:
		return model.Version
	case *wire.AccountDetail:
		return model.Version
	case *wire.Portrait:
		return model.Version
	case *wire.PortraitTemplate:
		return model.Version
	case *wire.Niche:
		return model.Version
	case *wire.Renewal:
		return model.Access.EntitlementVersion
	}
	return 0
}

func validManagerAccountDTO(
	value any, target uuid.UUID, query url.Values, raw []byte, response *http.Response, item intent,
) bool {
	switch model := value.(type) {
	case *wire.CompanyWorkflowMetadata:
		return validCompanyMetadata(model)
	case *wire.AmoMarketSettings:
		if item.Kind == "" {
			return model.Version > 0
		}
		return int64(model.Version) == item.Version || int64(model.Version) == item.Version+1
	case *wire.InstallationDealSettings:
		return (item.Kind == "" || int64(model.Version) == item.Version+1) &&
			validWorkflowConfiguration(model.Version, model.Configuration, item)
	case *wire.ProductCompanyWorkflow:
		return validCompanyWorkflow(model, target, item)

	case *wire.EventList:
		return validManagerEvents(model, target, query)
	case *wire.AccountPipelineReport:
		switch model.State {
		case wire.AccountPipelineReportStateUnknown, wire.AccountPipelineReportStateUnavailable:
			return model.Value == nil && model.ObservedAt == nil
		case wire.AccountPipelineReportStateFresh, wire.AccountPipelineReportStateStale:
			return model.Value != nil && model.ObservedAt != nil && !model.ObservedAt.IsZero()
		default:
			return false
		}
	case *wire.AccountCallReport:
		switch model.State {
		case wire.AccountCallReportStateUnknown:
			return model.Value == nil && model.ErrorCode == nil
		case wire.AccountCallReportStateUnavailable:
			return model.Value == nil && model.ErrorCode != nil
		case wire.AccountCallReportStateFresh:
			return model.Value != nil && model.ErrorCode == nil
		case wire.AccountCallReportStateStale:
			return model.Value != nil
		default:
			return false
		}
	case *wire.Product:
		return model.Id != uuid.Nil && model.Version > 0 && (target == uuid.Nil || model.Id == target) && int64(model.Version) >= item.Version
	case *wire.ProductMetrics:
		return !model.SnapshotAt.IsZero()
	case *wire.ProductList:
		hash, err := hex.DecodeString(model.QueryHash)
		if err != nil || len(hash) != 32 || model.Items == nil || model.SnapshotAt.IsZero() || !model.NextCursor.IsSpecified() {
			return false
		}
		if cursor, err := model.NextCursor.Get(); err == nil && (cursor == "" || len(cursor) > 1024) {
			return false
		}
		limit := 25
		if requested := query.Get("limit"); requested != "" {
			limit, _ = strconv.Atoi(requested)
		}
		if len(model.Items) > limit {
			return false
		}
		seen := make(map[uuid.UUID]bool)
		for _, product := range model.Items {
			if product.Id == uuid.Nil || product.Version < 1 || seen[product.Id] {
				return false
			}
			seen[product.Id] = true
		}
		if (model.Overview != nil) != (query.Get("overview") == "true") {
			return false
		}
		if overview := model.Overview; overview != nil {
			summary := overview.Summary
			if len(overview.Statistics) != len(seen) || summary.Total < len(seen) ||
				summary.Total != summary.ByLine.FREE+summary.ByLine.TOP+summary.ByLine.PRO ||
				summary.Attention > summary.Total || summary.Activated > summary.ActivationEligible ||
				summary.ActivationEligible > summary.Installations || summary.Recent > summary.Installations ||
				len(overview.Connections) != min(100, summary.ConnectionCount) {
				return false
			}
			for id := range seen {
				stats, ok := overview.Statistics[id.String()]
				if !ok || stats.Retained > stats.Installations || stats.Retained > stats.Current ||
					stats.Recent > stats.Installations || stats.Activated > stats.ActivationEligible ||
					stats.ActivationEligible > stats.Installations || stats.ConnectionCount > stats.Current {
					return false
				}
				installations, previous := 0, ""
				for _, item := range stats.Months {
					if item.Month <= previous {
						return false
					}
					installations += item.Count
					previous = item.Month
				}
				if installations != stats.Installations {
					return false
				}
			}
		}
	case *wire.AccountList:
		limit := 25
		if requested := query.Get("limit"); requested != "" {
			limit, _ = strconv.Atoi(requested)
		}
		hash, err := hex.DecodeString(model.QueryHash)
		cursor, cursorErr := model.NextCursor.Get()
		if model.Items == nil || model.SnapshotAt.IsZero() || !model.NextCursor.IsSpecified() ||
			err != nil || len(hash) != 32 || (cursorErr == nil && (cursor == "" || len(cursor) > 1024)) ||
			len(model.Items) > min(limit, model.Summary.Total) {
			return false
		}
		if query.Has("page") {
			page, _ := strconv.Atoi(query.Get("page"))
			start := (page - 1) * limit
			if !query.Has("cursor") || start >= model.Summary.Total ||
				len(model.Items) != min(limit, model.Summary.Total-start) ||
				(cursorErr == nil) != (start+limit < model.Summary.Total) {
				return false
			}
		}
		seen := make(map[uuid.UUID]bool, len(model.Items))
		for _, account := range model.Items {
			if account.AccountId == uuid.Nil || seen[account.AccountId] {
				return false
			}
			seen[account.AccountId] = true
		}
	case *wire.AccountDetail:
		if model.AccountId != target || model.Version <= 0 || !validWidgetLicense(model) {
			return false
		}
		summary := model.CrmUsersSummary
		if summary == nil {
			return true
		}
		if summary.Source == "" {
			return false
		}
		if summary.State != wire.FreshnessFresh && summary.State != wire.FreshnessStale {
			return summary.Value == nil
		}
		return summary.Value != nil && summary.Value.Active <= summary.Value.Total &&
			summary.ObservedAt != nil && !summary.ObservedAt.IsZero() &&
			summary.FreshUntil != nil && summary.FreshUntil.After(*summary.ObservedAt)
	case *wire.InstallationList:
		var limit *int
		if requested := query.Get("limit"); requested != "" {
			value, _ := strconv.Atoi(requested)
			limit = &value
		}
		for _, widget := range model.Items {
			if widget.AccountId != target {
				return false
			}
		}
		return validInstallationList(response, raw, model, limit)
	case *wire.LicenseEvidenceList:
		for _, evidence := range model.Items {
			if evidence.AccountId != target || evidence.Id == uuid.Nil {
				return false
			}
		}
	case *wire.ObservationCRMUsers:
		if model.Source == "" {
			return false
		}
		if model.State != wire.FreshnessFresh && model.State != wire.FreshnessStale {
			return model.Value == nil
		}
		if model.Value == nil || model.ObservedAt == nil || model.FreshUntil == nil ||
			model.ObservedAt.IsZero() || model.FreshUntil.Before(*model.ObservedAt) {
			return false
		}
		seen := make(map[wire.AmoID]bool, len(*model.Value))
		for _, user := range *model.Value {
			id, err := strconv.ParseInt(string(user.Id), 10, 64)
			if err != nil || id < 1 || seen[user.Id] {
				return false
			}
			seen[user.Id] = true
		}
	case *wire.Portrait:
		return model.AccountId == target && model.Version > 0
	case *wire.Renewal:
		return model.Id != uuid.Nil && model.AccountId == target && model.ProductId == item.RelatedID &&
			model.Access.AccountId == target && model.Access.ProductId == item.RelatedID && model.Access.EntitlementVersion > int(item.Version)
	case *wire.Niche:
		if item.Kind == kindMergeNiche {
			return model.Id == item.RelatedID
		}
		return model.Id != uuid.Nil && (target == uuid.Nil || model.Id == target)
	case *wire.Operation:
		return validOperation(model, item) && response.Header.Get("Location") == "/internal/platform/v1/managers/operations/"+item.ID.String()
	}
	return true
}

func validWidgetLicense(model *wire.AccountDetail) bool {
	hint := model.WidgetLicense
	if hint == nil {
		return true
	}
	if !hint.Source.Valid() || (hint.TariffName == nil && hint.PaidTill == nil) ||
		(hint.TariffName == nil) != (hint.TariffNameObservedAt == nil) ||
		(hint.PaidTill == nil) != (hint.PaidTillObservedAt == nil) {
		return false
	}
	if hint.TariffName != nil && (strings.TrimSpace(*hint.TariffName) == "" || hint.TariffNameObservedAt.IsZero()) {
		return false
	}
	return hint.PaidTill == nil || (hint.PaidTill.Unix() > 0 && !hint.PaidTillObservedAt.IsZero())
}
