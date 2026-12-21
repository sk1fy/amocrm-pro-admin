DO $$ BEGIN
 IF EXISTS (SELECT FROM partner_orders WHERE places IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot discard partner package purchases';
 END IF;
END $$;
DROP INDEX partner_paid_places;
ALTER TABLE partner_orders DROP COLUMN places, DROP COLUMN places_until;
DROP TABLE partner_place_offers;
