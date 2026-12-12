ALTER TABLE partners ADD COLUMN plan_revision TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    ADD COLUMN plan_synced_at TIMESTAMPTZ;
CREATE INDEX partner_plans_pending ON partners(plan_revision) WHERE plan_synced_at IS NULL;

CREATE FUNCTION mark_partner_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.plan_revision := greatest(clock_timestamp(), OLD.plan_revision + interval '1 microsecond');
    NEW.plan_synced_at := NULL;
    RETURN NEW;
END $$;
CREATE TRIGGER mark_partner_plan BEFORE UPDATE OF enabled,paid_pro_until,trial_until ON partners
    FOR EACH ROW EXECUTE FUNCTION mark_partner_plan();

CREATE TABLE partner_approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id UUID NOT NULL REFERENCES partners(id),
    episode_id UUID NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(partner_id, episode_id)
);

CREATE TABLE partner_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id UUID NOT NULL REFERENCES partners(id),
    episode_id UUID,
    title TEXT NOT NULL,
    price INTEGER NOT NULL CHECK(price > 0),
    bonus INTEGER NOT NULL CHECK(bonus BETWEEN 0 AND price),
    method TEXT NOT NULL CHECK(method IN ('invoice','card')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','paid','cancelled','expired')),
    url TEXT,
    document_url TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX partner_open_order ON partner_orders(partner_id,episode_id)
    NULLS NOT DISTINCT WHERE status IN ('pending','processing');
CREATE INDEX partner_order_history ON partner_orders(partner_id,created_at DESC);

CREATE TABLE partner_bonuses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id UUID NOT NULL REFERENCES partners(id),
    order_id UUID UNIQUE REFERENCES partner_orders(id),
    amount INTEGER NOT NULL CHECK(amount <> 0),
    detail TEXT NOT NULL,
    actor TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX partner_bonus_history ON partner_bonuses(partner_id,created_at DESC);

CREATE TABLE partner_wallet_commands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NOT NULL,
    command_id UUID NOT NULL,
    partner_id UUID NOT NULL REFERENCES partners(id),
    kind TEXT NOT NULL,
    request_hash BYTEA NOT NULL,
    order_id UUID REFERENCES partner_orders(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(actor_id,command_id)
);
CREATE TRIGGER partner_approvals_updated BEFORE UPDATE ON partner_approvals FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER partner_orders_updated BEFORE UPDATE ON partner_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER partner_bonuses_updated BEFORE UPDATE ON partner_bonuses FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER partner_wallet_commands_updated BEFORE UPDATE ON partner_wallet_commands FOR EACH ROW EXECUTE FUNCTION set_updated_at();
