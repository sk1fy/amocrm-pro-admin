package partners

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestTelegramGroupRouting(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	s := NewService(pool, 4*time.Second, time.Hour, time.Hour, true)
	pass := uuid.NewString()
	p, err := s.Save(ctx, uuid.New(), uuid.Nil, Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: pass}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if err = s.ConfigureTelegram("fixture_bot", p.ID.String()+"=52"); err != nil {
		t.Fatal(err)
	}
	_, cookie, err := s.Login(ctx, p.Phones[0], pass, "127.0.0.1", nil)
	if err != nil {
		t.Fatal(err)
	}
	binding := uuid.New()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO partner_telegram(id,partner_id,bot,telegram_id,display_name,confirmed_at) VALUES ($1,$2,'fixture_bot',52,'Test',now())`, binding, p.ID)
	exec(`INSERT INTO partner_telegram_destinations(binding_id,chat_id) VALUES($1,52)`, binding)
	action := func(action string, id uuid.UUID, want error) Telegram {
		t.Helper()
		key := uuid.New()
		if action == "" {
			key = uuid.Nil
		}
		out, err := s.Telegram(ctx, p.ID, cookie.Value, key, TelegramCommand{action, id})
		if !errors.Is(err, want) {
			t.Fatalf("%s %v want %v", action, err, want)
		}
		return out
	}
	get := func() Telegram { return action("", uuid.Nil, nil) }
	denied := false
	var health error
	s.SetGroupVerifier(func(_ context.Context, v GroupProof) error {
		if health != nil {
			return health
		}
		if v.Owner != 52 || v.Title != "Рабочая группа" || v.Chat >= 0 || denied {
			return ErrConflict
		}
		return nil
	})
	owner, err := s.BotOwner(ctx, 52)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.GroupChoice(ctx, owner, BotCommand{Action: "pick", User: 52}); !errors.Is(err, ErrProRequired) {
		t.Fatal(err)
	}
	action("group", uuid.New(), ErrConflict)
	pro := func() { exec("UPDATE partners SET trial_until=now()+interval '1 day' WHERE id=$1", p.ID) }
	pro()
	var messageID int64
	pick := func(chat int64) uuid.UUID {
		t.Helper()
		o, err := s.BotOwner(ctx, 52)
		if err != nil {
			t.Fatal(err)
		}
		messageID += 2
		pickRequest := BotCommand{Action: "pick", User: 52, MessageID: messageID}
		n, err := s.GroupChoice(ctx, o, pickRequest)
		if err != nil {
			t.Fatal(err)
		}
		if replay, err := s.GroupChoice(ctx, o, pickRequest); err != nil || replay != n {
			t.Fatal("duplicate pick", err)
		}
		c := BotCommand{MessageID: messageID + 1, Action: "share", User: 52, Request: n, Chat: chat, Title: "Рабочая группа"}
		if _, err = s.GroupChoice(ctx, o, c); err != nil {
			t.Fatal(err)
		}
		if _, err = s.GroupChoice(ctx, o, c); !errors.Is(err, ErrDuplicateGroup) {
			t.Fatal("replay", err)
		}
		if get().ProposalID == nil {
			t.Fatal("missing choice")
		}
		return *get().ProposalID
	}
	original := *get().DestinationID
	id := pick(-123)
	denied = true
	action("group", id, ErrConflict)
	denied = false
	if *action("dismiss", id, nil).DestinationID != original {
		t.Fatal("cancellation changed route")
	}
	first := action("group", pick(-123), nil)
	if first.Destination != "group" || first.ProposalID != nil {
		t.Fatal("confirmation")
	}
	delivery := func(version uuid.UUID, final bool) (Delivery, error) {
		return s.ResolveDelivery(ctx, p.ID, binding, version, final)
	}
	if _, err = delivery(original, false); err == nil {
		t.Fatal("stale version")
	}
	d, err := delivery(*first.DestinationID, false)
	if err != nil || !d.Group || d.Chat != -123 {
		t.Fatal(err, d)
	}
	facts := NoticeFacts{"Событие", "example.invalid", "Виджет", "Завтра", "Имя", "Телефон", "100", "200"}
	if f := d.Fields(facts, true); f.Client != "" || f.Phone != "" || f.Amount != "" || f.Balance != "" || f.Account != facts.Account {
		t.Fatal("group fields")
	}
	health = errors.New("temporary failure")
	if err := s.checkGroups(ctx); err == nil || get().Destination != "group" {
		t.Fatal("temporary failure changed route")
	}
	health = ErrGroupRights
	if err := s.checkGroups(ctx); err != nil || get().Destination != "paused" {
		t.Fatal("revoked writing permissions", err)
	}
	health = nil
	next := action("group", pick(-456), nil)
	if err := s.GroupLost(ctx, -456, time.Now().Add(-time.Minute).Unix()); err != nil || get().Destination != "group" {
		t.Fatal("stale loss", err)
	}
	var second int64
	if err := pool.QueryRow(ctx, "SELECT floor(extract(epoch FROM created_at))::bigint FROM partner_telegram_destinations WHERE id=$1", next.DestinationID).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if err := s.GroupLost(ctx, -456, second); err != nil || get().Destination != "group" {
		t.Fatal("ambiguous event", err)
	}
	if err := s.GroupLost(ctx, -456, second+1); err != nil {
		t.Fatal(err)
	}
	if get().Destination != "paused" {
		t.Fatal("lost group")
	}
	if _, err = delivery(*next.DestinationID, false); err == nil {
		t.Fatal("fallback after loss")
	}
	if action("private", *next.DestinationID, nil).Destination != "private" {
		t.Fatal("return to private")
	}
	next = action("group", pick(-456), nil)
	stale := pick(-123)
	exec("UPDATE partners SET trial_until=now()-interval '1 hour' WHERE id=$1", p.ID)
	action("group", stale, ErrConflict)
	if _, err = delivery(*next.DestinationID, false); err == nil {
		t.Fatal("expired")
	}
	if d, err = delivery(*next.DestinationID, true); err != nil || d.Chat != 52 || d.Group {
		t.Fatal("final reminder", err)
	}
	pro()
	if get().Destination != "paused" {
		t.Fatal("automatic group resume")
	}
	action("private", *next.DestinationID, nil)
	action("disconnect", binding, nil)
	if _, err := s.BotOwner(ctx, 52); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if _, err = delivery(*next.DestinationID, true); err == nil {
		t.Fatal("revoked")
	}
}

func TestRegisteredPilot(t *testing.T) {
	ctx := t.Context()
	pool := testkit.Postgres(t)
	testkit.Reset(t, pool)
	s := NewService(pool, 4*time.Second, time.Hour, time.Hour, true)
	pass := uuid.NewString()
	p, err := s.Save(ctx, uuid.New(), uuid.Nil, Input{Name: "Fixture", Contact: "A", Email: "fixture@example.invalid", INN: "9900000017", Phones: []string{"70000000001"}, Enabled: true, Password: pass}, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	_, cookie, err := s.Login(ctx, p.Phones[0], pass, "127.0.0.1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.ConfigureRegistered("fixture_bot", map[uuid.UUID]bool{p.ID: true}); err != nil {
		t.Fatal(err)
	}
	pending, err := s.Telegram(ctx, p.ID, cookie.Value, uuid.New(), TelegramCommand{Action: "issue"})
	if err != nil || pending.State != "pending" {
		t.Fatal(err, pending.State)
	}
	confirm := func() (Telegram, error) {
		return s.Telegram(ctx, p.ID, cookie.Value, uuid.New(), TelegramCommand{"confirm", *pending.ID})
	}
	if _, err = confirm(); err == nil {
		t.Fatal("missing claim")
	}
	if err = s.StartTelegram(ctx, TelegramStart{Challenge: challenge(cookie.Value, *pending.ID), User: 52, Name: "Fixture"}); err != nil {
		t.Fatal(err)
	}
	out, err := confirm()
	if err != nil || out.State != "connected" {
		t.Fatal(err, out.State)
	}
	if _, err = s.BotOwner(ctx, 52); err != nil {
		t.Fatal(err)
	}
	if err = s.ConfigureRegistered("fixture_bot", map[uuid.UUID]bool{uuid.New(): true}); err != nil {
		t.Fatal(err)
	}
	if _, err = s.BotOwner(ctx, 52); err == nil {
		t.Fatal("removed pilot")
	}
}
