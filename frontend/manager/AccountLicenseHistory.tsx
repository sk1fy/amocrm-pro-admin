import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { DetailDrawer } from '../src/components/DetailDrawer'
import { StatusBadge } from '../src/components/StatusBadge'
import { formatTime } from '../src/lib/format'
import { lookupState } from '../src/states'
import { getAccountLicenseHistory, type AccountDetail } from './accountsApi'
import { accountsKey, ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import styles from './AccountLicenseHistory.module.css'

const moscowDate = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow',
  dateStyle: 'short',
})
const moscowDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' })
const relativeDay = new Intl.RelativeTimeFormat('ru-RU', { numeric: 'auto' })

export function AccountLicenseHistory({
  account,
  accountName,
  dateLabel,
  scope,
  onExpired,
  onForbidden,
}: AccountAccess & { account: AccountDetail; accountName: string; dateLabel?: string }) {
  const [open, setOpen] = useState(false)
  const history = useInfiniteQuery({
    queryKey: [
      ...accountsKey,
      scope,
      account.account_id,
      'license-history',
      account.licenseHistoryCount,
    ],
    queryFn: ({ signal, pageParam }) =>
      getAccountLicenseHistory(account.account_id, pageParam, signal),
    initialPageParam: '',
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    enabled: open,
    retry: false,
  })
  useAccountAccessError(history.error, onExpired, onForbidden)
  const items = history.data?.pages.flatMap((page) => page.items) ?? []
  const close = () => setOpen(false)
  const channel = lookupState('license_renewal', account.licenseRenewalChannel).label
  const today = Date.parse(moscowDay.format(new Date()))

  return (
    <>
      <button type="button" className={styles.historyLink} onClick={() => setOpen(true)}>
        История{account.licenseHistoryCount ? ` (${account.licenseHistoryCount})` : ''}
      </button>
      <DetailDrawer
        open={open}
        title="История «amoCRM до»"
        subtitle={`${accountName} · ID ${account.amo_account_id}`}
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
          {history.isPending && open ? (
            <p role="status" className={styles.empty}>
              Загружаем историю…
            </p>
          ) : null}
          {history.isSuccess && items.length === 0 ? (
            <p className={styles.empty}>Изменений пока не было.</p>
          ) : null}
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
          {history.isError ? (
            <div className={styles.more}>
              <ReadFailure error={history.error} retry={() => void history.refetch()} />
            </div>
          ) : null}
          {history.hasNextPage ? (
            <div className={styles.more}>
              <button
                type="button"
                disabled={history.isFetching}
                onClick={() => void history.fetchNextPage()}
              >
                Показать ещё
              </button>
            </div>
          ) : null}
        </div>
      </DetailDrawer>
    </>
  )
}
