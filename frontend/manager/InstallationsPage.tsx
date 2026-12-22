import { InstallationDetails } from './InstallationDetails'
import { ExternalQueueRow } from './ExternalInstallation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { isApiError, isForbidden, isUnauthorized } from '../src/api/client'
import { Pagination } from '../src/components/Pagination'
import { snapshotPagination } from './snapshotPagination'
import { EmptyState } from '../src/components/EmptyState'
import { RefreshButton } from '../src/components/RefreshStatus'
import { StatusBadge } from '../src/components/StatusBadge'
import { EMPTY, formatRelativeTime, formatTime } from '../src/lib/format'
import { accountSearch, ManagerLink } from './accountsLocation'
import { moscowOffset } from './accountTimeZone'
import { InstallationDealSettings } from './CompanyWorkflowPanel'
import type { AccountAccess } from './AccountsPage'
import { InstallationFilters } from './InstallationFilters'
import {
  formatActivationPhone,
  listInstallations,
  retryInstallationDeal,
  type Installation,
  type InstallationPage,
} from './installationsApi'
import { getInstallationSearch, type useManagerLocation } from './installationsLocation'
import { useInstallationReview } from './useInstallationReview'
import styles from './InstallationsPage.module.css'

export const installationsKey = ['managers', 'installations']

type Props = ReturnType<typeof useManagerLocation> & {
  directory?: boolean
  scope: string
  canWrite: boolean
  canConfigureDeals: boolean
  onExpired: () => void
  onForbidden: () => void
}

function ObservedTime({ value }: { value: string | null | undefined }) {
  return <time dateTime={value ?? undefined}>{formatTime(value)}</time>
}

const installationDate = new Intl.DateTimeFormat('ru-RU', {
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  month: '2-digit',
  day: '2-digit',
})
const dayMs = 86_400_000
const relativeDays = new Intl.RelativeTimeFormat('ru-RU')

function installationAge(installed: string, snapshot: string) {
  const age = Date.parse(snapshot) - Date.parse(installed)
  const days = Math.floor(Math.abs(age) / dayMs)
  return days < 1
    ? formatRelativeTime(installed, new Date(snapshot))
    : relativeDays.format(-Math.sign(age) * days, 'day')
}

function UnspecifiedClientStatus() {
  const descriptionId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const hint = useRef<HTMLDivElement>(null)

  function showHint() {
    const button = trigger.current
    const popup = hint.current
    if (!button || !popup || popup.matches(':popover-open')) return

    const bounds = button.getBoundingClientRect()
    popup.showPopover()
    const left = Math.min(bounds.left, document.documentElement.clientWidth - popup.offsetWidth - 8)
    const fitsBelow = bounds.bottom + popup.offsetHeight + 8 <= window.innerHeight
    popup.style.left = Math.max(8, left) + 'px'
    popup.style.top =
      (fitsBelow ? bounds.bottom : Math.max(8, bounds.top - popup.offsetHeight)) + 'px'
  }

  function hideHint() {
    hint.current?.hidePopover()
  }

  return (
    <div
      className={styles.statusHint}
      onMouseEnter={showHint}
      onMouseLeave={() => {
        if (document.activeElement !== trigger.current) hideHint()
      }}
      onFocus={showHint}
      onBlur={hideHint}
    >
      <button
        ref={trigger}
        className={styles.statusHintTrigger}
        type="button"
        aria-describedby={descriptionId}
        onClick={showHint}
      >
        <StatusBadge domain="client_classification" state="unknown" />
      </button>
      <div
        ref={hint}
        id={descriptionId}
        className={styles.statusHintPopup}
        popover="auto"
        role="tooltip"
      >
        Для этого аккаунта не задан статус клиента. Его можно выбрать в карточке клиента.
      </div>
    </div>
  )
}

export function ContactCell({
  contact,
  installerEmail,
  expectsContact,
  queue,
}: {
  contact: Installation['contact']
  installerEmail?: string
  expectsContact?: boolean
  queue?: { episode: string; accountCount?: number; navigate: Props['navigate'] }
}) {
  if (!contact) {
    if (!installerEmail && !expectsContact) {
      return <StatusBadge domain="installation_contact" state="unavailable" variant="text" />
    }
    return (
      <div className={styles.emptyContact}>
        <StatusBadge domain="installation_contact" state="not_entered" variant="label" />
        {installerEmail ? <small>установил: {installerEmail}</small> : null}
      </div>
    )
  }
  return (
    <>
      {queue ? (
        <div className={styles.activationContact}>
          <span>{formatActivationPhone(contact.phone)}</span>
          {queue.accountCount === undefined ? null : (
            <ManagerLink
              className={styles.activationAccountsLink}
              search={new URLSearchParams({
                section: 'clients',
                clients_activation_episode_id: queue.episode,
              }).toString()}
              navigate={queue.navigate}
              label={`Клиенты по телефону активации (${queue.accountCount})`}
            >
              ({queue.accountCount})
            </ManagerLink>
          )}
        </div>
      ) : (
        <a href={'tel:' + contact.phone}>{contact.phone}</a>
      )}
      <small>
        {queue ? contact.name : `Активировал: ${contact.name}`}
        {queue && contact.role ? ` · ${contact.role}` : null}
      </small>
      {contact.email ? <small>{contact.email}</small> : null}
    </>
  )
}

export function DealCell({
  deal,
  retry,
  disabled,
  inQueue = false,
}: {
  deal: Installation['deal']
  retry?: () => void
  disabled: boolean
  inQueue?: boolean
}) {
  if (deal?.url) {
    return (
      <a className={styles.dealLink} href={deal.url} target="_blank" rel="noopener noreferrer">
        №{deal.id} ↗
      </a>
    )
  }
  const waitingForTariff = deal?.state === 'pending' && deal.reason === 'deal_tariff_unknown'
  const technicalAccount = deal?.state === 'skipped' && deal.reason === 'deal_technical_account'
  const status = waitingForTariff ? deal.reason : (deal?.state ?? 'unavailable')
  return (
    <>
      <span className={styles.dealStatus} data-state={status}>
        <StatusBadge
          domain="installation_deal"
          state={status}
          variant={inQueue && (status === 'pending' || status === 'failed') ? 'badge' : 'text'}
        />
      </span>
      {waitingForTariff ? <small>Запустите поддерживаемый виджет в amoCRM</small> : null}
      {technicalAccount ? <small>Технический аккаунт</small> : null}
      {deal?.next_run_at ? (
        <small>
          <ObservedTime value={deal.next_run_at} />
        </small>
      ) : null}
      {deal?.can_retry && retry ? (
        <button type="button" className={styles.detailButton} onClick={retry} disabled={disabled}>
          {deal.state === 'reconciling' ? 'Проверить сделку' : 'Повторить'}
        </button>
      ) : null}
    </>
  )
}

function InstallationMarkers({ row }: { row: Installation }) {
  const removed = row.lifecycle === 'removed'
  const repeat = row.kind === 'reinstall'
  const reauthorized = row.last_lifecycle_event === 'reauthorized'
  const check = row.disconnect?.status
  const showCheck = check && check !== 'not_reported' && check !== 'superseded'
  if (!removed && !repeat && !reauthorized && !showCheck) return null
  return (
    <div className={styles.markers}>
      {(repeat || reauthorized) && (
        <span className={styles.tags}>
          {repeat && (
            <span className={styles.markerTag}>
              <StatusBadge domain="installation_kind" state="reinstall" />
            </span>
          )}
          {reauthorized && (
            <StatusBadge domain="installation_event" state="reauthorized" variant="text" />
          )}
        </span>
      )}
      {showCheck && (
        <span className={styles.markerTag}>
          <StatusBadge
            domain="installation_disconnect"
            state={check}
            title={check === 'received' ? undefined : row.disconnect?.next_step}
          />
        </span>
      )}
      {removed && (
        <span className={styles.removed}>
          {!showCheck && (
            <StatusBadge domain="account_widget_installation" state="removed" variant="label" />
          )}
          {row.removed_at ? (
            <ObservedTime value={row.removed_at} />
          ) : (
            <span className={styles.unknownDate}>Дата удаления неизвестна</span>
          )}
        </span>
      )}
    </div>
  )
}

export function ReviewBadge({ row }: { row: Installation }) {
  return (
    <StatusBadge
      domain="installation_review"
      state={row.review.reviewed ? 'reviewed' : 'unreviewed'}
      calm
    />
  )
}

export function InstallationReviewFeedback({
  review,
}: {
  review: ReturnType<typeof useInstallationReview>
}) {
  const { state } = review
  if (state.kind === 'checking') {
    return (
      <p className={styles.message} role="status">
        Проверяем результат изменения отметки…
      </p>
    )
  }
  if (state.kind === 'uncertain') {
    return (
      <div className={styles.message} role="alert">
        <StatusBadge domain="operation" state="unknown_outcome" />
        <button type="button" onClick={review.retry} disabled={review.retryBlocked}>
          Повторить запрос отметки
        </button>
        {review.retryBlocked ? <span>Повтор станет доступен после паузы сервера.</span> : null}
      </div>
    )
  }
  if (state.kind === 'notice') {
    return (
      <p className={styles.message} role={state.error ? 'alert' : 'status'}>
        {state.message}
      </p>
    )
  }
  return null
}

export function InstallationsHeading({
  canConfigureDeals,
  refreshControl,
  ...access
}: AccountAccess & { canConfigureDeals: boolean; refreshControl?: ReactNode }) {
  return (
    <header className={styles.heading}>
      <h1 id="installations-heading">Установки</h1>
      {refreshControl || canConfigureDeals ? (
        <div className={styles.headingActions}>
          {refreshControl}
          {canConfigureDeals ? <InstallationDealSettings {...access} /> : null}
        </div>
      ) : null}
    </header>
  )
}

// The two review queues exclude Core observations. The unfiltered total
// includes them, so do not infer one count by subtracting the others.
function reviewSummary(page: InstallationPage | undefined, review: string | null) {
  if (!page) return undefined
  const { queue_counts, summary, items } = page
  if (page.directory) return queue_counts ?? summary
  if (review === 'all') {
    return {
      total: summary.total,
      reviewed: summary.reviewed,
      unreviewed:
        items.length === summary.total
          ? items.filter(
              (row) => !('source' in row) && row.kind !== 'observed' && !row.review.reviewed,
            ).length
          : undefined,
    }
  }
  return {
    reviewed: queue_counts?.reviewed ?? (review === 'reviewed' ? summary.reviewed : undefined),
    unreviewed:
      queue_counts?.unreviewed ?? (review === 'unreviewed' ? summary.unreviewed : undefined),
  }
}

export function InstallationsPage({
  directory,
  search,
  updateFilters,
  navigate,
  scope,
  canWrite,
  canConfigureDeals,
  onExpired,
  onForbidden,
}: Props) {
  const client = useQueryClient()
  const filters = getInstallationSearch(search)
  if (!filters.has('state')) filters.set('state', 'current')
  if (!filters.has('review')) filters.set('review', 'unreviewed')
  const searchKey = filters.toString()
  const [denied, setDenied] = useState(false)
  const [selection, setSelection] = useState<{ search: string; id: Installation['id'] } | null>(
    null,
  )

  function refresh() {
    if (directory) {
      void client.invalidateQueries({ queryKey: ['managers', 'external', scope] })
      void client.invalidateQueries({ queryKey: ['managers', 'products', scope] })
      void client.invalidateQueries({ queryKey: ['managers', 'accounts', scope] })
    }
    if (getInstallationSearch(window.location.search).has('cursor')) {
      client.removeQueries({ queryKey: installationsKey, type: 'inactive' })
      updateFilters({ cursor: null }, true)
    } else {
      void client.invalidateQueries({ queryKey: installationsKey })
    }
  }

  const dealRetry = useMutation({
    mutationFn: ({ id, version }: { id: Installation['id']; version: number }) =>
      retryInstallationDeal(id, version),
    onSettled: refresh,
  })

  const review = useInstallationReview({
    onAccessError(error) {
      if (isUnauthorized(error)) onExpired()
      else setDenied(true)
    },
    refresh,
  })

  const list = useQuery({
    queryKey: [...installationsKey, scope, searchKey],
    queryFn: ({ signal }) => listInstallations(searchKey, signal, directory),
    enabled: !denied,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const unauthorized = isUnauthorized(list.error)
  const forbidden = denied || isForbidden(list.error)
  const { cancel } = review
  useEffect(() => {
    if (unauthorized) onExpired()
    if (forbidden) {
      cancel()
      setSelection(null)
      setDenied(true)
      client.removeQueries({ queryKey: installationsKey })
      onForbidden()
    }
  }, [cancel, client, forbidden, onExpired, onForbidden, unauthorized])

  const snapshot =
    list.isFetching || list.isError || list.isPaused || forbidden ? undefined : list.data
  const error = list.error
  const errorCode = isApiError(error) ? error.detailCode : undefined
  const lockReview = review.state.kind === 'checking' || review.state.kind === 'uncertain'
  const ascending = filters.get('sort') === 'installed_at'

  if (unauthorized) return null

  return (
    <section className={styles.page} aria-labelledby="installations-heading">
      <InstallationsHeading
        canConfigureDeals={canConfigureDeals}
        refreshControl={
          forbidden ? undefined : (
            <RefreshButton
              label="Обновить установки"
              fetching={list.isFetching}
              onRefresh={refresh}
            />
          )
        }
        scope={scope}
        onExpired={onExpired}
        onForbidden={onForbidden}
      />
      {forbidden ? (
        <p className={styles.message} role="alert">
          Нет доступа к установкам.
        </p>
      ) : (
        <>
          <p className={styles.intro}>
            Нажмите на аккаунт, чтобы открыть карточку клиента. Подробности установки доступны по
            кнопке «…» рядом с датой.
          </p>
          <InstallationFilters
            directory={directory}
            filters={filters}
            apply={updateFilters}
            summary={reviewSummary(snapshot, filters.get('review'))}
          />
          {snapshot?.directory &&
            (snapshot.directory.available ? (
              <p className={styles.intro}>
                По данным виджета · установок{' '}
                {snapshot.directory.count - snapshot.directory.attempts} · попыток{' '}
                {snapshot.directory.attempts}
              </p>
            ) : (
              <p role="status" className={styles.message}>
                Данные внешних виджетов недоступны. Список и счётчики неполные.
              </p>
            ))}
          {dealRetry.isError ? (
            <p className={styles.message} role="alert">
              Не удалось подтвердить повтор. Проверьте состояние сделки.
            </p>
          ) : null}
          <InstallationReviewFeedback review={review} />
          {list.isFetching || (list.isPending && !list.isPaused) ? (
            <p className={styles.message} role="status">
              Загружаем установки…
            </p>
          ) : null}
          {!list.isFetching && (list.isError || list.isPaused) ? (
            <div className={styles.message} role="alert">
              {errorCode === 'invalid_cursor' ? (
                <>
                  <span>Снимок списка истёк или его параметры изменились.</span>
                  <button type="button" onClick={() => updateFilters({ cursor: null }, true)}>
                    В начало
                  </button>
                </>
              ) : errorCode === 'query_too_broad' ? (
                <span>Слишком много установок. Уточните фильтры.</span>
              ) : isApiError(error) && error.status === 400 ? (
                <span>Проверьте значения фильтров.</span>
              ) : (
                <>
                  <span>
                    {isApiError(error) && error.status === 429
                      ? 'Слишком много запросов.'
                      : 'Источник установок недоступен.'}
                  </span>
                  <button type="button" onClick={() => void list.refetch()}>
                    Повторить
                  </button>
                </>
              )}
            </div>
          ) : null}
          {snapshot ? (
            <>
              <div className={styles.results}>
                {snapshot.items.length === 0 ? (
                  <EmptyState title="Установки не найдены" />
                ) : (
                  <div
                    className={styles.tableScroll}
                    role="region"
                    aria-label="Список установок"
                    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable keyboard scrolling for all columns.
                    tabIndex={0}
                  >
                    <table
                      className={styles.table}
                      data-external={snapshot.items.every((row) => 'source' in row) || undefined}
                    >
                      <colgroup>
                        <col className={styles.dateColumn} />
                        <col className={styles.productColumn} />
                        <col className={styles.accountColumn} />
                        <col className={styles.idColumn} />
                        <col className={styles.contactColumn} />
                        <col className={styles.dealColumn} />
                        <col className={styles.reviewColumn} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th scope="col" aria-sort={ascending ? 'ascending' : 'descending'}>
                            <button
                              className={styles.sortButton}
                              type="button"
                              onClick={() =>
                                updateFilters({
                                  sort: ascending ? '-installed_at' : 'installed_at',
                                  cursor: null,
                                })
                              }
                            >
                              Дата установки <span aria-hidden="true">{ascending ? '↑' : '↓'}</span>
                            </button>
                          </th>
                          <th scope="col">Виджет</th>
                          <th scope="col">Аккаунт</th>
                          <th scope="col">ID amoCRM</th>
                          <th scope="col">Контакт</th>
                          <th scope="col">Сделка в rakurscrm</th>
                          <th scope="col" aria-label="Проверка">
                            Проверка
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshot.items.map((row) => {
                          const selected =
                            selection?.search === searchKey && selection.id === row.id
                          if ('source' in row)
                            return (
                              <ExternalQueueRow
                                key={'external-' + row.id}
                                row={row}
                                selected={selected}
                                toggle={() =>
                                  setSelection(selected ? null : { search: searchKey, id: row.id })
                                }
                                search={search}
                                navigate={navigate}
                                scope={scope}
                                onExpired={onExpired}
                                onForbidden={onForbidden}
                                review={canWrite ? review.start : undefined}
                                disabled={lockReview}
                              />
                            )
                          const closed = row.lifecycle === 'removed'
                          const link = accountSearch(search, row.account_id)
                          const account = row.account_domain?.split('.')[0]
                          const secondaryName =
                            account &&
                            row.account_name !== account &&
                            row.account_name !== row.account_domain
                              ? row.account_name
                              : null
                          const zone = moscowOffset(row.account_time_zone, snapshot.snapshot_at)
                          return (
                            <Fragment key={row.id}>
                              <tr data-removed={closed || undefined}>
                                <td className={styles.dateCell}>
                                  <div className={styles.cellPrimary}>
                                    <time
                                      dateTime={row.installed_at}
                                      title={formatTime(row.installed_at)}
                                    >
                                      {installationDate.format(new Date(row.installed_at))}
                                    </time>
                                    <button
                                      type="button"
                                      className={styles.detailButton}
                                      title="Подробнее об установке"
                                      aria-label={selected ? 'Свернуть' : 'Подробнее'}
                                      aria-expanded={selected}
                                      aria-controls={selected ? 'details-' + row.id : undefined}
                                      onClick={() =>
                                        setSelection(
                                          selected ? null : { search: searchKey, id: row.id },
                                        )
                                      }
                                    >
                                      ⋯
                                    </button>
                                  </div>
                                  <small>
                                    {row.kind === 'observed'
                                      ? 'Регистрация в Core'
                                      : installationAge(row.installed_at, snapshot.snapshot_at)}
                                  </small>
                                </td>
                                <td className={styles.widgetCell}>
                                  <div className={styles.widgetName}>
                                    {row.product_line ? (
                                      <span
                                        className={styles.productLine}
                                        data-line={row.product_line}
                                      >
                                        <StatusBadge
                                          domain="product_line"
                                          state={row.product_line}
                                        />
                                      </span>
                                    ) : null}
                                    <span title={row.product_code}>{row.product_name}</span>
                                  </div>
                                  <InstallationMarkers row={row} />
                                </td>
                                <td>
                                  {account || row.account_name ? (
                                    <ManagerLink
                                      className={styles.domainLink}
                                      search={link}
                                      navigate={navigate}
                                    >
                                      {account ?? row.account_name}
                                    </ManagerLink>
                                  ) : (
                                    EMPTY
                                  )}
                                  <div className={styles.accountMeta}>
                                    {secondaryName ? <small>{secondaryName}</small> : null}
                                    {row.account_classification &&
                                    row.account_classification !== 'unknown' ? (
                                      <StatusBadge
                                        domain="client_classification"
                                        state={row.account_classification}
                                      />
                                    ) : (
                                      <UnspecifiedClientStatus />
                                    )}
                                    {zone ? (
                                      <span className={styles.zone} title={row.account_time_zone}>
                                        {zone}
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                                <td>
                                  <ManagerLink
                                    className={styles.accountLink}
                                    search={link}
                                    navigate={navigate}
                                  >
                                    {row.amo_account_id}
                                  </ManagerLink>
                                </td>
                                <td className={styles.contactCell}>
                                  <ContactCell
                                    contact={row.contact}
                                    installerEmail={row.installer_email}
                                    expectsContact={
                                      row.lifecycle === 'current' &&
                                      row.kind !== 'observed' &&
                                      [
                                        'rkrs_compact_fields',
                                        'rkrs_client_avatar',
                                        'rkrs_dynamic_fields',
                                      ].includes(row.product_code)
                                    }
                                    queue={{
                                      episode: row.id,
                                      accountCount: row.activation_phone_account_count,
                                      navigate,
                                    }}
                                  />
                                </td>
                                <td className={styles.dealCell}>
                                  <DealCell
                                    deal={row.deal}
                                    inQueue
                                    disabled={dealRetry.isPending}
                                    retry={
                                      canWrite && row.lifecycle === 'current' && row.deal
                                        ? () => {
                                            if (row.deal)
                                              dealRetry.mutate({
                                                id: row.id,
                                                version: row.deal.retry_version,
                                              })
                                          }
                                        : undefined
                                    }
                                  />
                                </td>
                                <td>
                                  {row.kind === 'observed' ? (
                                    <StatusBadge
                                      domain="installation_event"
                                      state={row.last_lifecycle_event}
                                      variant="text"
                                    />
                                  ) : row.review.reviewed ? (
                                    <div className={styles.reviewInfo}>
                                      {row.review.reviewed_by_name ?? <ReviewBadge row={row} />}
                                      {row.review.reviewed_at ? (
                                        <small>
                                          <ObservedTime value={row.review.reviewed_at} />
                                        </small>
                                      ) : null}
                                    </div>
                                  ) : null}
                                  {closed && !row.review.reviewed && row.kind !== 'observed' && (
                                    <span className={styles.archivedReview}>{EMPTY}</span>
                                  )}
                                  {canWrite &&
                                  row.lifecycle === 'current' &&
                                  row.kind !== 'observed' ? (
                                    <button
                                      className={styles.reviewButton}
                                      data-variant={row.review.reviewed ? undefined : 'primary'}
                                      type="button"
                                      onClick={() => review.start(row)}
                                      disabled={lockReview}
                                    >
                                      {row.review.reviewed ? (
                                        'Вернуть'
                                      ) : (
                                        <>
                                          <span aria-hidden="true">✓</span> Проверен
                                        </>
                                      )}
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                              {selected ? (
                                <tr>
                                  <td className={styles.detailCell} colSpan={7}>
                                    <InstallationDetails
                                      scope={scope}
                                      onExpired={onExpired}
                                      onForbidden={onForbidden}
                                      historySearch={accountSearch(
                                        search,
                                        row.account_id,
                                        'history',
                                      )}
                                      navigate={navigate}
                                      row={row}
                                      snapshot={snapshot.source.observed_at}
                                    />
                                  </td>
                                </tr>
                              ) : null}
                            </Fragment>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <Pagination
                  rowCount={snapshot.items.length}
                  {...snapshotPagination(
                    filters,
                    snapshot.summary.total,
                    snapshot.next_cursor,
                    (cursor, page) => updateFilters({ cursor, page: page ? String(page) : null }),
                  )}
                />
                <p className={styles.provenance}>
                  Platform ·{' '}
                  <StatusBadge domain="source" state={snapshot.source.status} variant="text" /> ·
                  Снимок на <ObservedTime value={snapshot.snapshot_at} />
                </p>
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  )
}
