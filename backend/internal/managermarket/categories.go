package managermarket

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

var ErrCategoryInUse = errors.New("amoMarket category in use")

type Category struct {
	Code        string `json:"code"`
	Name        string `json:"name"`
	WidgetCount int    `json:"widget_count"`
}

type CategoryChange struct {
	Action     string `json:"action"`
	Revision   int64  `json:"revision"`
	Code       string `json:"code,omitempty"`
	Name       string `json:"name,omitempty"`
	WidgetCode string `json:"widget_code,omitempty"`
}

type CategoryResult struct {
	Code string `json:"code"`
}

const observedMarketWidget = `EXISTS (SELECT 1 FROM manager_market_observations o WHERE o.widget_code=w.code)`

func readCategories(ctx context.Context, tx pgx.Tx) ([]Category, error) {
	rows, err := tx.Query(ctx, `
		SELECT c.id,c.name,COALESCE(counts.total,0)
		FROM manager_market_categories c
		LEFT JOIN (
			SELECT w.category,count(*) AS total FROM manager_market_effective_widgets w
			WHERE w.category IS NOT NULL AND `+observedMarketWidget+` GROUP BY w.category
		) counts ON counts.category=c.id
		WHERE c.merged_into IS NULL AND NOT c.deleted
		ORDER BY lower(c.name),c.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (Category, error) {
		var category Category
		err := row.Scan(&category.Code, &category.Name, &category.WidgetCount)
		return category, err
	})
}

func (change CategoryChange) valid() bool {
	if change.Revision < 0 || (change.Code != "" && !validText(change.Code, 100)) {
		return false
	}
	switch change.Action {
	case "create":
		return change.Code == "" && change.WidgetCode == "" && validText(change.Name, 100)
	case "rename":
		return change.Code != "" && change.WidgetCode == "" && validText(change.Name, 100)
	case "delete":
		return change.Code != "" && change.WidgetCode == "" && change.Name == ""
	case "assign":
		return widgetCode.MatchString(change.WidgetCode) && change.Name == ""
	default:
		return false
	}
}

func (s *Store) ChangeCategory(ctx context.Context, sessions *auth.Service, audits *audit.Store,
	sessionID, commandID uuid.UUID, change CategoryChange, event audit.Event,
) (CategoryResult, error) {
	var result CategoryResult
	change.Name = strings.TrimSpace(change.Name)
	if commandID == uuid.Nil || !change.valid() {
		return result, ErrInvalid
	}
	fingerprint, err := json.Marshal(change)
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
	actor, err := sessions.ManagerActorForWrite(ctx, tx, sessionID)
	if err != nil {
		return result, err
	}
	if !slices.Contains(actor.Account.ManagerGrants, auth.GrantClientsRead) ||
		!slices.Contains(actor.Account.ManagerGrants, auth.GrantCatalogManage) {
		return result, ErrPreferenceDenied
	}

	var recordedHash, recordedResult []byte
	err = tx.QueryRow(ctx, `SELECT request_hash,result FROM manager_market_preference_receipts
		WHERE employee_id=$1 AND command_id=$2`, actor.EmployeeID, commandID).Scan(&recordedHash, &recordedResult)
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

	var revision int64
	if err := tx.QueryRow(ctx, `SELECT `+marketRevision+` FROM manager_market_imports`).Scan(&revision); err != nil {
		return result, err
	}
	if change.Revision != revision {
		return result, ErrSnapshotChanged
	}
	mutation, err := applyCategoryChange(ctx, tx, change)
	if err != nil {
		return result, err
	}
	result.Code = mutation.code
	if mutation.changed {
		if err := advancePreferenceRevision(ctx, tx); err != nil {
			return result, err
		}
		event.EmployeeID, event.ActorEmail = &actor.EmployeeID, actor.Account.Email
		event.Action, event.ObjectType, event.ObjectRef = "amo_market.category."+change.Action, "amo_market_category", mutation.subject
		if change.Action == "assign" {
			event.ObjectType = "amo_market_widget"
		}
		event.Metadata = map[string]any{
			"before": mutation.before, "name": change.Name, "category_code": result.Code, "command_id": commandID.String(),
		}
		if err := audits.RecordTx(ctx, tx, event); err != nil {
			return result, err
		}
	}
	if _, err := tx.Exec(ctx, `INSERT INTO manager_market_preference_receipts
		(employee_id,command_id,request_hash,result) VALUES($1,$2,$3,$4)`,
		actor.EmployeeID, commandID, digest[:], result); err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}

type categoryMutation struct {
	code    string
	subject string
	before  string
	changed bool
}

func applyCategoryChange(ctx context.Context, tx pgx.Tx, change CategoryChange) (categoryMutation, error) {
	const activeCategory = ` FROM manager_market_categories WHERE merged_into IS NULL AND NOT deleted`
	result := categoryMutation{code: change.Code, subject: change.Code}
	if change.Code != "" {
		err := tx.QueryRow(ctx, "SELECT name"+activeCategory+" AND id=$1", change.Code).Scan(&result.before)
		if errors.Is(err, pgx.ErrNoRows) {
			return result, ErrNotFound
		}
		if err != nil {
			return result, err
		}
	}

	switch change.Action {
	case "assign":
		result.subject = change.WidgetCode
		var overridden bool
		err := tx.QueryRow(ctx, `SELECT COALESCE(w.category,''),a.id IS NOT NULL
			FROM manager_market_effective_widgets w
			LEFT JOIN manager_market_category_assignments a ON a.id=w.code
			WHERE w.code=$1 AND `+observedMarketWidget, change.WidgetCode).Scan(&result.before, &overridden)
		if errors.Is(err, pgx.ErrNoRows) {
			return result, ErrNotFound
		}
		if err != nil || (overridden && result.before == change.Code) {
			return result, err
		}
		result.changed = true
		_, err = tx.Exec(ctx, `INSERT INTO manager_market_category_assignments (id,category_id)
			VALUES ($1,NULLIF($2,'')) ON CONFLICT(id) DO UPDATE SET category_id=EXCLUDED.category_id`,
			change.WidgetCode, change.Code)
		return result, err
	case "delete":
		var used bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM manager_market_effective_widgets w
			WHERE w.category=$1 AND `+observedMarketWidget+`)`, change.Code).Scan(&used)
		if err != nil {
			return result, err
		}
		if used {
			return result, ErrCategoryInUse
		}
		result.code, result.changed = "", true
		_, err = tx.Exec(ctx, "UPDATE manager_market_categories SET deleted=true WHERE id=$1", change.Code)
		return result, err
	case "create", "rename":
		var existing string
		err := tx.QueryRow(ctx, "SELECT id"+activeCategory+" AND lower(name)=lower($1) AND id<>$2",
			change.Name, change.Code).Scan(&existing)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return result, err
		}
		if change.Action == "create" {
			if existing != "" {
				result.code = existing
				return result, nil
			}
			result.code, result.changed = "custom:"+uuid.NewString(), true
			result.subject = result.code
			_, err = tx.Exec(ctx, "INSERT INTO manager_market_categories(id,name) VALUES($1,$2)", result.code, change.Name)
			return result, err
		}
		if existing != "" {
			result.code, result.changed = existing, true
			_, err = tx.Exec(ctx, "UPDATE manager_market_categories SET merged_into=$2 WHERE id=$1 OR merged_into=$1",
				change.Code, existing)
			return result, err
		}
		if result.before == change.Name {
			return result, nil
		}
		result.changed = true
		_, err = tx.Exec(ctx, "UPDATE manager_market_categories SET name=$2 WHERE id=$1", change.Code, change.Name)
		return result, err
	default:
		return result, ErrInvalid
	}
}
