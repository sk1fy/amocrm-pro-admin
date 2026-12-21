package partnernotify

import (
	"github.com/google/uuid"
	"testing"
	"time"
)

func TestEnvironment(t *testing.T) {
	id := uuid.New()
	const origin = "https://part.rkrs.ru"
	p, err := Configuration("production", "fixture_bot", origin, "", id.String(), "billing,phone")
	if err != nil || !p.permits(id, "billing") || p.permits(uuid.New(), "billing") || p.permits(id, "referral") || p.Base != origin+"/" {
		t.Fatal("pilot")
	}
	for _, in := range [][6]string{
		{"production", TestBot, origin, "", "all", "billing"},
		{"production", "fixture_bot", origin, "test", "all", "billing"},
		{"production", "fixture_bot", origin, "", "", "billing"},
		{"production", "fixture_bot", origin, "", "all", "bill"},
		{"production", "fixture_bot", testBase, "", "all", "billing"},
		{"test", TestBot, origin, "test", "", ""},
		{"", TestBot, testBase, "", "", ""},
	} {
		if _, err := Configuration(in[0], in[1], in[2], in[3], in[4], in[5]); err == nil {
			t.Fatal(in)
		}
	}
}
func TestPolicyOnResume(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	state(t, w, "pending", 1)
	w.Policy.Topics = map[string]bool{"billing": true}
	once(t, Dispatch{Worker: w, Base: testBase})
	state(t, w, "cancelled", 1)
	s.advance(time.Minute)
	s.install("2", "phone", false)
	collect(t, w)
	state(t, w, "cancelled", 2)
	w.Policy.Topics = nil
	collect(t, w)
	state(t, w, "pending", 0)
}
