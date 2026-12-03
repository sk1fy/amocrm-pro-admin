package managermarket

const mergeAccounts = `
INSERT INTO manager_market_accounts (id, amo_account_id, name, domain, export_at)
SELECT id, amo_account_id, name, domain, ($1::jsonb->>'export_at')::timestamptz
FROM jsonb_to_recordset($1::jsonb->'accounts') AS data(id uuid, amo_account_id bigint, name text, domain text)
ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, domain=EXCLUDED.domain, export_at=EXCLUDED.export_at
WHERE manager_market_accounts.export_at < EXCLUDED.export_at`

const mergeWidgets = `
INSERT INTO manager_market_widgets (code, name, category, mark, export_at)
SELECT code, name, category, mark, ($1::jsonb->>'export_at')::timestamptz
FROM jsonb_to_recordset($1::jsonb->'widgets') AS data(code text, name text, category text, mark text)
ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category,
mark=EXCLUDED.mark, export_at=EXCLUDED.export_at
WHERE manager_market_widgets.export_at < EXCLUDED.export_at`

const mergeObservations = `
WITH positives AS (
 SELECT account_id, widget_code, first_seen_at, observed_at
 FROM jsonb_to_recordset($1::jsonb->'observations')
   AS data(account_id uuid, widget_code text, first_seen_at timestamptz, observed_at timestamptz)
)
` + mergeObservedPresence

const mergeObservedPresence = `
INSERT INTO manager_market_observations (account_id, widget_code, first_seen_at, presence, observed_at)
SELECT p.account_id, p.widget_code, p.first_seen_at,
  CASE WHEN p.observed_at IS NULL THEN 'unknown'
       WHEN p.observed_at < a.complete_at THEN 'removed' ELSE 'current' END,
  CASE WHEN p.observed_at IS NOT NULL THEN greatest(p.observed_at,a.complete_at) END
FROM positives p JOIN manager_market_accounts a ON a.id=p.account_id
ON CONFLICT (account_id, widget_code) DO UPDATE SET
  first_seen_at=least(manager_market_observations.first_seen_at, EXCLUDED.first_seen_at),
  presence=CASE WHEN EXCLUDED.observed_at IS NOT NULL AND
    (manager_market_observations.observed_at IS NULL OR manager_market_observations.observed_at < EXCLUDED.observed_at
     OR (manager_market_observations.observed_at = EXCLUDED.observed_at AND EXCLUDED.presence = 'current'))
    THEN EXCLUDED.presence ELSE manager_market_observations.presence END,
  observed_at=greatest(manager_market_observations.observed_at, EXCLUDED.observed_at)
WHERE EXCLUDED.first_seen_at < manager_market_observations.first_seen_at OR
  (EXCLUDED.observed_at IS NOT NULL AND
   (manager_market_observations.observed_at IS NULL OR manager_market_observations.observed_at < EXCLUDED.observed_at
    OR (manager_market_observations.observed_at = EXCLUDED.observed_at
        AND manager_market_observations.presence = 'removed' AND EXCLUDED.presence = 'current')))`

const fullChecks = `
WITH full_checks AS (
 SELECT data.account_id, data.checked_at, data.widget_codes
 FROM jsonb_to_recordset(COALESCE(NULLIF($1::jsonb->'complete', 'null'::jsonb), '[]'::jsonb))
   AS data(account_id uuid, checked_at timestamptz, widget_codes jsonb)
)
`

const eligibleChecks = fullChecks + `, checks AS (
 SELECT full_checks.account_id, full_checks.checked_at, full_checks.widget_codes
 FROM full_checks JOIN manager_market_accounts AS a ON a.id=full_checks.account_id
 WHERE a.complete_at IS NULL OR a.complete_at < full_checks.checked_at
)
`

const completePresence = fullChecks + `, positives AS (
 SELECT full_checks.account_id, codes.code AS widget_code, full_checks.checked_at AS first_seen_at,
        full_checks.checked_at AS observed_at
 FROM full_checks CROSS JOIN LATERAL jsonb_array_elements_text(full_checks.widget_codes) AS codes(code)
)
` + mergeObservedPresence

const completeAbsence = eligibleChecks + `
UPDATE manager_market_observations AS observation SET presence='removed', observed_at=checks.checked_at
FROM checks
WHERE observation.account_id=checks.account_id AND observation.presence IN ('current','removed')
  AND observation.observed_at<checks.checked_at AND NOT (checks.widget_codes ? observation.widget_code)`

const completeWatermark = eligibleChecks + `
UPDATE manager_market_accounts AS a SET complete_at=checks.checked_at FROM checks WHERE a.id=checks.account_id`
