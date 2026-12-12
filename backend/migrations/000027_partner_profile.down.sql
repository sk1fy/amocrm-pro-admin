-- Never silently reactivate an archived partner or discard a command receipt.
DO $$ BEGIN
    IF EXISTS (SELECT FROM partner_actions WHERE kind IN ('archive','legal'))
       OR EXISTS (SELECT FROM partners WHERE archived_at IS NOT NULL OR legal IS NOT NULL) THEN
        RAISE EXCEPTION 'partner archive or legal records require the current schema';
    END IF;
END $$;

ALTER TABLE partner_actions DROP CONSTRAINT partner_actions_kind_check,
    ADD CONSTRAINT partner_actions_kind_check CHECK
        (kind IN ('create','update','trial','self_trial','accounting_email'));
ALTER TABLE partners
    DROP CONSTRAINT partner_archive_disabled,
    DROP COLUMN archived_at,
    DROP COLUMN credential_at,
    DROP COLUMN credential_by,
    DROP COLUMN profile_version,
    DROP COLUMN legal;
