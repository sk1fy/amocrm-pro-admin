import { accountCheckLabel } from './AccountChecks'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { isApiError, isForbidden } from '../src/api/client'
import { EmptyState } from '../src/components/EmptyState'
import { Pagination } from '../src/components/Pagination'
import { StatusBadge } from '../src/components/StatusBadge'
import { EMPTY, formatRelativeTime, formatTime } from '../src/lib/format'
import { lookupState } from '../src/states'
import {
  listAccounts,
  widgetCategories,
  type AccountOverviewCounts,
  type DirectoryAccount,
} from './accountsApi'
import {
  accountSearch,
  externalAccountSearch,
  getAccountSearch,
  ManagerLink,
  resetAccountSearch,
  updateAccountSearch,
} from './accountsLocation'
import { moscowOffset } from './accountTimeZone'
import { accountLicense } from './accountLicense'
import { useInvalidAccountListCursor } from './accountListCursors'
import { snapshotPagination } from './snapshotPagination'
import { clearFilterDateError, readFilterDates } from './accountFilterDates'
import { ClientPortraitFilter } from './ClientPortraitFilter'
import { formatActivationPhone } from './installationsApi'
import sharedStyles from './Accounts.module.css'
import styles from './ClientsDirectory.module.css'

export const accountsKey = ['managers', 'accounts']

export type AccountAccess = {
  scope: string
  onExpired: () => void
  onForbidden: () => void
}

export function useAccountAccessError(
  error: unknown,
  onExpired: () => void,
  onForbidden: () => void,
) {
  useEffect(() => {
    if (!isApiError(error)) return
    if (error.status === 401) onExpired()
    if (error.status === 403) onForbidden()
  }, [error, onExpired, onForbidden])
}

// A 403 from the optional source can mean that this manager is outside
// the pilot. It does not invalidate a Core profile or the catalog.
export function useExternalReadError(error: unknown, access: AccountAccess) {
  const denied = isForbidden(error)
  useAccountAccessError(denied ? null : error, access.onExpired, access.onForbidden)
  return denied
}

export function ReadFailure({ error, retry }: { error: unknown; retry: () => void }) {
  const status = isApiError(error) ? error.status : 0
  return (
    <div className={sharedStyles.actions} role="alert">
      <span>
        {status === 403
          ? 'Нет доступа'
          : status === 404
            ? 'Запись не найдена'
            : status === 400
              ? 'Проверьте параметры запроса'
              : 'Источник недоступен'}
      </span>
      {status !== 403 && status !== 404 ? (
        <button type="button" onClick={retry}>
          Повторить
        </button>
      ) : null}
    </div>
  )
}

const classifications = [
  { value: 'Наш клиент', title: 'Наши клиенты' },
  { value: 'Свободный клиент', title: 'Свободные' },
  { value: 'Клиент партнёра', title: 'Клиенты партнёров' },
  { value: 'Запрет работы', title: 'Запрет работы' },
  { value: 'unclassified', title: 'Принадлежность не указана' },
] as const

const renewalOptions = [
  { value: 'direct', title: 'Напрямую' },
  { value: 'partner', title: 'Через партнёра' },
] as const

const groups = [
  { key: 'all', title: 'все аккаунты' },
  { key: 'receiving', title: 'получаем данные' },
  { key: 'no_data', title: 'нет данных' },
  { key: 'expired', title: 'истёкшие лицензии' },
  { key: 'blocked', title: 'запрет работы' },
  { key: 'trial', title: 'пробный период amoCRM' },
] as const

function ClientGroups({
  overview,
  group,
  classification,
  select,
}: {
  overview?: AccountOverviewCounts
  group: string
  classification: string
  select: (group: string | null, classification: string | null) => void
}) {
  return (
    <div className={styles.groups} role="group" aria-label="Сводка по аккаунтам">
      {groups.map(({ key, title }) => {
        const licensedGroup = key === 'expired' || key === 'trial'
        const counts = overview?.[key]
        const filter = key === 'all' ? null : key
        const active = group === key
        return (
          <div
            className={styles.group}
            data-selected={active && (key !== 'all' || classification !== '')}
            key={key}
          >
            <button
              type="button"
              className={styles.groupButton}
              aria-pressed={active && classification === ''}
              disabled={!counts}
              onClick={() => select(active && !classification ? null : filter, null)}
            >
              <span className={styles.groupDot} data-group={key} aria-hidden="true" />
              <span>
                <strong>{counts?.total ?? EMPTY}</strong>
                <small>{title}</small>
              </span>
            </button>
            {key === 'blocked' || licensedGroup ? (
              <p className={styles.groupNote}>
                {key === 'blocked'
                  ? 'Аккаунты с отметкой «Запрет работы»'
                  : key === 'expired'
                    ? 'По подтверждённой дате окончания'
                    : 'По данным amoCRM'}
              </p>
            ) : (
              <div className={styles.breakdown}>
                {classifications.map(({ value, title: label }) => {
                  const pressed = active && classification === value
                  const count = counts ? (counts.by_classification[value] ?? 0) : undefined
                  if (key !== 'all' && value === 'Запрет работы' && count === 0) return null
                  return (
                    <button
                      type="button"
                      key={value}
                      title={title + ' · ' + label}
                      aria-label={
                        title + ' · ' + label + (count === undefined ? '' : ' · ' + count)
                      }
                      aria-pressed={pressed}
                      disabled={!counts}
                      data-zero={count === 0}
                      onClick={() => select(pressed ? null : filter, pressed ? null : value)}
                    >
                      {label}
                      <b>{count ?? EMPTY}</b>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function ClientTable({
  items,
  snapshot,
  search,
  navigate,
}: {
  items: DirectoryAccount[]
  snapshot: string
  search: string
  navigate: (search: string) => void
}) {
  const time = new Date(snapshot)
  return (
    <div
      className={styles.tableScroll}
      role="region"
      aria-label="Таблица клиентов"
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
      tabIndex={0}
    >
      <table className={styles.table}>
        <colgroup>
          <col className={styles.idColumn} />
          <col className={styles.nameColumn} />
          <col className={styles.licenseColumn} />
          <col className={styles.tariffColumn} />
          <col className={styles.usersColumn} />
          <col className={styles.ownerColumn} />
          <col className={styles.updatedColumn} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">ID amoCRM</th>
            <th scope="col">Название</th>
            <th scope="col">amoCRM до</th>
            <th scope="col">Тариф</th>
            <th scope="col">Активные пользователи</th>
            <th scope="col">Чей клиент</th>
            <th scope="col">Данные обновлены</th>
          </tr>
        </thead>
        <tbody>
          {items.map((account) => {
            if ('source' in account) {
              const target = account.account_id
                ? accountSearch(search, account.account_id)
                : externalAccountSearch(search, account.external_account_id)
              return (
                <tr key={'external-' + account.external_account_id}>
                  <td>
                    <ManagerLink search={target} navigate={navigate}>
                      {account.amo_account_id}
                    </ManagerLink>
                  </td>
                  <td>
                    <ManagerLink search={target} navigate={navigate}>
                      {account.account_name ?? account.account_domain}
                    </ManagerLink>
                    {account.account_name && <small>{account.account_domain}</small>}
                    <small>{account.timezone}</small>
                    <div className={styles.tariffs}>
                      <StatusBadge domain="product_line" state="FREE" /> По данным виджета
                    </div>
                  </td>
                  <td>
                    {account.trial_end === null ? (
                      EMPTY
                    ) : (
                      <>
                        <time>{formatTime(new Date(account.trial_end * 1000).toISOString())}</time>
                        <small>Пробный период</small>
                      </>
                    )}
                  </td>
                  <td>{account.tariff_name ?? EMPTY}</td>
                  <td>{account.users_active ?? EMPTY}</td>
                  <td>
                    <StatusBadge domain="external_link" state={account.link_state} variant="text" />
                  </td>
                  <td>
                    <time dateTime={account.last_received_at}>
                      {formatTime(account.last_received_at)}
                    </time>
                    <small>Последнее сообщение Соны</small>
                  </td>
                </tr>
              )
            }
            const link = accountSearch(search, account.account_id)
            const subdomain = account.current_domain?.split('.')[0]
            const name = account.display_name
            const zone = moscowOffset(account.time_zone, snapshot)
            const secondaryName =
              subdomain && name !== subdomain && name !== account.current_domain ? name : null
            const license = accountLicense(account)
            const tariff = license.evidence?.tariff?.trim()
            const usersCheck = account.checks?.find((check) => check.component === 'users')
            const refreshed = usersCheck?.succeeded_at ?? account.active_users.observed_at
            return (
              <tr key={account.account_id}>
                <td>
                  <div className={styles.identity}>
                    <StatusBadge
                      domain="client_data"
                      state={account.data_group ?? 'unknown'}
                      variant="dot"
                    />
                    <ManagerLink search={link} navigate={navigate}>
                      {account.amo_account_id}
                    </ManagerLink>
                  </div>
                </td>
                <td>
                  {subdomain || name ? (
                    <ManagerLink
                      search={link}
                      navigate={navigate}
                      label={secondaryName ? subdomain + ' · ' + secondaryName : undefined}
                    >
                      {subdomain ?? name}
                    </ManagerLink>
                  ) : (
                    EMPTY
                  )}
                  {secondaryName ? (
                    <small>
                      {secondaryName}
                      {zone ? (
                        <span className={styles.zone} title={account.time_zone ?? undefined}>
                          {zone}
                        </span>
                      ) : null}
                    </small>
                  ) : zone ? (
                    <span className={styles.zone} title={account.time_zone ?? undefined}>
                      {zone}
                    </span>
                  ) : null}
                  {account.widgetCategories?.length ? (
                    <div className={styles.tariffs} aria-label="Категории виджетов">
                      {account.widgetCategories.map((category) => (
                        <StatusBadge domain="product_line" state={category} key={category} />
                      ))}
                    </div>
                  ) : null}
                  {account.external && (
                    <details>
                      <summary>Сона · FREE · По данным виджета</summary>
                      <StatusBadge
                        domain="external_link"
                        state={account.external.link_state}
                        variant="text"
                      />
                      <small>{account.external.account_domain}</small>
                      {!account.external.account_id && (
                        <ManagerLink
                          search={externalAccountSearch(
                            search,
                            account.external.external_account_id,
                          )}
                          navigate={navigate}
                        >
                          Открыть профиль Соны
                        </ManagerLink>
                      )}
                    </details>
                  )}
                </td>
                <td>
                  {license.day ? <time dateTime={license.day}>{license.dateLabel}</time> : EMPTY}
                  {license.status ? (
                    <small
                      title={
                        license.status.observed_at
                          ? formatTime(license.status.observed_at)
                          : undefined
                      }
                    >
                      <StatusBadge domain="amo_license" state={license.status.state} calm />
                    </small>
                  ) : null}
                  {account.license.state !== 'fresh' ? (
                    <small
                      title={
                        account.license.observed_at
                          ? 'amoSTART · ' + formatTime(account.license.observed_at)
                          : undefined
                      }
                    >
                      <StatusBadge domain="freshness" state={account.license.state} calm />
                    </small>
                  ) : null}
                  {account.renewal_channel ? (
                    <div className={styles.renewal} data-channel={account.renewal_channel}>
                      <StatusBadge
                        domain="client_renewal"
                        state={account.renewal_channel}
                        variant="text"
                      />
                    </div>
                  ) : null}
                </td>
                <td className={styles.tariffValue}>
                  {tariff || 'Не указано'}
                  {tariff && account.license.state === 'stale' ? (
                    <small
                      title={
                        account.license.observed_at
                          ? formatTime(account.license.observed_at)
                          : undefined
                      }
                    >
                      Данные устарели
                    </small>
                  ) : null}
                </td>
                <td>
                  {account.active_users.value ?? EMPTY}
                  {account.active_users.state !== 'fresh' ? (
                    <div>
                      <StatusBadge domain="freshness" state={account.active_users.state} calm />
                    </div>
                  ) : null}
                </td>
                <td>
                  <div className={styles.owner} data-classification={account.classification}>
                    <StatusBadge
                      domain="client_classification"
                      state={account.classification ?? 'unknown'}
                      variant="text"
                    />
                  </div>
                  {account.partner_name ? <small>{account.partner_name}</small> : null}
                </td>
                <td>
                  {refreshed ? (
                    <>
                      <time
                        dateTime={refreshed}
                        title="Активные пользователи · последнее наблюдение"
                      >
                        {formatTime(refreshed)}
                      </time>
                      <small>{formatRelativeTime(refreshed, time)}</small>
                    </>
                  ) : (
                    <small>Нет наблюдений</small>
                  )}
                  {usersCheck ? <small>{accountCheckLabel(usersCheck, time)}</small> : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function AccountsPage({
  directory,
  search,
  navigate,
  scope,
  managerId,
  onExpired,
  onForbidden,
}: AccountAccess & {
  directory?: boolean
  search: string
  navigate: (search: string, replace?: boolean) => void
  managerId: string
}) {
  const { query: params, filter, filterKey, invalid } = getAccountSearch(search, managerId)
  const hasActivationFilter = params.has('activation_episode_id')
  const resetCursor = useInvalidAccountListCursor(scope, params.get('cursor'))
  useEffect(() => {
    if (resetCursor) navigate(updateAccountSearch(search, { cursor: null }), true)
  }, [navigate, resetCursor, search])
  const [portraitOpen, setPortraitOpen] = useState(false)
  const queryString = params.toString()
  const page = useQuery({
    queryKey: [...accountsKey, scope, queryString, filterKey],
    queryFn: ({ signal }) => listAccounts(queryString, filter, signal, directory),
    enabled: !invalid && !resetCursor,
    refetchOnMount: hasActivationFilter ? 'always' : true,
    placeholderData: hasActivationFilter ? undefined : keepPreviousData,
    retry: false,
  })
  useAccountAccessError(page.error, onExpired, onForbidden)
  const invalidCursor =
    Boolean(params.get('cursor')) &&
    isApiError(page.error) &&
    page.error.status === 400 &&
    page.error.detailCode === 'invalid_cursor'
  const unavailableActivationFilter =
    hasActivationFilter && isApiError(page.error) && page.error.status === 404
  const classificationsSelected = params.getAll('classification')
  const classification =
    classificationsSelected.length > 1 ? 'multiple' : (classificationsSelected[0] ?? '')
  const group = params.get('data_group') ?? 'all'
  const licenseFrom = params.get('license_from') ?? ''
  const licenseTo = params.get('license_to') ?? ''
  const query = params.get('q') ?? ''
  const [searchDraft, setSearchDraft] = useState({ query, value: query })
  if (searchDraft.query !== query) setSearchDraft({ query, value: query })
  const trimmedQuery = searchDraft.value.trim()
  useEffect(() => {
    if (trimmedQuery === query) return
    const timer = window.setTimeout(() => {
      navigate(updateAccountSearch(search, { q: trimmedQuery, cursor: null }))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [navigate, query, search, trimmedQuery])
  const activationFilterConfirmed =
    !hasActivationFilter || (page.isFetchedAfterMount && page.fetchStatus === 'idle')
  const ready =
    page.isSuccess &&
    !page.isPlaceholderData &&
    !invalid &&
    !resetCursor &&
    activationFilterConfirmed
      ? page.data
      : undefined
  const overview = hasActivationFilter || resetCursor ? ready?.overview : page.data?.overview
  const resetSearch = resetAccountSearch(search)
  const activeFilters = resetSearch !== new URLSearchParams(search).toString()

  function change(updated: Parameters<typeof updateAccountSearch>[1]) {
    navigate(updateAccountSearch(search, { q: trimmedQuery, ...updated, cursor: null }, managerId))
  }

  function searchClients(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    change({})
  }

  function applyLicenseDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const dates = readFilterDates(event.currentTarget)
    if (dates) change({ license_from: dates.from || null, license_to: dates.to || null })
  }

  return (
    <section className={styles.page}>
      <header className={styles.heading}>
        <h1>Клиенты</h1>
        <p>
          Аккаунты amoCRM, где стоят или стояли наши виджеты. Нажмите на название или ID, чтобы
          открыть карточку.
        </p>
      </header>
      <ClientGroups
        overview={overview}
        group={group}
        classification={classification}
        select={(data_group, owner) => change({ data_group, classification: owner })}
      />
      <div className={styles.filters}>
        <form className={styles.search} onSubmit={searchClients}>
          <input
            name="q"
            type="search"
            aria-label="Поиск"
            maxLength={200}
            value={searchDraft.value}
            onChange={(event) => setSearchDraft({ query, value: event.target.value })}
            placeholder="ID, название аккаунта или партнёр"
          />
          <button type="submit" aria-label="Найти клиентов" title="Найти клиентов">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <circle cx="7" cy="7" r="4.5" />
              <path d="m10.5 10.5 3.5 3.5" />
            </svg>
          </button>
        </form>
        {ready?.activationPhone ? (
          <button
            type="button"
            className={styles.activationPhoneFilter}
            aria-label={`Снять фильтр по телефону из активаций: ${formatActivationPhone(ready.activationPhone)}`}
            onClick={() => change({ activation_episode_id: null })}
          >
            Телефон из активаций: {formatActivationPhone(ready.activationPhone)}
            <span aria-hidden="true">×</span>
          </button>
        ) : null}
        <form
          className={styles.dates}
          key={licenseFrom + '/' + licenseTo}
          onSubmit={applyLicenseDates}
          onInput={(event) => clearFilterDateError(event.currentTarget)}
        >
          <label>
            amoCRM до: с
            <input aria-label="Срок amoCRM с" name="from" type="date" defaultValue={licenseFrom} />
          </label>
          <label>
            по
            <input aria-label="Срок amoCRM по" name="to" type="date" defaultValue={licenseTo} />
          </label>
          <button type="submit">Применить даты</button>
        </form>
        <label>
          Категории виджетов
          <select
            aria-label="Категории виджетов"
            value={params.get('tariff') ?? ''}
            onChange={(event) => change({ tariff: event.target.value })}
            disabled={!overview}
          >
            <option value="">все</option>
            {params.get('tariff') === 'trial' ? <option value="trial">Без категории</option> : null}
            {widgetCategories.map((tariff) => (
              <option key={tariff} value={tariff}>
                {lookupState('product_line', tariff).label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Чей клиент
          <select
            aria-label="Чей клиент"
            value={classification}
            onChange={(event) => change({ classification: event.target.value })}
          >
            <option value="">все</option>
            {classification === 'multiple' ? (
              <option value="multiple" disabled>
                Несколько категорий
              </option>
            ) : null}
            {classifications.map(({ value, title }) => (
              <option key={value} value={value}>
                {value === 'unclassified'
                  ? title
                  : lookupState('client_classification', value).label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Продлевает
          <select
            aria-label="Продлевает"
            value={params.get('renewal_channel') ?? ''}
            onChange={(event) => change({ renewal_channel: event.target.value })}
            disabled={!overview}
          >
            <option value="">все</option>
            {renewalOptions.map(({ value, title }) => (
              <option key={value} value={value}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-pressed={!!filter}
          onClick={() => setPortraitOpen(true)}
        >
          Портрет
        </button>
        {activeFilters ? (
          <button
            type="button"
            className={styles.reset}
            onClick={() => {
              setSearchDraft({ query, value: '' })
              navigate(resetSearch)
            }}
          >
            Сбросить
          </button>
        ) : null}
        {ready ? (
          <p className={styles.found} role="status">
            Найдено {ready.total}
            {ready.overview ? ' из ' + ready.overview.all.total : ''}
          </p>
        ) : null}
      </div>
      {resetCursor ? (
        <p className={styles.meta} role="status">
          Загружаем клиентов…
        </p>
      ) : invalid ? (
        <div className={sharedStyles.actions} role="alert">
          Некорректный фильтр портрета.
          <button type="button" onClick={() => change({ portrait: null })}>
            Сбросить фильтр
          </button>
        </div>
      ) : unavailableActivationFilter ? (
        <div className={sharedStyles.actions} role="alert">
          Телефон исходной активации недоступен.
          <button type="button" onClick={() => change({ activation_episode_id: null })}>
            Снять фильтр
          </button>
        </div>
      ) : page.isError ? (
        invalidCursor ? (
          <div className={sharedStyles.actions} role="alert">
            Курсор недействителен.
            <button type="button" onClick={() => change({})}>
              Первая страница
            </button>
          </div>
        ) : (
          <ReadFailure error={page.error} retry={() => void page.refetch()} />
        )
      ) : ready ? (
        <div className={styles.results}>
          {ready.directory &&
            (ready.directory.available ? (
              <p className={styles.meta}>По данным виджета · {ready.directory.count}</p>
            ) : (
              <p role="status">Данные внешних виджетов недоступны. Список и счётчики неполные.</p>
            ))}
          {ready.items.length ? (
            <ClientTable
              items={ready.items}
              snapshot={ready.snapshot_at}
              search={search}
              navigate={navigate}
            />
          ) : (
            <EmptyState
              title="Клиенты не найдены"
              description={activeFilters ? 'Измените или сбросьте фильтры.' : undefined}
            />
          )}
          <Pagination
            rowCount={ready.items.length}
            {...snapshotPagination(params, ready.total, ready.next_cursor, (cursor, page) =>
              navigate(updateAccountSearch(search, { cursor, page: page ? String(page) : null })),
            )}
            onLimitChange={(limit) => change({ limit: String(limit) })}
          />
          <p className={styles.meta}>Platform · снимок на {formatTime(ready.snapshot_at)}</p>
        </div>
      ) : (
        <p className={styles.meta} role="status">
          Загружаем клиентов…
        </p>
      )}
      {portraitOpen ? (
        <ClientPortraitFilter
          scope={scope}
          onExpired={onExpired}
          onForbidden={onForbidden}
          filter={filter}
          close={() => setPortraitOpen(false)}
          apply={(portrait) => {
            change({ portrait })
            setPortraitOpen(false)
          }}
        />
      ) : null}
    </section>
  )
}
