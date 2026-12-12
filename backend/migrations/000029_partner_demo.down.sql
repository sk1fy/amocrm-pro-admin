DO $$
BEGIN
    IF EXISTS(SELECT FROM partners WHERE is_demo) THEN
        RAISE EXCEPTION 'demo accounts require partner isolation';
    END IF;
END $$;
DROP TRIGGER partner_demo_isolation ON partners;
DROP FUNCTION isolate_partner_demo();
ALTER TABLE partners DROP CONSTRAINT partner_demo_no_subscription, DROP COLUMN is_demo;
