package partners

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

const cabinet = "https://partners.example.invalid/part/"

func TestNoticeTemplates(t *testing.T) {
	p := Partner{ID: uuid.New(), Enabled: true, Pro: true, Notifications: map[string]bool{"referral": true, "discovery": true, "billing": true, "seats": true}}
	private := Delivery{partner: p.ID, Chat: 1}
	group := Delivery{partner: p.ID, Chat: -1, Group: true}
	n := Notice{PartnerID: p.ID, Accessible: true, PublicWidget: "Тест", Deadline: time.Date(2027, 1, 1, 22, 0, 0, 0, time.UTC), Before: 2, After: 5, Operation: "credit", EligibleTOP: true,
		Facts: NoticeFacts{Account: "fixture.amocrm.test", Widget: "Тест", Client: "Анна", Phone: "123456", Amount: "999", Balance: "888", Event: "raw", Deadline: "raw"}}
	var events []Notice
	for _, r := range noticeRules {
		n.Topic = r.topic
		if r.topic == "quiet" {
			continue
		}
		events = append(events, n)
		for _, d := range []Delivery{private, group} {
			m, ok := d.RenderNotice(cabinet, p, n)
			if !ok || m.URL != cabinet+"?section="+r.section || m.Button != "Открыть в кабинете" || m.Text == "" {
				t.Fatalf("%s %+v", r.topic, m)
			}
			for _, token := range []string{"Анна", "123456", "999", "888", "raw"} {
				want := !d.Group && r.topic == "referral" && (token == "Анна" || token == "123456")
				if strings.Contains(m.Text, token) != want {
					t.Fatalf("%s %s", r.topic, m.Text)
				}
			}
			if r.topic == "renewal" && !strings.Contains(m.Text, "02.01.2027 01:00 МСК") {
				t.Fatal(m.Text)
			}
		}
	}
	for _, d := range []Delivery{group, private} {
		m, ok := d.RenderDigest(cabinet, p, events)
		if !ok || len(strings.Split(m.Text, "\n")) != 11 || strings.Contains(m.Text, "Анна") || strings.Contains(m.Text, "fixture") {
			t.Fatal(m)
		}
	}
	n.Topic = "referral"
	n.OverLimit = true
	if _, ok := private.RenderNotice(cabinet, p, n); ok {
		t.Fatal("limit notice after unlocking")
	}
	n.Accessible = false
	p.CabinetType = TrialPro
	if m, ok := private.RenderNotice(cabinet, p, n); !ok || !strings.Contains(m.Text, "после оплаты PRO") {
		t.Fatal(m)
	}
	n.PlaceOffers = []int{3}
	if m, ok := private.RenderNotice(cabinet, p, n); !ok || !strings.Contains(m.Text, "Добавьте 3 места") {
		t.Fatal(m)
	}
	n.PlaceOffers = nil
	p.CabinetType = PaidPro
	if m, ok := private.RenderNotice(cabinet, p, n); !ok || strings.Contains(m.Text, "Добавьте") {
		t.Fatal(m)
	}
	n.PlaceOffers = []int{3, 5}
	for _, pro := range []bool{true, false} {
		p.Pro = pro
		p.Notifications["referral"] = false
		m, ok := private.RenderNotice(cabinet, p, n)
		if !ok || strings.Contains(m.Text, "fixture") || strings.Contains(m.Text, "Анна") || strings.Contains(m.Text, "3 или 5") != pro {
			t.Fatal(m)
		}
	}
	n.OverLimit = false
	n.Accessible = true
	n.Topic = "subscription"
	if m, ok := private.RenderNotice(cabinet, p, n); !ok || strings.Contains(m.Text, "TOP") {
		t.Fatal(m)
	}
	n.Topic = "pro_expiry"
	n.Final = true
	n.Expired = true
	n.Trial = true
	private.final = true
	if m, ok := private.RenderNotice(cabinet, p, n); !ok || !strings.Contains(m.Text, "Пробный PRO завершён") {
		t.Fatal(m)
	}
	p.Pro = true
	if _, ok := group.RenderNotice(cabinet, p, n); ok {
		t.Fatal("group received final notice")
	}
	if _, ok := private.RenderDigest(cabinet, p, []Notice{n}); ok {
		t.Fatal("final in digest")
	}
}

func TestRejectStaleNotices(t *testing.T) {
	p := Partner{ID: uuid.New(), Enabled: true, Notifications: map[string]bool{"removed": false, "referral": true}}
	d := Delivery{partner: p.ID, Chat: 1}
	list := []Notice{
		{PartnerID: uuid.New(), Topic: "phone", Accessible: true},
		{PartnerID: p.ID, Topic: "phone"},
		{PartnerID: p.ID, Topic: "removed", Accessible: true},
		{PartnerID: p.ID, Topic: "referral", Accessible: true},
		{PartnerID: p.ID, Topic: "quiet", Accessible: true},
		{PartnerID: p.ID, Topic: "unknown", Accessible: true},
	}
	for _, n := range list {
		if _, ok := d.RenderNotice(cabinet, p, n); ok {
			t.Fatalf("unexpected %s", n.Topic)
		}
	}
	if _, ok := d.RenderDigest(cabinet, p, list); ok {
		t.Fatal("empty digest")
	}
	n := Notice{PartnerID: p.ID, Topic: "phone", Accessible: true}
	for _, bad := range []string{"http://example.invalid", "https://x.invalid/?token=x", "https://user@x.invalid/"} {
		if _, ok := d.RenderNotice(bad, p, n); ok {
			t.Fatal(bad)
		}
	}
	d.partner = uuid.New()
	if _, ok := d.RenderNotice(cabinet, p, n); ok {
		t.Fatal("wrong binding")
	}
}

func TestGroupPublicFieldsAndMixedDigest(t *testing.T) {
	p := Partner{ID: uuid.New(), Enabled: true, Pro: true, Notifications: map[string]bool{"billing": true}}
	d := Delivery{partner: p.ID, Chat: -1, Group: true}
	n := Notice{Topic: "phone", PartnerID: p.ID, Accessible: true, PublicWidget: "Звонок +7 (000) 000-00-00", Facts: NoticeFacts{Account: "Анна 123", Widget: "Анна"}}
	if m, ok := d.RenderNotice(cabinet, p, n); !ok || strings.ContainsAny(m.Text, "0123456789") || strings.Contains(m.Text, "Анна") {
		t.Fatal(m)
	}
	n.PublicWidget = "Рубрикатор"
	if m, ok := d.RenderNotice(cabinet, p, n); !ok || !strings.Contains(m.Text, n.PublicWidget) {
		t.Fatal(m)
	}
	events := []Notice{{Topic: "billing", PartnerID: p.ID, Operation: "payment"}, {Topic: "pro_expiry", PartnerID: p.ID, Deadline: time.Now().Add(time.Hour)}}
	m, ok := d.RenderDigest(cabinet, p, events)
	if !ok || m.URL != cabinet+"?section=operations" || !strings.Contains(m.Text, "21:00–09:00 МСК") {
		t.Fatal(m)
	}
}
