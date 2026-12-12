DROP TABLE partner_wallet_commands, partner_bonuses, partner_orders, partner_approvals;
DROP TRIGGER mark_partner_plan ON partners;
DROP FUNCTION mark_partner_plan();
ALTER TABLE partners DROP COLUMN plan_revision, DROP COLUMN plan_synced_at;
