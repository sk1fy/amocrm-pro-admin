import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { isUnauthorized } from '../src/api/client'
import { Pagination } from '../src/components/Pagination'
import { RefreshButton } from '../src/components/RefreshStatus'
import { StatusBadge } from '../src/components/StatusBadge'
import { EMPTY, formatTime } from '../src/lib/format'
import { type AccountAccess, ReadFailure, useExternalReadError } from './AccountsPage'
import { type AccountId, listWidgets } from './accountsApi'
import { InstallationReviewFeedback } from './InstallationsPage'
import { useInstallationReview } from './useInstallationReview'
import {
  accountTabs,
  externalAccountSearch,
  type getExternalLocation,
  listSearch,
  ManagerLink,
  type AccountTab,
} from './accountsLocation'
import { workspaceSection } from './Workspace'
import {
  CollectionStatus,
  ExternalContact,
  ExternalFacts,
  ExternalHistory,
  ExternalReview,
} from './ExternalInstallation'
import {
  externalPage,
  getExternalDetails,
  linkedWidgets,
  type ExternalDetails,
  type ExternalResource,
} from './externalApi'
import styles from './Accounts.module.css'
import card from './AccountCard.module.css'
import ext from './ExternalWidgets.module.css'

type Access = AccountAccess & {
  canWrite: boolean
  search: string
  navigate: (value: string) => void
}
type Profile = Access & { id: string; tab: AccountTab; embedded?: AccountId }

export function ExternalAccountCard({
  selected,
  ...access
}: Access & { selected: NonNullable<ReturnType<typeof getExternalLocation>> }) {
  return (
    <article className={styles.workspace}>
      <nav aria-label="Путь к карточке аккаунта" className={card.breadcrumb}>
        <ManagerLink search={listSearch(access.search)} navigate={access.navigate}>
          {workspaceSection(access.search) === 'clients' ? 'Клиенты' : 'Установки'}
        </ManagerLink>
        <span aria-hidden="true">/</span> По данным Соны
      </nav>
      <ExternalProfile {...access} {...selected} />
    </article>
  )
}

export function LinkedExternalWidgets({
  account,
  tab,
  ...access
}: Access & { account: AccountId; tab: AccountTab }) {
  const list = useQuery({
    queryKey: ['managers', 'external', access.scope, 'linked', account],
    queryFn: ({ signal }) => linkedWidgets(account, signal),
    retry: false,
    gcTime: 0,
  })
  const denied = useExternalReadError(list.error, access)
  if (denied) return null
  if (list.isError)
    return (
      <section className={styles.panel}>
        <h3>По данным виджета</h3>
        <ReadFailure error={list.error} retry={() => void list.refetch()} />
      </section>
    )
  if (!list.data?.length) return null
  return list.data.map((row) => (
    <ExternalProfile
      key={row.id}
      {...access}
      id={row.external_account_id}
      tab={tab}
      embedded={account}
    />
  ))
}

function ExternalProfile({ id, tab, embedded, ...access }: Profile) {
  const { scope, navigate, search } = access
  const cache = useQueryClient()
  const account = useQuery({
    queryKey: ['managers', 'external', scope, 'profile', id],
    queryFn: ({ signal }) => getExternalDetails(id, 'account', signal),
    retry: false,
    gcTime: 0,
  })
  const denied = useExternalReadError(account.error, access)
  function refresh() {
    void cache.invalidateQueries({ queryKey: ['managers', 'external', scope] })
  }
  if (denied && embedded) return null
  if (account.isError)
    return (
      <div className={styles.panel}>
        <h3>По данным Соны</h3>
        <ReadFailure error={account.error} retry={() => void account.refetch()} />
      </div>
    )
  if (account.isPending) return <p role="status">Загружаем сведения Соны…</p>
  const data = account.data
  const { row, components, active, total, license } = data
  if (embedded && (row.account_id !== embedded || row.link_state !== 'verified')) return null
  const title = row.account_name ?? row.account_domain
  const team = total === null ? EMPTY : active + '/' + total
  const counts: Partial<Record<AccountTab, number | string>> = {
    widgets: 1,
    users: team,
    market_widgets: data.widgets ?? EMPTY,
  }
  return (
    <section className={styles.workspace} aria-label="По данным Соны">
      <header className={card.surface}>
        <div className={card.identity}>
          <div className={card.identityInfo}>
            <div className={card.identityTitle}>
              {embedded ? <h2>По данным Соны</h2> : <h1>{title}</h1>}
              <span className={card.id}>ID {row.amo_account_id}</span>
              <StatusBadge domain="external_link" state={row.link_state} calm />
            </div>
            <div className={card.identityMeta}>
              {embedded && row.account_name && <span>{row.account_name}</span>}
              {(row.account_name || embedded) && <span>{row.account_domain}</span>}
              {row.timezone && <span>{row.timezone}</span>}
              <span>По данным виджета · {formatTime(row.last_received_at)}</span>
            </div>
            <CollectionStatus data={components.account} />
          </div>
          <RefreshButton
            label="Обновить сведения Соны"
            fetching={account.isFetching}
            onRefresh={refresh}
          />
        </div>
        <div className={ext.metrics}>
          <div>
            <span>Тариф amoCRM</span>
            <strong>{license.name ?? (license.tariffId ? 'ID ' + license.tariffId : EMPTY)}</strong>
            {license.payType === 'trial' ? (
              <small>
                Пробный период{license.trialEnd && ' до ' + formatTime(license.trialEnd)}
              </small>
            ) : (
              license.payType && <small>Тип оплаты по данным Соны · {license.payType}</small>
            )}
            {license.paidTill && (
              <small>Срок по данным Соны · {formatTime(license.paidTill)}</small>
            )}
            <CollectionStatus data={components.license} />
          </div>
          <div>
            <span>Пользователи</span>
            <strong>{total === null ? EMPTY : active + ' из ' + total + ' активны'}</strong>
            <CollectionStatus data={components.users} />
          </div>
          <div>
            <span>Сторонние виджеты</span>
            <strong>{data.widgets ?? EMPTY}</strong>
            <CollectionStatus data={components.widgets} />
          </div>
        </div>
      </header>
      {!embedded && (
        <nav className={styles.tabs + ' ' + card.tabs} aria-label="Вкладки клиента">
          {(Object.keys(accountTabs) as AccountTab[])
            .filter((key) => key !== 'audit')
            .map((key) => (
              <ManagerLink
                key={key}
                search={externalAccountSearch(search, id, key)}
                current={key === tab}
                navigate={navigate}
              >
                {accountTabs[key]}
                {counts[key] !== undefined && <span className={card.tabCount}>{counts[key]}</span>}
              </ManagerLink>
            ))}
        </nav>
      )}
      {tab === 'widgets' &&
        (embedded ? (
          <LinkedWidget {...access} account={embedded} data={data} refresh={refresh} />
        ) : (
          <ObservedWidget {...access} data={data} refresh={refresh} />
        ))}
      {tab === 'portrait' && (
        <div className={styles.panel}>
          <h3>FREE · По данным виджета</h3>
          <p>Сона · 1 установка. Подтверждённые установки учитываются отдельно.</p>
          <p>Дней использования · {row.usage_days || 'Недостаточно данных'}</p>
        </div>
      )}
      {(tab === 'users' || tab === 'market_widgets' || tab === 'history') && (
        <DetailsPage
          {...access}
          data={data}
          resource={tab === 'market_widgets' ? 'widgets' : tab}
        />
      )}
    </section>
  )
}

type CurrentWidget = Access & { data: ExternalDetails; refresh: () => void }

function LinkedWidget({ account, ...props }: CurrentWidget & { account: AccountId }) {
  const product = props.data.row.product_id
  const current = useQuery({
    queryKey: ['managers', 'accounts', props.scope, account, 'widget-current', product],
    queryFn: ({ signal }) => listWidgets(account, '', signal, { kind: 'currentProduct', product }),
    retry: false,
  })
  const denied = useExternalReadError(current.error, props)
  if (denied) return null
  if (current.isPending) return <p role="status">Сверяем текущую установку…</p>
  if (current.isError || current.data.items.length) return <ExternalFacts data={props.data} />
  return <ObservedWidget {...props} />
}

function ObservedWidget({ data, refresh, scope, onExpired, onForbidden, canWrite }: CurrentWidget) {
  const [open, setOpen] = useState(false)
  const cache = useQueryClient()
  const review = useInstallationReview({
    onAccessError(error) {
      if (isUnauthorized(error)) onExpired()
      else onForbidden()
    },
    refresh() {
      refresh()
      for (const key of ['installations', 'products', 'accounts'])
        void cache.invalidateQueries({ queryKey: ['managers', key, scope] })
    },
  })
  const { row } = data
  return (
    <div className={styles.results}>
      <InstallationReviewFeedback review={review} />
      <div className={styles.tableScroll}>
        <table
          className={styles.table + ' ' + ext.widgetTable}
          aria-label="Установка по данным виджета"
        >
          <thead>
            <tr>
              <th>Виджет</th>
              <th>Состояние</th>
              <th>Контакт из формы активации</th>
              <th>Проверка</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <StatusBadge domain="product_line" state={row.product_line} /> {row.product_name}
                <small className={ext.secondary}>Версия · {row.widget_version ?? EMPTY}</small>
              </td>
              <td>
                <StatusBadge domain="external_stage" state={row.status} variant="text" />
                <small className={ext.secondary}>
                  {row.mode === 'existing' ? 'Впервые замечена' : 'Подключение'} ·{' '}
                  {formatTime(row.installed_observed_at)}
                </small>
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
                  {open ? 'Свернуть' : 'Подробнее'}
                </button>
              </td>
              <td className={card.widgetDetails}>
                <ExternalContact row={row} />
              </td>
              <td>
                <ExternalReview
                  row={row}
                  review={canWrite ? review.start : undefined}
                  disabled={review.state.kind === 'checking' || review.state.kind === 'uncertain'}
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {open && <ExternalFacts data={data} />}
    </div>
  )
}

const filters = {
  all: 'Все',
  active: 'Активные',
  inactive: 'Деактивированные',
  admins: 'Администраторы',
}

function DetailsPage({
  resource,
  data,
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
}: Access & { resource: ExternalResource; data: ExternalDetails }) {
  const location = new URLSearchParams(search)
  const selected = location.get('external_filter')
  const filter = selected && Object.hasOwn(filters, selected) ? selected : 'all'
  const requested = Number(location.get('external_page'))
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1
  const size = Number(location.get('external_limit'))
  const limit = [25, 50, 100].includes(size) ? size : 25
  const params = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (resource === 'users') params.set('filter', filter)
  if (resource === 'widgets') params.set('exclude_ours', 'true')
  const id = data.row.external_account_id
  const response = useQuery({
    queryKey: ['managers', 'external', scope, resource, id, params.toString()],
    queryFn: ({ signal }) => externalPage(id, resource, params, signal),
    retry: false,
    gcTime: 0,
  })
  useExternalReadError(response.error, { scope, onExpired, onForbidden })
  function update(next: number, newFilter = filter, newSize = limit) {
    const url = new URLSearchParams(search)
    url.set('external_page', String(next))
    url.set('external_limit', String(newSize))
    if (resource === 'users') url.set('external_filter', newFilter)
    return url.toString()
  }
  const label =
    resource === 'users'
      ? 'Пользователи'
      : resource === 'widgets'
        ? 'Установленные виджеты'
        : 'История'
  const list = response.isError ? undefined : response.data
  const state = resource === 'history' ? null : data.components[resource]
  const available = !state || (state.state !== 'unknown' && state.state !== 'unavailable')
  return (
    <section className={styles.panel} aria-label={label + ' по данным Соны'}>
      <h3>{label} · По данным Соны</h3>
      {state && <CollectionStatus data={state} />}
      {resource === 'users' && (
        <nav aria-label="Фильтр сотрудников Соны" className={styles.tabs}>
          {Object.entries(filters).map(([key, text]) => (
            <ManagerLink
              key={key}
              search={update(1, key)}
              navigate={navigate}
              current={filter === key}
            >
              {text}
            </ManagerLink>
          ))}
        </nav>
      )}
      {response.isError ? (
        <ReadFailure error={response.error} retry={() => void response.refetch()} />
      ) : response.isPending ? (
        <p role="status">Загружаем данные…</p>
      ) : !available || !list ? null : (
        <>
          {list.resource === 'history' ? (
            <ExternalHistory items={list.items} />
          ) : list.items.length === 0 ? (
            <p role="status">
              {state?.complete
                ? 'Нет записей по выбранным условиям'
                : 'В полученной части нет записей'}
            </p>
          ) : (
            <div className={styles.tableScroll}>
              <table className={styles.table + ' ' + ext.resourceTable}>
                {list.resource === 'users' ? (
                  <>
                    <thead>
                      <tr>
                        <th>Имя</th>
                        <th>ID</th>
                        <th>Права</th>
                        <th>Статус</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.items.map((item) => (
                        <tr key={item.id}>
                          <td>{item.name}</td>
                          <td>{item.id}</td>
                          <td>
                            {item.admin === undefined
                              ? EMPTY
                              : item.admin
                                ? 'Администратор'
                                : 'Пользователь'}
                          </td>
                          <td>
                            {item.active === undefined ? (
                              EMPTY
                            ) : (
                              <StatusBadge
                                domain="crm_user"
                                state={item.active ? 'active' : 'inactive'}
                                calm
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                ) : (
                  <>
                    <thead>
                      <tr>
                        <th>Код</th>
                        <th>Версия</th>
                        <th>Дата наблюдения</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.items.map((item) => (
                        <tr key={item.code}>
                          <td>{item.code}</td>
                          <td>{item.version ?? EMPTY}</td>
                          <td>{formatTime(data.components.widgets.observed)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                )}
              </table>
            </div>
          )}
          <Pagination
            label={'Страницы · ' + label}
            page={page}
            pageCount={Math.ceil(list.total / limit)}
            limit={limit}
            rowCount={list.items.length}
            total={state && !state.complete ? undefined : list.total}
            onPageChange={(next) => navigate(update(next))}
            onLimitChange={(size) => navigate(update(1, filter, size))}
          />
        </>
      )}
    </section>
  )
}
