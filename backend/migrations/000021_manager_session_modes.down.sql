LOCK TABLE sessions IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM sessions
        WHERE manager_mode IS NOT NULL AND revoked_at IS NULL AND expires_at > now()
    ) THEN
        RAISE EXCEPTION 'active manager sessions require migration 000021';
    END IF;
END $$;

ALTER TABLE sessions
    DROP CONSTRAINT sessions_manager_mode,
    DROP COLUMN manager_mode;
