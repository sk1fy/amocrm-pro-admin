ALTER TABLE partners DROP COLUMN notification_settings;
ALTER TABLE partner_actions DROP CONSTRAINT partner_actions_kind_check,
    ADD CONSTRAINT partner_actions_kind_check CHECK
        (kind IN ('create','update','trial','self_trial','accounting_email','archive','legal')) NOT VALID;
