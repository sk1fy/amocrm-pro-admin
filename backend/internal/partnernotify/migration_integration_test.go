package partnernotify

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/sk1fy/amocrm-pro-admin/internal/testkit"
)

func TestJournalUpgradeDoesNotRefreshOldReceipts(t *testing.T) {
	w, s, _ := setup(t)
	ctx := t.Context()
	s.advance(time.Minute)
	s.install("1", "phone", false)
	collect(t, w)
	tx, err := w.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, step := range []string{"down", "up"} {
		raw, err := os.ReadFile(filepath.Join(testkit.MigrationsDir(t), "000038_notice_journal."+step+".sql"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(ctx, string(raw)); err != nil {
			t.Fatal(err)
		}
	}
	var ok bool
	if err = tx.QueryRow(ctx, `SELECT chat_kind='private' AND updated_at=created_at FROM partner_notices`).Scan(&ok); err != nil || !ok {
		t.Fatal("history changed", err)
	}
	if err = tx.QueryRow(ctx, `UPDATE partner_notices SET status='sent' RETURNING updated_at>created_at`).Scan(&ok); err != nil || !ok {
		t.Fatal("timestamp trigger disabled", err)
	}
}
