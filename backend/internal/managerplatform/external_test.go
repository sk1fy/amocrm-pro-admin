package managerplatform

import (
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/oapi-codegen/nullable"

	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func TestExternalLicenseAndNames(t *testing.T) {
	if !externalName(strings.Repeat("Я", 512)) || externalName(strings.Repeat("Я", 513)) || externalName("test\n") {
		t.Fatal("external names must be bounded by characters")
	}
	trial := wire.ExternalLicense{TariffId: new(7), PayType: new("trial"), TrialEnd: new(1_800_000_000)}
	if !validExternalLicense(trial) || !validExternalLicense(wire.ExternalLicense{}) {
		t.Fatal("trial and missing license must both be accepted")
	}
	for _, v := range []wire.ExternalLicense{
		{TariffId: new(MaxVersion + 1)},
		{PaidTill: new(-1)},
		{PayType: new("paid"), TrialEnd: trial.TrialEnd},
		{PayType: new(strings.Repeat("x", 65))},
	} {
		if validExternalLicense(v) {
			t.Error("accepted an invalid license")
		}
	}
}

func TestMixedDirectoryPagination(t *testing.T) {
	for _, tc := range []struct {
		name, query              string
		rows, external, attempts int
		next, available, valid   bool
	}{
		{"first", "limit=2", 2, 1, 1, true, true, true},
		{"short", "limit=2", 1, 1, 1, true, true, false},
		{"last", "limit=2&page=2&cursor=x", 1, 1, 1, false, true, true},
		{"extra cursor", "limit=2&page=2&cursor=x", 1, 1, 1, true, true, false},
		{"missing snapshot", "limit=2&page=2", 1, 1, 1, false, true, false},
		{"fallback", "", 3, 0, 0, false, false, true},
		{"impossible fallback", "", 3, 1, 0, false, false, false},
		{"impossible attempts", "", 3, 1, 2, false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			q, err := url.ParseQuery(tc.query)
			if err != nil {
				t.Fatal(err)
			}
			cursor := nullable.NewNullNullable[string]()
			if tc.next {
				cursor.Set("next")
			}
			if validDirectoryPage(q, strings.Repeat("a", 64), time.Now(), cursor, tc.rows, 3, tc.external, tc.attempts, tc.available) != tc.valid {
				t.Fatalf("expected valid=%t", tc.valid)
			}
		})
	}
}
