import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { LicenseHistoryDrawer } from '../src/components/LicenseHistoryDrawer'
import { getAccountLicenseHistory, type AccountDetail } from './accountsApi'
import { accountsKey, ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import styles from './AccountLicenseHistory.module.css'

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
  return (
    <>
      <button type="button" className={styles.historyLink} onClick={() => setOpen(true)}>
        История{account.licenseHistoryCount ? ` (${account.licenseHistoryCount})` : ''}
      </button>

      <LicenseHistoryDrawer
        open={open}
        subtitle={`${accountName} · ID ${account.amo_account_id}`}
        close={close}
        dateLabel={dateLabel}
        renewalChannel={account.licenseRenewalChannel}
        items={items}
        emptyMessage={history.isSuccess ? 'Изменений пока не было.' : undefined}
      >
        {history.isPending && open ? <p role="status">Загружаем историю…</p> : null}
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
      </LicenseHistoryDrawer>
    </>
  )
}
