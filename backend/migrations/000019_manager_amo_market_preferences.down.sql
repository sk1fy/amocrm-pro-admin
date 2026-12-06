-- Policy changes take this same lock. Check the state only after any
-- outstanding activation has committed or rolled back.
LOCK TABLE manager_market_imports IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM manager_market_preferences_state WHERE enabled)
       OR EXISTS (SELECT 1 FROM manager_market_owned_codes)
       OR EXISTS (SELECT 1 FROM manager_market_preferences)
       OR EXISTS (SELECT 1 FROM manager_market_preference_receipts) THEN
        RAISE EXCEPTION 'amoMarket preferences must be preserved after use';
    END IF;
END $$;

DROP VIEW manager_market_effective_widgets;
DROP TABLE manager_market_preference_receipts;
DROP TABLE manager_market_preferences;
DROP TABLE manager_market_owned_codes;
DROP TABLE manager_market_preferences_state;
