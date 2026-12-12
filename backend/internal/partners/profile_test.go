package partners

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
)

type partyTransport func(*http.Request) (*http.Response, error)

func (f partyTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

const exampleParty = `{"suggestions":[{"value":"ООО Пример","data":{"inn":"9900000017","kpp":"990000001","ogrn":"9900000000001",
  "state":{"status":"ACTIVE"},"branch_type":"MAIN","address":{"value":"Город"},"extra":"must not be stored"}}]}`

func partyResponse(body string) *http.Response {
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}
}

func TestLegalLookup(t *testing.T) {
	s := new(Service)
	token := uuid.NewString()
	s.ConfigureLegal(token)
	for _, test := range []struct {
		body string
		want error
	}{
		{exampleParty, nil},
		{`{"suggestions":[]}`, ErrInvalid},
		{`{}`, ErrLegalUnavailable},
		{strings.Replace(exampleParty, "9900000017", "9900000024", 1), ErrLegalUnavailable},
		{strings.Replace(exampleParty, "MAIN", "BRANCH", 1), ErrLegalUnavailable},
		{exampleParty + "garbage", ErrLegalUnavailable},
	} {
		s.legal.client.Transport = partyTransport(func(req *http.Request) (*http.Response, error) {
			if req.URL.String() != partyURL || req.Method != http.MethodPost || req.Header.Get("Authorization") != "Token "+token {
				t.Fatal("unexpected party request")
			}
			var data map[string]any
			if json.NewDecoder(req.Body).Decode(&data) != nil || len(data) != 3 || data["query"] != "9900000017" || data["branch_type"] != "MAIN" || data["count"] != float64(1) {
				t.Fatal("unexpected party request fields")
			}
			return partyResponse(test.body), nil
		})
		got, err := s.legal.find(t.Context(), "9900000017")
		if !errors.Is(err, test.want) {
			t.Fatalf("lookup: got %v, want %v", err, test.want)
		}
		if err == nil && (got.Name != "ООО Пример" || got.Address != "Город" || got.Status != "ACTIVE" || got.UpdatedAt.IsZero()) {
			t.Fatal("incomplete result")
		}
	}
	s.legal.client.Transport = partyTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.String() != partyURL {
			t.Fatal("followed unexpected redirect")
		}
		resp := partyResponse("")
		resp.StatusCode = http.StatusTemporaryRedirect
		resp.Header = http.Header{"Location": []string{"https://other.example.invalid"}}
		return resp, nil
	})
	if _, err := s.legal.find(t.Context(), "9900000017"); !errors.Is(err, ErrLegalUnavailable) {
		t.Fatalf("redirect: %v", err)
	}
}

func TestProfileVersionAndCredentials(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	if _, err := s.pool.Exec(ctx, `INSERT INTO employees(id,name,role,email) VALUES ($1,'Менеджер','viewer',$2)`, actor, actor.String()+"@example.invalid"); err != nil {
		t.Fatal(err)
	}
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil || p.Version != 1 || p.CredentialAt == nil || p.CredentialBy != "Менеджер" {
		t.Fatalf("creation metadata: %v", err)
	}
	in.Password = ""
	in.Name = "Новое название"
	in.Version = &p.Version
	key := uuid.NewString()
	updated, err := s.Save(ctx, actor, p.ID, in, key)
	if err != nil || updated.Version != 2 || updated.CredentialAt == nil || !updated.CredentialAt.Equal(*p.CredentialAt) {
		t.Fatalf("update metadata: %v", err)
	}
	replay, err := s.Save(ctx, actor, p.ID, in, key)
	if err != nil || replay.Version != 2 {
		t.Fatalf("replay: %v", err)
	}
	if _, err := s.Save(ctx, actor, p.ID, in, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale version: %v", err)
	}
	in.Version = &updated.Version
	in.Password = uuid.NewString()
	rotated, err := s.Save(ctx, actor, p.ID, in, uuid.NewString())
	if err != nil || rotated.CredentialAt == nil || !rotated.CredentialAt.After(*p.CredentialAt) || rotated.CredentialBy != "Менеджер" {
		t.Fatalf("rotation: %v", err)
	}
}

func TestProfileArchive(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := s.Login(ctx, in.Phones[0], in.Password, "127.0.0.1", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []struct{ add, clear string }{
		{`INSERT INTO partner_orders(partner_id,title,method,price,bonus,status) VALUES ($1,'PRO','invoice',20000,0,'pending')`, `UPDATE partner_orders SET status='cancelled' WHERE partner_id=$1`},
		{`INSERT INTO partner_approvals(partner_id,episode_id,title) VALUES ($1,gen_random_uuid(),'Example')`, `UPDATE partner_approvals SET status='rejected' WHERE partner_id=$1`},
	} {
		if _, err = s.pool.Exec(ctx, stmt.add, p.ID); err != nil {
			t.Fatal(err)
		}
		if err = s.Archive(ctx, actor, p.ID, uuid.NewString()); !errors.Is(err, ErrConflict) {
			t.Fatalf("open item: %v", err)
		}
		if _, err = s.pool.Exec(ctx, stmt.clear, p.ID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = s.pool.Exec(ctx, `INSERT INTO partner_orders(partner_id,episode_id,title,method,price,bonus,status,expires_at)
 VALUES($1,NULL,'PRO','card',20000,0,'pending',now()-interval '1 day'),
 ($1,gen_random_uuid(),'Widget','invoice',10000,0,'pending',now()-interval '1 day')`, p.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.pool.Exec(ctx, `UPDATE partners SET plan_synced_at=now() WHERE id=$1`, p.ID); err != nil {
		t.Fatal(err)
	}
	key := uuid.NewString()
	for range 2 {
		if err = s.Archive(ctx, actor, p.ID, key); err != nil {
			t.Fatal(err)
		}
	}
	var expired int
	if err = s.pool.QueryRow(ctx, `SELECT count(*) FROM partner_orders WHERE partner_id=$1 AND status='expired'`, p.ID).Scan(&expired); err != nil || expired != 2 {
		t.Fatalf("expired orders: %d, %v", expired, err)
	}
	if err = s.Archive(ctx, actor, uuid.New(), key); !errors.Is(err, ErrConflict) {
		t.Fatalf("wrong target: %v", err)
	}
	if _, err = s.Get(ctx, p.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get archived: %v", err)
	}
	if page, err := s.List(ctx, "", "", 0); err != nil || len(page.Items) != 0 {
		t.Fatalf("list archived: %v", err)
	}
	if _, err = s.Lookup(ctx, session.Value); !errors.Is(err, ErrUnauthenticated) {
		t.Fatalf("existing session: %v", err)
	}
	if _, err = s.Save(ctx, actor, p.ID, in, uuid.NewString()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("update archived: %v", err)
	}
	if _, err = s.Save(ctx, actor, uuid.Nil, in, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("reused identifiers: %v", err)
	}
	var queued bool
	if err = s.pool.QueryRow(ctx, `SELECT NOT enabled AND plan_synced_at IS NULL AND archived_at IS NOT NULL FROM partners WHERE id=$1`, p.ID).Scan(&queued); err != nil || !queued {
		t.Fatalf("archive must queue sync: %v", err)
	}
}

func TestRefreshLegal(t *testing.T) {
	s, actor, in := setup(t)
	ctx := t.Context()
	p, err := s.Save(ctx, actor, uuid.Nil, in, uuid.NewString())
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.RefreshLegal(ctx, actor, p.ID, uuid.NewString()); !errors.Is(err, ErrLegalUnavailable) {
		t.Fatalf("disabled: %v", err)
	}
	s.ConfigureLegal(uuid.NewString())
	calls := 0
	s.legal.client.Transport = partyTransport(func(*http.Request) (*http.Response, error) {
		calls++
		return partyResponse(exampleParty), nil
	})
	key := uuid.NewString()
	for _, k := range []string{key, key, uuid.NewString()} {
		got, err := s.RefreshLegal(ctx, actor, p.ID, k)
		if err != nil || got.Legal == nil || !got.LegalLookup || got.Legal.Name != "ООО Пример" {
			t.Fatalf("refresh: %v", err)
		}
	}
	if calls != 2 {
		t.Fatalf("upstream calls %d", calls)
	}
	s.legal.client.Transport = partyTransport(func(*http.Request) (*http.Response, error) {
		in.Password = ""
		in.INN = "9900000024"
		changed, err := s.Save(ctx, actor, p.ID, in, uuid.NewString())
		if err != nil || changed.Legal != nil {
			t.Fatalf("company change: %v", err)
		}
		return partyResponse(exampleParty), nil
	})
	if _, err = s.RefreshLegal(ctx, actor, p.ID, uuid.NewString()); !errors.Is(err, ErrConflict) {
		t.Fatalf("concurrent change: %v", err)
	}
	got, err := s.Get(ctx, p.ID)
	if err != nil || got.Legal != nil || got.INN != in.INN {
		t.Fatalf("stale legal information: %v", err)
	}
}
