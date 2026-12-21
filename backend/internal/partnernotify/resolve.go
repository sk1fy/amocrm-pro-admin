package partnernotify

import (
	"slices"
	"time"

	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

// Resolve from the latest evidence, not from the old display text.
func (s sources) resolve(e entry) (partners.Notice, bool) {
	p := s.p
	n := partners.Notice{PartnerID: p.ID, Topic: e.Topic, Deadline: e.Deadline, Trial: e.Trial, Final: e.Final, Deleted: e.Deleted, Before: e.Before, After: e.After}
	if !p.Enabled || p.CabinetType == partners.Demo || (!p.NotificationSettings()[e.Topic] && e.Topic != "limit") {
		return n, false
	}
	switch e.Topic {
	case "billing":
		for _, op := range s.payments {
			if !op.Inactive && e.Code == op.Operation && e.Key == "billing/"+op.Operation+"/"+op.ID.String() && op.At.Equal(e.At) {
				n.Operation = e.Code
				return n, true
			}
		}
	case "pro_expiry":
		until, trial := proDeadline(p)
		n.Expired = !until.After(s.now)
		// A queued final can cross midnight during quiet hours. Keep only
		// the first morning window and still require the original deadline.
		onTime := day(s.now).Equal(day(e.At)) || e.Final && s.now.After(e.At) && s.now.Before(day(e.At).Add(34*time.Hour))
		return n, onTime && until.Equal(e.Deadline) && trial == e.Trial && (e.Final || (!n.Expired && p.Pro))
	}
	if s.scope.NoticeFacts == nil {
		return n, false
	}
	for _, a := range s.scope.Accounts {
		if a.ID != e.Account {
			continue
		}
		if e.Topic == "limit" {
			n.Topic, n.OverLimit, n.PlaceOffers = "phone", true, s.offers
			for _, f := range s.scope.NoticeFacts {
				if f.Account == a.ID && f.Connected.Equal(e.At) {
					return n, a.OverLimit
				}
			}
			return n, false
		}
		if a.OverLimit {
			return n, false
		}
		n.Accessible = true
		n.Facts.Account = a.Domain
		switch e.Topic {
		case "seats":
			if e.Version > 0 {
				for _, f := range s.scope.NoticeFacts {
					if f.Topic == "seats" && f.Account == a.ID && f.Version == e.Version && f.At.Equal(e.At) && f.Before == e.Before && f.After == e.After {
						return n, a.RosterState == "fresh" && a.Users != nil
					}
				}
				return n, false
			}
			return n, a.RosterState == "fresh" && a.Users != nil && *a.Users == e.After && !instant(a.RosterObservedAt).Before(e.At)
		case "discovery":
			if e.Epoch == a.MarketEpoch && e.Coverage == a.MarketCoverage && !slices.Contains(a.MarketExclusions, e.Code) && validInventory(a) && !instant(a.MarketAt).Before(e.At) {
				for _, w := range a.Inventory {
					if w.Active && w.Code == e.Code {
						n.PublicWidget = w.Name
						return n, true
					}
				}
			}
		case "renewal":
			return n, day(s.now).Equal(day(e.At)) && a.LicenseFresh && date(a.AmoUntil).Equal(e.Deadline) && s.now.Before(e.Deadline)
		case "subscription":
			for _, h := range a.LicenseHistory {
				if h.ID == e.Code && a.LicenseFresh && confirmedRenewal(h, a.AmoUntil) {
					n.EligibleTOP = p.Pro && a.SubscriptionAvailable
					return n, true
				}
			}
		}
	}
	for _, f := range s.scope.NoticeFacts {
		if f.Episode != e.Episode || f.Account != e.Account {
			continue
		}
		for _, product := range s.scope.Products {
			if product.ID == f.Product {
				n.PublicWidget = product.Name
				break
			}
		}
		if e.Deleted {
			n.Accessible = f.Topic == "removed" && e.At.Equal(f.At)
			// A closure proves ownership at removal, never current domain access.
			n.Facts.Account = ""
			return n, n.Accessible
		}
		if !n.Accessible || f.Topic == "removed" {
			return n, false
		}
		for _, i := range s.scope.Installations {
			if i.EpisodeID != e.Episode || i.AccountID != e.Account || i.ProductID != f.Product || i.OverLimit {
				continue
			}
			switch e.Topic {
			case "referral", "phone":
				if e.Topic == "referral" {
					n.Facts.Client, n.Facts.Phone = f.Client, f.Phone
				}
				return n, f.Topic == e.Topic && e.At.Equal(f.At)
			case "expiring", "removed":
				if e.Package {
					return n, !instant(i.PaidUntil).After(s.now) && !e.Deadline.After(s.now)
				}
				return n, (e.Topic != "expiring" || day(s.now).Equal(day(e.At))) && instant(i.PaidUntil).Equal(e.Deadline) && e.Version == f.Version && ((e.Topic == "expiring") == s.now.Before(e.Deadline))
			}
		}
	}
	return n, false
}

func schedule(when time.Time, quiet, final bool) (time.Time, *time.Time) {
	local := when.In(moscow)
	if !quiet || local.Hour() >= 9 && local.Hour() < 21 {
		return when, nil
	}
	morning := day(local).Add(9 * time.Hour)
	if local.Hour() >= 21 {
		morning = morning.AddDate(0, 0, 1)
	}
	if final {
		return morning, nil
	}
	return morning, &morning
}

// A missing account or revoked access remains a hard denial. Incomplete
// evidence for a still accessible account is not proof of cancellation.
func (s sources) awaitingEvidence(e entry) bool {
	switch e.Topic {
	case "renewal", "subscription", "seats", "discovery":
	default:
		return false
	}
	for _, a := range s.scope.Accounts {
		if a.ID != e.Account || a.OverLimit {
			continue
		}
		switch e.Topic {
		case "renewal":
			return day(s.now).Equal(day(e.At)) && !a.LicenseFresh
		case "subscription":
			return !a.LicenseFresh
		case "seats":
			return a.RosterState != "fresh" || a.Users == nil
		case "discovery":
			return !validInventory(a)
		}
	}
	return false
}
