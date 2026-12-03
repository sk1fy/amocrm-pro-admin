CREATE TABLE manager_market_accounts (
    id uuid PRIMARY KEY,
    amo_account_id bigint NOT NULL UNIQUE CHECK (amo_account_id > 0),
    name text NOT NULL,
    domain text NOT NULL,
    export_at timestamptz NOT NULL,
    complete_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE manager_market_widgets (
    id bigserial PRIMARY KEY,
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    category text,
    mark text NOT NULL CHECK (mark IN ('unknown', 'partner', 'ours')),
    export_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE manager_market_observations (
    id bigserial PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES manager_market_accounts(id),
    widget_code text NOT NULL REFERENCES manager_market_widgets(code),
    first_seen_at timestamptz NOT NULL,
    presence text NOT NULL CHECK (presence IN ('current', 'removed', 'unknown')),
    observed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (account_id, widget_code),
    CHECK ((presence = 'unknown') = (observed_at IS NULL)),
    CHECK (observed_at IS NULL OR first_seen_at <= observed_at)
);
CREATE TABLE manager_market_imports (
    id uuid PRIMARY KEY,
    revision bigserial NOT NULL UNIQUE,
    fingerprint text NOT NULL CHECK (length(fingerprint) = 64),
    export_at timestamptz NOT NULL,
    account_count integer NOT NULL,
    widget_count integer NOT NULL,
    observation_count integer NOT NULL,
    complete_count integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX manager_market_widgets_category_code ON manager_market_widgets (category, code);
CREATE INDEX manager_market_widgets_mark_code ON manager_market_widgets (mark, code);
CREATE INDEX manager_market_widgets_name_code ON manager_market_widgets (lower(name), code);
CREATE INDEX manager_market_observations_widget_account ON manager_market_observations (widget_code, account_id);
CREATE INDEX manager_market_observations_presence ON manager_market_observations
    (widget_code, presence, observed_at, account_id);
CREATE TRIGGER manager_market_accounts_updated BEFORE UPDATE ON manager_market_accounts
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER manager_market_widgets_updated BEFORE UPDATE ON manager_market_widgets
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER manager_market_observations_updated BEFORE UPDATE ON manager_market_observations
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER manager_market_imports_updated BEFORE UPDATE ON manager_market_imports
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
