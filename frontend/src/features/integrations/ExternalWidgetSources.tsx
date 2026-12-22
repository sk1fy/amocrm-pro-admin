import { useQuery } from '@tanstack/react-query'
import { apiGet } from '../../api/client'
import { fetchMe, keys } from '../../api/queries'
import { DataTable } from '../../components/DataTable'
import { ErrorState } from '../../components/ErrorState'
import { RefreshButton } from '../../components/RefreshStatus'
import { StatusBadge } from '../../components/StatusBadge'
import { formatTime } from '../../lib/format'
import page from '../../components/page.module.css'

async function readSources(account?: string) {
  const prefix = account ? '/accounts/' + encodeURIComponent(account) : ''
  const data = await apiGet<{ items: unknown[] }>('/api/v1' + prefix + '/external-widgets')
  return data.items.map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('product_code' in item) ||
      item.product_code !== 'sona_a5x' ||
      !('enabled' in item) ||
      typeof item.enabled !== 'boolean' ||
      !('rejected' in item) ||
      typeof item.rejected !== 'number' ||
      !Number.isSafeInteger(item.rejected) ||
      item.rejected < 0 ||
      !('last_received_at' in item) ||
      (item.last_received_at !== null &&
        (typeof item.last_received_at !== 'string' ||
          !Number.isFinite(Date.parse(item.last_received_at)))) ||
      !('widget_version' in item) ||
      (item.widget_version !== null && typeof item.widget_version !== 'string')
    )
      throw Error('invalid external widget source')
    return {
      code: item.product_code,
      enabled: item.enabled,
      last: item.last_received_at,
      version: item.widget_version,
      rejected: item.rejected,
    }
  })
}

export function ExternalWidgetSources({ accountId }: { accountId?: string }) {
  // The authenticated router already populated the session. Old servers omit the capability.
  const me = useQuery({ queryKey: keys.me, queryFn: fetchMe, enabled: false }).data
  const enabled =
    me?.external_widgets === true &&
    me.permissions.includes('integrations:read') &&
    (accountId === undefined ||
      (!!accountId &&
        me.permissions.includes('accounts:read') &&
        me.permissions.includes('connections:read')))
  const sources = useQuery({
    queryKey: ['external-widgets', me?.id, accountId],
    enabled,
    queryFn: () => readSources(accountId),
    retry: false,
    gcTime: 0,
  })
  if (!enabled || (sources.isSuccess && !sources.data.length)) return null
  return (
    <section className={page.section} aria-label="Внешние виджеты">
      <div className={page.header}>
        <h2 className={page.title}>Внешние виджеты</h2>
        <RefreshButton
          label="Обновить внешние виджеты"
          fetching={sources.isFetching}
          onRefresh={() => void sources.refetch()}
        />
      </div>
      {sources.isError ? (
        <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
      ) : sources.isPending ? (
        <p role="status">Загружаем сведения о приёме…</p>
      ) : (
        <DataTable
          rows={sources.data}
          rowKey={(item) => item.code}
          columns={[
            {
              id: 'code',
              header: 'Виджет',
              cell: (item) => (
                <>
                  Сона · A5X <small>{item.code}</small>
                </>
              ),
            },
            {
              id: 'enabled',
              header: 'Приём',
              cell: (item) => (
                <StatusBadge
                  domain="external_receiver"
                  state={item.enabled ? 'enabled' : 'disabled'}
                />
              ),
            },
            { id: 'last', header: 'Последнее сообщение', cell: (item) => formatTime(item.last) },
            { id: 'version', header: 'Версия виджета', cell: (item) => item.version ?? '—' },
            { id: 'rejected', header: 'Отказы', cell: (item) => item.rejected },
          ]}
        />
      )}
    </section>
  )
}
