DO $$
BEGIN
    IF EXISTS(SELECT 1 FROM partner_orders WHERE status='rejected'
        OR (status IN ('pending','processing') AND expires_at IS NULL)) THEN
        RAISE EXCEPTION 'partner order outcomes require migration 000025';
    END IF;
END $$;
DROP TRIGGER mark_partner_phones ON partner_phones;
DROP FUNCTION mark_partner_phones();
ALTER TABLE partners DROP COLUMN phones_pending;
UPDATE partner_orders SET expires_at=created_at WHERE expires_at IS NULL;
ALTER TABLE partner_orders
    DROP COLUMN issued_at, DROP COLUMN rejected_at,
    ALTER COLUMN expires_at SET NOT NULL,
    DROP CONSTRAINT partner_orders_status_check,
    ADD CONSTRAINT partner_orders_status_check CHECK
        (status IN ('pending','processing','paid','cancelled','expired'));
