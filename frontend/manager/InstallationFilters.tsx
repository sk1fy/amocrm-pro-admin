import { useEffect, useId, useState, type FormEvent } from 'react'
import type { InstallationPage } from './installationsApi'
import { installationFilters } from './installationsLocation'
import styles from './InstallationsPage.module.css'
import workspace from '../src/components/ManagerWorkspace.module.css'

type Changes = Partial<Record<(typeof installationFilters)[number], string | null>>

const reviewGroups = [
  ['all', 'Все'],
  ['unreviewed', 'Непроверенные'],
  ['reviewed', 'Проверенные'],
] as const

export function InstallationFilters({
  directory,
  filters,
  apply,
  summary,
}: {
  directory?: boolean
  filters: URLSearchParams
  apply: (changes: Changes) => void
  summary: Partial<InstallationPage['summary']> | undefined
}) {
  const review = filters.get('review') ?? 'unreviewed'
  const state = filters.get('state') ?? 'current'
  const periodId = useId()
  const [showPeriod, setShowPeriod] = useState(false)
  const current = filters.get('q') ?? ''
  const location = filters.toString()
  const [draft, setDraft] = useState({ location, value: current })
  if (draft.location !== location) {
    setDraft({ location, value: current })
  }

  useEffect(() => {
    const q = draft.value.trim()
    if (q === current) return
    const timer = window.setTimeout(() => apply({ q, cursor: null }), 300)
    return () => window.clearTimeout(timer)
  }, [apply, current, draft.value, location])

  const from = filters.get('from') ?? ''
  const to = filters.get('to') ?? ''
  const extra = installationFilters.filter(
    (key) =>
      filters.has(key) &&
      !['q', 'state', 'review', 'from', 'to', 'cursor', 'page', 'sort', 'limit'].includes(key),
  )

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    apply({ q: draft.value.trim(), cursor: null })
  }

  return (
    <form className={styles.toolbar} aria-label="Фильтры установок" onSubmit={submit}>
      <div className={workspace.tabs} aria-label="Проверка установок" role="group">
        {reviewGroups.map(([value, label]) => {
          const count = summary?.[value === 'all' ? 'total' : value]
          return (
            <button
              key={value}
              type="button"
              aria-pressed={review === value}
              onClick={() => apply({ review: value, q: draft.value.trim(), cursor: null })}
            >
              {label}
              {count === undefined ? null : <span className={styles.count}>{count}</span>}
            </button>
          )
        })}
      </div>
      <div className={styles.primaryFields}>
        <select
          name="state"
          aria-label="Состояние установки"
          value={!directory && state === 'current' ? 'installed' : state}
          onChange={(event) =>
            apply({ state: event.target.value, kind: null, q: draft.value.trim(), cursor: null })
          }
        >
          {state === 'reauth_required' && (
            <option value="reauth_required">Нужен повторный вход</option>
          )}
          {directory && <option value="current">Текущие и попытки</option>}
          <option value="all">Все состояния</option>
          <option value="installed">Установленные</option>
          <option value="removed">Удалённые</option>
          <option value="reinstalled">Переустановленные</option>
        </select>
        {directory && (
          <select
            aria-label="Категория виджета"
            value={filters.get('line') ?? ''}
            onChange={(event) => apply({ line: event.target.value, cursor: null })}
          >
            <option value="">Все категории</option>
            <option>FREE</option>
            <option>TOP</option>
            <option>PRO</option>
          </select>
        )}
        <button
          type="button"
          className={styles.periodButton}
          aria-expanded={showPeriod}
          aria-controls={periodId}
          data-filtered={!!(from || to)}
          onClick={() => setShowPeriod(!showPeriod)}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <rect x="2.5" y="4" width="15" height="14" rx="2" />
            <path d="M6 2v4M14 2v4M3 9h14" />
          </svg>
          Период
          {(from || to) && <span aria-label="Период задан" className={styles.periodMark} />}
        </button>
        <input
          aria-label="Поиск по установкам"
          className={styles.search}
          name="q"
          type="search"
          placeholder="Телефон, ID, поддомен, имя, виджет"
          value={draft.value}
          onChange={(event) => setDraft({ location, value: event.target.value })}
          maxLength={200}
        />
      </div>
      <div
        className={styles.periodFields}
        id={periodId}
        hidden={!showPeriod && !from && !to && !extra.length}
      >
        {showPeriod && (
          <>
            <label>
              Установлен с
              <input
                name="from"
                type="date"
                aria-label="Дата установки с"
                value={from}
                max={to || undefined}
                onChange={(event) => {
                  if (event.target.validity.valid)
                    apply({ from: event.target.value, q: draft.value.trim(), cursor: null })
                }}
              />
            </label>
            <label>
              по
              <input
                name="to"
                type="date"
                aria-label="Дата установки по"
                value={to}
                min={from || undefined}
                onChange={(event) => {
                  if (event.target.validity.valid)
                    apply({ to: event.target.value, q: draft.value.trim(), cursor: null })
                }}
              />
            </label>
          </>
        )}
        {!showPeriod && (from || to) && (
          <span>
            Установки {from && 'с ' + from.split('-').reverse().join('.')}{' '}
            {to && 'по ' + to.split('-').reverse().join('.')}
          </span>
        )}
        {(from || to || extra.length > 0) && (
          <button
            className={styles.reset}
            type="button"
            onClick={() =>
              apply({
                ...Object.fromEntries(extra.map((key) => [key, null])),
                from: null,
                to: null,
                q: draft.value.trim(),
                cursor: null,
              })
            }
          >
            {extra.length ? 'Сбросить фильтры' : 'Сбросить даты'}
          </button>
        )}
      </div>
    </form>
  )
}
