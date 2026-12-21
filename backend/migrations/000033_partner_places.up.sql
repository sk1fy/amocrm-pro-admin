-- No public offers until the product owner approves prices. Terms end
-- at the paid PRO deadline quoted at checkout, with no automatic renewal.
CREATE TABLE partner_place_offers (
    places integer PRIMARY KEY CHECK (places IN (3,5)),
    price_rub integer NOT NULL CHECK (price_rub > 0)
);
ALTER TABLE partner_orders ADD COLUMN places integer,
    ADD COLUMN places_until timestamptz,
    ADD CONSTRAINT partner_place_order CHECK (
      (places IS NULL AND places_until IS NULL) OR
      (places IS NOT NULL AND places IN (3,5) AND episode_id IS NULL AND places_until IS NOT NULL));
CREATE INDEX partner_paid_places ON partner_orders(partner_id,places_until)
    WHERE places IS NOT NULL AND status='paid';
