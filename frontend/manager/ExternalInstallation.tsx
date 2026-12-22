import { useQuery } from '@tanstack/react-query'
import { StatusBadge } from '../src/components/StatusBadge'
import { formatTime, EMPTY } from '../src/lib/format'
import { ManagerLink, externalAccountSearch, accountSearch } from './accountsLocation'
import { useExternalReadError, ReadFailure, type AccountAccess } from './AccountsPage'
import { getExternalDetails, type Collection, type ExternalDetails } from './externalApi'
import { formatActivationPhone, type ExternalInstallation } from './installationsApi'
import styles from './InstallationsPage.module.css'
import detail from './InstallationDetails.module.css'
import ext from './ExternalWidgets.module.css'

type Actions = {
  row: ExternalInstallation
  review?: (row: ExternalInstallation) => void
  disabled: boolean
}

export function ExternalReview({ row, review, disabled }: Actions) {
  if (row.status === 'started') return <small>Ожидаем подключение</small>
  return (
    <>
      {row.review.reviewed ? (
        <div className={styles.reviewInfo}>
          {row.review.reviewed_by_name ?? (
            <StatusBadge domain="installation_review" state="reviewed" calm />
          )}
          <small>{formatTime(row.review.reviewed_at)}</small>
        </div>
      ) : (
        !review && <StatusBadge domain="installation_review" state="unreviewed" />
      )}
      {review && (
        <button
          className={styles.reviewButton}
          data-variant={row.review.reviewed ? undefined : 'primary'}
          type="button"
          onClick={() => review(row)}
          disabled={disabled}
        >
          {row.review.reviewed ? 'Вернуть' : 'Проверен'}
        </button>
      )}
    </>
  )
}

export function ExternalContact({ row }: { row: ExternalInstallation }) {
  return row.contact ? (
    <>
      {formatActivationPhone(row.contact.phone)}
      <small>{row.contact.name}</small>
    </>
  ) : (
    <small>Контакт не получен</small>
  )
}

export function ExternalQueueRow({
  row,
  selected,
  toggle,
  search,
  navigate,
  review,
  disabled,
  ...access
}: AccountAccess &
  Actions & {
    selected: boolean
    toggle: () => void
    search: string
    navigate: (value: string) => void
  }) {
  const date = row.installed_observed_at ?? row.started_at
  const link =
    row.status === 'installed_reported'
      ? row.account_id
        ? accountSearch(search, row.account_id)
        : externalAccountSearch(search, row.external_account_id)
      : null
  const name = row.account_name ?? row.account_domain
  return (
    <>
      <tr>
        <td className={styles.dateCell}>
          <div className={styles.cellPrimary}>
            <time dateTime={date ?? undefined}>{formatTime(date)}</time>
            <button
              className={styles.detailButton}
              type="button"
              aria-expanded={selected}
              aria-controls={selected ? 'external-' + row.id : undefined}
              aria-label={selected ? 'Свернуть' : 'Подробнее'}
              onClick={toggle}
            >
              ⋯
            </button>
          </div>
          <small>
            {row.status === 'started'
              ? 'Попытка'
              : row.mode === 'existing'
                ? 'Впервые замечена'
                : 'Первое подключение'}
          </small>
        </td>
        <td className={styles.widgetCell}>
          <div className={styles.widgetName}>
            <StatusBadge domain="product_line" state={row.product_line} /> {row.product_name}
          </div>
          <div className={ext.stage}>
            <StatusBadge domain="external_stage" state={row.status} variant="label" />
          </div>
          <small>По данным виджета</small>
        </td>
        <td>
          {link ? (
            <ManagerLink className={styles.domainLink} search={link} navigate={navigate}>
              {name}
            </ManagerLink>
          ) : (
            name
          )}
          {row.account_name && <small>{row.account_domain}</small>}
          {row.timezone && <small>{row.timezone}</small>}
          {(row.link_state === 'conflict' || row.link_state === 'matched') && (
            <StatusBadge domain="external_link" state={row.link_state} variant="text" />
          )}
        </td>
        <td>
          {link ? (
            <ManagerLink className={styles.accountLink} search={link} navigate={navigate}>
              {row.amo_account_id}
            </ManagerLink>
          ) : (
            row.amo_account_id
          )}
        </td>
        <td className={styles.contactCell}>
          <ExternalContact row={row} />
        </td>
        <td className={styles.dealCell}>Не создаётся</td>
        <td>
          <ExternalReview review={review} row={row} disabled={disabled} />
        </td>
      </tr>
      {selected && (
        <tr>
          <td colSpan={7} className={styles.detailCell} id={'external-' + row.id}>
            <ExternalInstallationDetails id={row.id} {...access} />
          </td>
        </tr>
      )}
    </>
  )
}

export function CollectionStatus({ data }: { data: Collection }) {
  return (
    <div className={ext.status}>
      <StatusBadge domain="external_collection" state={data.state} calm />
      {data.observed && (
        <time dateTime={data.observed} title={'Получено в Ракурсе · ' + formatTime(data.received)}>
          {formatTime(data.observed)}
        </time>
      )}
      {data.partial && data.complete && (
        <small>Последний сбор частичный · {formatTime(data.partial)}</small>
      )}
      {data.error && <StatusBadge domain="external_failure" state={data.error} variant="text" />}
    </div>
  )
}

const components: Record<string, string> = {
  account: 'Аккаунт',
  users: 'Пользователи',
  widgets: 'Виджеты',
  license: 'Тариф amoCRM',
}
const events: Record<string, string> = {
  'activation.started': 'Активация начата',
  'installation.observed': 'Виджет сообщил о подключении',
  reviewed: 'Проверен',
  returned: 'Возвращён на проверку',
  recovered: 'Источник восстановлен',
  source_error: 'Сбой источника',
  usage: 'Просмотр результата Соны',
  account: 'Обновление аккаунта',
  users: 'Обновление пользователей',
  license: 'Изменение тарифа',
  widgets: 'Обновление виджетов',
}

export function ExternalHistory({ items }: { items: ExternalDetails['history'] }) {
  return items.length ? (
    <ol className={detail.timeline}>
      {items.map((item, i) => (
        <li key={i}>
          <span>
            {events[item.kind] ?? 'Событие виджета'}
            {item.component && components[item.component] && (
              <span> · {components[item.component]}</span>
            )}
            {item.actor && <span> · {item.actor}</span>}
          </span>
          <time dateTime={item.received} title={'Виджет · ' + formatTime(item.observed)}>
            {formatTime(item.received)}
          </time>
        </li>
      ))}
    </ol>
  ) : (
    <p>Событий пока нет</p>
  )
}

export function ExternalFacts({ data }: { data: ExternalDetails }) {
  const { row } = data
  return (
    <section
      className={detail.panel}
      aria-label={'Сведения о виджете для аккаунта ' + row.amo_account_id}
    >
      <header className={detail.header}>
        <div className={detail.title}>
          <strong>{row.product_name}</strong>
          <h2>Аккаунт amoCRM {row.amo_account_id}</h2>
          <StatusBadge domain="external_link" state={row.link_state} calm />
        </div>
        <span>По данным виджета</span>
      </header>
      <div className={detail.sections}>
        <div>
          <h3>Подключение</h3>
          <dl className={ext.timestamps}>
            <dt>Контакт получен</dt>
            <dd>{formatTime(row.started_at)}</dd>
            <dt>Клик в виджете</dt>
            <dd>{formatTime(row.started_observed_at)}</dd>
            <dt>Первое наблюдение</dt>
            <dd>{formatTime(row.first_installed_observed_at)}</dd>
            <dt>Первый приём</dt>
            <dd>{formatTime(row.installed_observed_at)}</dd>
            <dt>Последний приём статуса</dt>
            <dd>{formatTime(row.last_installed_at)}</dd>
            <dt>Последнее сообщение</dt>
            <dd>{formatTime(row.last_received_at)}</dd>
            <dt>Версия</dt>
            <dd>{row.widget_version ?? EMPTY}</dd>
            <dt>Дней использования в периоде FREE</dt>
            <dd>{row.usage_days || 'Недостаточно данных'}</dd>
          </dl>
          {data.attempts.length > 0 && (
            <details className={ext.attempts}>
              <summary>Последние попытки · {data.attempts.length}</summary>
              <ol>
                {data.attempts.map((a, index) => (
                  <li key={index}>
                    Клик · {formatTime(a.start)}
                    <br />
                    {a.existing ? 'Впервые замечена' : 'Подключение'} · {formatTime(a.installed)}
                  </li>
                ))}
              </ol>
            </details>
          )}
        </div>
        <div>
          <h3>Сбор данных</h3>
          {Object.entries(data.components).map(([key, item]) => (
            <div key={key} className={ext.component}>
              {components[key]}
              <CollectionStatus data={item} />
            </div>
          ))}
        </div>
        <div>
          <h3>История · время приёма</h3>
          <ExternalHistory items={data.history} />
        </div>
      </div>
    </section>
  )
}

function ExternalInstallationDetails({
  id,
  scope,
  onExpired,
  onForbidden,
}: AccountAccess & { id: string }) {
  const details = useQuery({
    queryKey: ['managers', 'external', scope, 'installation', id],
    queryFn: ({ signal }) => getExternalDetails(id, 'installation', signal),
    gcTime: 0,
    retry: false,
  })
  useExternalReadError(details.error, { scope, onExpired, onForbidden })
  if (details.isError)
    return <ReadFailure error={details.error} retry={() => void details.refetch()} />
  return details.isPending ? (
    <p role="status">Загружаем сведения о виджете…</p>
  ) : (
    <ExternalFacts data={details.data} />
  )
}
