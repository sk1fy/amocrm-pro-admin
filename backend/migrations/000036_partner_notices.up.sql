CREATE TABLE partner_notice_snapshots (
 id uuid PRIMARY KEY REFERENCES partner_telegram(id) ON DELETE CASCADE,
 revision bigint NOT NULL DEFAULT 0,
 snapshot jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER partner_notice_snapshots_updated BEFORE UPDATE ON partner_notice_snapshots
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Keep receipts independent of destination lifetime. Losing the binding
-- cancels outstanding work, never changes the recipient of a queued event.
CREATE TABLE partner_notices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 partner_id uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
 binding_id uuid NOT NULL,
 destination_id uuid NOT NULL,
 event_key text NOT NULL,
 topic text NOT NULL CHECK(topic IN ('referral','phone','expiring','removed','discovery','renewal','seats','subscription','billing','pro_expiry','limit')),
 reference jsonb NOT NULL,
 occurred_at timestamptz NOT NULL,
 final boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sending','sent','cancelled','failed','unknown')),
 due_at timestamptz NOT NULL,
 digest_at timestamptz,
 attempts int NOT NULL DEFAULT 0,
 claim uuid,
 reason text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(binding_id,event_key)
);
CREATE INDEX partner_notices_due ON partner_notices(due_at,id) WHERE status='pending';
CREATE INDEX partner_notices_digest ON partner_notices(binding_id,destination_id,digest_at) WHERE digest_at IS NOT NULL;
CREATE INDEX partner_notices_sending ON partner_notices(updated_at) WHERE status='sending';
CREATE TRIGGER partner_notices_updated BEFORE UPDATE ON partner_notices
 FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE UNIQUE INDEX partner_notice_final_once ON partner_notices(partner_id,event_key) WHERE final AND status<>'cancelled';
CREATE INDEX partner_notice_by_binding ON partner_notices(binding_id) WHERE status='pending';
