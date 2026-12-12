ALTER TABLE partners
    ADD COLUMN is_demo boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT partner_demo_no_subscription CHECK
      (NOT is_demo OR (trial_until IS NULL AND paid_pro_until IS NULL
                       AND NOT trial_used AND legal IS NULL));

-- Run after mark_partner_plan. A demo login never enters the phone queue.
CREATE FUNCTION isolate_partner_demo() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.is_demo THEN
        NEW.phones_pending := false;
        NEW.plan_synced_at := NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER partner_demo_isolation BEFORE INSERT OR UPDATE ON partners
    FOR EACH ROW EXECUTE FUNCTION isolate_partner_demo();
