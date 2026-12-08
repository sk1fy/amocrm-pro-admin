WITH removed AS (
    DELETE FROM manager_grants WHERE grant_code='clients.reports.delete' RETURNING employee_id
)
UPDATE employees SET manager_grants_version=manager_grants_version+1
WHERE id IN (SELECT employee_id FROM removed);
UPDATE employees
SET manager_suspended_grants=NULLIF(array_remove(manager_suspended_grants, 'clients.reports.delete'), ARRAY[]::text[]),
    manager_grants_version=manager_grants_version+1
WHERE 'clients.reports.delete'=ANY(manager_suspended_grants);
DELETE FROM manager_command_intents WHERE kind='pipeline_report.delete';

ALTER TABLE manager_grants DROP CONSTRAINT manager_grants_grant_code_check;
ALTER TABLE manager_grants ADD CONSTRAINT manager_grants_grant_code_check CHECK (
    grant_code IN (
        'catalog.manage', 'catalog.read', 'clients.read', 'clients.renew', 'clients.write',
        'configuration.manage', 'feed.read', 'identity.manage',
        'security.audit.read', 'staff.manage', 'stats.read'
    )
);

ALTER TABLE manager_command_intents
    DROP CONSTRAINT manager_command_intents_target_check,
    ADD CONSTRAINT manager_command_intents_target_check CHECK (
        (kind IN ('installation.review', 'installation.crm_deal.retry',
                  'account.subscription', 'account.profile', 'account.portrait', 'account.portrait_audit_date',
                  'portrait.niche.update', 'portrait.niche.delete', 'product.update', 'product.company_workflow.set')
            AND target_id IS NOT NULL AND expected_version IS NOT NULL AND related_id IS NULL)
        OR (kind IN ('account.renewal', 'portrait.niche.merge')
            AND num_nonnulls(target_id, expected_version, related_id) = 3)
        OR (kind = 'account.refresh' AND target_id IS NOT NULL AND num_nonnulls(expected_version, related_id) = 0)
        OR (kind IN ('portrait.template', 'installation.deal_settings.set', 'amo_market.settings') AND expected_version IS NOT NULL AND num_nonnulls(target_id, related_id) = 0)
        OR (kind IN ('portrait.niche.create', 'product.create') AND num_nonnulls(target_id, expected_version, related_id) = 0));
