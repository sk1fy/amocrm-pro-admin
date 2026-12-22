LOCK TABLE manager_command_intents IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM manager_command_intents WHERE kind='external_installation.review') THEN
        RAISE EXCEPTION 'cannot drop the external review command while its receipts are retained';
    END IF;
END
$$;

ALTER TABLE manager_command_intents
    DROP CONSTRAINT manager_command_intents_target_check,
    ADD CONSTRAINT manager_command_intents_target_check CHECK (
        (kind IN ('installation.review', 'installation.crm_deal.retry',
                  'account.subscription', 'account.profile', 'account.portrait', 'account.portrait_audit_date',
                  'portrait.niche.update', 'portrait.niche.delete', 'product.update', 'product.company_workflow.set')
            AND target_id IS NOT NULL AND expected_version IS NOT NULL AND related_id IS NULL)
        OR (kind IN ('account.renewal', 'portrait.niche.merge')
            AND num_nonnulls(target_id, expected_version, related_id) = 3)
        OR (kind IN ('account.refresh', 'pipeline_report.delete') AND target_id IS NOT NULL AND num_nonnulls(expected_version, related_id) = 0)
        OR (kind IN ('portrait.template', 'installation.deal_settings.set', 'amo_market.settings') AND expected_version IS NOT NULL AND num_nonnulls(target_id, related_id) = 0)
        OR (kind IN ('portrait.niche.create', 'product.create') AND num_nonnulls(target_id, expected_version, related_id) = 0));
