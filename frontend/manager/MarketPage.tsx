import { Pagination } from '../src/components/Pagination'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useEffect, useId, useState, type ReactNode } from 'react'
import type { AccountDetail } from './accountsApi'
import { MarketSettings } from './MarketSettings'
import { MarketCategories } from './MarketCategories'
import { isApiError } from '../src/api/client'
import { StatusBadge } from '../src/components/StatusBadge'
import { snapshotPagination } from './snapshotPagination'
import { createRequestKey } from '../src/features/operations/intents'
import { formatTime } from '../src/lib/format'
import { lookupState } from '../src/states'
import { ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import {
  accountSearch,
  getAccountMarketSnapshot,
  latestAccountMarketSearch,
  ManagerLink,
} from './accountsLocation'
import {
  changeMarketCategory,
  listAccountMarketWidgets,
  listMarket,
  listMarketAccounts,
  marketKey,
  setMarketPreferences,
  type MarketCatalog,
  type MarketCategory,
  type MarketCategoryChange,
  type MarketObservation,
  type MarketPreferencePatch,
} from './marketApi'
import styles from './MarketPage.module.css'

type Location = { search: string; navigate: (search: string, replace?: boolean) => void }
type Props = Location & AccountAccess

const catalogFilters = ['q', 'category', 'mark', 'sort', 'cursor', 'page'] as const
const accountsFilters = ['state', 'revision', 'as_of', 'accounts_cursor', 'accounts_page'] as const
const catalogMarks = [
  ['', 'Все'],
  ['unknown', 'Неизвестно'],
  ['partner', 'Партнёрские'],
  ['ours', 'Наши'],
] as const
const catalogSorts = [
  ['name', 'Виджет'],
  ['current', 'Стоит сейчас'],
  ['removed', 'Стоял — удалили'],
  ['first_seen', 'Впервые увидели'],
] as const
const marketDate = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeZone: 'Europe/Moscow',
})

function marketSearch(search: string, updates: Record<string, string | null>) {
  const params = new URLSearchParams(search)
  for (const prefix of ['', 'accounts_', 'account_']) {
    if (updates[prefix + 'cursor'] === null) params.delete('market_' + prefix + 'page')
  }
  for (const [name, value] of Object.entries(updates)) {
    if (value) params.set('market_' + name, value)
    else params.delete('market_' + name)
  }
  return params.toString()
}

function apiQuery(search: string, filters: readonly string[]) {
  const params = new URLSearchParams(search)
  const query = new URLSearchParams()
  for (const name of filters) {
    const value = params.get('market_' + name)
    if (value) query.set(name.replace(/^accounts_/, ''), value)
  }
  return query
}

function catalogSearch(search: string) {
  return marketSearch(search, {
    widget: null,
    state: null,
    revision: null,
    as_of: null,
    accounts_cursor: null,
  })
}

function marketAccountsSearch(
  search: string,
  code: string,
  state: 'current' | 'removed',
  snapshot: Pick<MarketCatalog, 'revision' | 'asOf'>,
) {
  return marketSearch(search, {
    widget: code,
    state,
    revision: String(snapshot.revision),
    as_of: snapshot.asOf,
    accounts_cursor: null,
  })
}

function whyNoResults(data: MarketCatalog) {
  return data.revision === 0 || data.sources[0]?.status === 'unknown'
    ? 'Проверок amoМаркета ещё не было.'
    : 'По этим условиям виджеты не найдены.'
}

function ReadError({
  error,
  retry,
  restart,
}: {
  error: unknown
  retry: () => void
  restart: () => void
}) {
  if (isApiError(error) && error.status === 409) {
    return (
      <p role="alert">
        Снимок amoМаркета изменился или устарел.{' '}
        <button type="button" onClick={restart}>
          Открыть свежий снимок
        </button>
      </p>
    )
  }
  return <ReadFailure error={error} retry={retry} />
}

function MarketTable({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={styles.tableScroll}
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
      tabIndex={0}
    >
      <table className={className ? styles.table + ' ' + className : styles.table}>
        {children}
      </table>
    </div>
  )
}

function MarketSource({ data }: { data: Pick<MarketCatalog, 'sources' | 'accountCount'> }) {
  const source = data.sources[0]
  if (!source?.observedAt) return null
  return (
    <p className={styles.meta}>
      Снимок Platform · {formatTime(source.observedAt)} · Аккаунты в снимке: {data.accountCount}
      {source.status === 'stale' ? (
        <>
          {' '}
          <StatusBadge domain="market_presence" state="stale" />
        </>
      ) : null}
    </p>
  )
}

function Presence({ observation }: { observation: MarketObservation }) {
  const state = observation.state === 'fresh' ? observation.value : observation.state
  const date = observation.observedAt ? formatTime(observation.observedAt) : undefined
  const label = observation.value
    ? lookupState('market_presence', observation.value).label
    : undefined
  return (
    <>
      <StatusBadge domain="market_presence" state={state} />
      {date ? (
        <small className={styles.detail}>
          {observation.state === 'stale' ? label + ' · ' : ''}
          {date}
        </small>
      ) : null}
    </>
  )
}

function MarketPagination({
  rowCount,
  total,
  query,
  cursor,
  first,
  page,
  navigate,
}: {
  rowCount: number
  cursor: string | null
  first?: string
  total?: number
  query: URLSearchParams
  page: (cursor: string | null, number?: number) => string
  navigate: Location['navigate']
}) {
  if (total !== undefined) {
    const pagination = snapshotPagination(query, total, cursor, (token, number) =>
      navigate(page(token, number)),
    )
    if (pagination.page !== undefined) {
      return (
        <Pagination
          rowCount={rowCount}
          {...pagination}
          pageHref={(number) => '?' + page(query.get('cursor') ?? cursor, number)}
        />
      )
    }
  }
  if (first === undefined && cursor === null) return null
  return (
    <nav className={styles.cursorLinks} aria-label="Страницы списка">
      {first !== undefined ? (
        <ManagerLink search={first} navigate={navigate}>
          На первую страницу
        </ManagerLink>
      ) : null}
      {cursor ? (
        <ManagerLink search={page(cursor)} navigate={navigate}>
          Следующая страница
        </ManagerLink>
      ) : null}
    </nav>
  )
}

function useMarketPageRestart(
  query: URLSearchParams,
  error: unknown,
  first: string,
  navigate: Location['navigate'],
) {
  const expired = query.has('page') && isApiError(error) && error.status === 409
  useEffect(() => {
    if (expired) navigate(first, true)
  }, [expired, first, navigate])
}

export function MarketPage(props: Props & { canConfigure: boolean; canManage: boolean }) {
  const code = new URLSearchParams(props.search).get('market_widget')
  return code ? <MarketAccounts {...props} code={code} /> : <MarketCatalogPage {...props} />
}

function CatalogSearch({ value, onSearch }: { value: string; onSearch: (query: string) => void }) {
  const [draft, setDraft] = useState<{ base: string; text: string }>()
  const text = draft?.base === value ? draft.text : value
  useEffect(() => {
    if (text.trim() === value) return
    const timer = window.setTimeout(() => {
      setDraft(undefined)
      onSearch(text.trim())
    }, 350)
    return () => window.clearTimeout(timer)
  }, [onSearch, text, value])

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        setDraft(undefined)
        onSearch(text.trim())
      }}
    >
      <input
        aria-label="Виджет"
        type="search"
        placeholder="Название или код виджета"
        value={text}
        onChange={(event) => setDraft({ base: value, text: event.currentTarget.value })}
        maxLength={100}
      />
    </form>
  )
}

function WidgetCategory({
  widget,
  categories,
  editable,
  locked,
  onChange,
}: {
  widget: MarketCatalog['items'][number]['widget']
  categories?: MarketCategory[]
  editable: boolean
  locked: boolean
  onChange: (code: string) => void
}) {
  const label = categories?.find(({ code }) => code === widget.category)?.name
  if (!editable || !categories) {
    return (
      <span className={styles.category} data-empty={!widget.category}>
        {label ?? widget.category ?? 'категория не указана'}
      </span>
    )
  }
  return (
    <select
      className={styles.category}
      data-empty={!widget.category}
      aria-label={'Категория: ' + widget.name}
      value={widget.category ?? ''}
      disabled={locked}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      <option value="">категория не указана</option>
      {widget.category && !label ? (
        <option value={widget.category}>{widget.category}</option>
      ) : null}
      {categories.map(({ code, name }) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </select>
  )
}

function MarketCatalogPage({
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
  canConfigure,
  canManage,
}: Props & { canConfigure: boolean; canManage: boolean }) {
  const cache = useQueryClient()
  const [dictionaryOpen, setDictionaryOpen] = useState(false)
  const query = apiQuery(search, catalogFilters)
  const data = useQuery({
    queryKey: [...marketKey, scope, 'catalog', query.toString()],
    queryFn: ({ signal }) => listMarket(query, signal),
    refetchOnMount: true,
    retry: false,
  })
  useAccountAccessError(data.error, onExpired, onForbidden)

  const activeCategory = query.get('category') ?? ''
  const activeSort = query.get('sort') ?? 'current'
  const categories = data.data?.categories
  const first = marketSearch(search, { cursor: null })
  useMarketPageRestart(query, data.error, first, navigate)

  async function refreshPreferences() {
    if (query.has('cursor')) navigate(first)
    await cache.invalidateQueries({ queryKey: [...marketKey, scope] })
  }

  const categoryUpdate = useMutation({
    mutationFn: ({
      revision,
      key,
      change,
    }: {
      revision: number
      key: string
      change: MarketCategoryChange
    }) => changeMarketCategory(revision, key, change),
    onSuccess: async (code, { change }) => {
      if (
        (change.action === 'rename' || change.action === 'delete') &&
        change.code === activeCategory
      ) {
        navigate(marketSearch(search, { category: code, cursor: null }))
        await cache.invalidateQueries({ queryKey: [...marketKey, scope] })
      } else {
        await refreshPreferences()
      }
    },
    onError: async (error) => {
      if (isApiError(error) && error.status === 409) await refreshPreferences()
    },
  })
  useAccountAccessError(categoryUpdate.error, onExpired, onForbidden)

  function saveCategory(change: MarketCategoryChange, onSaved?: () => void) {
    if (!data.data) return
    categoryUpdate.mutate(
      { revision: data.data.revision, key: createRequestKey(), change },
      { onSuccess: onSaved },
    )
  }

  const categoryError = categoryUpdate.error
  const categoryRetry = Boolean(
    categoryError && (!isApiError(categoryError) || categoryError.status >= 500),
  )
  const categoriesLocked = categoryUpdate.isPending || categoryRetry || !categories
  const categoryFeedback = categoryError ? (
    <div role="alert" className={styles.preferenceError}>
      {categoryRetry
        ? 'Сохранение категории не подтверждено.'
        : isApiError(categoryError) && categoryError.detailCode === 'category_in_use'
          ? 'Эта категория используется в каталоге.'
          : isApiError(categoryError) && categoryError.status === 409
            ? 'Каталог изменился. Проверьте данные и повторите действие.'
            : 'Не удалось сохранить категорию.'}
      {categoryRetry && categoryUpdate.variables ? (
        <button
          type="button"
          onClick={() => {
            if (categoryUpdate.variables) categoryUpdate.mutate(categoryUpdate.variables)
          }}
        >
          Проверить повтором
        </button>
      ) : null}
    </div>
  ) : null

  return (
    <section className={styles.page}>
      <div className={styles.heading}>
        <h1>amoМаркет</h1>
        {canConfigure ? <MarketSettings {...{ scope, onExpired, onForbidden }} /> : null}
      </div>
      <p className={styles.meta}>
        Публичные виджеты, которые стоят или стояли у клиентов. Отмеченные виджеты видны в портретах
        клиентов, у которых они стоят сейчас.
      </p>
      <div className={styles.catalogToolbar}>
        <div className={styles.catalogMarks} role="group" aria-label="Отметка виджета">
          {catalogMarks.map(([mark, label]) => {
            const counts = data.data?.markCounts
            const count = counts
              ? mark
                ? counts[mark]
                : counts.unknown + counts.partner + counts.ours
              : null
            return (
              <button
                key={mark}
                type="button"
                aria-pressed={(query.get('mark') ?? '') === mark}
                onClick={() => navigate(marketSearch(search, { mark, cursor: null }))}
              >
                {label}
                {count === null ? '' : ' · ' + count}
              </button>
            )
          })}
        </div>
        <div className={styles.filters}>
          <label>
            Категория
            <select
              value={activeCategory}
              onChange={(event) =>
                navigate(
                  marketSearch(search, { category: event.currentTarget.value, cursor: null }),
                )
              }
            >
              <option value="">все</option>
              {activeCategory && !categories?.some(({ code }) => code === activeCategory) ? (
                <option value={activeCategory}>{activeCategory}</option>
              ) : null}
              {categories?.map(({ code, name }) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <MarketCategories
            categories={categories}
            editable={canManage}
            locked={categoriesLocked}
            onChange={saveCategory}
            onFilter={(category) =>
              navigate(marketSearch(search, { category, mark: null, q: null, cursor: null }))
            }
            onOpenChange={setDictionaryOpen}
            feedback={dictionaryOpen ? categoryFeedback : null}
          />
          <CatalogSearch
            value={query.get('q') ?? ''}
            onSearch={(q) => navigate(marketSearch(search, { q, cursor: null }))}
          />
        </div>
      </div>
      {dictionaryOpen ? null : categoryFeedback}
      {data.isError ? (
        <ReadError
          error={data.error}
          retry={() => void data.refetch()}
          restart={() => navigate(first)}
        />
      ) : data.isPending ? (
        <p role="status">Загружаем amoМаркет…</p>
      ) : (
        <>
          <MarketSource data={data.data} />
          {data.data.items.length === 0 ? (
            <p role="status">{whyNoResults(data.data)}</p>
          ) : (
            <MarketTable label="Каталог amoМаркета" className={styles.catalogTable}>
              <colgroup>
                <col />
                <col className={styles.countColumn} />
                <col className={styles.countColumn} />
                <col className={styles.removedColumn} />
                <col className={styles.dateColumn} />
                <col className={styles.markColumn} />
                <col className={styles.portraitColumn} />
              </colgroup>
              <thead>
                <tr>
                  {catalogSorts.map(([sort, label]) => (
                    <Fragment key={sort}>
                      <th
                        scope="col"
                        aria-sort={
                          activeSort === sort
                            ? sort === 'name'
                              ? 'ascending'
                              : 'descending'
                            : undefined
                        }
                        className={
                          sort === 'current' || sort === 'removed' ? styles.numeric : undefined
                        }
                      >
                        <button
                          type="button"
                          onClick={() => navigate(marketSearch(search, { sort, cursor: null }))}
                        >
                          {label}
                          {activeSort === sort ? (sort === 'name' ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                      {sort === 'name' ? (
                        <th scope="col" className={styles.numeric}>
                          Всего
                        </th>
                      ) : null}
                    </Fragment>
                  ))}
                  <th scope="col">Отметка</th>
                  <th scope="col">В портрет</th>
                </tr>
              </thead>
              <tbody>
                {data.data.items.map(
                  ({ widget, firstSeenAt, current, removed, uncertain, preferences }) => (
                    <tr key={widget.code}>
                      <th scope="row">
                        {widget.name}
                        <small className={styles.detail}>{widget.code}</small>
                        <WidgetCategory
                          widget={widget}
                          categories={categories}
                          editable={canManage}
                          locked={categoriesLocked}
                          onChange={(code) =>
                            saveCategory({ action: 'assign', code, widget_code: widget.code })
                          }
                        />
                      </th>
                      <td className={styles.numeric}>{current + removed + uncertain}</td>
                      {(['current', 'removed'] as const).map((state) => {
                        const count = state === 'current' ? current : removed
                        const countClass =
                          state === 'current' ? styles.currentCount : styles.removedCount
                        return (
                          <td key={state} className={styles.numeric}>
                            {count ? (
                              <ManagerLink
                                className={countClass}
                                search={marketAccountsSearch(search, widget.code, state, data.data)}
                                navigate={navigate}
                                label={
                                  widget.name +
                                  ' · ' +
                                  lookupState('market_presence', state).label +
                                  ' · ' +
                                  count
                                }
                              >
                                {count}
                              </ManagerLink>
                            ) : (
                              <span className={countClass}>0</span>
                            )}
                            {state === 'current' && uncertain > 0 ? (
                              <details className={styles.uncertain}>
                                <summary>Без свежего подтверждения · {uncertain}</summary>
                                Статус установки неизвестен или последнее подтверждение устарело.
                              </details>
                            ) : null}
                          </td>
                        )
                      })}
                      <td>
                        <time dateTime={firstSeenAt} title={formatTime(firstSeenAt)}>
                          {marketDate.format(new Date(firstSeenAt))}
                        </time>
                      </td>
                      <CatalogPreferences
                        widget={widget}
                        current={current}
                        currentLink={
                          current > 0
                            ? {
                                search: marketAccountsSearch(
                                  search,
                                  widget.code,
                                  'current',
                                  data.data,
                                ),
                                navigate,
                              }
                            : undefined
                        }
                        uncertain={uncertain}
                        known={data.data.sources[0]?.status === 'fresh'}
                        preferences={preferences}
                        editable={canManage && data.data.editingEnabled}
                        onExpired={onExpired}
                        onForbidden={onForbidden}
                        onUpdated={refreshPreferences}
                      />
                    </tr>
                  ),
                )}
              </tbody>
            </MarketTable>
          )}
          <MarketPagination
            rowCount={data.data.items.length}
            total={data.data.total}
            query={query}
            cursor={data.data.nextCursor}
            first={query.has('cursor') ? first : undefined}
            page={(cursor, page) =>
              marketSearch(search, { cursor, page: page ? String(page) : null })
            }
            navigate={navigate}
          />
        </>
      )}
    </section>
  )
}

function CatalogPreferences({
  widget,
  current,
  currentLink,
  uncertain,
  known,
  preferences,
  editable,
  onExpired,
  onForbidden,
  onUpdated,
}: Pick<AccountAccess, 'onExpired' | 'onForbidden'> & {
  widget: MarketCatalog['items'][number]['widget']
  preferences: MarketCatalog['items'][number]['preferences']
  current: number
  currentLink?: Location
  uncertain: number
  known: boolean
  editable: boolean
  onUpdated: () => Promise<void>
}) {
  const update = useMutation({
    mutationFn: ({
      key,
      version,
      patch,
    }: {
      key: string
      version: number
      patch: MarketPreferencePatch
    }) => setMarketPreferences(widget.code, version, key, patch),
    onSuccess: onUpdated,
    onError: async (error) => {
      if (isApiError(error) && error.status === 409) await onUpdated()
    },
  })
  useAccountAccessError(update.error, onExpired, onForbidden)

  function save(patch: MarketPreferencePatch) {
    if (preferences) update.mutate({ key: createRequestKey(), version: preferences.version, patch })
  }

  const retryable = update.isError && (!isApiError(update.error) || update.error.status >= 500)
  const locked = update.isPending || retryable
  const mark = preferences?.mark ?? widget.mark
  const enabled = preferences?.inPortrait === true
  return (
    <>
      <td>
        {mark === 'ours' ? (
          <span className={styles.ownTag}>{lookupState('market_mark', mark).label}</span>
        ) : (
          <div
            className={styles.classification}
            role="group"
            aria-label={'Отметка: ' + widget.name}
          >
            {(['unknown', 'partner'] as const).map((value) => {
              const label = lookupState('market_mark', value).label
              return editable && preferences ? (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mark === value}
                  data-mark={value}
                  disabled={locked}
                  onClick={() => mark !== value && save({ mark: value })}
                >
                  {label}
                </button>
              ) : (
                <span
                  key={value}
                  data-mark={value}
                  data-selected={mark === value}
                  aria-hidden={mark !== value}
                >
                  {label}
                </span>
              )
            })}
          </div>
        )}
      </td>
      <td>
        {!preferences || mark === 'unknown' ? (
          '—'
        ) : (
          <div className={styles.portraitChoice}>
            {editable ? (
              <label className={styles.switchLabel}>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={'В портрет: ' + widget.name}
                  checked={enabled}
                  disabled={locked}
                  onChange={(event) => save({ in_portrait: event.currentTarget.checked })}
                />
                <span className={styles.switchTrack} data-enabled={enabled} aria-hidden="true" />
              </label>
            ) : (
              <span
                className={styles.switchTrack}
                data-enabled={enabled}
                role="img"
                aria-label={enabled ? 'Показ в портрете включён' : 'Показ в портрете выключен'}
              />
            )}
            {enabled && known && currentLink ? (
              <ManagerLink
                {...currentLink}
                label={'У ' + current + ' · Клиенты с виджетом ' + widget.name}
              >
                У {current}
              </ManagerLink>
            ) : (
              <span>{!enabled ? 'Нет' : known ? 'У ' + current : 'Нет свежих данных'}</span>
            )}
            {enabled && known && uncertain > 0 ? (
              <small className={styles.detail}>Подтверждённые установки</small>
            ) : null}
          </div>
        )}
        {update.isError ? (
          <div className={styles.preferenceError} role="alert">
            {retryable ? 'Сохранение не подтверждено.' : 'Не удалось сохранить изменение.'}
            {retryable && update.variables ? (
              <button
                type="button"
                onClick={() => update.variables && update.mutate(update.variables)}
              >
                Проверить повтором
              </button>
            ) : null}
          </div>
        ) : null}
      </td>
    </>
  )
}

function MarketAccounts({
  code,
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
}: Props & { code: string }) {
  const cache = useQueryClient()
  const query = apiQuery(search, accountsFilters)
  const result = useQuery({
    queryKey: [...marketKey, scope, 'accounts', code, query.toString()],
    queryFn: ({ signal }) => listMarketAccounts(code, query, signal),
    refetchOnMount: true,
    retry: false,
  })
  useAccountAccessError(result.error, onExpired, onForbidden)
  const back = catalogSearch(search)
  const first = marketSearch(search, { accounts_cursor: null, revision: null, as_of: null })
  useMarketPageRestart(query, result.error, first, navigate)
  function restart() {
    cache.removeQueries({ queryKey: [...marketKey, scope, 'catalog'] })
    navigate(marketSearch(back, { cursor: null }))
  }
  const state = query.get('state')
  const ownWidget = result.data?.widget.mark === 'ours'
  return (
    <section className={styles.page}>
      <ManagerLink search={back} navigate={navigate}>
        amoМаркет
      </ManagerLink>
      <h1>Клиенты</h1>
      {result.isError ? (
        <ReadError error={result.error} retry={() => void result.refetch()} restart={restart} />
      ) : result.isPending ? (
        <p role="status">Загружаем клиентов…</p>
      ) : (
        <>
          <p className={styles.meta}>
            {result.data.widget.name} · <StatusBadge domain="market_presence" state={state} /> ·
            Найдено: {result.data.total}
          </p>
          <MarketSource data={result.data} />
          {result.data.items.length ? (
            <MarketTable label="Клиенты с виджетом">
              <thead>
                <tr>
                  <th scope="col">Аккаунт</th>
                  <th scope="col">ID amoCRM</th>
                  <th scope="col">Присутствие</th>
                  <th scope="col">Впервые увидели</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((account) => (
                  <tr key={account.id}>
                    <th scope="row">
                      <ManagerLink
                        search={
                          ownWidget
                            ? accountSearch(search, account.id, 'widgets')
                            : marketSearch(accountSearch(search, account.id, 'market_widgets'), {
                                account_revision: String(result.data.revision),
                                account_as_of: result.data.asOf,
                              })
                        }
                        navigate={navigate}
                      >
                        {account.name}
                      </ManagerLink>
                      <small className={styles.detail}>{account.domain}</small>
                    </th>
                    <td>{account.amoId}</td>
                    <td>
                      <Presence observation={account.observation} />
                    </td>
                    <td>{formatTime(account.observation.firstSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </MarketTable>
          ) : (
            <p role="status">По этому состоянию клиенты не найдены.</p>
          )}
          <MarketPagination
            rowCount={result.data.items.length}
            total={result.data.total}
            query={query}
            cursor={result.data.nextCursor}
            first={
              query.has('cursor') ? marketSearch(search, { accounts_cursor: null }) : undefined
            }
            page={(cursor, page) =>
              marketSearch(search, {
                accounts_cursor: cursor,
                accounts_page: page ? String(page) : null,
              })
            }
            navigate={navigate}
          />
        </>
      )}
    </section>
  )
}

export function ReauthorizationNotice({
  name,
  url,
}: AccountDetail['marketReauthorization'][number]) {
  const heading = useId()
  const [copyState, setCopyState] = useState<'copied' | 'manual'>()

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyState('copied')
    } catch {
      setCopyState('manual')
    }
  }

  return (
    <section className={styles.reauthorization} aria-labelledby={heading}>
      <div className={styles.reauthorizationAction}>
        <div>
          <h3 id={heading}>Требуется переавторизация</h3>
          <p>{name}</p>
        </div>
        <button type="button" data-variant="primary" onClick={() => void copy()}>
          Скопировать ссылку для клиента
        </button>
      </div>
      {copyState ? (
        <p role="status">
          {copyState === 'copied' ? 'Ссылка скопирована' : 'Скопируйте ссылку из поля ниже'}
        </p>
      ) : null}
      {copyState === 'manual' ? (
        <label>
          Ссылка для клиента
          <input value={url} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
      ) : null}
    </section>
  )
}

function accountMarketQuery(search: string) {
  const params = new URLSearchParams(search)
  const cursor = params.get('market_account_cursor')
  const snapshot = getAccountMarketSnapshot(params)
  const presence = params.get('market_account_presence')
  const query = new URLSearchParams({ exclude_ours: 'true' })
  if (cursor) query.set('cursor', cursor)
  const page = params.get('market_account_page')
  if (page) query.set('page', page)
  if (snapshot) {
    query.set('revision', snapshot.revision)
    query.set('as_of', snapshot.asOf)
  }
  if (presence === 'current' || presence === 'removed') query.set('presence', presence)
  return query
}

export function useAccountMarketWidgets(
  id: string,
  scope: string,
  search: string,
  enabled: boolean,
) {
  const query = accountMarketQuery(search)
  return useQuery({
    queryKey: [...marketKey, scope, 'account', id, query.toString()],
    queryFn: ({ signal }) => listAccountMarketWidgets(id, query, signal),
    enabled,
    refetchOnMount: true,
    retry: false,
  })
}

const accountMarketFilters = [
  ['all', 'Все'],
  ['current', 'Стоят сейчас'],
  ['removed', 'Пропали'],
] as const
const marketDay = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeZone: 'Europe/Moscow',
})

export function AccountMarketWidgets({
  search,
  navigate,
  result,
}: Location & {
  result: ReturnType<typeof useAccountMarketWidgets>
}) {
  const query = accountMarketQuery(search)
  const presence = query.get('presence') ?? 'all'
  const first = marketSearch(search, { account_cursor: null })
  const latest = latestAccountMarketSearch(search)
  useMarketPageRestart(query, result.error, latest, navigate)
  const invalidCursor =
    query.has('cursor') && isApiError(result.error) && result.error.status === 400
  useEffect(() => {
    if (invalidCursor) navigate(latest, true)
  }, [invalidCursor, latest, navigate])
  return (
    <section className={styles.page} aria-label="Установленные виджеты">
      {result.isPending || result.isFetching || result.isPaused ? (
        <p role="status">Загружаем установленные виджеты…</p>
      ) : result.isError ? (
        <ReadError
          error={result.error}
          retry={() => void result.refetch()}
          restart={() => navigate(latest)}
        />
      ) : (
        <>
          <MarketSource data={result.data} />
          {result.data.summary?.status === 'stale' ? (
            <p className={styles.meta}>Подтверждение установок по этому аккаунту устарело.</p>
          ) : null}
          {result.data.covered && result.data.summary ? (
            <nav className={styles.accountPresenceFilters} aria-label="Присутствие виджетов">
              {accountMarketFilters.map(([key, label]) => (
                <ManagerLink
                  key={key}
                  search={marketSearch(first, {
                    account_presence: key === 'all' ? null : key,
                    account_revision: String(result.data.revision),
                    account_as_of: result.data.asOf,
                  })}
                  navigate={navigate}
                  current={presence === key}
                >
                  {label}
                </ManagerLink>
              ))}
            </nav>
          ) : null}
          {result.data.items.length ? (
            <MarketTable
              label="Виджеты из amoМаркета в аккаунте"
              className={styles.accountWidgetsTable}
            >
              <colgroup>
                <col />
                <col className={styles.accountWidgetCode} />
                <col className={styles.accountWidgetDate} />
                <col className={styles.accountWidgetPresence} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Виджет</th>
                  <th scope="col">Код</th>
                  <th scope="col">Впервые увидели</th>
                  <th scope="col">Сейчас</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map(({ widget, observation }) => (
                  <tr key={widget.code}>
                    <th scope="row">{widget.name}</th>
                    <td>{widget.code}</td>
                    <td>
                      <time
                        dateTime={observation.firstSeenAt}
                        title={formatTime(observation.firstSeenAt)}
                      >
                        {marketDay.format(new Date(observation.firstSeenAt))}
                      </time>
                    </td>
                    <td>
                      <Presence observation={observation} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </MarketTable>
          ) : (
            <p role="status">
              {result.data.covered
                ? presence === 'all'
                  ? 'Для аккаунта нет записей о сторонних виджетах.'
                  : 'В выбранной группе нет подтверждённых наблюдений.'
                : 'Аккаунт пока не входит в снимок amoМаркета.'}
            </p>
          )}
          <MarketPagination
            rowCount={result.data.items.length}
            total={result.data.total}
            query={query}
            cursor={result.data.nextCursor}
            first={query.has('cursor') ? first : undefined}
            page={(cursor, page) =>
              marketSearch(search, {
                account_cursor: cursor,
                account_page: page ? String(page) : null,
              })
            }
            navigate={navigate}
          />
        </>
      )}
    </section>
  )
}
