import { useEffect, useState, type FormEvent } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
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
import { PipelineReportsDrawer } from './PipelineReportsDrawer'
import {
  getPipelineCatalog,
  listSavedPipelineReports,
  type PipelineCatalogRow,
} from './pipelineReportsApi'
import styles from './AccountAudit.module.css'

type Props = AccountAccess & {
  account: AccountId
  search: string
  navigate: (search: string, replace?: boolean) => void
  timeZone: string | null
  canWrite: boolean
  canDeleteReports?: boolean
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

type DisplayPipeline = AuditPipeline | PipelineCatalogRow
type MetricField = 'createdCount' | 'createdSum' | 'closedCount' | 'closedSum'

function metric(stage: DisplayPipeline['stages'][number], field: MetricField) {
  return 'createdCount' in stage ? stage[field] : undefined
}

function displayMetric(value: number | undefined) {
  return value === undefined ? '—' : number.format(value)
}

function Pipeline({ pipeline, saved }: { pipeline: DisplayPipeline; saved: boolean }) {
  const sum = (field: MetricField, wonOnly = false) =>
    saved
      ? pipeline.stages.reduce(
          (total, stage) =>
            total + (wonOnly && stage.kind !== 'won' ? 0 : (metric(stage, field) ?? 0)),
          0,
        )
      : undefined
  return (
    <details className={styles.pipeline} open>
      <summary>
        <strong>{pipeline.name}</strong>
        <span>
          Этапов: {number.format(pipeline.stages.length)} · создано:{' '}
          {displayMetric(sum('createdCount'))} на {displayMetric(sum('createdSum'))} · успешно
          закрыто: {displayMetric(sum('closedCount', true))} на{' '}
          {displayMetric(sum('closedSum', true))}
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
                <td>{displayMetric(metric(stage, 'createdCount'))}</td>
                <td>{displayMetric(metric(stage, 'createdSum'))}</td>
                <td>{displayMetric(metric(stage, 'closedCount'))}</td>
                <td>{displayMetric(metric(stage, 'closedSum'))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Итого</th>
              <td>{displayMetric(sum('createdCount'))}</td>
              <td>{displayMetric(sum('createdSum'))}</td>
              <td>{displayMetric(sum('closedCount'))}</td>
              <td>{displayMetric(sum('closedSum'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </details>
  )
}

type ReportHistory = ReturnType<typeof useSavedReports>

function useSavedReports({ account, scope }: Props) {
  return useInfiniteQuery({
    queryKey: ['managers', 'audit', scope, account, 'saved-pipelines'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => listSavedPipelineReports(account, pageParam, signal),
    getNextPageParam: (page) => page.next,
    refetchOnMount: 'always',
    retry: false,
  })
}

function periodSearch(search: string, period?: AuditPeriod) {
  const params = new URLSearchParams(search)
  if (period) {
    params.set('audit_from', period.from)
    params.set('audit_to', period.to)
  } else {
    params.delete('audit_from')
    params.delete('audit_to')
  }
  return params.toString()
}

function Pipelines(
  props: Props & {
    period: AuditPeriod
    history: ReportHistory
    submittedPeriod?: AuditPeriod
    onSubmitPeriod: (period: AuditPeriod) => void
  },
) {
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
  const catalog = useQuery({
    queryKey: ['managers', 'audit', scope, account, 'pipeline-catalog'],
    queryFn: ({ signal }) => getPipelineCatalog(account, signal),
    refetchOnMount: 'always',
    retry: false,
  })
  useAccountAccessError(report.error ?? catalog.error, onExpired, onForbidden)
  const savedKey = ['managers', 'audit', scope, account, 'saved-pipelines']
  const refresh = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: queryKey.slice(0, 5) }),
      cache.invalidateQueries({ queryKey: savedKey }),
      cache.invalidateQueries({
        queryKey: ['managers', 'audit', scope, account, 'pipeline-catalog'],
      }),
    ])
  }
  const command = useAccountCommand(account + ':audit-pipelines', {
    onExpired,
    onForbidden,
    onSaved: () => {
      void refresh()
    },
  })
  const valid = validPeriod(from, to)
  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || command.locked) return
    navigate(periodSearch(search, { from, to }))
    if (!canWrite) return
    props.onSubmitPeriod({ from, to })
    command.start({
      kind: 'pipeline-report',
      account,
      key: createRequestKey(),
      body: JSON.stringify({ from, to }),
    })
  }
  const snapshot = report.data
  const pipelineReports = new Map(snapshot?.pipelines?.map((pipeline) => [pipeline.id, pipeline]))
  const catalogPending = !catalog.isFetchedAfterMount && !catalog.isError
  const activePipelines =
    !catalogPending && catalog.isSuccess && report.isSuccess ? catalog.data : undefined
  const history = props.history
  const saved = history.data?.pages.flatMap((page) => page.items) ?? []
  const state = command.entry.state
  const applies =
    props.submittedPeriod?.from === period.from && props.submittedPeriod.to === period.to
  const running =
    state.kind === 'pending' && state.pending.id && state.pending.status !== 'unknown_outcome'
  const showCommand =
    state.kind === 'pending' ||
    state.kind === 'busy' ||
    (applies &&
      state.kind !== 'idle' &&
      state.kind !== 'conflict' &&
      !(
        state.kind === 'saved' &&
        (report.isError || snapshot?.state === 'unavailable' || catalog.isError)
      ))

  return (
    <section className={styles.panel} aria-label="Воронки amoCRM">
      <header className={styles.header}>
        <div>
          <h2>Воронки amoCRM</h2>
          <span>
            Количество и сумма созданных и закрытых сделок по этапам · суммы в валюте аккаунта
          </span>
        </div>
        <PipelineReportsDrawer
          account={account}
          scope={scope}
          onExpired={onExpired}
          onForbidden={onForbidden}
          reports={saved}
          selected={period}
          canDelete={props.canDeleteReports === true}
          loading={history.isFetching}
          failed={history.isError}
          onMore={history.hasNextPage ? () => void history.fetchNextPage() : undefined}
          onOpen={(item) => navigate(periodSearch(search, item))}
          refresh={refresh}
          onDeleted={(item) => {
            if (item.from === period.from && item.to === period.to)
              navigate(periodSearch(search), true)
          }}
        />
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
      <div className={styles.pipelineFeedback} aria-live="polite">
        {!valid ? (
          <p role="alert">Выберите период до 366 дней.</p>
        ) : running ? (
          <p role="status">Обновление выполняется.</p>
        ) : showCommand ? (
          <CommandFeedback command={command} savedLabel="Данные загружены." />
        ) : report.isPending || catalogPending ? (
          <p>Загружаем данные…</p>
        ) : report.isError || snapshot?.state === 'unavailable' ? (
          <p role="alert">Отчёт за этот период недоступен.</p>
        ) : catalog.isError ? (
          <p role="alert">Не удалось проверить активные воронки amoCRM.</p>
        ) : activePipelines?.length === 0 ? (
          <p>В amoCRM нет активных воронок.</p>
        ) : snapshot?.state === 'stale' ? (
          <p>Показан сохранённый отчёт за этот период.</p>
        ) : snapshot?.state === 'unknown' ? (
          <p>Данные за этот период ещё не загружены.</p>
        ) : null}
      </div>
      {activePipelines?.map((pipeline) => {
        const savedPipeline = pipelineReports.get(pipeline.id)
        return (
          <Pipeline
            key={pipeline.id}
            pipeline={savedPipeline ?? pipeline}
            saved={!!savedPipeline}
          />
        )
      })}
    </section>
  )
}

export function AccountAudit(props: Props) {
  const { search, timeZone, navigate, onExpired, onForbidden } = props
  const params = new URLSearchParams(search)
  const from = params.get('audit_from')
  const to = params.get('audit_to')
  const hasExplicitPeriod = Boolean(from && to && validPeriod(from, to))
  const explicit = from && to && hasExplicitPeriod ? { from, to } : undefined
  const history = useSavedReports(props)
  const [submittedPeriod, setSubmittedPeriod] = useState<AuditPeriod>()
  useAccountAccessError(history.error, onExpired, onForbidden)
  const latest = history.data?.pages[0]?.items[0]
  const period = explicit ?? latest ?? defaultPeriod(timeZone)
  const latestFrom = latest?.from
  const latestTo = latest?.to
  useEffect(() => {
    if (!hasExplicitPeriod && !history.isFetching && !history.isError && latestFrom && latestTo) {
      navigate(periodSearch(search, { from: latestFrom, to: latestTo }), true)
    }
  }, [
    hasExplicitPeriod,
    history.isFetching,
    history.isError,
    latestFrom,
    latestTo,
    navigate,
    search,
  ])
  return (
    <div className={styles.audit}>
      <Calls {...props} />
      {!explicit && (history.isPending || history.isFetching) ? (
        <section className={styles.panel} aria-label="Воронки amoCRM">
          <header className={styles.header}>
            <h2>Воронки amoCRM</h2>
          </header>
          <div className={styles.pipelineFeedback}>
            <p role="status">Загружаем отчёты…</p>
          </div>
        </section>
      ) : (
        <Pipelines
          {...props}
          history={history}
          submittedPeriod={submittedPeriod}
          onSubmitPeriod={setSubmittedPeriod}
          key={props.account + ':' + period.from + ':' + period.to}
          period={period}
        />
      )}
    </div>
  )
}
