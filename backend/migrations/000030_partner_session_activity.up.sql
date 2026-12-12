-- NULL preserves the original absolute and idle limits for existing sessions.
ALTER TABLE partner_sessions ADD COLUMN remember_device boolean;
