CREATE OR REPLACE TRIGGER mark_partner_plan
BEFORE UPDATE OF name,enabled,paid_pro_until,trial_until ON partners
    FOR EACH ROW EXECUTE FUNCTION mark_partner_plan();
UPDATE partners SET name=name;
