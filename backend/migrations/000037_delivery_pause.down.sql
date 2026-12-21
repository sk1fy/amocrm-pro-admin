DROP INDEX partner_notice_claim;
DROP INDEX partner_notice_active;
ALTER TABLE partner_telegram DROP COLUMN delivery_after, DROP COLUMN delivery_blocked;
