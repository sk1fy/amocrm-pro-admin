package partners

import (
	"strings"
	"testing"
)

func TestIdentityValidation(t *testing.T) {
	for _, v := range []string{"9900000017", "990000001172"} {
		if !validINN(v) {
			t.Errorf("rejected %q", v)
		}
	}
	for _, v := range []string{"9900000018", "990000001182", "990000001171", "0000000000", "123", "99000000a7"} {
		if validINN(v) {
			t.Errorf("accepted %q", v)
		}
	}
	for _, v := range []string{"8 (000) 000-00-01", "+7 000 000 0001", "0000000001"} {
		if NormalizePhone(v) != "70000000001" {
			t.Errorf("rejected %q", v)
		}
	}
	for _, v := range []string{"+80000000001", "7a0000000001", "123", "700000000000"} {
		if NormalizePhone(v) != "" {
			t.Errorf("accepted %q", v)
		}
	}
	in := Input{Name: "Team", Contact: "Owner", INN: "9900000017", Email: "office@example.invalid", Password: strings.Repeat("x", 12)}
	for _, v := range [][]string{nil, {"70000000001", "8 (000) 000-00-01"}, {"70000000001", "70000000002", "70000000003", "70000000004", "70000000005"}} {
		in.Phones = v
		if _, err := in.normalized(true); err == nil {
			t.Errorf("accepted %q", v)
		}
	}
	in.Phones = []string{"70000000001"}
	in.Password = ""
	if _, err := in.normalized(true); err == nil {
		t.Error("created without password")
	}
	if _, err := in.normalized(false); err != nil {
		t.Error(err)
	}
}
