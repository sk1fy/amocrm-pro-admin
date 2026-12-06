package managermarket

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"regexp"
	"slices"

	"github.com/sk1fy/amocrm-pro-admin/internal/audit"
)

var catalogApproval = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$`)

type catalogPolicy struct {
	Version       int      `json:"version"`
	Approval      string   `json:"approval"`
	OwnedCodes    []string `json:"owned_codes"`
	LegacyPartner []string `json:"verified_legacy_partner_codes"`
}

func readCatalogPolicy(input io.Reader) (catalogPolicy, error) {
	var policy catalogPolicy
	const maximum = 2 << 20
	raw, err := io.ReadAll(io.LimitReader(input, maximum+1))
	if err != nil || len(raw) > maximum {
		return policy, ErrInvalid
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&policy); err != nil || decoder.Decode(new(json.RawMessage)) != io.EOF ||
		policy.Version != 1 || !catalogApproval.MatchString(policy.Approval) ||
		policy.OwnedCodes == nil || policy.LegacyPartner == nil || len(policy.OwnedCodes)+len(policy.LegacyPartner) > maxWidgets {
		return policy, ErrInvalid
	}
	codes := make(map[string]bool, len(policy.OwnedCodes)+len(policy.LegacyPartner))
	for _, group := range [][]string{policy.OwnedCodes, policy.LegacyPartner} {
		for _, code := range group {
			if !widgetCode.MatchString(code) || codes[code] {
				return policy, ErrInvalid
			}
			codes[code] = true
		}
	}
	slices.Sort(policy.OwnedCodes)
	return policy, nil
}

type CatalogPolicyResult struct {
	Changed        bool `json:"changed"`
	Owned          int  `json:"owned"`
	LegacyPartners int  `json:"legacy_partners"`
}

// ApplyCatalogPolicy enables editing only after an operator supplies a reviewed
// mapping. Each code must already belong to the observed public projection.
func (s *Store) ApplyCatalogPolicy(ctx context.Context, input io.Reader, audits *audit.Store, event audit.Event) (CatalogPolicyResult, error) {
	var result CatalogPolicyResult
	policy, err := readCatalogPolicy(input)
	if err != nil {
		return result, err
	}
	result.Owned = len(policy.OwnedCodes)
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
	var enabled bool
	if err := tx.QueryRow(ctx, "SELECT enabled FROM manager_market_preferences_state WHERE id").Scan(&enabled); err != nil {
		return result, err
	}
	var badCode bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS(
		SELECT FROM unnest($1::text[] || $2::text[]) AS candidate(code)
		WHERE NOT EXISTS (SELECT FROM manager_market_observations o WHERE o.widget_code=candidate.code)
		   OR (candidate.code=ANY($2) AND NOT EXISTS (
		       SELECT FROM manager_market_widgets w WHERE w.code=candidate.code AND w.mark='partner')))`,
		policy.OwnedCodes, policy.LegacyPartner).Scan(&badCode); err != nil {
		return result, err
	}
	if badCode {
		return result, ErrNotFound
	}
	var previous []string
	if err := tx.QueryRow(ctx, `SELECT ARRAY(SELECT code FROM manager_market_owned_codes ORDER BY code)`).Scan(&previous); err != nil {
		return result, err
	}
	ownershipChanged := !slices.Equal(policy.OwnedCodes, previous)
	if ownershipChanged {
		// Every changed ownership decision clears preferences; an old setting
		// must not reactivate when a code is given a different owner later.
		if _, err := tx.Exec(ctx, `INSERT INTO manager_market_preferences(code,version)
			SELECT code,2 FROM unnest($1::text[] || $2::text[]) AS changed(code)
			WHERE NOT (code=ANY($1) AND code=ANY($2))
			ON CONFLICT(code) DO UPDATE SET mark='unknown',in_portrait=false,
				version=manager_market_preferences.version+1`, policy.OwnedCodes, previous); err != nil {
			return result, err
		}
		if _, err := tx.Exec(ctx, "DELETE FROM manager_market_owned_codes WHERE NOT (code=ANY($1::text[]))", policy.OwnedCodes); err != nil {
			return result, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO manager_market_owned_codes(code) SELECT unnest($1::text[])
			ON CONFLICT(code) DO NOTHING`, policy.OwnedCodes); err != nil {
			return result, err
		}
	}
	// Only the first activation can carry old labels. Later manifests update
	// the ownership map and leave managers' independent choices intact.
	if !enabled && len(policy.LegacyPartner) > 0 {
		inserted, err := tx.Exec(ctx, `INSERT INTO manager_market_preferences(code,mark,version)
			SELECT unnest($1::text[]),'partner',2 ON CONFLICT(code) DO NOTHING`, policy.LegacyPartner)
		if err != nil {
			return result, fmt.Errorf("migrate verified amoMarket preferences: %w", err)
		}
		result.LegacyPartners = int(inserted.RowsAffected())
	}
	result.Changed = !enabled || ownershipChanged
	if !result.Changed {
		return result, nil
	}
	if _, err := tx.Exec(ctx, "UPDATE manager_market_preferences_state SET enabled=true WHERE id"); err != nil {
		return result, err
	}
	if err := advancePreferenceRevision(ctx, tx); err != nil {
		return result, err
	}
	event.Action, event.ObjectType = "amo_market.policy.apply", "amo_market_catalog"
	event.Metadata = map[string]any{
		"approval": policy.Approval, "owned_before": len(previous),
		"owned_after": result.Owned, "legacy_partners": result.LegacyPartners,
	}
	if err := audits.RecordTx(ctx, tx, event); err != nil {
		return result, err
	}
	return result, tx.Commit(ctx)
}
