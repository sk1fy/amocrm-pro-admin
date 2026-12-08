import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CommandFeedback, useAccountCommand } from './accountCommands'
import {
  getAuditCalls,
  getAuditPipelines,
  isCalendarDate,
  type AccountId,
  type AuditPeriod,
  type AuditPipeline,
} from './accountsApi'
import { useAccountAccessError, type AccountAccess } from './AccountsPage'
import { createRequestKey } from '../src/features/operations/intents'
import styles from './AccountAudit.module.css'

type Props = AccountAccess & {
  account: AccountId
  search: string
  navigate: (search: string) => void
  timeZone: string | null
  canWrite: boolean
}

const number = new Intl.NumberFormat('ru-RU')
const roundedAverage = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 2 })
const collectionDay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short' })

function formatAverage(value: number | undefined) {
  if (value === undefined) return '—'
  const rounded = roundedAverage.format(value)
  return rounded === number.format(value) ? rounded : '~' + rounded
}
const month = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' })
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' })

function defaultPeriod(timeZone: string | null): AuditPeriod {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('ru-RU', {
      timeZone: timeZone ?? undefined,
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date())
  } catch {
    return defaultPeriod(null)
  }
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const currentMonth = Number(parts.find((part) => part.type === 'month')?.value)
  return {
    from: new Date(Date.UTC(year, currentMonth - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, currentMonth, 0)).toISOString().slice(0, 10),
  }
}

function validPeriod(from: unknown, to: unknown): boolean {
  return (
    isCalendarDate(from) &&
    isCalendarDate(to) &&
    from <= to &&
    from >= '2000-01-01' &&
    to <= '9998-12-31' &&
    Date.parse(to) - Date.parse(from) < 366 * 86_400_000
  )
}

function Calls(props: Props) {
  const { account, scope, canWrite, onExpired, onForbidden } = props
  const cache = useQueryClient()
  const queryKey = ['managers', 'audit', scope, account, 'calls']
  const report = useQuery({
    queryKey,
    queryFn: ({ signal }) => getAuditCalls(account, signal),
    retry: false,
  })
  useAccountAccessError(report.error, onExpired, onForbidden)
  const command = useAccountCommand(account + ':audit-calls', {
    onExpired,
    onForbidden,
    onSaved: () => {
      void cache.invalidateQueries({ queryKey })
    },
  })
  const value = report.data?.value
  return (
    <section className={styles.panel} aria-label="Звонки">
      <header className={styles.header + ' ' + styles.callHeader}>
        <div>
          <h2>Аудит клиента</h2>
          <span>звонки и сделки — чтобы понимать объёмы клиента и что ему предложить</span>
        </div>
        <button
          className={styles.primary}
          type="button"
          disabled={!canWrite || command.locked}
          onClick={() => command.start({ kind: 'call-report', account, key: createRequestKey() })}
        >
          Собрать данные
        </button>
      </header>
      <div className={styles.callBody}>
        <div className={styles.subhead}>
          <h3>Звонки</h3>
          <span>
            входящие и исходящие, по данным amoCRM
            {value ? ' · собрано ' + collectionDay.format(new Date(value.observedAt)) : ''}
          </span>
        </div>
        <CommandFeedback command={command} savedLabel="Данные собраны." />
        {report.isPending ? <p role="status">Загружаем отчёт…</p> : null}
        {report.isError || report.data?.state === 'unavailable' ? (
          <p role="alert">Отчёт по звонкам недоступен.</p>
        ) : null}
        {report.data?.state === 'stale' ? (
          <p role="status">Показан последний сохранённый отчёт.</p>
        ) : null}
        <div className={styles.callGrid}>
          <div className={styles.average}>
            <span>В среднем в месяц</span>
            <div>
              <strong>{formatAverage(value?.average.count)}</strong> звонков
            </div>
            <div>
              <strong>{formatAverage(value?.average.minutes)}</strong> минут
            </div>
          </div>
          {value ? (
            <div className={styles.tableWrap}>
              <table className={styles.table + ' ' + styles.callTable}>
                <thead>
                  <tr>
                    <th scope="col">Месяц</th>
                    {value.months.map((entry) => (
                      <th scope="col" key={entry.from}>
                        {month.format(new Date(entry.from))}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Звонков</th>
                    {value.months.map((entry) => (
                      <td key={entry.from}>{number.format(entry.count)}</td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Минут</th>
                    {value.months.map((entry) => (
                      <td key={entry.from}>{number.format(Math.round(entry.seconds / 60))}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div className={styles.callEmpty}>Данные по месяцам появятся после сбора.</div>
          )}
          <aside className={styles.sona}>
            <p>
              <strong>Сона подходит</strong> · расчёт предложения появится позже
            </p>
            <button type="button" disabled>
              Портрет → «Звонки»
            </button>
          </aside>
        </div>
      </div>
    </section>
  )
}

function Pipeline({ pipeline }: { pipeline: AuditPipeline }) {
  const sum = (
    field: 'createdCount' | 'createdSum' | 'closedCount' | 'closedSum',
    wonOnly = false,
  ) =>
    pipeline.stages.reduce(
      (total, stage) => total + (wonOnly && stage.kind !== 'won' ? 0 : stage[field]),
      0,
    )
  return (
    <details className={styles.pipeline} open>
      <summary>
        <strong>{pipeline.name}</strong>
        <span>
          Этапов: {number.format(pipeline.stages.length)} · создано:{' '}
          {number.format(sum('createdCount'))} на {number.format(sum('createdSum'))} · успешно
          закрыто: {number.format(sum('closedCount', true))} на{' '}
          {number.format(sum('closedSum', true))}
        </span>
      </summary>
      <div className={styles.tableWrap}>
        <table className={styles.table} aria-label={pipeline.name}>
          <thead>
            <tr>
              <th scope="col">Этап</th>
              <th scope="col">Кол-во (созд.)</th>
              <th scope="col">Сумма (созд.)</th>
              <th scope="col">Кол-во (закр.)</th>
              <th scope="col">Сумма (закр.)</th>
            </tr>
          </thead>
          <tbody>
            {pipeline.stages.map((stage) => (
              <tr key={stage.id} data-kind={stage.kind}>
                <th scope="row">{stage.name}</th>
                <td>{number.format(stage.createdCount)}</td>
                <td>{number.format(stage.createdSum)}</td>
                <td>{number.format(stage.closedCount)}</td>
                <td>{number.format(stage.closedSum)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Итого</th>
              <td>{number.format(sum('createdCount'))}</td>
              <td>{number.format(sum('createdSum'))}</td>
              <td>{number.format(sum('closedCount'))}</td>
              <td>{number.format(sum('closedSum'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </details>
  )
}

function Pipelines(props: Props & { period: AuditPeriod }) {
  const { account, scope, canWrite, onExpired, onForbidden, period, navigate, search } = props
  const [from, setFrom] = useState(period.from)
  const [to, setTo] = useState(period.to)
  const cache = useQueryClient()
  const queryKey = ['managers', 'audit', scope, account, 'pipelines', period.from, period.to]
  const report = useQuery({
    queryKey,
    queryFn: ({ signal }) => getAuditPipelines(account, period, signal),
    retry: false,
  })
  useAccountAccessError(report.error, onExpired, onForbidden)
  const command = useAccountCommand(account + ':audit-pipelines', {
    onExpired,
    onForbidden,
    onSaved: () => {
      void cache.invalidateQueries({ queryKey: queryKey.slice(0, 5) })
    },
  })
  const valid = validPeriod(from, to)
  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || command.locked) return
    const params = new URLSearchParams(search)
    params.set('audit_from', from)
    params.set('audit_to', to)
    navigate(params.toString())
    if (!canWrite) return
    command.start({
      kind: 'pipeline-report',
      account,
      key: createRequestKey(),
      body: JSON.stringify({ from, to }),
    })
  }
  const snapshot = report.data
  return (
    <section className={styles.panel} aria-label="Воронки amoCRM">
      <header className={styles.header}>
        <div>
          <h2>Воронки amoCRM</h2>
          <span>
            Количество и сумма созданных и закрытых сделок по этапам · суммы в валюте аккаунта
          </span>
        </div>
      </header>
      <form className={styles.period} onSubmit={load}>
        <label>
          Дата с
          <input
            type="date"
            required
            value={from}
            disabled={command.locked}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label>
          Дата по
          <input
            type="date"
            required
            value={to}
            disabled={command.locked}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
        <button type="submit" disabled={!valid || command.locked}>
          {canWrite ? 'Загрузить по периоду' : 'Показать период'}
        </button>
        <span>
          {snapshot?.observedAt
            ? 'Загружено ' + timestamp.format(new Date(snapshot.observedAt)) + ' · amoCRM'
            : 'Фильтр amoCRM по дате создания и дате закрытия'}
        </span>
      </form>
      <div className={styles.feedback}>
        <CommandFeedback command={command} savedLabel="Данные загружены." />
        {!valid ? <p role="alert">Выберите период до 366 дней.</p> : null}
        {report.isPending ? <p role="status">Загружаем отчёт…</p> : null}
        {report.isError || snapshot?.state === 'unavailable' ? (
          <p role="alert">Отчёт за этот период недоступен.</p>
        ) : null}
        {snapshot?.state === 'stale' ? (
          <p role="status">Показан последний сохранённый отчёт за этот период.</p>
        ) : null}
        {snapshot?.state === 'unknown' && !command.locked ? (
          <p>Данные за этот период ещё не загружены.</p>
        ) : null}
        {snapshot?.pipelines?.length === 0 ? <p>В amoCRM нет воронок.</p> : null}
      </div>
      {snapshot?.pipelines?.map((pipeline) => (
        <Pipeline key={pipeline.id} pipeline={pipeline} />
      ))}
    </section>
  )
}

export function AccountAudit(props: Props) {
  const params = new URLSearchParams(props.search)
  const from = params.get('audit_from')
  const to = params.get('audit_to')
  const period = from && to && validPeriod(from, to) ? { from, to } : defaultPeriod(props.timeZone)
  return (
    <div className={styles.audit}>
      <Calls {...props} />
      <Pipelines
        {...props}
        key={props.account + ':' + period.from + ':' + period.to}
        period={period}
      />
    </div>
  )
}
