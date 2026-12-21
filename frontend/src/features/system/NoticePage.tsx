import { useQuery } from '@tanstack/react-query'
import { usePushSearch, useRouteSearch } from '../../app/hooks'
import type { CursorSearch } from '../../app/search'
import { apiGet, queryString } from '../../api/client'
import { fetchMe, keys } from '../../api/queries'
import { CopyableId } from '../../components/CopyableId'
import { DataTable } from '../../components/DataTable'
import { EmptyState } from '../../components/EmptyState'
import { ErrorState } from '../../components/ErrorState'
import { PageHeader } from '../../components/PageHeader'
import { RefreshStatus } from '../../components/RefreshStatus'
import { StatusBadge } from '../../components/StatusBadge'
import { lookupState } from '../../states'
import { formatTime } from '../../lib/format'
import page from '../../components/page.module.css'
import { SystemNav } from './SystemPage'
import styles from './NoticePage.module.css'

type Receipt = {
  id: string
  binding_id: string
  topic: string
  chat: string
  status: string
  reason: string
  attempts: number
  occurred_at: string
  created_at: string
  updated_at: string
  due_at: string
}
type Report = {
  pending: number
  sending: number
  oldest_at: string | null
  observed_at: string
  failed: number
  cancelled: number
  unknown: number
  collect: boolean
  deliver: boolean
  items: Receipt[]
  next_cursor: string | null
}

const topics: Record<string, string> = {
  referral: 'Клиент по промокоду',
  phone: 'Установка виджета',
  expiring: 'Срок виджета',
  removed: 'Виджет истёк или удалён',
  discovery: 'Новый виджет',
  renewal: 'Срок amoCRM',
  seats: 'Число пользователей',
  subscription: 'Партнёрская подписка',
  billing: 'Бонусы и оплаты',
  pro_expiry: 'Срок PRO',
  limit: 'Лимит аккаунтов',
}
const reasons: Record<string, string> = {
  source: 'Источник недоступен',
  verification: 'Проверка получателя недоступна',
  profile: 'Профиль недоступен',
  changed: 'Условия изменились',
  authorization: 'Не удалось проверить права',
  inactive: 'Партнёр неактивен',
  route_changed: 'Получатель сменился или приостановлен',
  superseded: 'Событие устарело',
  ineligible: 'Нет доступа к отправке',
  blocked: 'Бот заблокирован',
  rejected: 'Telegram отклонил отправку',
  unconfirmed: 'Нет ответа. Повтор отключён',
  temporary: 'Временный сбой',
  limited: 'Лимит Telegram',
  preparing: 'Проверка перед отправкой',
  handoff: 'Передача боту',
  disconnected: 'Связь с ботом прервана',
  interrupted: 'Обработка прервана',
  late_confirmation: 'Позднее подтверждение',
  disabled: 'Тема недоступна или выключена',
  before_binding: 'Событие до смены получателя',
  other: 'Причина неизвестна',
}
function age(data: Report) {
  if (!data.oldest_at) return '—'
  const seconds = Math.max(
    0,
    Math.floor((Date.parse(data.observed_at) - Date.parse(data.oldest_at)) / 1000),
  )
  return seconds < 60
    ? seconds + ' с'
    : seconds < 3600
      ? Math.floor(seconds / 60) + ' мин'
      : Math.floor(seconds / 3600) + ' ч ' + (Math.floor(seconds / 60) % 60) + ' мин'
}
export function NoticePage() {
  const me = useQuery({ queryKey: keys.me, queryFn: fetchMe })
  const allowed = me.data?.permissions.includes('partner_notices:read')
  const { status, cursor } = useRouteSearch<CursorSearch>()
  const push = usePushSearch()
  const go = (filter?: string, next?: string) =>
    push('/system/telegram', { status: filter, cursor: next })
  const list = useQuery({
    queryKey: ['partner-notices', me.data?.id, status, cursor],
    queryFn: () =>
      apiGet<Report>('/api/v1/system/partner-notices' + queryString({ status, cursor })),
    enabled: !!allowed,
    retry: false,
    gcTime: 0,
  })
  const data = list.error ? undefined : list.data
  if (!allowed)
    return me.isPending ? (
      <div className={page.skeleton} />
    ) : (
      <EmptyState title="Нет доступа к журналу" />
    )
  return (
    <div className={page.page}>
      <PageHeader
        title="Доставка в Telegram"
        description="Уведомления партнёров. Журнал содержит только технические сведения."
        refresh={
          <RefreshStatus
            updatedAt={list.dataUpdatedAt}
            fetching={list.isFetching}
            failed={!!list.error}
            onRefresh={() => void list.refetch()}
          />
        }
      />
      <SystemNav />
      {list.isPending ? <div className={page.skeleton} /> : null}
      {list.error ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : null}
      {data ? (
        <>
          <section className={styles.summary} aria-label="Состояние очереди">
            <div className={styles.flags}>
              <span>
                Сбор событий <b>{data.collect ? 'включён' : 'выключен'}</b>
              </span>
              <span>
                Отправка <b>{data.deliver ? 'включена' : 'выключена'}</b>
              </span>
              <span>На {formatTime(data.observed_at)}</span>
            </div>
            <div className={styles.metrics}>
              {[
                ['В очереди', data.pending],
                ['Отправляется', data.sending],
                ['Возраст очереди', age(data)],
                ['Ошибки за сутки', data.failed],
                ['Отмены за сутки', data.cancelled],
                ['Без подтверждения за сутки', data.unknown],
              ].map(([label, value]) => (
                <div key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
          </section>
          <div className={styles.controls}>
            <h2>Журнал событий</h2>
            <label>
              Статус{' '}
              <select value={status ?? ''} onChange={(e) => go(e.target.value)}>
                <option value="">Все статусы</option>
                {['pending', 'sending', 'sent', 'failed', 'cancelled', 'unknown'].map((s) => (
                  <option key={s} value={s}>
                    {lookupState('notice', s).label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {data.items.length === 0 ? (
            <EmptyState title="Нет событий" />
          ) : (
            <DataTable
              rows={data.items}
              rowKey={(r) => r.id}
              nextCursor={data.next_cursor}
              resetDisabled={!cursor}
              onReset={() => go(status)}
              onNext={() => go(status, data.next_cursor ?? undefined)}
              columns={[
                {
                  id: 'time',
                  header: 'Событие',
                  cell: (r) => (
                    <>
                      <strong>{topics[r.topic] ?? 'Другая тема'}</strong>
                      <div className={page.muted}>{formatTime(r.occurred_at)}</div>
                    </>
                  ),
                },
                {
                  id: 'chat',
                  header: 'Чат',
                  cell: (r) =>
                    r.chat === 'private' ? 'Личный' : r.chat === 'group' ? 'Группа' : 'Неизвестно',
                },
                { id: 'attempts', header: 'Попытки', cell: (r) => r.attempts },
                {
                  id: 'state',
                  header: 'Статус и причина',
                  cell: (r) => (
                    <>
                      <StatusBadge domain="notice" state={r.status} calm />
                      {r.reason ? (
                        <div className={styles.reason}>
                          {reasons[r.reason] ?? 'Причина неизвестна'}
                        </div>
                      ) : null}
                    </>
                  ),
                },
                {
                  id: 'updated',
                  header: 'Обновлено',
                  cell: (r) => (
                    <>
                      {formatTime(r.updated_at)}
                      {r.status === 'pending' ? (
                        <div className={page.muted}>План · {formatTime(r.due_at)}</div>
                      ) : null}
                    </>
                  ),
                },
                {
                  id: 'id',
                  header: 'ID события',
                  cell: (r) => <CopyableId value={r.id} label="события" />,
                },
                {
                  id: 'binding',
                  header: 'ID привязки',
                  cell: (r) => <CopyableId value={r.binding_id} label="привязки" />,
                },
              ]}
            />
          )}
        </>
      ) : null}
    </div>
  )
}
