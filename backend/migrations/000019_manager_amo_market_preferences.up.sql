CREATE TABLE manager_market_preferences_state (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    enabled boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO manager_market_preferences_state DEFAULT VALUES;
CREATE TRIGGER manager_market_preferences_state_updated
    BEFORE UPDATE ON manager_market_preferences_state
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE manager_market_owned_codes (
    code text PRIMARY KEY CHECK (code ~ '^[a-z0-9_-]{1,100}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE manager_market_preferences (
    code text PRIMARY KEY CHECK (code ~ '^[a-z0-9_-]{1,100}$'),
    mark text NOT NULL DEFAULT 'unknown' CHECK (mark IN ('unknown', 'partner')),
    in_portrait boolean NOT NULL DEFAULT false,
    version bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER manager_market_preferences_updated
    BEFORE UPDATE ON manager_market_preferences
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE manager_market_preference_receipts (
    employee_id uuid NOT NULL REFERENCES employees(id),
    command_id uuid NOT NULL,
    request_hash bytea NOT NULL CHECK (octet_length(request_hash) = 32),
    result jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (employee_id, command_id)
);

CREATE VIEW manager_market_effective_widgets AS
SELECT w.code,w.name,w.category,
    CASE WHEN NOT s.enabled THEN w.mark WHEN own.code IS NOT NULL THEN 'ours'
         ELSE COALESCE(p.mark,'unknown') END AS mark,
    s.enabled AND COALESCE(p.in_portrait,false) AS in_portrait,
    COALESCE(p.version,1) AS version
FROM manager_market_widgets w
CROSS JOIN manager_market_preferences_state s
LEFT JOIN manager_market_owned_codes own USING(code)
LEFT JOIN manager_market_preferences p USING(code);
