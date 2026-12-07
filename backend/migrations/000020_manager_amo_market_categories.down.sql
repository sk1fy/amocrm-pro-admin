LOCK TABLE manager_market_imports IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM manager_market_preference_receipts WHERE result ? 'code')
       OR EXISTS (SELECT 1 FROM manager_market_category_assignments)
       OR EXISTS (SELECT 1 FROM manager_market_categories
                  WHERE deleted OR updated_at <> created_at OR id LIKE 'custom:%')
       -- Imported codes use their raw values as names. Backfill cannot restore a code absent from the projection.
       OR EXISTS (SELECT 1 FROM manager_market_categories c
                  WHERE c.name=c.id AND NOT EXISTS
                    (SELECT 1 FROM manager_market_widgets w WHERE w.category=c.id))
       -- Backfill visits raw codes in order and must recreate the same canonical code.
       OR EXISTS (SELECT 1 FROM manager_market_categories c
                  JOIN manager_market_categories canonical ON canonical.id=c.merged_into
                  WHERE c.name=c.id AND canonical.name=canonical.id AND c.id < canonical.id) THEN
        RAISE EXCEPTION 'amoMarket categories must be preserved after use';
    END IF;
END $$;

CREATE OR REPLACE VIEW manager_market_effective_widgets AS
SELECT w.code,w.name,w.category,
    CASE WHEN NOT s.enabled THEN w.mark WHEN own.code IS NOT NULL THEN 'ours'
         ELSE COALESCE(p.mark,'unknown') END AS mark,
    s.enabled AND COALESCE(p.in_portrait,false) AS in_portrait,
    COALESCE(p.version,1) AS version
FROM manager_market_widgets w
CROSS JOIN manager_market_preferences_state s
LEFT JOIN manager_market_owned_codes own USING(code)
LEFT JOIN manager_market_preferences p USING(code);

DROP TRIGGER manager_market_widget_category ON manager_market_widgets;
DROP FUNCTION register_manager_market_widget_category();
DROP FUNCTION register_manager_market_category(text);
DROP TABLE manager_market_category_assignments;
DROP TABLE manager_market_categories;
