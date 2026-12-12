LOCK TABLE partner_sessions IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM partner_sessions
               WHERE remember_device IS NOT NULL AND expires_at > now()) THEN
        RAISE EXCEPTION 'active partner sessions require migration 000030';
    END IF;
END $$;
ALTER TABLE partner_sessions DROP COLUMN remember_device;
