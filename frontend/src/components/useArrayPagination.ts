import { useRouter } from '@tanstack/react-router'
import { useCallback, useSyncExternalStore } from 'react'
import { pageSizes, type PaginationProps } from './Pagination'

function positiveInteger(value: string | null) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

export function useArrayPagination<T>(rows: T[], key?: string) {
  const router = useRouter({ warn: false })
  const history = router?.history
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!key) return () => undefined
      if (history) return history.subscribe(listener)
      window.addEventListener('popstate', listener)
      return () => window.removeEventListener('popstate', listener)
    },
    [history, key],
  )
  const readSearch = () => (key ? (history?.location.search ?? window.location.search) : '')
  const search = useSyncExternalStore(subscribe, readSearch, () => '')
  if (!key) return { rows, pagination: undefined }

  return paginateArray(rows, key, new URLSearchParams(search), (query) => {
    const location = history?.location ?? window.location
    const href = location.pathname + (query ? '?' + query : '') + location.hash
    if (history) history.push(href)
    else {
      window.history.pushState(window.history.state, '', href)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
  })
}

export function paginateArray<T>(
  rows: T[],
  key: string,
  searchParams: URLSearchParams,
  changeSearch: (search: string) => void,
) {
  const pageKey = `${key}_page`
  const limitKey = `${key}_limit`
  const requestedLimit = positiveInteger(searchParams.get(limitKey))
  const limit = requestedLimit && pageSizes.includes(requestedLimit) ? requestedLimit : pageSizes[0]
  const pageCount = Math.ceil(rows.length / limit)
  const page = Math.min(positiveInteger(searchParams.get(pageKey)) ?? 1, Math.max(1, pageCount))
  const start = (page - 1) * limit

  function navigate(page: number, limit: number) {
    const params = new URLSearchParams(searchParams)
    if (page === 1) params.delete(pageKey)
    else params.set(pageKey, String(page))
    if (limit === pageSizes[0]) params.delete(limitKey)
    else params.set(limitKey, String(limit))
    if (params.toString() !== searchParams.toString()) changeSearch(params.toString())
  }

  const pagination: PaginationProps = {
    rowCount: Math.min(rows.length - start, limit),
    total: rows.length,
    limit,
    page,
    pageCount,
    onPageChange: (page) => navigate(page, limit),
    onLimitChange: rows.length > pageSizes[0] ? (limit) => navigate(1, limit) : undefined,
  }
  return { rows: rows.slice(start, start + limit), pagination }
}
