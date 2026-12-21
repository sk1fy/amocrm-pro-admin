CREATE TABLE partner_telegram (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    session_id uuid REFERENCES partner_sessions(id) ON DELETE SET NULL,
    bot text NOT NULL,
    challenge_hash bytea UNIQUE,
    expires_at timestamptz,
    telegram_id bigint CHECK (telegram_id > 0),
    display_name text NOT NULL DEFAULT '',
    username text NOT NULL DEFAULT '',
    confirmed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((confirmed_at IS NULL AND expires_at IS NOT NULL AND
           ((challenge_hash IS NULL) = (telegram_id IS NOT NULL))) OR
           (confirmed_at IS NOT NULL AND telegram_id IS NOT NULL AND
           challenge_hash IS NULL AND session_id IS NULL AND expires_at IS NULL))
);
CREATE UNIQUE INDEX partner_telegram_pending ON partner_telegram(partner_id) WHERE confirmed_at IS NULL;
CREATE UNIQUE INDEX partner_telegram_active ON partner_telegram(partner_id) WHERE confirmed_at IS NOT NULL;
CREATE UNIQUE INDEX partner_telegram_owner ON partner_telegram(bot,telegram_id)
    WHERE confirmed_at IS NOT NULL;
CREATE INDEX partner_telegram_session ON partner_telegram(session_id);
CREATE TRIGGER partner_telegram_updated BEFORE UPDATE ON partner_telegram
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_telegram_actions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    command_id uuid NOT NULL,
    session_id uuid NOT NULL,
    action text NOT NULL CHECK (action IN ('issue','confirm','cancel','disconnect')),
    target uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (partner_id,command_id)
);
CREATE TRIGGER partner_telegram_actions_updated BEFORE UPDATE ON partner_telegram_actions
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_telegram_destinations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    binding_id uuid NOT NULL UNIQUE REFERENCES partner_telegram(id) ON DELETE CASCADE,
    chat_id bigint NOT NULL CHECK (chat_id > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER partner_telegram_destinations_updated BEFORE UPDATE ON partner_telegram_destinations
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();
