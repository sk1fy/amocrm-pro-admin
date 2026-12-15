ALTER TABLE partner_widget_snapshots ADD COLUMN inventory jsonb NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(inventory) = 'object');
