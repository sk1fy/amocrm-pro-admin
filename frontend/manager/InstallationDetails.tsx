import { useQuery } from '@tanstack/react-query'
import { StatusBadge } from '../src/components/StatusBadge'
import { EMPTY, formatTime } from '../src/lib/format'
import { isAccountId } from './accountsApi'
import { findEpisode } from './episodeResolver'
import { lookupState } from '../src/states'
import { ManagerLink } from './accountsLocation'
import { accountsKey, useAccountAccessError, type AccountAccess } from './AccountsPage'
import type { Installation } from './installationsApi'
import { WidgetAccessStatus } from './WidgetAccessStatus'
import styles from './InstallationDetails.module.css'

type Props = AccountAccess & {
  row: Installation
  snapshot: string
  historySearch: string
  navigate: (search: string) => void
}

function When({ at }: { at: string }) {
  return <time dateTime={at}>{formatTime(at)}</time>
}

const plurals = new Intl.PluralRules('ru')
function amount(n: number, one: string, few: string, many: string) {
  const form = plurals.select(n)
  return n + ' ' + (form === 'one' ? one : form === 'few' ? few : many)
}

function gapLabel(start: string, end: string) {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60000)
  if (minutes < 1) return 'Менее минуты'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  return [
    days && amount(days, 'день', 'дня', 'дней'),
    hours && hours + ' ч',
    minutes % 60 && (minutes % 60) + ' мин',
  ]
    .filter(Boolean)
    .join(' ')
}

function Timeline({
  row,
  scope,
  onExpired,
  onForbidden,
}: Pick<Props, 'row' | keyof AccountAccess>) {
  const account = row.account_id
  const repeat = row.kind === 'reinstall'
  // Fetch only on expansion. A previous OAuth login is not a removal.
  const episodes = useQuery({
    queryKey: [...accountsKey, scope, account, 'previous-removal', row.id, row.version],
    enabled: repeat && !!row.core_installation_id && isAccountId(account),
    queryFn: ({ signal }) => {
      if (!isAccountId(account)) throw new Error('Invalid account')
      return findEpisode(
        account,
        (item) =>
          item.core_installation_id === row.core_installation_id &&
          item.product_code === row.product_code &&
          item.generation === row.generation - 1 &&
          item.lifecycle === 'removed' &&
          !!item.removed_at &&
          Date.parse(item.removed_at) <= Date.parse(row.installed_at),
        signal,
      ).then((previous) => previous?.removed_at ?? null)
    },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  useAccountAccessError(episodes.error, onExpired, onForbidden)
  const removed = episodes.isSuccess && !episodes.isFetching ? episodes.data : null
  const connected = row.last_connected_at
  const events: { at: string; label: string; removal?: boolean }[] = []
  if (repeat && row.first_installed_at)
    events.push({ at: row.first_installed_at, label: 'Первая установка' })
  if (removed) events.push({ at: removed, label: 'Предыдущее удаление', removal: true })
  events.push({
    at: row.installed_at,
    label:
      row.kind === 'observed'
        ? 'Регистрация в Core'
        : lookupState('installation_kind', row.kind).label,
  })
  if (
    connected &&
    Date.parse(connected) > Date.parse(row.installed_at) &&
    (!row.removed_at || Date.parse(connected) <= Date.parse(row.removed_at))
  )
    events.push({ at: connected, label: 'Последнее подключение' })
  const signal = row.disconnect?.received_at ?? row.disconnect_received_at
  if (signal) events.push({ at: signal, label: 'Сигнал отключения' })
  if (row.removed_at) events.push({ at: row.removed_at, label: 'Удаление', removal: true })
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  return (
    <div>
      <h3>История установки</h3>
      <ol className={styles.timeline}>
        {events.map((event) => (
          <li key={event.label} className={event.removal ? styles.removal : undefined}>
            {event.label} <When at={event.at} />
          </li>
        ))}
      </ol>
      {removed ? (
        <p className={styles.gap}>
          Перерыв до возврата <strong>{gapLabel(removed, row.installed_at)}</strong>
        </p>
      ) : (
        repeat && (
          <p className={styles.note}>
            {episodes.isFetching
              ? 'Загружаем дату удаления…'
              : episodes.isError || episodes.isPaused
                ? 'История временно недоступна'
                : 'Дата предыдущего удаления неизвестна'}
          </p>
        )
      )}
    </div>
  )
}

export function InstallationDetails(props: Props) {
  const { row, snapshot, historySearch, navigate } = props
  const { access, review, disconnect } = row
  const removed = row.lifecycle === 'removed'
  const missingClosure = removed && !row.removed_at
  const trial = !removed && access.active && access.source === 'own_trial'
  const free = row.product_line === 'FREE' && access.source === 'none'
  const alert = disconnect && ['review', 'oauth_revoked', 'unknown'].includes(disconnect.status)
  const hint =
    removed || disconnect?.status === 'received'
      ? undefined
      : alert
        ? disconnect.next_step
        : row.authorization === 'reauth_required'
          ? 'Попросите клиента повторно подключить виджет в amoCRM.'
          : row.authorization === 'authorized' && row.activation_status === 'pending'
            ? 'Для активации клиенту нужно заполнить форму в настройках виджета.'
            : undefined
  return (
    <section
      className={styles.panel}
      id={'details-' + row.id}
      aria-labelledby={'installation-' + row.id}
    >
      <header className={styles.header}>
        <div className={styles.title}>
          <strong>{row.product_name}</strong>
          <h2 id={'installation-' + row.id}>Аккаунт amoCRM {row.amo_account_id}</h2>
          {row.reinstall_count !== undefined && row.kind !== 'observed' && (
            <span className={styles.count}>
              {removed && 'Всего в аккаунте · '}
              {amount(row.reinstall_count, 'переустановка', 'переустановки', 'переустановок')}
            </span>
          )}
        </div>
        <ManagerLink search={historySearch} navigate={navigate}>
          История клиента <span aria-hidden="true">→</span>
        </ManagerLink>
      </header>
      {hint && <p className={styles.notice}>{hint}</p>}
      <div className={styles.sections}>
        <Timeline {...props} />
        <div>
          <h3>Подключение</h3>
          <dl>
            {!missingClosure && (
              <>
                <dt>Установка</dt>
                <dd>
                  <StatusBadge domain="installation_lifecycle" state={row.lifecycle} />
                </dd>
              </>
            )}
            <dt>Авторизация amoCRM</dt>
            <dd>
              <StatusBadge
                domain="installation_authorization"
                state={row.authorization}
                variant="text"
              />
            </dd>
            <dt>{removed && !missingClosure ? 'Активация до удаления' : 'Активация'}</dt>
            <dd>
              <StatusBadge
                domain="installation_activation"
                state={row.activation_status}
                variant="text"
              />
            </dd>
            {disconnect && disconnect.status !== 'not_reported' && (
              <>
                <dt>Отключение</dt>
                <dd>
                  <StatusBadge domain="installation_disconnect" state={disconnect.status} calm />
                </dd>
              </>
            )}
            {row.widget_version && (
              <>
                <dt>Версия виджета</dt>
                <dd>{row.widget_version}</dd>
              </>
            )}
          </dl>
        </div>
        <div>
          <h3>{removed ? 'Срок продукта и проверка' : 'Доступ и проверка'}</h3>
          <dl>
            <dt>Категория</dt>
            <dd>
              <StatusBadge domain="product_line" state={row.product_line ?? 'uncategorized'} calm />
            </dd>
            {free ? (
              <>
                <dt>Условия</dt>
                <dd>Оплата не требуется</dd>
              </>
            ) : (
              <>
                {!removed && (
                  <>
                    <dt>Статус</dt>
                    <dd>
                      {trial ? (
                        <StatusBadge domain="product_access_source" state="own_trial" />
                      ) : (
                        <WidgetAccessStatus access={access} />
                      )}
                    </dd>
                  </>
                )}
                {!trial && access.source !== 'none' && (
                  <>
                    <dt>Основание</dt>
                    <dd>
                      <StatusBadge
                        domain="product_access_source"
                        state={access.source}
                        variant="label"
                      />
                    </dd>
                  </>
                )}
                {access.valid_until && (
                  <>
                    <dt>{removed || !access.active ? 'Окончание срока' : 'Действует до'}</dt>
                    <dd>
                      <When at={access.valid_until} />
                    </dd>
                  </>
                )}
              </>
            )}
            <dt>Проверка менеджером</dt>
            <dd>
              <StatusBadge
                domain="installation_review"
                state={review.reviewed ? 'reviewed' : 'unreviewed'}
                calm
              />
            </dd>
            {review.reviewed && review.reviewed_by_name && (
              <>
                <dt>Проверил</dt>
                <dd>{review.reviewed_by_name}</dd>
              </>
            )}
            {review.reviewed && review.reviewed_at && (
              <>
                <dt>Дата проверки</dt>
                <dd>
                  <When at={review.reviewed_at} />
                </dd>
              </>
            )}
          </dl>
        </div>
      </div>
      <footer className={styles.footer}>
        <details>
          <summary>Технические данные</summary>
          <dl>
            <dt>ID аккаунта в Platform</dt>
            <dd>
              <code>{row.account_id}</code>
            </dd>
            <dt>ID установки</dt>
            <dd>
              <code>{row.id}</code>
            </dd>
            <dt>Код продукта</dt>
            <dd>
              <code>{row.product_code}</code>
            </dd>
            <dt>Последнее событие</dt>
            <dd>
              <StatusBadge
                domain="installation_event"
                state={row.last_lifecycle_event}
                variant="label"
              />
            </dd>
            {row.installed_by && (
              <>
                <dt>ID установщика в amoCRM</dt>
                <dd>{row.installed_by}</dd>
              </>
            )}
            {review.reviewed_by && (
              <>
                <dt>ID проверившего</dt>
                <dd>
                  <code>{review.reviewed_by}</code>
                </dd>
              </>
            )}
            {row.widget_version_observed_at && (
              <>
                <dt>Версия получена</dt>
                <dd>
                  <When at={row.widget_version_observed_at} />
                </dd>
              </>
            )}
            {disconnect?.checked_at && (
              <>
                <dt>Проверка отключения</dt>
                <dd>
                  <When at={disconnect.checked_at} />
                </dd>
              </>
            )}
            <dt>Собственный срок</dt>
            <dd>{access.own_until ? <When at={access.own_until} /> : EMPTY}</dd>
            <dt>Доступ рассчитан</dt>
            <dd>
              <When at={access.computed_at} />
            </dd>
            {row.observed_at && (
              <>
                <dt>Данные об установке</dt>
                <dd>
                  <When at={row.observed_at} />
                </dd>
              </>
            )}
          </dl>
        </details>
        <span>
          Platform · снимок на <When at={snapshot} />
        </span>
      </footer>
    </section>
  )
}
