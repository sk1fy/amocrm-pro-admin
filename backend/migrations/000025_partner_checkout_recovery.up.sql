-- A payment link has no expiry until it has actually been published.
ALTER TABLE partner_orders
    ADD COLUMN issued_at TIMESTAMPTZ,
    ADD COLUMN rejected_at TIMESTAMPTZ,
    ALTER COLUMN expires_at DROP NOT NULL,
    DROP CONSTRAINT partner_orders_status_check,
    ADD CONSTRAINT partner_orders_status_check CHECK
        (status IN ('pending','processing','paid','cancelled','expired','rejected'));
UPDATE partner_orders SET issued_at=created_at WHERE url IS NOT NULL;
UPDATE partner_orders SET expires_at=NULL WHERE status='pending' AND url IS NULL;
ALTER TABLE partners ADD COLUMN phones_pending BOOLEAN NOT NULL DEFAULT true;
UPDATE partners SET enabled=enabled;
CREATE INDEX partner_phones_pending ON partners(plan_revision) WHERE phones_pending;

CREATE FUNCTION mark_partner_phones() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE partners SET phones_pending=true,
        plan_revision=greatest(clock_timestamp(),plan_revision+interval '1 microsecond'),
        plan_synced_at=NULL
    WHERE id=CASE WHEN TG_OP='DELETE' THEN OLD.partner_id ELSE NEW.partner_id END;
    RETURN NULL;
END $$;
CREATE TRIGGER mark_partner_phones AFTER INSERT OR DELETE OR UPDATE ON partner_phones
    FOR EACH ROW EXECUTE FUNCTION mark_partner_phones();
