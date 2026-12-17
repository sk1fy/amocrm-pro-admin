package api

import (
	"slices"
	"testing"

	"github.com/getkin/kin-openapi/openapi3"
)

func TestManagerWidgetLifecycleContract(t *testing.T) {
	browser, err := openapi3.NewLoader().LoadFromFile("openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	owner, err := LoadPlatformContract()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"FreeWidgetProfile", "FreeWidgetSummary", "FreeWidgetOffer", "FreeWidgetCycle"} {
		t.Run(name, func(t *testing.T) {
			assertManagerProductSchema(t, browser.Components.Schemas[name].Value, owner.Components.Schemas[name].Value)
		})
	}
	for record, fields := range map[string][]string{
		"AccountDetail": {"widget_license", "free_widget_profile"},
		"Installation": {"widget_version", "widget_version_observed_at", "first_installed_at",
			"last_connected_at", "disconnect_received_at", "reinstall_count", "observed_at", "disconnect"},
	} {
		public := browser.Components.Schemas["Manager"+record].Value
		private := owner.Components.Schemas[record].Value
		for _, name := range fields {
			t.Run(record+"/"+name, func(t *testing.T) {
				if public.Properties[name] == nil || private.Properties[name] == nil ||
					slices.Contains(public.Required, name) || slices.Contains(private.Required, name) {
					t.Fatal("lifecycle observation must be optional in both contracts")
				}
				assertManagerProductSchema(t, public.Properties[name].Value, private.Properties[name].Value)
			})
		}
	}
}
