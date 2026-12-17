package httpapi

import "testing"

func TestManagerInstallationFiltersAcceptHistoryStates(t *testing.T) {
	params, err := managerInstallationFilters("review=all&state=reauth_required&authorization=reauth_required&sort=last_connected_at&limit=50")
	if err != nil {
		t.Fatal(err)
	}
	if params.Review == nil || string(*params.Review) != "all" ||
		params.State == nil || string(*params.State) != "reauth_required" ||
		params.Authorization == nil || string(*params.Authorization) != "reauth_required" ||
		params.Sort == nil || string(*params.Sort) != "last_connected_at" ||
		params.Limit == nil || *params.Limit != 50 {
		t.Fatalf("unexpected parsed filters: %+v", params)
	}
	for _, raw := range []string{
		"state=current&state=removed",
		"review=all&review=reviewed",
		"sort=last_connected_at&sort=installed_at",
		"authorization=success",
		"state=reauth",
		"recovery=disconnected",
	} {
		if _, err := managerInstallationFilters(raw); err == nil {
			t.Fatalf("accepted invalid filters %q", raw)
		}
	}
}
