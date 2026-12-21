import { DetailDrawer } from '../src/components/DetailDrawer'
import { StatusBadge } from '../src/components/StatusBadge'
import type { Account, Installation, Scope } from './api'
import { date, Table, relative } from './ui'
import s from './Portal.module.css'

export function groupOwn(scope: Scope) {
  const groups = new Map<string, Map<string, Installation>>()
  for (const row of scope.installations) {
    if (row.over_limit) continue
    const group = groups.get(row.account_id) ?? new Map<string, Installation>()
    group.set(row.product_id, row)
    groups.set(row.account_id, group)
  }
  return groups
}
type Own = Map<string, Installation>

export function OwnCount({
  account,
  active,
  open,
}: {
  account: Account
  active?: Own
  open: () => void
}) {
  if (!active) return <>—</>
  const removed = new Set(
    account.own_history?.filter((h) => !active.has(h.product_id)).map((h) => h.product_id),
  )
  return (
    <>
      <button
        className={s.link}
        onClick={open}
        aria-label={'Ваши виджеты · ' + (account.domain || account.id)}
      >
        {active.size}
      </button>
      {removed.size > 0 && <small>удалено {removed.size}</small>}
      {account.history_complete !== true && <small>История неполная</small>}
    </>
  )
}
export function OwnDrawer({
  account,
  active,
  scope,
  close,
}: {
  account: Account
  active: Own
  scope: Scope
  close: () => void
}) {
  const names = new Map(scope.products.map((p) => [p.id, p.name]))
  return (
    <DetailDrawer
      open
      title="Ваши виджеты"
      subtitle={account.domain + ' · ID ' + account.id}
      onClose={close}
      footer={<button onClick={close}>Закрыть</button>}
    >
      <div className={s.accountDetail}>
        <h3>Установлено сейчас · {active.size}</h3>
        <Table labels={['Виджет', 'Установлен']}>
          {[...active.values()].map((i) => (
            <tr key={i.product_id}>
              <td>{names.get(i.product_id) ?? 'Виджет вне каталога'}</td>
              <td>{date(i.installed_at)}</td>
            </tr>
          ))}
        </Table>
        <h3>История удалений</h3>
        {account.history_complete !== true && (
          <p>История неполная. Показаны только подтверждённые удаления.</p>
        )}
        <Table
          labels={['Виджет', 'Установлен', 'Удалён']}
          empty={!account.own_history?.length && 'Нет подтверждённых удалений.'}
        >
          {account.own_history?.map((h, i) => (
            <tr key={i}>
              <td>{h.name}</td>
              <td>{date(h.installed_at)}</td>
              <td>{date(h.removed_at)}</td>
            </tr>
          ))}
        </Table>
      </div>
    </DetailDrawer>
  )
}

export function AccountUpdate({
  account: a,
  stamp,
}: {
  account: Account
  stamp: (value?: string) => string
}) {
  const state = a.roster_state ?? 'unknown'
  return (
    <>
      <span className={s.observed}>{stamp(a.data_at)}</span>
      <small>{relative(a.data_at)}</small>
      <small title="Актуальность списка пользователей amoCRM">
        <StatusBadge
          domain="freshness"
          state={state}
          variant="text"
          title="Список пользователей amoCRM"
        />
      </small>
    </>
  )
}

export function developer(owner?: string) {
  switch (owner) {
    case 'ours':
      return 'Ракурс'
    case 'ssd':
      return 'Ракурс · SSD'
    case 'external':
      return 'Сторонний'
    case 'partner':
      return 'Партнёр'
    default:
      return 'Не определён'
  }
}
