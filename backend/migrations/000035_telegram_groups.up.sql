ALTER TABLE partner_telegram ADD COLUMN last_group_message bigint NOT NULL DEFAULT 0;
ALTER TABLE partner_telegram_destinations
 DROP CONSTRAINT partner_telegram_destinations_chat_id_check,
 ADD COLUMN group_name text,
 ADD COLUMN paused boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT telegram_destination_shape CHECK (
   (chat_id > 0 AND group_name IS NULL AND NOT paused) OR
   (chat_id < 0 AND group_name IS NOT NULL AND length(group_name) BETWEEN 1 AND 128));
CREATE INDEX telegram_destination_chat ON partner_telegram_destinations(chat_id) WHERE chat_id<0;

CREATE TABLE partner_telegram_choices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 binding_id uuid NOT NULL UNIQUE REFERENCES partner_telegram(id) ON DELETE CASCADE,
 request_id integer NOT NULL UNIQUE CHECK (request_id>0),
 chat_id bigint CHECK (chat_id<0),
 title text CHECK (length(title) BETWEEN 1 AND 128),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((title IS NULL)=(chat_id IS NULL))
);
CREATE TRIGGER telegram_choices_updated BEFORE UPDATE ON partner_telegram_choices
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE partner_telegram_actions DROP CONSTRAINT partner_telegram_actions_action_check,
 ADD CONSTRAINT partner_telegram_actions_action_check CHECK
 (action IN ('issue','confirm','cancel','disconnect','group','dismiss','private'));

-- Do not silently reactivate a group after a lapse, even if no one visited the portal.
CREATE FUNCTION pause_partner_telegram() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT NEW.enabled OR
    COALESCE(greatest(NEW.trial_until,NEW.paid_pro_until)<=clock_timestamp(),true) OR
    COALESCE(greatest(OLD.trial_until,OLD.paid_pro_until)<=clock_timestamp(),true) THEN
  DELETE FROM partner_telegram_choices WHERE binding_id IN
    (SELECT id FROM partner_telegram WHERE partner_id=NEW.id);
  UPDATE partner_telegram_destinations SET paused=true WHERE chat_id<0 AND
    binding_id IN (SELECT id FROM partner_telegram WHERE partner_id=NEW.id);
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER partners_pause_telegram AFTER UPDATE OF trial_until,paid_pro_until,enabled ON partners
 FOR EACH ROW EXECUTE FUNCTION pause_partner_telegram();
