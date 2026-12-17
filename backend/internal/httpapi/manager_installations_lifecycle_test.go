package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func TestManagerInstallationLifecycleDTO(t *testing.T) {
	instant := time.Date(2026, 12, 17, 20, 30, 0, 0, time.FixedZone("MSK", 3*3600))
	row := wire.Installation{InstalledAt: instant, ReinstallCount: new(0), WidgetVersion: new("2.0.11"), WidgetVersionObservedAt: &instant,
		FirstInstalledAt: &instant, LastConnectedAt: &instant,
		Disconnect: &wire.InstallationDisconnect{Status: "review", Reason: new("widget_row_absent"), ReceivedAt: &instant},
	}
	item := toManagerInstallationDTO(&row)
	if item.Disconnect == nil || item.Disconnect.Status != "review" || item.Disconnect.Reason != "widget_row_absent" || item.Review.Reviewed ||
		item.WidgetVersion == nil || *item.WidgetVersion != "2.0.11" || item.WidgetVersionObservedAt == nil || item.WidgetVersionObservedAt.Location() != time.UTC {
		t.Fatalf("lost version or conflated reviews: %+v", item)
	}
	raw, err := json.Marshal(item)
	if err != nil || !strings.Contains(string(raw), `"reinstall_count":0`) || !strings.Contains(string(raw), `"received_at":"2026-12-17T17:30:00Z"`) {
		t.Fatal("explicit zero and UTC times must be preserved")
	}
	legacy, err := json.Marshal(toManagerInstallationDTO(&wire.Installation{}))
	if err != nil || strings.Contains(string(legacy), "reinstall_count") || strings.Contains(string(legacy), "disconnect") {
		t.Fatal("old API invented new fields")
	}
}
