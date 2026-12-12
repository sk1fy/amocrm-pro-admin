CREATE TABLE partners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (btrim(name) <> ''),
    contact TEXT NOT NULL CHECK (btrim(contact) <> ''),
    email TEXT NOT NULL CHECK (btrim(email) <> ''),
    inn TEXT NOT NULL UNIQUE CHECK (inn ~ '^([0-9]{10}|[0-9]{12})$'),
    accounting_email TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL,
    password_hash TEXT NOT NULL,
    trial_used BOOLEAN NOT NULL DEFAULT false,
    trial_until TIMESTAMPTZ,
    paid_pro_until TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER partners_set_updated_at BEFORE UPDATE ON partners
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_phones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL CHECK (position BETWEEN 1 AND 4),
    phone TEXT NOT NULL UNIQUE CHECK (phone ~ '^7[0-9]{10}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (partner_id, position)
);
CREATE TRIGGER partner_phones_set_updated_at BEFORE UPDATE ON partner_phones
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    token_hash BYTEA NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX partner_sessions_owner ON partner_sessions(partner_id, expires_at);
CREATE TRIGGER partner_sessions_set_updated_at BEFORE UPDATE ON partner_sessions
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_login_failures (
    id BYTEA PRIMARY KEY,
    attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 5),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX partner_login_failures_expiry ON partner_login_failures(expires_at);
CREATE TRIGGER partner_login_failures_set_updated_at BEFORE UPDATE ON partner_login_failures
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NOT NULL,
    command_id UUID NOT NULL,
    partner_id UUID NOT NULL REFERENCES partners(id),
    kind TEXT NOT NULL CHECK (kind IN ('create','update','trial','self_trial','accounting_email')),
    request_hash BYTEA NOT NULL,
    trial_days INTEGER CHECK (trial_days BETWEEN 0 AND 90),
    trial_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (actor_id, command_id)
);
CREATE INDEX partner_actions_history ON partner_actions(partner_id, created_at);
CREATE TRIGGER partner_actions_set_updated_at BEFORE UPDATE ON partner_actions
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
