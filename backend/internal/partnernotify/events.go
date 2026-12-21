// Package partnernotify reconciles verified sources into references.
// Neither the checkpoint nor the outbox contains formatted text or contacts.
package partnernotify

import (
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

var moscow = time.FixedZone("MSK", 3*3600)

func day(t time.Time) time.Time {
	y, m, d := t.In(moscow).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, moscow)
}
func instant(s string) time.Time { v, _ := time.Parse(time.RFC3339, s); return v }
func date(s string) time.Time    { v, _ := time.ParseInLocation(time.DateOnly, s, moscow); return v }
func previousMonth(t time.Time) time.Time {
	first := day(t).AddDate(0, 0, 1-t.In(moscow).Day())
	return first.AddDate(0, -1, 0).AddDate(0, 0, min(t.In(moscow).Day(), first.AddDate(0, 0, -1).Day())-1)
}

type observation struct {
	Packages        map[uuid.UUID]time.Time
	Epoch, Coverage string
	Excluded        []string
	Connected       time.Time
	Market          time.Time
	Codes           []string
	Episodes        map[uuid.UUID]bool
	Attributed      map[uuid.UUID]bool
}
type snapshot struct {
	Collected                                 time.Time
	Started, PlatformStart, Observed, Checked time.Time
	Accounts                                  map[string]observation
	Destination                               uuid.UUID
}
type entry struct {
	Package                   bool
	Epoch, Coverage           string
	Key, Topic, Account, Code string
	Episode                   uuid.UUID
	At, Deadline              time.Time
	Before, After             int
	Version                   int64
	Final, Trial, Deleted     bool
}
type payment struct {
	ID        uuid.UUID
	Operation string
	Inactive  bool
	At        time.Time
}
type sources struct {
	confirmed time.Time
	p         partners.Partner
	scope     mp.PartnerScope
	payments  []payment
	offers    []int
	now       time.Time
}

func (s sources) project(old snapshot) (snapshot, []entry) {
	now := s.now
	next := old
	next.Collected = now
	if next.Started.IsZero() {
		next.Started = now
	}
	var events []entry
	push := func(e entry) { events = append(events, e) }
	for _, op := range s.payments {
		if op.At.After(next.Started) && !op.At.After(now) {
			push(entry{Topic: "billing", At: op.At, Key: "billing/" + op.Operation + "/" + op.ID.String(), Code: op.Operation})
		}
	}
	until, trial := proDeadline(s.p)
	if !until.IsZero() && (s.confirmed.IsZero() || until.After(s.confirmed)) {
		for _, days := range []int{14, 7, 3, 0} {
			if trial && days > 3 {
				continue
			}
			at := day(until).AddDate(0, 0, -days)
			if day(now).Equal(at) {
				push(entry{Topic: "pro_expiry", At: at, Deadline: until, Trial: trial, Final: days == 0, Key: fmt.Sprintf("pro/%d/%d", until.UnixMicro(), days)})
			}
		}
	}
	if s.scope.NoticeFacts == nil {
		return next, events
	}
	observed := instant(s.scope.ObservedAt)
	if observed.IsZero() || !observed.After(old.Observed) {
		return next, events
	}
	next.Observed = observed
	next.Checked = now
	if next.PlatformStart.IsZero() {
		next.PlatformStart = observed
	}
	next.Accounts = make(map[string]observation)
	facts := map[uuid.UUID]mp.NoticeFact{}
	seats := map[string][]mp.NoticeFact{}
	for _, f := range s.scope.NoticeFacts {
		if f.Topic == "seats" {
			seats[f.Account] = append(seats[f.Account], f)
			continue
		}
		facts[f.Episode] = f
	}
	installs := map[string][]mp.PartnerInstallation{}
	for _, i := range s.scope.Installations {
		installs[i.AccountID] = append(installs[i.AccountID], i)
	}
	for _, a := range s.scope.Accounts {
		list := installs[a.ID]
		if len(list) == 0 {
			continue
		}
		prev := old.Accounts[a.ID]
		current := observation{Packages: map[uuid.UUID]time.Time{}, Episodes: map[uuid.UUID]bool{}, Attributed: map[uuid.UUID]bool{}}
		for _, i := range list {
			current.Attributed[i.EpisodeID] = facts[i.EpisodeID].Topic != "" || a.OverLimit
			current.Episodes[i.EpisodeID] = !a.OverLimit && !i.OverLimit
			if connected := facts[i.EpisodeID].Connected; !connected.IsZero() {
				current.Connected = connected
			}
		}
		continuous := !current.Connected.IsZero() && current.Connected.Equal(prev.Connected)
		if a.OverLimit {
			if !continuous && current.Connected.After(next.PlatformStart) {
				push(entry{Topic: "limit", Account: a.ID, At: current.Connected, Key: fmt.Sprintf("limit/%s/%d", a.ID, current.Connected.UnixMicro())})
			}
			next.Accounts[a.ID] = current
			continue
		}
		for _, i := range list {
			if i.OverLimit {
				continue
			}
			f := facts[i.EpisodeID]
			if f.Account != a.ID || f.Product != i.ProductID {
				continue
			}
			if (f.Topic == "phone" || f.Topic == "referral") && f.At.After(next.PlatformStart) {
				if !prev.Attributed[i.EpisodeID] {
					push(entry{Topic: f.Topic, At: f.At, Account: a.ID, Episode: i.EpisodeID, Key: "install/" + i.EpisodeID.String()})
				}
			}
			until := instant(i.PaidUntil)
			previous := prev.Packages[i.EpisodeID]
			if i.AccessSource == "subscription" && until.After(now) {
				current.Packages[i.EpisodeID] = until
			}
			if !previous.IsZero() && !previous.After(now) && !until.After(now) && previous.After(until) {
				push(entry{Topic: "removed", Package: true, Account: a.ID, Episode: i.EpisodeID, Deadline: previous, At: previous, Key: fmt.Sprintf("package/%s/%d", i.EpisodeID, previous.UnixMicro())})
				continue
			}
			if until.IsZero() {
				continue
			}
			key := fmt.Sprintf("%s/%d/%d", i.EpisodeID, f.Version, until.UnixMicro())
			if !until.After(now) {
				if until.After(next.PlatformStart) && until.After(old.Checked) && prev.Episodes[i.EpisodeID] {
					push(entry{Topic: "removed", Account: a.ID, Episode: i.EpisodeID, Version: f.Version, Deadline: until, At: until, Key: "expired/" + key})
				}
				continue
			}
			for _, days := range []int{14, 3, 1} {
				at := day(until).AddDate(0, 0, -days)
				if at.Equal(day(now)) {
					push(entry{Topic: "expiring", Account: a.ID, Episode: i.EpisodeID, Version: f.Version, Deadline: until, At: at, Key: fmt.Sprintf("expiring/%s/%d", key, days)})
				}
			}
		}
		if !continuous {
			prev = observation{}
		}
		accountEvents(a, prev, &current, now, next.PlatformStart, seats[a.ID], push)
		next.Accounts[a.ID] = current
	}
	for _, f := range s.scope.NoticeFacts {
		if f.Topic == "removed" && f.At.After(next.PlatformStart) {
			push(entry{Topic: "removed", Account: f.Account, Episode: f.Episode, Deleted: true, At: f.At, Key: "closed/" + f.Episode.String()})
		}
	}
	return next, events
}

func proDeadline(p partners.Partner) (time.Time, bool) {
	if p.TrialUntil != nil && (p.PaidProUntil == nil || p.TrialUntil.After(*p.PaidProUntil)) {
		return *p.TrialUntil, true
	}
	if p.PaidProUntil != nil {
		return *p.PaidProUntil, false
	}
	return time.Time{}, false
}

func accountEvents(a mp.PartnerAccount, old observation, current *observation, now, start time.Time, changes []mp.NoticeFact, push func(entry)) {
	if a.LicenseFresh {
		until := date(a.AmoUntil)
		if until.After(now) {
			for _, at := range []time.Time{previousMonth(until), until.AddDate(0, 0, -14)} {
				if at.Equal(day(now)) {
					push(entry{Topic: "renewal", Account: a.ID, At: at, Deadline: until, Key: fmt.Sprintf("renewal/%s/%s/%d", a.ID, a.AmoUntil, at.Unix())})
				}
			}
			for _, h := range a.LicenseHistory {
				if confirmedRenewal(h, a.AmoUntil) && instant(h.ObservedAt).After(start) && !instant(h.ObservedAt).Before(current.Connected) {
					push(entry{Topic: "subscription", Account: a.ID, Code: h.ID, At: instant(h.ObservedAt), Key: "subscription/" + h.ID})
				}
			}
		}
	}
	if a.RosterState == "fresh" && a.Users != nil {
		for _, f := range changes {
			if f.At.After(start) && !f.At.After(instant(a.RosterObservedAt)) && f.Before != f.After && f.Version > 0 {
				push(entry{Topic: "seats", Account: a.ID, Before: f.Before, After: f.After, At: f.At, Version: f.Version, Key: fmt.Sprintf("seats/%s/check/%d", a.ID, f.Version)})
			}
		}
	}
	current.Market, current.Codes = old.Market, old.Codes
	current.Epoch, current.Coverage, current.Excluded = old.Epoch, old.Coverage, old.Excluded
	market := instant(a.MarketAt)
	if !validInventory(a) || !market.After(old.Market) {
		return
	}
	current.Market, current.Codes = market, nil
	current.Epoch, current.Coverage, current.Excluded = a.MarketEpoch, a.MarketCoverage, a.MarketExclusions
	for _, w := range a.Inventory {
		if !w.Active || slices.Contains(a.MarketExclusions, w.Code) {
			continue
		}
		current.Codes = append(current.Codes, w.Code)
		if !old.Market.IsZero() && old.Epoch == a.MarketEpoch && old.Coverage == a.MarketCoverage && !slices.Contains(old.Excluded, w.Code) && !slices.Contains(old.Codes, w.Code) {
			push(entry{Topic: "discovery", Epoch: a.MarketEpoch, Coverage: a.MarketCoverage, Account: a.ID, Code: w.Code, At: market, Key: fmt.Sprintf("discovery/%s/%s/%d", a.ID, w.Code, market.UnixMicro())})
		}
	}
}

func validInventory(a mp.PartnerAccount) bool {
	if a.MarketEpoch == "" || a.MarketCoverage == "" || a.InventoryStale || a.HasWidgetSource == nil || !*a.HasWidgetSource || instant(a.MarketAt).IsZero() {
		return false
	}
	for _, w := range a.Inventory {
		if slices.Contains(a.MarketExclusions, w.Code) {
			continue
		}
		if w.StatusUnknown || w.Code == "" {
			return false
		}
	}
	return true
}
func confirmedRenewal(h mp.PartnerLicenseChange, until string) bool {
	prev, end := instant(h.PreviousUntil), instant(h.LicenseUntil)
	return h.ID != "" && !prev.IsZero() && end.After(prev) && day(end).Equal(date(until))
}
