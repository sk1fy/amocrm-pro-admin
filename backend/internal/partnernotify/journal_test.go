package partnernotify

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	mp "github.com/sk1fy/amocrm-pro-admin/internal/managerplatform"
	"github.com/sk1fy/amocrm-pro-admin/internal/partners"
)

func TestNoticeJournal(t *testing.T) {
	w, s, b := setup(t)
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	j := Journal{Pool: w.Pool, Collect: true}
	report, err := j.Read(t.Context(), "pending", nil)
	if err != nil || report.Pending != 1 || report.Oldest == nil || report.Items[0].Chat != "private" || report.Items[0].Binding != b || report.Deliver {
		t.Fatal(report, err)
	}
	_, err = w.Pool.Exec(t.Context(), `INSERT INTO partner_notices(partner_id,binding_id,destination_id,event_key,topic,reference,occurred_at,status,reason,due_at)
 SELECT partner_id,binding_id,destination_id,'sensitive/'||i,'phone','{"text":"sensitive"}',now(),'unknown','sensitive',now()
 FROM partner_notices CROSS JOIN generate_series(1,26) i WHERE binding_id=$1`, b)
	if err != nil {
		t.Fatal(err)
	}
	report, err = j.Read(t.Context(), "unknown", nil)
	if err != nil || len(report.Items) != 25 || report.Next == nil || report.Unknown != 26 || report.Pending != 1 {
		t.Fatal(report, err)
	}
	buf, err := json.Marshal(report)
	if err != nil || strings.Contains(string(buf), "sensitive") || report.Items[0].Reason != "other" {
		t.Fatal("leaked data")
	}
	last, err := j.Read(t.Context(), "unknown", report.Next)
	if err != nil || len(last.Items) != 1 || last.Next != nil {
		t.Fatal(last, err)
	}
	for _, r := range report.Items {
		if r.ID == last.Items[0].ID {
			t.Fatal("duplicate")
		}
	}
}

func TestPausedQueueRechecksPreferences(t *testing.T) {
	for _, offline := range []bool{false, true} {
		for _, collectorFirst := range []bool{false, true} {
			t.Run("offline="+strconv.FormatBool(offline)+"/collectorFirst="+strconv.FormatBool(collectorFirst), func(t *testing.T) {
				w, s, _ := setup(t)
				s.advance(time.Minute)
				s.install("1", "phone", false)
				collect(t, w)
				state(t, w, "pending", 1)
				if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET notification_settings='{"phone":false}'`); err != nil {
					t.Fatal(err)
				}
				if offline {
					s.scope.NoticeFacts = nil
				}
				scan := func() {
					err := w.Collect(t.Context())
					if offline && !errors.Is(err, mp.ErrUnavailable) || !offline && err != nil {
						t.Fatal(err)
					}
				}
				if collectorFirst {
					scan()
				}
				d := Dispatch{Worker: w, Base: testBase, Send: func(context.Context, uuid.UUID, partners.Delivery, partners.TelegramMessage) Result {
					t.Fatal("disabled event sent")
					return Result{}
				}}
				once(t, d)
				scan()
				once(t, d)
				report, err := (Journal{Pool: w.Pool}).Read(t.Context(), "", nil)
				if err != nil || report.Cancelled != 1 || len(report.Items) != 1 || report.Items[0].Reason != "disabled" {
					t.Fatal(collectorFirst, report, err)
				}
			})
		}
	}
}

func TestOfflineMixedDigest(t *testing.T) {
	w, s, _ := setup(t)
	s.advance(9 * time.Hour)
	s.install("1", "phone", false)
	s.install("2", "referral", false)
	collect(t, w)
	s.advance(12 * time.Hour)
	collect(t, w)
	state(t, w, "pending", 2)
	if _, err := w.Pool.Exec(t.Context(), `UPDATE partners SET notification_settings=notification_settings || '{"phone":false}'`); err != nil {
		t.Fatal(err)
	}
	facts := s.scope.NoticeFacts
	s.scope.NoticeFacts = nil
	calls := 0
	d := Dispatch{Worker: w, Base: testBase, Send: func(_ context.Context, _ uuid.UUID, _ partners.Delivery, m partners.TelegramMessage) Result {
		calls++
		if strings.Contains(m.Text, "Установка виджета") || !strings.Contains(m.Text, "Новый клиент по промокоду") {
			t.Fatal("wrong digest")
		}
		return Result{Status: "sent"}
	}}
	once(t, d)
	if calls != 0 {
		t.Fatal("sent without source")
	}
	report, err := (Journal{Pool: w.Pool}).Read(t.Context(), "", nil)
	if err != nil || report.Pending != 1 || report.Cancelled != 1 {
		t.Fatal(report, err)
	}
	for _, r := range report.Items {
		if r.Topic == "phone" && r.Reason != "disabled" || r.Topic == "referral" && r.Reason != "source" {
			t.Fatal(r)
		}
	}
	s.scope.NoticeFacts = facts
	s.advance(time.Minute)
	once(t, d)
	once(t, d)
	if calls != 1 {
		t.Fatal("unexpected delivery count", calls)
	}
}
