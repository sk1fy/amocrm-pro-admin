package partnernotify

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Journal struct {
	Pool             *pgxpool.Pool
	Collect, Deliver bool
}

type Receipt struct {
	ID       uuid.UUID `json:"id"`
	Binding  uuid.UUID `json:"binding_id"`
	Topic    string    `json:"topic"`
	Chat     string    `json:"chat"`
	Status   string    `json:"status"`
	Reason   string    `json:"reason"`
	Attempts int       `json:"attempts"`
	Occurred time.Time `json:"occurred_at"`
	Created  time.Time `json:"created_at"`
	Updated  time.Time `json:"updated_at"`
	Due      time.Time `json:"due_at"`
}

type Report struct {
	Observed  time.Time  `json:"observed_at"`
	Collect   bool       `json:"collect"`
	Deliver   bool       `json:"deliver"`
	Pending   int64      `json:"pending"`
	Sending   int64      `json:"sending"`
	Oldest    *time.Time `json:"oldest_at"`
	Failed    int64      `json:"failed"`
	Cancelled int64      `json:"cancelled"`
	Unknown   int64      `json:"unknown"`
	Items     []Receipt  `json:"items"`
	Next      *uuid.UUID `json:"next_cursor"`
}

var ErrFilter = errors.New("invalid journal filter")

// Read uses one snapshot for both the queue and the page. Never select the
// event key, reference, Telegram recipient or arbitrary diagnostic text.
func (j Journal) Read(ctx context.Context, status string, cursor *uuid.UUID) (Report, error) {
	out := Report{Collect: j.Collect, Deliver: j.Deliver}
	switch status {
	case "", "pending", "sending", "sent", "cancelled", "failed", "unknown":
	default:
		return out, ErrFilter
	}
	if j.Pool == nil {
		return out, errors.New("journal unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	err := pgx.BeginTxFunc(ctx, j.Pool, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT now(),count(*) FILTER (WHERE status='pending'), count(*) FILTER (WHERE status='sending'),
 min(created_at) FILTER (WHERE status IN ('pending','sending')),
 count(*) FILTER (WHERE status='failed'),count(*) FILTER (WHERE status='cancelled'),count(*) FILTER (WHERE status='unknown')
 FROM partner_notices WHERE status IN ('pending','sending') OR
 (status IN ('cancelled','failed','unknown') AND updated_at >= now()-interval '24 hours')`).Scan(&out.Observed, &out.Pending, &out.Sending, &out.Oldest, &out.Failed, &out.Cancelled, &out.Unknown); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT id,binding_id,topic,chat_kind,status,
 CASE WHEN reason IN ('source','verification','profile','changed','authorization','inactive','route_changed','superseded','ineligible','blocked','rejected','unconfirmed','temporary','limited','preparing','handoff','disconnected','interrupted','late_confirmation','disabled','before_binding') THEN reason
 WHEN reason='' AND status IN ('pending','sent') THEN '' ELSE 'other' END,
 attempts,occurred_at,created_at,updated_at,due_at FROM partner_notices
 WHERE ($1='' OR status=$1) AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM partner_notices WHERE id=$2))
 ORDER BY created_at DESC,id DESC LIMIT 26`, status, cursor)
		if err != nil {
			return err
		}
		out.Items, err = pgx.CollectRows(rows, pgx.RowToStructByPos[Receipt])
		if len(out.Items) > 25 {
			out.Items = out.Items[:25]
			out.Next = &out.Items[24].ID
		}
		return err
	})
	return out, err
}
