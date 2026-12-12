DO $$
BEGIN
    IF EXISTS (SELECT FROM partner_reminders) OR EXISTS (SELECT FROM partner_approvals WHERE reviewed_by IS NOT NULL) THEN
        RAISE EXCEPTION 'partner contact history must be preserved';
    END IF;
END $$;
DROP TABLE partner_reminders;
DROP TABLE partner_widget_snapshots;
DROP INDEX partner_pending_reviews;
ALTER TABLE partner_approvals DROP COLUMN reviewed_by;
