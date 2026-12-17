package managerplatform

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"
	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func TestRenewalActorProjection(t *testing.T) {
	id := uuid.New()
	for _, test := range []struct {
		name  string
		names map[uuid.UUID]string
		err   error
		want  string
	}{
		{"resolved", map[uuid.UUID]string{id: "Fixture manager"}, nil, "Fixture manager"},
		{"unavailable", nil, errors.New("unavailable"), ""},
		{"absent", map[uuid.UUID]string{}, nil, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			page := &wire.EventList{Items: []wire.Event{{Kind: wire.EventKindAccessRenewed, ActorId: &id}}}
			resolveRenewalActors(t.Context(), page, func(_ context.Context, ids []uuid.UUID) (map[uuid.UUID]string, error) {
				if len(ids) != 1 || ids[0] != id {
					t.Fatal("wrong lookup")
				}
				return test.names, test.err
			})
			raw, err := json.Marshal(page)
			if err != nil || strings.Contains(string(raw), id.String()) || strings.Contains(string(raw), "actor_id") {
				t.Fatalf("private identity escaped: %s (%v)", raw, err)
			}
			got := page.Items[0].ActorDisplay
			if (got == nil) != (test.want == "") || got != nil && *got != test.want {
				t.Fatal("unexpected renewal label")
			}
		})
	}
}

func TestTimelineRequiresExplicitDiagnostics(t *testing.T) {
	account := uuid.New()
	var page wire.EventList
	if err := json.Unmarshal([]byte(eventPageJSON(account, uuid.New())), &page); err != nil {
		t.Fatal(err)
	}
	page.Items[0].Kind = wire.EventKindDisconnectReview
	if validManagerEvents(&page, account, nil) || !validManagerEvents(&page, account, url.Values{"kind": {"disconnect_review"}}) {
		t.Fatal("diagnostic leaked to a legacy client or unavailable to explicit query")
	}
	page.Items[0].Kind = wire.EventKindInstalled
	page.Items[0].ActorId = new(uuid.New())
	if validManagerEvents(&page, account, nil) {
		t.Fatal("accepted manager identity outside renewal")
	}
}

func TestWidgetHintsNeedAnObservationForEachField(t *testing.T) {
	for _, test := range []struct {
		body  string
		valid bool
	}{
		{`{}`, true},
		{`{"widget_license":{"source":"widget","tariff_name":"Fixture","tariff_name_observed_at":"2026-12-17T09:17:00Z"}}`, true},
		{`{"widget_license":{"source":"widget","paid_till":"2027-01-01T00:00:00Z","paid_till_observed_at":"2026-12-17T09:17:00Z"}}`, true},
		{`{"widget_license":{"source":"widget","tariff_name":"Fixture"}}`, false},
		{`{"widget_license":{"source":"widget","paid_till_observed_at":"2026-12-17T09:17:00Z"}}`, false},
		{`{"widget_license":{"source":"widget","paid_till":"1970-01-01T00:00:00Z","paid_till_observed_at":"2026-12-17T09:17:00Z"}}`, false},
	} {
		var detail wire.AccountDetail
		if err := json.Unmarshal([]byte(test.body), &detail); err != nil || validWidgetLicense(&detail) != test.valid {
			t.Errorf("unexpected validation for %s, %v", test.body, err)
		}
	}
}
