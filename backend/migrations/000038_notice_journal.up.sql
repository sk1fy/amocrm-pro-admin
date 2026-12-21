ALTER TABLE partner_notices ADD COLUMN chat_kind text NOT NULL DEFAULT 'unknown'
 CHECK (chat_kind IN ('private','group','unknown'));
-- The migration holds the table lock in one transaction. Preserve the
-- actual last attempt time (also used for recovery and daily counts).
ALTER TABLE partner_notices DISABLE TRIGGER partner_notices_updated;
UPDATE partner_notices SET chat_kind='private' WHERE final;
UPDATE partner_notices n SET chat_kind=CASE WHEN d.chat_id<0 THEN 'group' ELSE 'private' END
 FROM partner_telegram_destinations d WHERE NOT n.final AND n.binding_id=d.binding_id AND n.destination_id=d.id;
ALTER TABLE partner_notices ENABLE TRIGGER partner_notices_updated;
CREATE INDEX partner_notices_history ON partner_notices(created_at DESC,id DESC);
CREATE INDEX partner_notices_state_history ON partner_notices(status,created_at DESC,id DESC);
CREATE INDEX partner_notices_recent ON partner_notices(updated_at) WHERE status IN ('cancelled','failed','unknown');
