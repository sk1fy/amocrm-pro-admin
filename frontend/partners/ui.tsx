import { useSyncExternalStore, type ReactNode } from 'react'
import s from './Portal.module.css'

export const sections = {
  widgets: ['Мои виджеты', 'установки по номерам и промокодам'],
  accounts: ['Аккаунты', 'все аккаунты с вашими виджетами, подписка'],
  clients: ['Мои клиенты', 'пришли по вашим промокодам · PRO'],
  promos: ['Промокоды', 'до 10 кодов и статистика · PRO'],
  catalog: ['Наши виджеты', 'каталог: описание, цены, установка'],
  notifications: ['Уведомления', 'Telegram и Max'],
  operations: ['Бонусы и операции', 'начисления, скидки, счета'],
}
export type Section = keyof typeof sections
function listen(cb: () => void) {
  window.addEventListener('popstate', cb)
  return () => window.removeEventListener('popstate', cb)
}
export function useLocation() {
  const params = new URLSearchParams(useSyncExternalStore(listen, () => window.location.search))
  const current = params.get('section')
  const section = Object.keys(sections).find((key): key is Section => key === current) ?? 'widgets'
  function set(key: string, value: string) {
    const next = new URLSearchParams(window.location.search)
    if (value) next.set(key, value)
    else next.delete(key)
    history.replaceState(null, '', '?' + next)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }
  return { section, get: (key: string) => params.get(key) ?? '', set }
}
export function Link({
  to,
  children,
  className,
  title,
}: {
  to: Section
  children: ReactNode
  className?: string
  title?: string
}) {
  const { section } = useLocation()
  return (
    <a
      title={title}
      className={className}
      href={'?section=' + to}
      aria-current={section === to ? 'page' : undefined}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        history.pushState(null, '', e.currentTarget.href)
        window.dispatchEvent(new PopStateEvent('popstate'))
        document.documentElement.scrollTop = 0
      }}
    >
      {children}
    </a>
  )
}
export function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  )
}
type Icon = 'balance' | 'timer' | 'user'
export function MetricIcon({ icon }: { icon: Icon }) {
  const paths = {
    balance: 'M3 10h18 M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2',
    timer: 'M20 5v5h-5 M20 10a8 8 0 1 0-1 7 M12 8v5l3 2',
    user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 20q2-10 16 0',
  }
  return (
    <span className={s.icon}>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={paths[icon]} />
      </svg>
    </span>
  )
}
export function Metric({
  title,
  icon,
  children,
}: {
  title: string
  icon: Icon
  children: ReactNode
}) {
  return (
    <div className={s.metric}>
      <MetricIcon icon={icon} />
      <div>
        <div className={s.label}>{title}</div>
        <strong>{children}</strong>
      </div>
    </div>
  )
}
export function Lock() {
  return (
    <span className={s.lock}>
      <svg
        width="11"
        height="12"
        viewBox="0 0 12 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
      >
        <rect x="1" y="6" width="10" height="7" rx="1" />
        <path d="M3 6V4a3 3 0 0 1 6 0v2" />
      </svg>{' '}
      PRO
    </span>
  )
}
export function Table({
  labels,
  empty,
  children,
}: {
  labels: string[]
  empty?: string | false
  children: ReactNode
}) {
  return (
    <div className={s.scroll}>
      <table>
        <thead>
          <tr>
            {labels.map((label) => (
              <th scope="col" key={label}>
                {label === 'Действия' ? <span className={s.hidden}>{label}</span> : label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {empty ? (
            <tr>
              <td className={s.empty} colSpan={labels.length}>
                {empty}
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
    </div>
  )
}
export function Search({ placeholder = 'ID или название аккаунта' }: { placeholder?: string }) {
  const { get, set } = useLocation()
  return (
    <input
      type="search"
      aria-label={placeholder}
      placeholder={placeholder}
      value={get('q')}
      onChange={(e) => set('q', e.target.value)}
    />
  )
}
export function Dates({ label, locked = false }: { label: string; locked?: boolean }) {
  const { get, set } = useLocation()
  return (
    <>
      {label} с{' '}
      <input
        type="date"
        aria-label={label + ' с'}
        value={locked ? '' : get('from')}
        disabled={locked}
        max={get('to')}
        onChange={(e) => set('from', e.target.value)}
      />{' '}
      по{' '}
      <input
        type="date"
        aria-label={label + ' по'}
        value={locked ? '' : get('to')}
        disabled={locked}
        min={get('from')}
        onChange={(e) => set('to', e.target.value)}
      />
      {locked && <Lock />}
    </>
  )
}
export function day(value?: string | null) {
  if (!value) return ''
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return value
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('sv-SE').format(date)
}
export function date(value?: string | null) {
  return day(value).split('-').reverse().join('.') || '—'
}
export function money(value?: number | null) {
  return value == null ? '—' : new Intl.NumberFormat('ru-RU').format(value) + ' ₽'
}
export function safeUrl(value?: string | null) {
  if (!value) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {
    return
  }
}
