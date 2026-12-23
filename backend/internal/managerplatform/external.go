package managerplatform

import (
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/oapi-codegen/nullable"

	"github.com/sk1fy/amocrm-pro-admin/internal/apicontract"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func ExternalEndpoints() []AccountEndpoint {
	return []AccountEndpoint{
		{apicontract.ManagerListWidgetDirectoryInstallations, "listWidgetDirectoryInstallations", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[DirectoryInstallations]},
		{apicontract.ManagerListWidgetDirectoryAccounts, "listWidgetDirectoryAccounts", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[DirectoryAccounts]},
		{apicontract.ManagerSearchWidgetDirectoryAccounts, "searchWidgetDirectoryAccounts", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[DirectoryAccounts]},
		{apicontract.ManagerGetExternalInstallation, "getExternalInstallation", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalDetails]},
		{apicontract.ManagerGetExternalAccount, "getExternalAccount", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalDetails]},
		{apicontract.ManagerListAccountExternalInstallations, "listAccountExternalInstallations", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalInstallations]},
		{apicontract.ManagerReviewExternalInstallation, "reviewExternalInstallation", kindExternalReview, auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalInstallation]},
		{apicontract.ManagerGetProductExternalMetrics, "getProductExternalMetrics", "", auth.GrantStatsRead, http.StatusOK, newManagerModel[wire.ExternalMetrics]},
		{apicontract.ManagerListExternalAccountUsers, "listExternalAccountUsers", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalUsers]},
		{apicontract.ManagerListExternalAccountWidgets, "listExternalAccountWidgets", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalWidgets]},
		{apicontract.ManagerListExternalAccountHistory, "listExternalAccountHistory", "", auth.GrantClientsRead, http.StatusOK, newManagerModel[wire.ExternalHistoryList]},
	}
}

// The pinned oneOf schema has already rejected unknown fields and ambiguous
// rows. Keep the two models distinct even in a mixed snapshot. In particular
// a browser row must never acquire a synthetic Core ID or access state.
type DirectoryRow[T any] struct {
	Core     *T
	External *wire.ExternalInstallation
}

func (row *DirectoryRow[T]) UnmarshalJSON(raw []byte) error {
	var source struct {
		Source string `json:"source"`
	}
	if err := json.Unmarshal(raw, &source); err != nil {
		return err
	}
	switch source.Source {
	case "core":
		type coreRow DirectoryRow[T]
		return json.Unmarshal(raw, (*coreRow)(row))
	case "widget_browser":
		return json.Unmarshal(raw, &row.External)
	default:
		return ErrUnavailable
	}
}

type DirectoryInstallations struct {
	wire.WidgetDirectoryInstallations
	Items []DirectoryRow[wire.Installation] `json:"items"`
}

type DirectoryAccounts struct {
	wire.WidgetDirectoryAccounts
	Items []DirectoryRow[wire.AccountSummary] `json:"items"`
}

func validAmoID(value wire.AmoID) bool {
	id, err := strconv.ParseInt(string(value), 10, 64)
	return err == nil && id > 0 && string(value) == strconv.FormatInt(id, 10)
}

func externalText(s string) bool {
	return s != "" && strings.TrimSpace(s) == s && !strings.ContainsFunc(s, unicode.IsControl)
}

func externalName(s string) bool {
	return externalText(s) && utf8.RuneCountInString(s) <= 512
}

func validExternalRow(row *wire.ExternalInstallation) bool {
	if row == nil || row.Source != "widget_browser" || row.ProductCode != "sona_a5x" || row.ProductLine != "FREE" ||
		row.Trust != "unverified" || row.Id == uuid.Nil || row.ProductId == uuid.Nil || row.ExternalAccountId == uuid.Nil ||
		!validVersion(row.Version) || !validAmoID(row.AmoAccountId) || row.LastReceivedAt.IsZero() ||
		row.AccountDomain == "" || row.ProductName == "" || !row.LinkState.Valid() {
		return false
	}
	if id, err := row.AccountId.Get(); (err == nil) != (row.LinkState == "verified") || (err == nil && id == uuid.Nil) {
		return false
	}
	review := row.Review
	if review.Reviewed != (review.ReviewedBy != nil) || review.Reviewed != (review.ReviewedAt != nil) ||
		(review.Reviewed && (*review.ReviewedBy == uuid.Nil || review.ReviewedAt.IsZero())) {
		return false
	}
	if c, err := row.Contact.Get(); err == nil {
		if !externalName(c.Name) || len(c.Phone) != 12 ||
			!strings.HasPrefix(c.Phone, "+7") || !activationPhonePattern.MatchString(c.Phone) {
			return false
		}
	}
	if name, err := row.AccountName.Get(); err == nil && !externalName(name) {
		return false
	}
	if version, err := row.WidgetVersion.Get(); err == nil && (!externalText(version) || len(version) > 64) {
		return false
	}
	if name, err := row.TariffName.Get(); err == nil && (!externalText(name) || len(name) > 512) {
		return false
	}
	if n, err := row.UsersActive.Get(); err == nil && n > 1000 {
		return false
	}
	if end, err := row.TrialEnd.Get(); err == nil && (end < 1 || end > 253402300799) {
		return false
	}
	switch row.Status {
	case "started":
		return !review.Reviewed && !row.StartedAt.IsNull() && row.Mode.IsNull() && row.WidgetVersion.IsNull() &&
			row.InstalledObservedAt.IsNull() && row.LastInstalledAt.IsNull() && row.FirstInstalledObservedAt.IsNull()
	case "installed_reported":
		mode, _ := row.Mode.Get()
		return (mode == "new" || mode == "existing") && !row.InstalledObservedAt.IsNull()
	default:
		return false
	}
}

func requestedPage(q url.Values) (int, int) {
	page, limit := 1, 25
	if q.Has("page") {
		page, _ = strconv.Atoi(q.Get("page"))
	}
	if q.Has("limit") {
		limit, _ = strconv.Atoi(q.Get("limit"))
	}
	return page, limit
}

func validExternalPage(q url.Values, count, total int) bool {
	page, limit := requestedPage(q)
	if total > MaxVersion || limit < 1 || limit > 100 || page < 1 || page > MaxVersion {
		return false
	}
	return count == min(limit, max(0, total-(page-1)*limit))
}

func validDirectoryPage(q url.Values, hash string, at time.Time, cursor nullable.Nullable[string], count, total, external, started int, available bool) bool {
	digest, err := hex.DecodeString(hash)
	next, nextErr := cursor.Get()
	page, limit := requestedPage(q)
	if err != nil || len(digest) != 32 || at.IsZero() || !cursor.IsSpecified() ||
		(nextErr == nil && (next == "" || len(next) > 1024)) || count > min(limit, total) ||
		started > external || external > total || (!available && external != 0) {
		return false
	}
	if q.Has("page") {
		offset := (page - 1) * limit
		return q.Has("cursor") && offset >= 0 && offset < total && count == min(limit, total-offset) && (nextErr == nil) == (offset+limit < total)
	}
	if !q.Has("cursor") {
		return count == min(limit, total) && (nextErr == nil) == (total > limit)
	}
	return count > 0
}

func validDirectoryInstallations(p *DirectoryInstallations, q url.Values) bool {
	s := p.Summary
	if s.Total > 10000 || s.Reviewed+s.Unreviewed != s.Total || s.Unreviewed < p.AttemptCount ||
		!validDirectoryPage(q, p.QueryHash, p.SnapshotAt, p.NextCursor, len(p.Items), s.Total, p.ExternalCount, p.AttemptCount, p.ExternalAvailable) {
		return false
	}
	if counts := p.QueueCounts; counts != nil && (counts.Reviewed+counts.Unreviewed != counts.Total || counts.Reviewed < s.Reviewed || counts.Unreviewed < s.Unreviewed) {
		return false
	}
	seen := make(map[uuid.UUID]bool)
	reported, attempts := 0, 0
	for _, item := range p.Items {
		var id uuid.UUID
		if core := item.Core; core != nil {
			raw, err := json.Marshal(core)
			if err != nil || item.External != nil || !validInstallation(raw, core) {
				return false
			}
			id = core.Id
		} else {
			ex := item.External
			if !validExternalRow(ex) || !p.ExternalAvailable ||
				(q.Get("review") == "reviewed" && !ex.Review.Reviewed) ||
				(q.Get("review") == "unreviewed" && ex.Review.Reviewed) ||
				(q.Has("product_id") && !strings.EqualFold(q.Get("product_id"), ex.ProductId.String())) ||
				(q.Has("line") && q.Get("line") != "FREE") {
				return false
			}
			reported++
			if ex.Status == "started" {
				attempts++
			}
			id = ex.Id
		}
		if seen[id] {
			return false
		}
		seen[id] = true
	}
	return reported <= p.ExternalCount && attempts <= p.AttemptCount
}

func validDirectoryAccounts(p *DirectoryAccounts, q url.Values) bool {
	if p.Summary.Total > 40000 || p.AttemptCount != 0 || q.Has("activation_episode_id") != (p.ActivationPhone != nil) ||
		!validDirectoryPage(q, p.QueryHash, p.SnapshotAt, p.NextCursor, len(p.Items), p.Summary.Total, p.ExternalCount, p.AttemptCount, p.ExternalAvailable) {
		return false
	}
	seen := make(map[wire.AmoID]bool)
	reported := 0
	for _, item := range p.Items {
		var amoID wire.AmoID
		if item.Core != nil {
			amoID = item.Core.AmoAccountId
			if item.Core.AccountId == uuid.Nil || !validAmoID(amoID) {
				return false
			}
		}
		if ex := item.External; ex != nil {
			reported++
			if !p.ExternalAvailable || !validExternalRow(ex) || ex.Status != "installed_reported" {
				return false
			}
			if item.Core != nil {
				if ex.AmoAccountId != amoID {
					return false
				}
				if account, err := ex.AccountId.Get(); err == nil && account != item.Core.AccountId {
					return false
				}
			}
			amoID = ex.AmoAccountId
		}
		if amoID == "" || seen[amoID] {
			return false
		}
		seen[amoID] = true
	}
	return reported <= p.ExternalCount
}

func validExternalLicense(v wire.ExternalLicense) bool {
	if v.TariffId != nil && !validVersion(*v.TariffId) ||
		v.TariffName != nil && (!externalText(*v.TariffName) || len(*v.TariffName) > 512) ||
		v.PayType != nil && (!externalText(*v.PayType) || len(*v.PayType) > 64 || (*v.PayType != "trial" && v.TrialEnd != nil)) {
		return false
	}
	for _, stamp := range []*int{v.TrialEnd, v.PaidTill} {
		if stamp != nil && (*stamp < 1 || *stamp > 253402300799) {
			return false
		}
	}
	return true
}

func validExternalDetails(value *wire.ExternalDetails) bool {
	if !validExternalRow(&value.Installation) || !validExternalLicense(value.License) || len(value.Attempts) > 25 || len(value.History) > 25 {
		return false
	}
	active, activeErr := value.UsersActive.Get()
	total, totalErr := value.UsersTotal.Get()
	if (activeErr == nil) != (totalErr == nil) || active > total || total > 1000 {
		return false
	}
	if n, err := value.WidgetsActive.Get(); err == nil && n > 4000 {
		return false
	}
	for _, part := range []wire.ExternalComponent{value.Components.Account, value.Components.Users, value.Components.Widgets, value.Components.License} {
		if reason, err := part.ErrorCode.Get(); err == nil {
			switch reason {
			case "forbidden", "timeout", "incomplete", "unavailable":
			default:
				return false
			}
		}
		if (part.State == "fresh" || part.State == "stale" || part.State == "partial") && part.ObservedAt.IsNull() {
			return false
		}
	}
	return true
}

var externalWidgetCode = regexp.MustCompile("^[a-z0-9_-]{1,100}$")

func validateExternalResponse(action accountAction, dto any, target uuid.UUID, q url.Values, request []byte, item intent) bool {
	switch value := dto.(type) {
	case *DirectoryInstallations:
		return validDirectoryInstallations(value, q)
	case *DirectoryAccounts:
		return validDirectoryAccounts(value, q)
	case *wire.ExternalInstallation:
		var submitted wire.ExternalReviewInput
		return json.Unmarshal(request, &submitted) == nil && value.Id == target && value.Status == "installed_reported" &&
			value.Review.Reviewed == submitted.Reviewed && (int64(value.Version) == item.Version || int64(value.Version) == item.Version+1) &&
			validExternalRow(value)
	case *wire.ExternalInstallations:
		for _, row := range value.Items {
			accountID, err := row.AccountId.Get()
			if err != nil || accountID != target || row.Status != "installed_reported" || !validExternalRow(&row) {
				return false
			}
		}
		return len(value.Items) <= 1
	case *wire.ExternalDetails:
		if action == "getExternalAccount" {
			return value.Installation.ExternalAccountId == target && value.Installation.Status == "installed_reported" && validExternalDetails(value)
		}
		return value.Installation.Id == target && validExternalDetails(value)
	case *wire.ExternalUsers:
		seen := make(map[wire.AmoID]bool)
		for _, row := range value.Items {
			if !validAmoID(row.Id) || seen[row.Id] || !externalName(row.Name) ||
				(q.Get("filter") == "admins" && (row.IsAdmin == nil || !*row.IsAdmin)) ||
				(q.Get("filter") == "active" && (row.IsActive == nil || !*row.IsActive)) ||
				(q.Get("filter") == "inactive" && (row.IsActive == nil || *row.IsActive)) {
				return false
			}
			seen[row.Id] = true
		}
		return value.Total <= 1000 && validExternalPage(q, len(value.Items), value.Total)
	case *wire.ExternalWidgets:
		seen := make(map[string]bool)
		for _, row := range value.Items {
			if !row.IsActiveInAccount || !externalWidgetCode.MatchString(row.Code) || seen[row.Code] ||
				(row.Version != nil && (!externalText(*row.Version) || len(*row.Version) > 64)) ||
				(q.Get("exclude_ours") == "true" && row.Code == "sona_a5x") {
				return false
			}
			seen[row.Code] = true
		}
		return value.Total <= 4000 && validExternalPage(q, len(value.Items), value.Total)
	case *wire.ExternalHistoryList:
		return validExternalPage(q, len(value.Items), value.Total)
	case *wire.ExternalMetrics:
		previous := ""
		for _, bucket := range value.Months {
			if _, err := time.Parse("2006-01", bucket.Month); err != nil || bucket.Month <= previous {
				return false
			}
			previous = bucket.Month
		}
		return value.UsageDaysRequired > 0 && value.UsageDaysRequired <= value.UsageWindowDays &&
			value.NewInstallations <= value.ActivatedReported && value.WithContact <= value.ActivatedReported &&
			value.Reviewed <= value.ActivatedReported
	}
	return true
}
