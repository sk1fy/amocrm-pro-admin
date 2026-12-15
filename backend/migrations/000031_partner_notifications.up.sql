ALTER TABLE partners ADD COLUMN notification_settings jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(notification_settings) = 'object');
ALTER TABLE partner_actions DROP CONSTRAINT partner_actions_kind_check,
    ADD CONSTRAINT partner_actions_kind_check CHECK
        (kind IN ('create','update','trial','self_trial','accounting_email','archive','legal','notification'));
