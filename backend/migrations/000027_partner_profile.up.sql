ALTER TABLE partners
    ADD COLUMN archived_at TIMESTAMPTZ,
    ADD COLUMN credential_at TIMESTAMPTZ,
    ADD COLUMN credential_by TEXT NOT NULL DEFAULT '',
    ADD COLUMN profile_version BIGINT NOT NULL DEFAULT 1
        CHECK (profile_version BETWEEN 1 AND 9007199254740991),
    ADD COLUMN legal JSONB CHECK (jsonb_typeof(legal) = 'object'),
    ADD CONSTRAINT partner_archive_disabled CHECK (archived_at IS NULL OR NOT enabled);

-- Historical updates did not distinguish password rotation from editing a
-- contact. Only backfill issuance from creation when there were no edits.
UPDATE partners p SET credential_at=a.created_at, credential_by=coalesce(e.name,'')
FROM partner_actions a LEFT JOIN employees e ON e.id=a.actor_id
WHERE a.kind='create' AND a.partner_id=p.id AND NOT EXISTS (
    SELECT FROM partner_actions u WHERE u.partner_id=p.id AND u.kind='update'
);

ALTER TABLE partner_actions DROP CONSTRAINT partner_actions_kind_check,
    ADD CONSTRAINT partner_actions_kind_check CHECK
        (kind IN ('create','update','trial','self_trial','accounting_email','archive','legal'));
