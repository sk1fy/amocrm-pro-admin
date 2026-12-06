import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import type { AccountDetail } from './accountsApi'
import { MarketSettings } from './MarketSettings'
import { isApiError } from '../src/api/client'
import { StatusBadge } from '../src/components/StatusBadge'
import { formatTime } from '../src/lib/format'
import { lookupState } from '../src/states'
import { ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import { accountSearch, ManagerLink } from './accountsLocation'
import {
  listAccountMarketWidgets,
  listMarket,
  listMarketAccounts,
  type MarketCatalog,
  type MarketObservation,
} from './marketApi'
import styles from './MarketPage.module.css'

type Location = { search: string; navigate: (search: string) => void }
type Props = Location & AccountAccess

const marketKey = ['managers', 'amo-market'] as const
const catalogFilters = ['q', 'category', 'mark', 'sort', 'cursor'] as const
const accountsFilters = ['state', 'revision', 'as_of', 'accounts_cursor'] as const

function marketSearch(search: string, updates: Record<string, string | null>) {
  const params = new URLSearchParams(search)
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
    if (value) query.set(name === 'accounts_cursor' ? 'cursor' : name, value)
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

function whyNoResults(data: MarketCatalog) {
  return data.revision === 0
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

function MarketTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      className={styles.tableScroll}
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
      tabIndex={0}
    >
      <table className={styles.table}>{children}</table>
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

function PaginationLink({
  cursor,
  first,
  page,
  navigate,
}: {
  cursor: string | null
  first?: string
  page: (cursor: string) => string
  navigate: Location['navigate']
}) {
  return (
    <nav className={styles.pagination} aria-label="Страницы списка">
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

export function MarketPage(props: Props & { canConfigure: boolean }) {
  const code = new URLSearchParams(props.search).get('market_widget')
  return code ? <MarketAccounts {...props} code={code} /> : <MarketCatalogPage {...props} />
}

function MarketCatalogPage({
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
  canConfigure,
}: Props & { canConfigure: boolean }) {
  const query = apiQuery(search, catalogFilters)
  const data = useQuery({
    queryKey: [...marketKey, scope, 'catalog', query.toString()],
    queryFn: ({ signal }) => listMarket(query, signal),
    refetchOnMount: true,
    retry: false,
  })
  useAccountAccessError(data.error, onExpired, onForbidden)

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    navigate(
      marketSearch(search, {
        q: String(values.get('q') ?? '').trim(),
        category: String(values.get('category') ?? '').trim(),
        mark: String(values.get('mark') ?? ''),
        sort: String(values.get('sort') ?? 'current'),
        cursor: null,
      }),
    )
  }
  const first = marketSearch(search, { cursor: null })
  return (
    <section className={styles.page}>
      <div className={styles.heading}>
        <h1>amoМаркет</h1>
        {canConfigure ? <MarketSettings {...{ scope, onExpired, onForbidden }} /> : null}
      </div>
      <p className={styles.meta}>Виджеты из amoМаркета, которые наблюдались у клиентов.</p>
      <form className={styles.filters} key={first} onSubmit={apply} aria-label="Фильтры amoМаркета">
        <label>
          Виджет
          <input
            name="q"
            type="search"
            placeholder="Название или код"
            defaultValue={query.get('q') ?? ''}
            maxLength={100}
          />
        </label>
        <label>
          Категория
          <input name="category" defaultValue={query.get('category') ?? ''} maxLength={100} />
        </label>
        <label>
          Отметка
          <select name="mark" defaultValue={query.get('mark') ?? ''}>
            <option value="">Все</option>
            {(['unknown', 'partner', 'ours'] as const).map((mark) => (
              <option key={mark} value={mark}>
                {lookupState('market_mark', mark).label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Сортировка
          <select name="sort" defaultValue={query.get('sort') ?? 'current'}>
            <option value="current">По текущим установкам</option>
            <option value="removed">По удалённым</option>
            <option value="name">По названию</option>
            <option value="first_seen">По первой фиксации</option>
          </select>
        </label>
        <button type="submit">Найти</button>
      </form>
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
            <MarketTable label="Каталог amoМаркета">
              <thead>
                <tr>
                  <th scope="col">Виджет</th>
                  <th scope="col">Категория</th>
                  <th scope="col">Стоит сейчас</th>
                  <th scope="col">Стоял — удалили</th>
                  <th scope="col">Нет свежего подтверждения</th>
                  <th scope="col">Впервые увидели</th>
                  <th scope="col">Отметка</th>
                </tr>
              </thead>
              <tbody>
                {data.data.items.map(({ widget, firstSeenAt, current, removed, uncertain }) => (
                  <tr key={widget.code}>
                    <th scope="row">
                      {widget.name}
                      <small className={styles.detail}>{widget.code}</small>
                    </th>
                    <td>{widget.category ?? '—'}</td>
                    {(['current', 'removed'] as const).map((state) => {
                      const count = state === 'current' ? current : removed
                      return (
                        <td key={state}>
                          {count ? (
                            <ManagerLink
                              search={marketSearch(search, {
                                widget: widget.code,
                                state,
                                revision: String(data.data.revision),
                                as_of: data.data.asOf,
                                accounts_cursor: null,
                              })}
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
                            0
                          )}
                        </td>
                      )
                    })}
                    <td>{uncertain}</td>
                    <td>{formatTime(firstSeenAt)}</td>
                    <td>
                      <StatusBadge domain="market_mark" state={widget.mark} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </MarketTable>
          )}
          <PaginationLink
            cursor={data.data.nextCursor}
            first={query.has('cursor') ? first : undefined}
            page={(cursor) => marketSearch(search, { cursor })}
            navigate={navigate}
          />
        </>
      )}
    </section>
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
  function restart() {
    cache.removeQueries({ queryKey: [...marketKey, scope, 'catalog'] })
    navigate(marketSearch(back, { cursor: null }))
  }
  const state = query.get('state')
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
                        search={marketSearch(accountSearch(search, account.id, 'market_widgets'), {
                          account_revision: String(result.data.revision),
                          account_as_of: result.data.asOf,
                        })}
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
          <PaginationLink
            cursor={result.data.nextCursor}
            first={
              query.has('cursor') ? marketSearch(search, { accounts_cursor: null }) : undefined
            }
            page={(cursor) => marketSearch(search, { accounts_cursor: cursor })}
            navigate={navigate}
          />
        </>
      )}
    </section>
  )
}

function ReauthorizationNotice({ name, url }: AccountDetail['marketReauthorization'][number]) {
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

export function AccountMarketWidgets({
  id,
  reauthorization,
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
}: Props & { id: string; reauthorization: AccountDetail['marketReauthorization'] }) {
  const params = new URLSearchParams(search)
  const cursor = params.get('market_account_cursor') ?? ''
  const revision = params.get('market_account_revision')
  const asOf = params.get('market_account_as_of')
  const query = new URLSearchParams()
  if (cursor) query.set('cursor', cursor)
  if (revision && asOf) {
    query.set('revision', revision)
    query.set('as_of', asOf)
  }
  const result = useQuery({
    queryKey: [...marketKey, scope, 'account', id, query.toString()],
    queryFn: ({ signal }) => listAccountMarketWidgets(id, query, signal),
    refetchOnMount: true,
    retry: false,
  })
  useAccountAccessError(result.error, onExpired, onForbidden)
  const first = marketSearch(search, { account_cursor: null })
  const latest = marketSearch(first, { account_revision: null, account_as_of: null })
  return (
    <section className={styles.page} aria-label="Установленные виджеты">
      {reauthorization.map((link) => (
        <ReauthorizationNotice key={link.url} {...link} />
      ))}
      {result.isError ? (
        <ReadError
          error={result.error}
          retry={() => void result.refetch()}
          restart={() => navigate(latest)}
        />
      ) : result.isPending ? (
        <p role="status">Загружаем установленные виджеты…</p>
      ) : (
        <>
          <MarketSource data={result.data} />
          {result.data.items.length ? (
            <MarketTable label="Виджеты из amoМаркета в аккаунте">
              <thead>
                <tr>
                  <th scope="col">Виджет</th>
                  <th scope="col">Категория</th>
                  <th scope="col">Присутствие</th>
                  <th scope="col">Впервые увидели</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map(({ widget, observation }) => (
                  <tr key={widget.code}>
                    <th scope="row">
                      {widget.name}
                      <small className={styles.detail}>{widget.code}</small>
                    </th>
                    <td>{widget.category ?? '—'}</td>
                    <td>
                      <Presence observation={observation} />
                    </td>
                    <td>{formatTime(observation.firstSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </MarketTable>
          ) : (
            <p role="status">
              {result.data.covered
                ? 'Для аккаунта нет записей о виджетах.'
                : reauthorization.length
                  ? 'Установленные виджеты появятся после восстановления доступа и первой успешной проверки.'
                  : 'Аккаунт пока не входит в снимок amoМаркета.'}
            </p>
          )}
          <PaginationLink
            cursor={result.data.nextCursor}
            first={cursor ? first : undefined}
            page={(next) => marketSearch(search, { account_cursor: next })}
            navigate={navigate}
          />
        </>
      )}
    </section>
  )
}
