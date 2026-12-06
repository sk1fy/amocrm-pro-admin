package managermarket

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

var (
	ErrPreferencesDisabled = errors.New("amoMarket preferences disabled")
	ErrPreferenceVersion   = errors.New("amoMarket preference changed")
	ErrPreferenceReplay    = errors.New("amoMarket preference command already used")
	ErrPreferenceDenied    = errors.New("amoMarket preference access denied")
)

type PreferencePatch struct {
	Mark       *string `json:"mark,omitempty"`
	InPortrait *bool   `json:"in_portrait,omitempty"`
}

type PreferenceCommand struct {
	Code      string
	SessionID uuid.UUID
	ID        uuid.UUID
	Version   int64
	Patch     PreferencePatch
	Event     audit.Event
}

func lockMarketProjection(ctx context.Context, tx pgx.Tx) error {
	// Imports, edits and policy changes share the commit order of a read revision.
	_, err := tx.Exec(ctx, "LOCK TABLE manager_market_imports IN SHARE ROW EXCLUSIVE MODE")
	return err
}

func advancePreferenceRevision(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `UPDATE manager_market_preferences_state SET
		revision=nextval(pg_get_serial_sequence('manager_market_imports','revision')) WHERE id`)
	return err
}

func currentPreferences(ctx context.Context, tx pgx.Tx, code string) (Preferences, error) {
	var pref Preferences
	err := tx.QueryRow(ctx, `SELECT w.mark,w.in_portrait,w.version
		FROM manager_market_effective_widgets w WHERE w.code=$1 AND
		EXISTS (SELECT 1 FROM manager_market_observations o WHERE o.widget_code=w.code)`, code).
		Scan(&pref.Mark, &pref.InPortrait, &pref.Version)
	if errors.Is(err, pgx.ErrNoRows) {
		return Preferences{}, ErrNotFound
	}
	return pref, err
}

func changePreferences(current Preferences, patch PreferencePatch) (Preferences, error) {
	next := current
	if patch.Mark != nil {
		if current.Mark == "ours" || (*patch.Mark != "unknown" && *patch.Mark != "partner") {
			return Preferences{}, ErrInvalid
		}
		next.Mark = *patch.Mark
	}
	if patch.InPortrait != nil {
		if *patch.InPortrait && (current.Mark == "unknown" || next.Mark == "unknown") {
			return Preferences{}, ErrInvalid
		}
		next.InPortrait = *patch.InPortrait
	}
	if next.Mark == "unknown" {
		next.InPortrait = false
	}
	return next, nil
}

func (s *Store) SetPreferences(ctx context.Context, sessions *auth.Service, audits *audit.Store, cmd PreferenceCommand) (Preferences, error) {
	var result Preferences
	if !widgetCode.MatchString(cmd.Code) || cmd.ID == uuid.Nil || cmd.Version < 1 ||
		(cmd.Patch.Mark == nil && cmd.Patch.InPortrait == nil) {
		return result, ErrInvalid
	}
	fingerprint, err := json.Marshal(struct {
		Code    string
		Version int64
		Patch   PreferencePatch
	}{cmd.Code, cmd.Version, cmd.Patch})
	if err != nil {
		return result, err
	}
	digest := sha256.Sum256(fingerprint)

	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return result, err
	}
	defer rollback(tx, ctx)
	if err := lockMarketProjection(ctx, tx); err != nil {
		return result, err
	}
	actor, err := sessions.ManagerActorForWrite(ctx, tx, cmd.SessionID)
	if err != nil {
		return result, err
	}
	if !slices.Contains(actor.Account.ManagerGrants, auth.GrantClientsRead) ||
		!slices.Contains(actor.Account.ManagerGrants, auth.GrantCatalogManage) {
		return result, ErrPreferenceDenied
	}
	var enabled bool
	if err := tx.QueryRow(ctx, "SELECT enabled FROM manager_market_preferences_state WHERE id").Scan(&enabled); err != nil {
		return result, err
	}
	if !enabled {
		return result, ErrPreferencesDisabled
	}
	current, err := currentPreferences(ctx, tx, cmd.Code)
	if err != nil {
		return result, err
	}
	var recordedHash, recordedResult []byte
	err = tx.QueryRow(ctx, `SELECT request_hash,result FROM manager_market_preference_receipts
		WHERE employee_id=$1 AND command_id=$2`, actor.EmployeeID, cmd.ID).Scan(&recordedHash, &recordedResult)
	switch {
	case err == nil:
		if !bytes.Equal(recordedHash, digest[:]) {
			return result, ErrPreferenceReplay
		}
		err = json.Unmarshal(recordedResult, &result)
		return result, err
	case !errors.Is(err, pgx.ErrNoRows):
		return result, err
	}
	if current.Version != cmd.Version {
		return current, ErrPreferenceVersion
	}
	result, err = changePreferences(current, cmd.Patch)
	if err != nil {
		return result, err
	}
	if result != current {
		result.Version++
		manualMark := result.Mark
		if manualMark == "ours" {
			manualMark = "unknown"
		}
		if _, err := tx.Exec(ctx, `INSERT INTO manager_market_preferences(code,mark,in_portrait,version)
			VALUES($1,$2,$3,$4) ON CONFLICT(code) DO UPDATE SET
			mark=EXCLUDED.mark,in_portrait=EXCLUDED.in_portrait,version=EXCLUDED.version`,
			cmd.Code, manualMark, result.InPortrait, result.Version); err != nil {
			return result, fmt.Errorf("save amoMarket preference: %w", err)
		}
		if err := advancePreferenceRevision(ctx, tx); err != nil {
			return result, err
		}
		event := cmd.Event
		event.EmployeeID, event.ActorEmail = &actor.EmployeeID, actor.Account.Email
		event.Action, event.ObjectType, event.ObjectRef = "amo_market.preference.set", "amo_market_widget", cmd.Code
		event.Metadata = map[string]any{
			"before": current, "after": result, "command_id": cmd.ID.String(),
		}
		if err := audits.RecordTx(ctx, tx, event); err != nil {
			return result, err
		}
	}
	if _, err := tx.Exec(ctx, `INSERT INTO manager_market_preference_receipts
		(employee_id,command_id,request_hash,result) VALUES($1,$2,$3,$4)`,
		actor.EmployeeID, cmd.ID, digest[:], result); err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}
