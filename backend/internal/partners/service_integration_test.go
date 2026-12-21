package partners

import (
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func setup(t *testing.T) (*Service, uuid.UUID, Input) {
	t.Helper()
	pool := testkit.Postgres(t)
	if _, err := pool.Exec(t.Context(), `TRUNCATE partners,partner_login_failures CASCADE`); err != nil {
		t.Fatal(err)
	}
	return NewService(pool, 5*time.Second, 8*time.Hour, time.Hour, true), uuid.New(), Input{
		Name: "Team", Contact: "Owner", Email: "office@example.invalid", INN: "9900000017",
		Password: uuid.NewString(), Enabled: true, Phones: []string{"+7 (000) 000-00-01", "70000000002"},
	}
}

func TestDirectory(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	key := uuid.NewString()
	first, err := s.Save(ctx, actor, uuid.Nil, in, key)
	if err != nil {
		t.Fatal(err)
	}
	if first.Phones[0] != "70000000001" || first.LastLoginAt != nil {
		t.Fatal("invalid directory entry")
	}
	again, err := s.Save(ctx, actor, uuid.Nil, in, key)
	if err != nil || again.ID != first.ID {
		t.Fatalf("replay %v", err)
	}
	in.Password = uuid.NewString()
	if _, err := s.Save(ctx, actor, uuid.Nil, in, key); !errors.Is(err, ErrConflict) {
		t.Fatalf("changed password replay %v", err)
	}
	in.Phones = []string{"70000000003"}
	if _, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate INN %v", err)
	}
	in.INN = "9900000024"
	other, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	in.Phones = []string{"80000000002"}
	in.Password = ""
	if _, err := s.Save(ctx, actor, other.ID, in, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate phone %v", err)
	}
	original, err := s.Get(ctx, other.ID)
	if err != nil || original.Phones[0] != "70000000003" {
		t.Fatalf("rollback %v", err)
	}
	page, err := s.List(ctx, "owner", "", 1)
	if err != nil || len(page.Items) != 1 || page.NextCursor == "" {
		t.Fatalf("first page %v", err)
	}
	next, err := s.List(ctx, "owner", page.NextCursor, 1)
	if err != nil || len(next.Items) != 1 || next.NextCursor != "" || next.Items[0].ID == page.Items[0].ID {
		t.Fatalf("next page %v", err)
	}
	found, err := s.List(ctx, "8 (000) 000-00-02", "", 0)
	if err != nil || len(found.Items) != 1 || found.Items[0].ID != first.ID {
		t.Fatalf("phone search %v", err)
	}
}

func TestPartnerSessions(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	login := func() string {
		t.Helper()
		user, c, err := s.Login(ctx, in.Phones[0], in.Password, "127.0.0.1", nil)
		if err != nil {
			t.Fatal(err)
		}
		if user.LastLoginAt == nil || user.ID != p.ID || c.Name != CookieName || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode {
			t.Fatal("login metadata")
		}
		if current, err := s.Lookup(ctx, c.Value); err != nil || current.ID != p.ID {
			t.Fatalf("lookup %v", err)
		}
		return c.Value
	}
	revoked := func(token string) {
		t.Helper()
		if _, err := s.Lookup(ctx, token); !errors.Is(err, ErrUnauthenticated) {
			t.Fatalf("session still valid %v", err)
		}
	}
	if _, _, err := s.Login(ctx, in.Phones[1], in.Password, "127.0.0.1", nil); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("secondary login %v", err)
	}
	for range 5 {
		if _, _, err := s.Login(ctx, in.Phones[0], uuid.NewString(), "127.0.0.1", nil); !errors.Is(err, ErrUnauthenticated) {
			t.Fatalf("bad password %v", err)
		}
	}
	if _, _, err := s.Login(ctx, "80000000001", in.Password, "127.0.0.2", nil); !errors.Is(err, ErrRateLimited) {
		t.Fatalf("missing pause %v", err)
	}
	if _, err := s.pool.Exec(ctx, `UPDATE partner_login_failures SET expires_at=now()`); err != nil {
		t.Fatal(err)
	}
	a, b := login(), login()
	employee := auth.NewManagerService(s.pool, time.Second, time.Hour, time.Hour, true)
	if _, err := employee.Lookup(ctx, a); !errors.Is(err, auth.ErrUnauthenticated) {
		t.Fatalf("manager isolation %v", err)
	}
	if err := s.Logout(ctx, a); err != nil {
		t.Fatal(err)
	}
	revoked(a)
	if _, err := s.Lookup(ctx, b); err != nil {
		t.Fatal(err)
	}
	in.Password = uuid.NewString()
	if _, err := s.Save(ctx, actor, p.ID, in, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	revoked(b)
	c := login()
	password := in.Password
	in.Password = ""
	in.Phones[0] = "70000000003"
	if _, err := s.Save(ctx, actor, p.ID, in, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	revoked(c)
	in.Password = password
	d := login()
	in.Password = ""
	in.Enabled = false
	if _, err := s.Save(ctx, actor, p.ID, in, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	revoked(d)
	if _, _, err := s.Login(ctx, in.Phones[0], password, "127.0.0.1", nil); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("disabled %v", err)
	}
}

func TestPartnerTrial(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if p.Pro || p.TrialUsed {
		t.Fatal("unexpected grant")
	}
	for _, days := range []int{-1, 91} {
		if _, err := s.Trial(ctx, actor, p.ID, days, uuid.NewString()); !errors.Is(err, ErrInvalid) {
			t.Fatalf("invalid duration %v", err)
		}
	}
	key := uuid.NewString()
	grant, err := s.Trial(ctx, uuid.Nil, p.ID, 14, key)
	if err != nil || !grant.Pro || !grant.TrialUsed || grant.TrialUntil == nil {
		t.Fatalf("trial %v", err)
	}
	replay, err := s.Trial(ctx, uuid.Nil, p.ID, 14, key)
	if err != nil || !replay.TrialUntil.Equal(*grant.TrialUntil) {
		t.Fatalf("replay %v", err)
	}
	key = uuid.NewString()
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := s.Trial(ctx, actor, p.ID, 7, key)
			results <- err
		}()
	}
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	extended, err := s.Get(ctx, p.ID)
	if err != nil || extended.TrialUntil.Sub(*grant.TrialUntil) != 7*24*time.Hour {
		t.Fatalf("double grant %v", err)
	}
	if _, err := s.Trial(ctx, actor, p.ID, 8, key); !errors.Is(err, ErrConflict) {
		t.Fatalf("changed duration %v", err)
	}
	reset, err := s.Trial(ctx, actor, p.ID, 0, uuid.NewString())
	if err != nil || reset.Pro || !reset.TrialUsed || reset.TrialUntil != nil {
		t.Fatalf("reset %v", err)
	}
	if _, err := s.Trial(ctx, uuid.Nil, p.ID, 14, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("second trial %v", err)
	}
	if _, err := s.pool.Exec(ctx, `UPDATE partners SET paid_pro_until=now()+interval '1 year' WHERE id=$1`, p.ID); err != nil {
		t.Fatal(err)
	}
	paid, err := s.Trial(ctx, actor, p.ID, 0, uuid.NewString())
	if err != nil || !paid.Pro || paid.PaidProUntil == nil {
		t.Fatalf("paid access %v", err)
	}
	email := "accounting@example.invalid"
	updated, err := s.AccountingEmail(ctx, p.ID, email, uuid.NewString())
	if err != nil || updated.AccountingEmail != email || updated.Email != in.Email {
		t.Fatalf("accounting email %v", err)
	}
}

func TestPartnerActivityDeadlines(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	for _, remember := range []bool{false, true} {
		ttl := 8 * time.Hour
		if remember {
			ttl = 30 * time.Hour
		}
		_, c, err := s.Login(ctx, in.Phones[0], in.Password, "127.0.0.1", &remember)
		if err != nil {
			t.Fatal(err)
		}
		digest, err := auth.HashToken(c.Value)
		if err != nil {
			t.Fatal(err)
		}
		deadline := func(shift time.Duration) time.Time {
			t.Helper()
			var until time.Time
			if shift != 0 {
				if _, err := s.pool.Exec(ctx, `UPDATE partner_sessions SET expires_at=expires_at-$2::interval WHERE token_hash=$1`, digest, shift); err != nil {
					t.Fatal(err)
				}
			}
			err := s.pool.QueryRow(ctx, `SELECT expires_at FROM partner_sessions WHERE token_hash=$1`, digest).Scan(&until)
			if err != nil {
				t.Fatal(err)
			}
			return until
		}
		checkTTL := func(remaining time.Duration) {
			t.Helper()
			if remaining > ttl+time.Second || remaining < ttl-5*time.Second {
				t.Fatalf("unexpected session duration %v, want %v", remaining, ttl)
			}
		}
		checkTTL(time.Until(deadline(0)))
		before := deadline(ttl - time.Hour)
		if current, err := s.Lookup(ctx, c.Value); err != nil || !current.TracksActivity || current.ID != p.ID {
			t.Fatal("session not found")
		}
		if !deadline(0).Equal(before) {
			t.Fatal("read extended partner session")
		}
		renewed, err := s.Activity(ctx, c.Value)
		if err != nil || (renewed != nil) != remember {
			t.Fatalf("activity cookie mismatch: %v", err)
		}
		if remember && (renewed.Value != c.Value || renewed.MaxAge != 30*3600) {
			t.Fatal("remembered lifetime")
		}
		after := deadline(0)
		checkTTL(time.Until(after))
		if _, err := s.Activity(ctx, c.Value); err != nil || !deadline(0).Equal(after) {
			t.Fatal("activity not throttled")
		}
		deadline(ttl + time.Second)
		if _, err := s.Activity(ctx, c.Value); !errors.Is(err, ErrUnauthenticated) {
			t.Fatal("activity revived an expired session")
		}
		if _, err := s.Lookup(ctx, c.Value); !errors.Is(err, ErrUnauthenticated) {
			t.Fatal("expired session accepted")
		}
	}
	remember := true
	_, c, err := s.Login(ctx, in.Phones[0], in.Password, "127.0.0.1", &remember)
	if err != nil {
		t.Fatal(err)
	}
	in.Password = uuid.NewString()
	if _, err := s.Save(ctx, actor, p.ID, in, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Activity(ctx, c.Value); !errors.Is(err, ErrUnauthenticated) {
		t.Fatal("activity revived a revoked session")
	}
}

func TestPartnerNotificationAccess(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	for _, topic := range []string{"referral", "discovery", "seats", "billing"} {
		if _, err = s.Notification(ctx, p.ID, topic, true, uuid.NewString()); !errors.Is(err, ErrProRequired) {
			t.Fatalf("%s: %v", topic, err)
		}
	}
	if _, err = s.Notification(ctx, p.ID, "quiet", false, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Trial(ctx, uuid.Nil, p.ID, 14, uuid.NewString()); err != nil {
		t.Fatal(err)
	}
	key := uuid.NewString()
	for range 2 {
		saved, e := s.Notification(ctx, p.ID, "billing", true, key)
		if e != nil || !saved.Notifications["billing"] {
			t.Fatalf("missing setting: %v", e)
		}
	}
	if _, err = s.Notification(ctx, p.ID, "billing", false, key); !errors.Is(err, ErrConflict) {
		t.Fatal(err)
	}
}

func TestNotificationLifecycle(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	for _, stage := range []string{"basic", "trial", "expired", "paid"} {
		pro := stage == "trial" || stage == "paid"
		_, err = s.pool.Exec(ctx, `UPDATE partners SET trial_until=CASE WHEN $2='trial' THEN now()+interval '2 days' WHEN $2='expired' THEN now()-interval '1 day' END,
 paid_pro_until=CASE WHEN $2='paid' THEN now()+interval '15 days' END,
 notification_settings=notification_settings||'{"pro_expiry":false}'::jsonb WHERE id=$1`, p.ID, stage)
		if err != nil {
			t.Fatal(err)
		}
		for _, v := range []bool{true, false} {
			if _, err = s.Notification(ctx, p.ID, "pro_expiry", v, uuid.NewString()); !errors.Is(err, ErrInvalid) {
				t.Fatalf("%s mandatory: %v", stage, err)
			}
		}
		current, err := s.Get(ctx, p.ID)
		if err != nil {
			t.Fatal(err)
		}
		settings := current.NotificationSettings()
		if !settings["pro_expiry"] || len(settings) != 11 || settings["billing"] != (stage == "paid") {
			t.Fatalf("%s: %v", stage, settings)
		}
		for _, r := range noticeRules {
			if r.mandatory {
				continue
			}
			_, err = s.Notification(ctx, p.ID, r.topic, pro, uuid.NewString())
			if r.pro && !pro {
				if !errors.Is(err, ErrProRequired) {
					t.Fatalf("%s %s: %v", stage, r.topic, err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
		}
	}
}
