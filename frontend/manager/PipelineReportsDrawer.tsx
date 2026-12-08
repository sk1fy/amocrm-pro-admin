import { useEffect, useId, useRef, useState } from 'react'
import { isApiError } from '../src/api/client'
import { DetailDrawer } from '../src/components/DetailDrawer'
import { createRequestKey } from '../src/features/operations/intents'
import { useAccountAccessError, type AccountAccess } from './AccountsPage'
import type { AccountId, AuditPeriod } from './accountsApi'
import { deleteSavedPipelineReport, type SavedPipelineReport } from './pipelineReportsApi'
import styles from './AccountAudit.module.css'

type Props = AccountAccess & {
  account: AccountId
  reports: SavedPipelineReport[]
  selected: AuditPeriod
  canDelete: boolean
  loading: boolean
  failed: boolean
  onMore?: () => void
  onOpen: (period: AuditPeriod) => void
  refresh: () => Promise<void>
  onDeleted: (period: AuditPeriod) => void
}

const calendar = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeZone: 'UTC' })
const timestamp = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' })

function range(report: AuditPeriod) {
  return calendar.formatRange(new Date(report.from), new Date(report.to))
}

export function PipelineReportsDrawer(props: Props) {
  const [open, setOpen] = useState(false)
  const [confirmation, setConfirmation] = useState<{ report: SavedPipelineReport; key: string }>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  const confirmID = useId()
  useAccountAccessError(error, props.onExpired, props.onForbidden)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  function close() {
    setOpen(false)
    setConfirmation(undefined)
    setError(undefined)
  }

  async function remove() {
    if (!confirmation || !props.canDelete || pending) return
    setPending(true)
    setError(undefined)
    try {
      const removed = await deleteSavedPipelineReport(
        props.account,
        confirmation.report,
        confirmation.key,
      )
      if (removed) {
        await props.refresh()
        if (mounted.current) props.onDeleted(confirmation.report)
        setConfirmation(undefined)
      } else {
        const error = new Error('pending deletion')
        error.name = 'PendingDeletion'
        setError(error)
      }
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        setConfirmation(undefined)
        await props.refresh()
      }
      setError(error)
    } finally {
      setPending(false)
    }
  }

  const errorMessage =
    isApiError(error) && error.status === 409
      ? 'Отчёт изменился или ещё обновляется.'
      : error instanceof Error && error.name === 'PendingDeletion'
        ? 'Удаление ещё подтверждается. Можно проверить повторно.'
        : 'Не удалось удалить отчёт. Попробуйте ещё раз.'

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Сохранённые отчёты
      </button>
      <DetailDrawer
        title="Сохранённые отчёты"
        subtitle="Воронки amoCRM"
        open={open}
        onClose={close}
        footer={
          <button type="button" onClick={close}>
            Закрыть
          </button>
        }
      >
        {props.failed ? <p role="alert">Список отчётов недоступен.</p> : null}
        {props.reports.length === 0 && !props.failed ? (
          <p role="status">
            {props.loading ? 'Загружаем отчёты…' : 'Сохранённых отчётов пока нет.'}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className={styles.drawerMessage}>
            {errorMessage}
          </p>
        ) : null}
        <ul className={styles.reportList}>
          {props.reports.map((report) => {
            const active = props.selected.from === report.from && props.selected.to === report.to
            const confirming = props.canDelete && confirmation?.report.revision === report.revision
            return (
              <li key={report.revision} className={styles.reportItem} data-selected={active}>
                <div className={styles.reportRow}>
                  <button
                    type="button"
                    className={styles.reportPeriod}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      props.onOpen(report)
                      close()
                    }}
                    disabled={pending}
                  >
                    <strong>{range(report)}</strong>
                    <span>Собран {timestamp.format(new Date(report.observedAt))}</span>
                  </button>
                  {props.canDelete && !confirming ? (
                    <button
                      type="button"
                      className={styles.reportRemove}
                      disabled={pending}
                      aria-label={'Удалить отчёт за ' + range(report)}
                      onClick={() => {
                        setError(undefined)
                        setConfirmation({ report, key: createRequestKey() })
                      }}
                    >
                      Удалить
                    </button>
                  ) : null}
                </div>
                {confirming ? (
                  <div
                    className={styles.reportConfirmation}
                    role="group"
                    aria-labelledby={confirmID}
                  >
                    <p id={confirmID}>Удалить отчёт за {range(report)}?</p>
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmation(undefined)
                          setError(undefined)
                        }}
                        disabled={pending}
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        className={styles.reportRemove}
                        onClick={() => void remove()}
                        disabled={pending}
                      >
                        Подтвердить удаление
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
        {props.onMore ? (
          <button
            type="button"
            className={styles.moreReports}
            disabled={props.loading || pending}
            onClick={props.onMore}
          >
            Показать ещё
          </button>
        ) : null}
      </DetailDrawer>
    </>
  )
}
