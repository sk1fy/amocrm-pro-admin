ALTER TABLE partner_approvals ADD COLUMN reviewed_by text;
CREATE INDEX partner_pending_reviews ON partner_approvals(partner_id) WHERE status='pending';

-- Manager read model. A failed/old observation cannot mean zero installations.
CREATE TABLE partner_widget_snapshots (
    partner_id uuid PRIMARY KEY REFERENCES partners(id),
    revision timestamptz NOT NULL,
    observed_at timestamptz,
    widgets jsonb CHECK (jsonb_typeof(widgets)='array'),
    retry_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX partner_snapshot_queue ON partner_widget_snapshots(retry_at);
CREATE TRIGGER partner_snapshot_updated BEFORE UPDATE ON partner_widget_snapshots
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE partner_reminders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id uuid NOT NULL REFERENCES partners(id),
    episode_id uuid NOT NULL,
    paid_until timestamptz NOT NULL,
    actor_id uuid NOT NULL,
    actor_name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX partner_reminders_latest ON partner_reminders(partner_id,episode_id,paid_until,created_at DESC);
