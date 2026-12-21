DO $$ BEGIN
 IF EXISTS(SELECT FROM partner_telegram_destinations WHERE chat_id<0) THEN
  RAISE EXCEPTION 'active group destinations require migration 000035';
 END IF;
END $$;
ALTER TABLE partner_telegram DROP COLUMN last_group_message;
DROP TRIGGER partners_pause_telegram ON partners;
DROP FUNCTION pause_partner_telegram();
DROP TABLE partner_telegram_choices;
DELETE FROM partner_telegram_actions WHERE action IN ('group','dismiss','private');
ALTER TABLE partner_telegram_actions DROP CONSTRAINT partner_telegram_actions_action_check,
 ADD CONSTRAINT partner_telegram_actions_action_check CHECK (action IN ('issue','confirm','cancel','disconnect'));
DROP INDEX telegram_destination_chat;
ALTER TABLE partner_telegram_destinations DROP CONSTRAINT telegram_destination_shape,
 DROP COLUMN group_name, DROP COLUMN paused,
 ADD CONSTRAINT partner_telegram_destinations_chat_id_check CHECK (chat_id>0);
