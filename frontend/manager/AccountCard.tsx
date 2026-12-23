import { Pagination } from '../src/components/Pagination'
import { paginateArray } from '../src/components/useArrayPagination'
import { createRequestKey } from '../src/features/operations/intents'
import { CommandFeedback, useAccountCommand } from './accountCommands'
import type { AccountDetail } from './accountsApi'
import { WidgetAccessStatus } from './WidgetAccessStatus'
import { LinkedExternalWidgets } from './ExternalAccountCard'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Timeline } from './Timeline'
import { AccountMarketWidgets, ReauthorizationNotice, useAccountMarketWidgets } from './MarketPage'
import { resolveEpisode } from './episodeResolver'
import { useId, useState, type FormEvent } from 'react'
import { isUnauthorized } from '../src/api/client'
import { StatusBadge } from '../src/components/StatusBadge'
import { lookupState } from '../src/states'
import { formatTime } from '../src/lib/format'
import { getAccount, listUsers, listWidgets, type AccountWidget } from './accountsApi'
import {
  accountSearch,
  accountTabs,
  listSearch,
  ManagerLink,
  updateAccountSearch,
  type getAccountLocation,
  type AccountTab,
} from './accountsLocation'
import { AccountForm } from './AccountForms'
import {
  AccountEvidence,
  AccountOverview,
  accountTitle,
  type AccountActions,
} from './AccountOverview'
import { AccountPortrait } from './AccountPortrait'
import { AccountAudit } from './AccountAudit'
import { invalidateAccountListCursor, useInvalidAccountListCursor } from './accountListCursors'
import { accountsKey, ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import {
  ContactCell,
  DealCell,
  InstallationReviewFeedback,
  ReviewBadge,
  installationsKey,
} from './InstallationsPage'
import { retryInstallationDeal } from './installationsApi'
import { useInstallationReview } from './useInstallationReview'
import { workspaceSection } from './Workspace'
import styles from './Accounts.module.css'
import card from './AccountCard.module.css'

const accountListLabels: Partial<Record<ReturnType<typeof workspaceSection>, string>> = {
  clients: 'Клиенты',
  feed: 'Лента событий',
  market: 'amoМаркет',
}

type AccountLocation = NonNullable<ReturnType<typeof getAccountLocation>>
type Props = AccountAccess & {
  directory?: boolean
  selected: AccountLocation
  search: string
  navigate: (search: string) => void
  grants: string[]
}

function Widgets({
  selected,
  search,
  navigate,
  scope,
  canReview,
  account,
  canRenew,
  ...actions
}: Omit<Props, 'grants'> &
  AccountActions & {
    account: AccountDetail
    canReview: boolean
    canRenew: boolean
  }) {
  const widgets = useQuery({
    queryKey: [...accountsKey, scope, selected.id, 'widgets', selected.productCursor],
    queryFn: ({ signal }) => listWidgets(selected.id, selected.productCursor, signal),
    retry: false,
  })
  const users = useAccountUsers(
    selected,
    scope,
    widgets.data?.items.some((row) => Boolean(row.installed_by)) ?? false,
  )
  useAccountAccessError(widgets.error, actions.onExpired, actions.onForbidden)
  function page(cursor: string | null) {
    const params = new URLSearchParams(search)
    if (cursor) params.set('widget_cursor', cursor)
    else params.delete('widget_cursor')
    navigate(params.toString())
  }
  function refresh() {
    if (selected.productCursor) page(null)
    actions.onSaved()
  }
  const review = useInstallationReview({
    onAccessError(error) {
      if (isUnauthorized(error)) actions.onExpired()
      else actions.onForbidden()
    },
    refresh,
  })
  const dealRetry = useMutation({
    mutationFn: ({ id, version }: { id: AccountWidget['id']; version: number }) =>
      retryInstallationDeal(id, version),
    onSettled: refresh,
  })
  useAccountAccessError(dealRetry.error, actions.onExpired, actions.onForbidden)
  if (widgets.isError)
    return <ReadFailure error={widgets.error} retry={() => void widgets.refetch()} />
  if (widgets.isPending) return <p role="status">Загружаем виджеты…</p>
  const rows = widgets.data.items
  const installerNames = new Map<string, string>(
    users.data?.value?.map((user) => [user.id, user.name]),
  )
  const reviewLocked = review.state.kind === 'checking' || review.state.kind === 'uncertain'
  return (
    <section className={card.surface} aria-label="Наши виджеты">
      <header className={card.sectionHeader}>
        <h2>Наши виджеты</h2>
        <span className={styles.meta}>
          Platform · снимок на {formatTime(widgets.data.snapshot_at)}
        </span>
      </header>
      <InstallationReviewFeedback review={review} />
      {dealRetry.isError ? (
        <p className={card.empty} role="alert">
          Не удалось подтвердить повтор. Проверьте состояние сделки.
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className={card.empty}>Установок пока нет.</p>
      ) : (
        <div
          className={card.tableScroll}
          role="region"
          aria-label="Установки виджетов"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
          tabIndex={0}
        >
          <table className={`${styles.table} ${card.widgetsTable}`}>
            <thead>
              <tr>
                <th scope="col">Статус · Установлен</th>
                <th scope="col">Виджет</th>
                <th scope="col">Оплачен до</th>
                <th scope="col">Установил</th>
                <th scope="col">Сделка</th>
                <th scope="col">Контакт из формы активации</th>
                <th scope="col">Отзыв</th>
                <th scope="col" className={card.actionsHeading}>
                  Действия
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Widget
                  key={row.id}
                  row={row}
                  installerName={
                    row.installed_by ? installerNames.get(row.installed_by) : undefined
                  }
                  account={account}
                  selected={selected}
                  scope={scope}
                  canRenew={canRenew}
                  onReview={canReview ? review.start : undefined}
                  onDealRetry={canReview ? dealRetry.mutate : undefined}
                  reviewLocked={reviewLocked}
                  retryingDeal={dealRetry.isPending}
                  actions={actions}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        rowCount={rows.length}
        onFirst={selected.productCursor ? () => page(null) : undefined}
        hasMore={Boolean(widgets.data.next_cursor)}
        onNext={() => page(widgets.data.next_cursor)}
      />
    </section>
  )
}

const widgetDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})
const installationIcons = {
  active: 'm7.8 12.1 2.9 3 5.6-6.2',
  paused: 'M10 9v6m4-6v6',
  removed: 'M8 12h8',
  error: 'M12 8v4m0 4h.01',
}

function expiredWidgetSubscription(
  row: AccountWidget,
  subscription: AccountDetail['subscription'],
) {
  if (
    subscription?.state !== 'expired' ||
    (row.product_line !== 'TOP' && !(row.product_line === 'PRO' && subscription.plan === 'unified'))
  )
    return undefined
  const expiry = `${subscription.ends_on}T23:59:59.999+03:00`
  return Date.parse(row.installed_at) <= Date.parse(expiry) ? expiry : undefined
}

const reviewDate = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
})

function Widget({
  account,
  row,
  installerName,
  selected,
  scope,
  canRenew,
  onReview,
  onDealRetry,
  reviewLocked,
  retryingDeal,
  actions,
}: {
  account: AccountDetail
  row: AccountWidget
  installerName?: string
  selected: AccountLocation
  scope: string
  canRenew: boolean
  onReview?: (row: AccountWidget) => void
  onDealRetry?: (target: { id: AccountWidget['id']; version: number }) => void
  reviewLocked: boolean
  retryingDeal: boolean
  actions: AccountActions
}) {
  const [renewing, setRenewing] = useState(false)
  const paid = row.product_line === 'TOP' || row.product_line === 'PRO'
  const covered =
    account.subscription?.state === 'active' &&
    (account.subscription.plan === 'unified' || row.product_line === 'TOP')
  const canRenewRow =
    canRenew && paid && !covered && row.lifecycle === 'current' && row.kind !== 'observed'
  const product = row.product_id
  const current = useQuery({
    queryKey: [...accountsKey, scope, selected.id, 'widget-current', product],
    queryFn: ({ signal }) =>
      listWidgets(selected.id, '', signal, { kind: 'currentProduct', product }),
    staleTime: 0,
    enabled: canRenewRow && renewing,
    retry: false,
  })
  useAccountAccessError(current.error, actions.onExpired, actions.onForbidden)
  const latest = current.isError ? undefined : current.data?.items[0]
  const renewalRow = latest ?? row
  const trialDays =
    renewalRow.access.source === 'own_trial' && renewalRow.access.own_until
      ? renewalRow.trial_extension_days
      : undefined
  const expiredSubscription = expiredWidgetSubscription(row, account.subscription)
  const ownExpiry =
    row.access.source === 'own_paid' ||
    row.access.source === 'own_trial' ||
    row.access.source === 'manual'
      ? row.access.own_until
      : null
  const ownExpired =
    ownExpiry !== null && Date.parse(ownExpiry) <= Date.parse(row.access.computed_at)
  const paused = paid && !row.access.active && (ownExpired || expiredSubscription !== undefined)
  const installationStatus =
    row.lifecycle === 'removed'
      ? 'removed'
      : row.lifecycle === 'current' && row.authorization === 'authorized'
        ? paused
          ? 'paused'
          : 'active'
        : 'error'
  const subscriptionUntil =
    row.access.source === 'subscription' && account.subscription
      ? `${account.subscription.ends_on}T23:59:59.999+03:00`
      : expiredSubscription
  const showSubscription =
    subscriptionUntil !== undefined &&
    (!row.access.valid_until ||
      row.access.source === 'subscription' ||
      (!row.access.active && Date.parse(subscriptionUntil) > Date.parse(row.access.valid_until)))
  const paidUntil = showSubscription ? subscriptionUntil : row.access.valid_until
  const accessSource = showSubscription ? 'subscription' : row.access.source
  const trialLength =
    paidUntil && accessSource === 'own_trial'
      ? Math.ceil((Date.parse(paidUntil) - Date.parse(row.installed_at)) / 86_400_000)
      : 0
  const reviewStamp = row.review.reviewed_at ? (
    <time dateTime={row.review.reviewed_at}>
      {'✓ проверен ' + reviewDate.format(new Date(row.review.reviewed_at))}
    </time>
  ) : (
    '✓ проверен'
  )
  const deal = row.deal
  return (
    <tr>
      <td>
        <span
          className={card.widgetInstallation}
          data-state={installationStatus}
          title={
            installationStatus === 'error'
              ? lookupState('installation_authorization', row.authorization).label
              : undefined
          }
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d={installationIcons[installationStatus]}
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {lookupState('account_widget_installation', installationStatus).label}
        </span>
        <time
          className={card.cellSecondary}
          dateTime={row.installed_at}
          title={formatTime(row.installed_at)}
        >
          {widgetDate.format(new Date(row.installed_at))}
        </time>
        {row.removed_at ? (
          <time
            className={card.cellSecondary}
            dateTime={row.removed_at}
            title={formatTime(row.removed_at)}
          >
            Удалён {widgetDate.format(new Date(row.removed_at))}
          </time>
        ) : null}
      </td>
      <td>
        <div className={card.rowBadges}>
          {row.product_line && (
            <span className={card.widgetCategory} data-category={row.product_line}>
              {lookupState('product_line', row.product_line).label}
            </span>
          )}
          <span className={card.widgetName}>{row.product_name || row.product_code}</span>
        </div>
        <span className={card.cellSecondary}>
          {row.widget_version ? 'версия ' + row.widget_version : 'Версия не получена'}
        </span>
      </td>
      <td>
        {paidUntil ? (
          <time className={card.widgetPaidUntil} dateTime={paidUntil} title={formatTime(paidUntil)}>
            {widgetDate.format(new Date(paidUntil))}
          </time>
        ) : (
          '—'
        )}
        {accessSource === 'own_trial' ? (
          <span className={card.widgetTrial}>
            {trialLength > 0 ? `тест ${trialLength} дн.` : 'Пробный период'}
          </span>
        ) : accessSource !== 'none' ? (
          <span className={card.cellSecondary}>
            {accessSource === 'free'
              ? 'бесплатный'
              : lookupState('product_access_source', accessSource).label}
          </span>
        ) : null}
      </td>
      <td className={card.widgetDetails}>
        {row.installed_by ? <span>ID {row.installed_by}</span> : null}
        {installerName ? <small>{installerName}</small> : null}
        {row.installer_email ? <small>{row.installer_email}</small> : null}
        {!row.installed_by && !row.installer_email ? '—' : null}
      </td>
      <td className={card.widgetDetails}>
        <DealCell
          deal={deal}
          disabled={retryingDeal}
          retry={
            deal && onDealRetry
              ? () => onDealRetry({ id: row.id, version: deal.retry_version })
              : undefined
          }
        />
      </td>
      <td className={card.widgetDetails}>
        <ContactCell contact={row.contact} />
      </td>
      <td>
        <FeedbackSwitch
          account={account}
          row={row}
          actions={actions}
          editable={
            !!onReview &&
            account.capabilities.some((c) => c.action === 'account.profile' && c.allowed)
          }
        />
      </td>
      <td className={card.widgetActions}>
        <div className={card.actionStatus}>
          {row.kind === 'observed' ? (
            <StatusBadge
              domain="installation_event"
              state={row.last_lifecycle_event}
              variant="text"
            />
          ) : row.review.reviewed ? (
            <span className={card.reviewStamp}>{reviewStamp}</span>
          ) : (
            <ReviewBadge row={row} />
          )}
        </div>
        <div className={card.actionStack}>
          {row.lifecycle === 'current' && row.kind !== 'observed' && onReview && (
            <button type="button" onClick={() => onReview(row)} disabled={reviewLocked}>
              {row.review.reviewed ? 'Снять отметку' : 'Отметить проверку'}
            </button>
          )}
          {canRenewRow ? (
            <div>
              <button
                type="button"
                className={card.renewButton}
                aria-expanded={renewing}
                onClick={() => setRenewing(!renewing)}
              >
                Продлить
              </button>
              {renewing && (
                <>
                  {current.isError ? (
                    <ReadFailure error={current.error} retry={() => void current.refetch()} />
                  ) : current.isPending ? (
                    <p role="status">Проверяем текущий срок…</p>
                  ) : !latest ? (
                    <p role="alert">Текущая установка не найдена.</p>
                  ) : null}
                  {latest ? (
                    <AccountForm
                      {...actions}
                      id={selected.id + ':renewal:' + renewalRow.product_id}
                      title="Продление тарифа виджета"
                      version={renewalRow.entitlement_version}
                      initial={{ until: '', reason: '', trialDays: '' }}
                      current={
                        <p>Текущий срок тарифа: {formatTime(renewalRow.access.own_until)}.</p>
                      }
                      submitLabel="Продлить доступ"
                      command={(fields, _, version, key) => ({
                        kind: 'renewal',
                        account: selected.id,
                        product: renewalRow.product_id,
                        version,
                        key,
                        body: JSON.stringify({
                          product_id: renewalRow.product_id,
                          target_until: new Date(fields.until).toISOString(),
                          reason: fields.reason.trim(),
                          ...(fields.trialDays ? { trial_days: Number(fields.trialDays) } : {}),
                        }),
                      })}
                    >
                      {(fields, edit) => (
                        <>
                          {trialDays && (
                            <button
                              type="button"
                              disabled={current.isFetching}
                              onClick={async () => {
                                const fresh = await current.refetch()
                                const item = fresh.data?.items[0]
                                if (
                                  fresh.isError ||
                                  !item ||
                                  !item.access.own_until ||
                                  item.access.source !== 'own_trial' ||
                                  item.entitlement_version !== renewalRow.entitlement_version ||
                                  item.trial_extension_days !== trialDays
                                )
                                  return
                                const base = Math.max(
                                  Date.parse(item.access.computed_at),
                                  Date.parse(item.access.own_until),
                                )
                                edit('until', new Date(base + trialDays * 86400000).toISOString())
                                edit('trialDays', String(trialDays))
                                edit('reason', 'Продление теста на ' + trialDays + ' дн.')
                              }}
                            >
                              Тест +{trialDays} дней
                            </button>
                          )}
                          {fields.trialDays ? (
                            <>
                              <p role="status">Новый срок теста: {formatTime(fields.until)}</p>
                              <button
                                type="button"
                                onClick={() => {
                                  edit('trialDays', '')
                                  edit('until', '')
                                  edit('reason', '')
                                }}
                              >
                                Выбрать дату вручную
                              </button>
                            </>
                          ) : (
                            <label>
                              Продлить до
                              <input
                                type="datetime-local"
                                required
                                value={fields.until}
                                onChange={(event) => edit('until', event.target.value)}
                              />
                            </label>
                          )}
                          <label>
                            Причина продления
                            <input
                              required
                              maxLength={1000}
                              value={fields.reason}
                              onChange={(event) => edit('reason', event.target.value)}
                            />
                          </label>
                        </>
                      )}
                    </AccountForm>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </td>
    </tr>
  )
}

function FeedbackSwitch({
  account,
  row,
  actions,
  editable,
}: {
  account: AccountDetail
  row: AccountWidget
  actions: AccountActions
  editable: boolean
}) {
  const cmd = useAccountCommand(account.account_id + ':feedback:' + row.product_id, actions)
  const checked = account.feedbackProducts?.includes(row.product_id) ?? false
  const conflict = cmd.entry.state.kind === 'conflict'
  return (
    <>
      <input
        className={card.feedbackSwitch}
        type="checkbox"
        role="switch"
        checked={checked}
        aria-checked={checked}
        aria-label={'Отзыв о виджете ' + row.product_name}
        disabled={!editable || !account.feedbackProducts || cmd.locked || conflict}
        onChange={() =>
          cmd.start({
            kind: 'profile',
            account: account.account_id,
            version: account.version,
            key: createRequestKey(),
            body: JSON.stringify({
              widget_feedback: { product_id: row.product_id, left: !checked },
              reason: checked ? 'Снята отметка об отзыве' : 'Клиент оставил отзыв о виджете',
            }),
          })
        }
      />
      {conflict && (
        <button type="button" onClick={cmd.discardDraft}>
          Проверить обновлённую отметку
        </button>
      )}
      {cmd.entry.state.kind !== 'saved' && <CommandFeedback command={cmd} />}
    </>
  )
}

function WidgetFacts({ row }: { row: AccountWidget }) {
  return (
    <dl className={styles.facts}>
      <dt>Поколение установки</dt>
      <dd>{row.generation}</dd>
      <dt>{row.kind === 'observed' ? 'Зарегистрирован в Core' : 'Установлен'}</dt>
      <dd>{formatTime(row.installed_at)}</dd>
      <dt>Удалён</dt>
      <dd>{row.removed_at ? formatTime(row.removed_at) : '—'}</dd>
      <dt>Установка</dt>
      <dd>
        <StatusBadge domain="installation_lifecycle" state={row.lifecycle} calm />
      </dd>
      <dt>Авторизация</dt>
      <dd>
        <StatusBadge domain="installation_authorization" state={row.authorization} calm />
      </dd>
      <dt>Категория</dt>
      <dd>
        <StatusBadge domain="product_line" state={row.product_line ?? 'uncategorized'} calm />
      </dd>
      <dt>Статус</dt>
      <dd>
        <WidgetAccessStatus access={row.access} />
      </dd>
      <dt>Источник срока</dt>
      <dd>
        <StatusBadge domain="product_access_source" state={row.access.source} calm />
      </dd>
      <dt>Доступ до</dt>
      <dd>{row.access.valid_until ? formatTime(row.access.valid_until) : '—'}</dd>
      <dt>Собственный срок</dt>
      <dd>{row.access.own_until ? formatTime(row.access.own_until) : '—'}</dd>
      <dt>Доступ рассчитан</dt>
      <dd>{formatTime(row.access.computed_at)}</dd>
      <dt>Версия срока</dt>
      <dd>{row.entitlement_version}</dd>
    </dl>
  )
}
function HistoricalWidget({
  selected,
  scope,
  onExpired,
  onForbidden,
}: Pick<Props, 'selected' | 'scope' | 'onExpired' | 'onForbidden'>) {
  const episode = selected.episode ?? ''
  const result = useQuery({
    queryKey: [...accountsKey, scope, selected.id, 'episode', episode],
    queryFn: ({ signal }) => resolveEpisode(selected.id, episode, signal),
    retry: false,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  })
  useAccountAccessError(result.error, onExpired, onForbidden)
  if (result.isError)
    return (
      <>
        <ReadFailure error={result.error} retry={() => void result.refetch()} />
        <p role="alert">
          {result.error instanceof Error && !('status' in result.error) ? result.error.message : ''}
        </p>
      </>
    )
  if (result.isPending) return <p role="status">Ищем точную установку…</p>
  if (!result.data) return <p>Установка с указанным ID не найдена в снимке.</p>
  return (
    <section className={styles.panel}>
      <h3>{result.data.product_name || result.data.product_code}</h3>
      <p>ID установки {result.data.id}</p>
      <WidgetFacts row={result.data} />
    </section>
  )
}

const userFilters = {
  active: 'Активные',
  all: 'Все',
  inactive: 'Деактивированные',
  admins: 'Администраторы',
} as const
type UserFilter = keyof typeof userFilters
type CrmUser = NonNullable<Awaited<ReturnType<typeof listUsers>>['value']>[number]

function useAccountUsers(selected: AccountLocation, scope: string, enabled: boolean) {
  return useQuery({
    queryKey: [...accountsKey, scope, selected.id, 'crm-users'],
    queryFn: ({ signal }) => listUsers(selected.id, signal),
    enabled,
    retry: false,
  })
}

function userCounts(items: CrmUser[]) {
  const active = items.filter((user) => user.is_active).length
  return {
    active,
    all: items.length,
    inactive: items.length - active,
    admins: items.filter((user) => user.is_admin).length,
  }
}

type TabCount = { value: string; description: string; muted?: boolean }

function unavailableTabCount(description: string): TabCount {
  return { value: '—', description, muted: true }
}

function usersTabCount(
  users: ReturnType<typeof useAccountUsers> | undefined,
  summary: AccountDetail['crm_users_summary'],
): TabCount {
  if (users?.isError) return unavailableTabCount('Не удалось получить реестр пользователей')
  const observation = users?.data ?? summary
  if (
    (observation?.state !== 'fresh' && observation?.state !== 'stale') ||
    observation.value === undefined
  ) {
    return unavailableTabCount('Нет подтверждённых данных о пользователях')
  }
  const counts = Array.isArray(observation.value)
    ? { active: userCounts(observation.value).active, total: observation.value.length }
    : observation.value
  const stale = observation.state === 'stale'
  const time = observation.observed_at ? ' от ' + formatTime(observation.observed_at) : ''
  return {
    value: counts.active + '/' + counts.total,
    description: `Активных ${counts.active} из ${counts.total}${stale ? '. Устаревший снимок' + time : ''}`,
    muted: stale,
  }
}

function marketTabCount(market: ReturnType<typeof useAccountMarketWidgets>): TabCount {
  if (market.isPending || market.isFetching || market.isPaused)
    return unavailableTabCount('Загружается снимок amoМаркета')
  if (market.isError) return unavailableTabCount('Не удалось получить снимок amoМаркета')
  if (!market.data?.covered)
    return unavailableTabCount('Аккаунт пока не входит в снимок amoМаркета')
  const { summary } = market.data
  if (summary?.status === 'stale') {
    return unavailableTabCount(
      'Снимок аккаунта устарел' +
        (summary.observedAt ? ' · ' + formatTime(summary.observedAt) : ''),
    )
  }
  if (summary?.status !== 'fresh') return unavailableTabCount('Нет свежих данных об установках')
  const uncertainty = summary.uncertain ? ' · Без свежего подтверждения: ' + summary.uncertain : ''
  if (summary.current === 0 && summary.uncertain > 0) {
    return unavailableTabCount('Данных недостаточно для подтверждения нуля' + uncertainty)
  }
  return {
    value: String(summary.current),
    description: 'Подтверждённых текущих установок: ' + summary.current + uncertainty,
  }
}

function matchesUser(user: CrmUser, filter: UserFilter) {
  if (filter === 'active') return user.is_active
  if (filter === 'inactive') return !user.is_active
  if (filter === 'admins') return user.is_admin
  return true
}

function Users({
  search,
  navigate,
  users,
}: Pick<Props, 'search' | 'navigate'> & {
  users: ReturnType<typeof useAccountUsers>
}) {
  if (users.isError) return <ReadFailure error={users.error} retry={() => void users.refetch()} />
  if (users.isPending) return <p role="status">Загружаем пользователей…</p>
  const params = new URLSearchParams(search)
  const filterValue = params.get('users_filter')
  const filter =
    filterValue && Object.hasOwn(userFilters, filterValue) ? (filterValue as UserFilter) : 'active'
  const searchValue = params.get('users_q') ?? ''
  const term = searchValue.trim().toLocaleLowerCase('ru-RU')
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = String(new FormData(event.currentTarget).get('query') ?? '').trim()
    if (value) params.set('users_q', value)
    else params.delete('users_q')
    params.delete('users_page')
    navigate(params.toString())
  }
  return (
    <AccountEvidence title="Пользователи amoCRM" value={users.data}>
      {(items) => {
        const counts = userCounts(items)
        const rows = items
          .filter(
            (user) =>
              matchesUser(user, filter) &&
              (user.name.toLocaleLowerCase('ru-RU').includes(term) || user.id.includes(term)),
          )
          .sort(
            (a, b) =>
              Number(b.is_admin) - Number(a.is_admin) ||
              a.id.length - b.id.length ||
              a.id.localeCompare(b.id),
          )
        const userPage = paginateArray(rows, 'users', params, navigate)
        return (
          <>
            <div className={card.userToolbar}>
              <nav className={card.userFilters} aria-label="Статус пользователей">
                {(Object.keys(userFilters) as UserFilter[]).map((key) => {
                  const next = new URLSearchParams(search)
                  if (key === 'active') next.delete('users_filter')
                  else next.set('users_filter', key)
                  next.delete('users_page')
                  return (
                    <ManagerLink
                      key={key}
                      current={filter === key}
                      search={next.toString()}
                      navigate={navigate}
                    >
                      {userFilters[key]} · {counts[key]}
                    </ManagerLink>
                  )
                })}
              </nav>
              <form key={searchValue} onSubmit={apply} className={card.userSearch}>
                <input
                  type="search"
                  name="query"
                  aria-label="Имя или ID пользователя"
                  placeholder="Имя или ID"
                  defaultValue={searchValue}
                  maxLength={256}
                />
                <button type="submit">Найти</button>
              </form>
            </div>
            {rows.length === 0 ? (
              <p className={card.empty}>
                {items.length ? 'Пользователи по фильтру не найдены.' : 'Пользователей нет.'}
              </p>
            ) : (
              <div
                className={card.tableScroll}
                role="region"
                aria-label="Таблица пользователей"
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
                tabIndex={0}
              >
                <table className={`${styles.table} ${card.usersTable}`}>
                  <thead>
                    <tr>
                      <th scope="col">Имя</th>
                      <th scope="col">ID</th>
                      <th scope="col">Права</th>
                      <th scope="col">Статус</th>
                    </tr>
                  </thead>
                  <tbody>
                    {userPage.rows.map((user) => (
                      <tr key={user.id} className={user.is_active ? undefined : card.inactiveUser}>
                        <td>{user.name}</td>
                        <td>{user.id}</td>
                        <td>{user.is_admin ? 'Администратор' : 'Пользователь'}</td>
                        <td>
                          <StatusBadge
                            domain="crm_user"
                            state={user.is_active ? 'active' : 'inactive'}
                            calm
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pagination {...userPage.pagination} label="Страницы списка пользователей" />
          </>
        )
      }}
    </AccountEvidence>
  )
}

export function ManagerAccountCard({
  directory,
  selected,
  search,
  navigate,
  grants,
  scope,
  onExpired,
  onForbidden,
}: Props) {
  const cache = useQueryClient()
  const detail = useQuery({
    queryKey: [...accountsKey, scope, selected.id, 'detail'],
    queryFn: ({ signal }) => getAccount(selected.id, signal),
    retry: false,
    refetchInterval: 60_000,
  })
  useAccountAccessError(detail.error, onExpired, onForbidden)
  const actions = {
    onExpired,
    onForbidden,
    onSaved: () => {
      void cache.invalidateQueries({ queryKey: [...accountsKey, scope] })
      void cache.invalidateQueries({ queryKey: [...installationsKey, scope] })
      void cache.invalidateQueries({ queryKey: ['managers', 'timeline', scope] })
    },
  }
  const tabLinks = Object.entries(accountTabs) as [AccountTab, string][]
  const account = detail.isError ? undefined : detail.data
  const users = useAccountUsers(selected, scope, !!account && selected.tab === 'users')
  useAccountAccessError(selected.tab === 'users' ? users.error : null, onExpired, onForbidden)
  const market = useAccountMarketWidgets(selected.id, scope, search, !!account)
  useAccountAccessError(market.error, onExpired, onForbidden)
  const tabCountId = useId()
  const tabCounts: Partial<Record<AccountTab, TabCount | undefined>> = {
    widgets: account
      ? {
          value: String(account.active_products_count),
          description: 'Активных продуктов: ' + account.active_products_count,
        }
      : undefined,
    users: usersTabCount(selected.tab === 'users' ? users : undefined, account?.crm_users_summary),
    market_widgets: marketTabCount(market),
  }
  const canWrite = grants.includes('clients.write')
  const canWritePortrait =
    canWrite &&
    (account?.capabilities.some(
      (capability) => capability.action === 'account.portrait' && capability.allowed,
    ) ??
      false)
  const parent = workspaceSection(search)
  const clientsCursor =
    parent === 'clients' ? new URLSearchParams(search).get('clients_cursor') : null
  const invalidClientsCursor = useInvalidAccountListCursor(scope, clientsCursor)
  const listLocation = listSearch(search)
  const returnLocation = invalidClientsCursor
    ? updateAccountSearch(listLocation, { cursor: null })
    : listLocation
  return (
    <article className={styles.workspace}>
      <nav aria-label="Путь к карточке аккаунта" className={card.breadcrumb}>
        <ManagerLink search={returnLocation} navigate={navigate}>
          {accountListLabels[parent] ?? 'Установки'}
        </ManagerLink>
        {account ? (
          <>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{accountTitle(account)}</span>
          </>
        ) : null}
      </nav>
      {detail.isError ? (
        <ReadFailure error={detail.error} retry={() => void detail.refetch()} />
      ) : detail.isPending || !account ? (
        <p role="status">Загружаем карточку…</p>
      ) : (
        <>
          <AccountOverview
            scope={scope}
            canRenew={grants.includes('clients.renew')}
            account={account}
            canWrite={canWrite}
            onRefreshed={() => {
              if (clientsCursor) invalidateAccountListCursor(cache, scope, clientsCursor)
            }}
            usersLink={(label) => (
              <ManagerLink
                search={accountSearch(search, account.account_id, 'users')}
                navigate={navigate}
                label={'Пользователи amoCRM, активных ' + label}
              >
                {label}
              </ManagerLink>
            )}
            {...actions}
          />
          <nav className={styles.tabs + ' ' + card.tabs} aria-label="Вкладки клиента">
            {tabLinks.map(([tab, label]) => {
              const count = tabCounts[tab]
              const descriptionId = count ? tabCountId + '-' + tab : undefined
              return (
                <ManagerLink
                  key={tab}
                  search={accountSearch(search, account.account_id, tab)}
                  navigate={navigate}
                  current={selected.tab === tab}
                  describedBy={descriptionId}
                >
                  {label}
                  {count ? (
                    <>
                      <span
                        className={card.tabCount}
                        data-muted={count.muted || undefined}
                        title={count.description}
                        aria-hidden="true"
                      >
                        {count.value}
                      </span>
                      <span id={descriptionId} hidden>
                        {count.description}
                      </span>
                    </>
                  ) : null}
                </ManagerLink>
              )
            })}
          </nav>
          {selected.tab === 'widgets' && canWrite
            ? account.marketReauthorization.map((link) => (
                <ReauthorizationNotice key={link.url} {...link} />
              ))
            : null}
          {selected.tab === 'widgets' && selected.episode ? (
            <HistoricalWidget
              selected={selected}
              scope={scope}
              onExpired={onExpired}
              onForbidden={onForbidden}
            />
          ) : selected.tab === 'widgets' ? (
            <Widgets
              account={account}
              selected={selected}
              scope={scope}
              search={search}
              navigate={navigate}
              canReview={canWrite}
              canRenew={
                grants.includes('clients.renew') &&
                account.capabilities.some(
                  (capability) => capability.action === 'account.renewal' && capability.allowed,
                )
              }
              {...actions}
            />
          ) : null}
          {selected.tab === 'audit' ? (
            <AccountAudit
              key={selected.id}
              account={selected.id}
              scope={scope}
              search={search}
              navigate={navigate}
              timeZone={account.time_zone}
              canWrite={canWrite}
              canDeleteReports={grants.includes('clients.reports.delete')}
              {...actions}
            />
          ) : null}
          {selected.tab === 'portrait' ? (
            <AccountPortrait
              account={selected.id}
              scope={scope}
              search={search}
              navigate={navigate}
              canWrite={canWritePortrait}
              canConfigure={grants.includes('configuration.manage')}
              {...actions}
            />
          ) : null}
          {selected.tab === 'history' ? (
            <Timeline
              context={{ kind: 'history', account: selected.id }}
              search={search}
              navigate={navigate}
              grants={grants}
              scope={scope}
              onExpired={onExpired}
              onForbidden={onForbidden}
            />
          ) : null}
          {selected.tab === 'market_widgets' ? (
            <AccountMarketWidgets result={market} search={search} navigate={navigate} />
          ) : null}
          {selected.tab === 'users' ? (
            <Users search={search} navigate={navigate} users={users} />
          ) : null}
          {directory && selected.tab !== 'audit' && !selected.episode && (
            <LinkedExternalWidgets
              account={selected.id}
              scope={scope}
              onExpired={onExpired}
              onForbidden={onForbidden}
              canWrite={canWrite}
              tab={selected.tab}
              search={search}
              navigate={navigate}
            />
          )}
        </>
      )}
    </article>
  )
}
