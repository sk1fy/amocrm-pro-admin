ALTER TABLE partner_telegram ADD COLUMN delivery_blocked boolean NOT NULL DEFAULT false,
 ADD COLUMN delivery_after timestamptz;
CREATE INDEX partner_notice_claim ON partner_notices(claim) WHERE claim IS NOT NULL;
CREATE INDEX partner_notice_active ON partner_notices(binding_id) WHERE status='sending';
