import type { ReactNode } from 'react'
import { DetailDrawer } from './DetailDrawer'
import { StatusBadge } from './StatusBadge'
import { moscowDay } from '../lib/licenseDay'
import { formatTime } from '../lib/format'
import { lookupState } from '../states'
import styles from './LicenseHistoryDrawer.module.css'

const moscowDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  dateStyle: 'short',
})
const relativeDay = new Intl.RelativeTimeFormat('ru-RU', { numeric: 'auto' })

type Change = {
  id: string
  observedAt: string
  previousUntil?: string | null
  until?: string | null
  durationMonths?: number | null
  channel: string
}
export function LicenseHistoryDrawer({
  open,
  subtitle,
  close,
  dateLabel,
  renewalChannel,
  items,
  emptyMessage,
  children,
}: {
  open: boolean
  subtitle: string
  close: () => void
  dateLabel?: string
  renewalChannel?: string | null
  items: Change[]
  emptyMessage?: string
  children?: ReactNode
}) {
  const channel = lookupState('license_renewal', renewalChannel).label
  const today = Date.parse(moscowDay.format(new Date()))

  return (
    <DetailDrawer
      open={open}
      title="История «amoCRM до»"
      subtitle={subtitle}
      onClose={close}
      footer={
        <button type="button" onClick={close}>
          Закрыть
        </button>
      }
    >
      <div className={styles.panel}>
        <header className={styles.summary}>
          <span className={styles.summaryIcon} aria-hidden="true">
            ↺
          </span>
          <div>
            <strong>{dateLabel ? `Сейчас: до ${dateLabel}` : 'Текущий срок неизвестен'}</strong>
            <p>
              Продлевает: <strong>{channel}</strong>. Напрямую — 6, 9, 12 или 24 мес., через
              партнёра — 7, 10, 13 или 25 мес. Для истёкшей лицензии способ определяется от даты
              оплаты. Если она неизвестна, способ продления остаётся неизвестным.
            </p>
          </div>
        </header>

        {!items.length && emptyMessage && <p className={styles.empty}>{emptyMessage}</p>}
        {items.length ? (
          <div
            className={styles.tableScroll}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Enable horizontal keyboard scrolling.
            tabIndex={0}
            role="region"
            aria-label="Таблица сроков"
          >
            <table aria-label="Изменения даты лицензии amoCRM" className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Заметили</th>
                  <th scope="col">Было</th>
                  <th scope="col">Стало</th>
                  <th scope="col">Прирост</th>
                  <th scope="col">Похоже на</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <time dateTime={item.observedAt} title={formatTime(item.observedAt)}>
                        {moscowDate.format(new Date(item.observedAt))}
                      </time>
                      <small className={styles.detectedAgo}>
                        {relativeDay.format(
                          (Date.parse(moscowDay.format(new Date(item.observedAt))) - today) /
                            86_400_000,
                          'day',
                        )}
                      </small>
                    </td>
                    <td>
                      {item.previousUntil ? moscowDate.format(new Date(item.previousUntil)) : '—'}
                    </td>
                    <td>{item.until ? moscowDate.format(new Date(item.until)) : '—'}</td>
                    <td>{item.durationMonths ? `+${item.durationMonths} мес.` : '—'}</td>
                    <td>
                      <StatusBadge domain="license_renewal" state={item.channel} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {children}
      </div>
    </DetailDrawer>
  )
}
