import styles from './Pagination.module.css'

export const pageSizes = [25, 50, 100]

export type PaginationProps = {
  rowCount: number
  total?: number | null
  page?: number
  pageCount?: number
  onPageChange?: (page: number) => void
  pageHref?: (page: number) => string
  onFirst?: () => void
  onPrevious?: () => void
  onNext?: () => void
  hasMore?: boolean
  limit?: number
  onLimitChange?: (limit: number) => void
  label?: string
}

export function pagerRangeLabel(rowCount: number, total?: number | null): string {
  return total == null ? `Показано ${rowCount}` : `Показано ${rowCount} из ${total}`
}

function visiblePages(page: number, last: number) {
  return [...new Set([1, page - 1, page, page + 1, last])]
    .filter((value) => value >= 1 && value <= last)
    .sort((left, right) => left - right)
}

export function Pagination({
  rowCount,
  total,
  page,
  pageCount,
  onPageChange,
  pageHref,
  onFirst,
  onPrevious,
  onNext,
  hasMore,
  limit,
  onLimitChange,
  label = 'Страницы списка',
}: PaginationProps) {
  const numbered = page !== undefined && pageCount !== undefined && onPageChange !== undefined
  const last = pageCount ?? 0
  const current = page ?? 1
  const showControls = numbered ? last > 1 : Boolean(onFirst || onPrevious || hasMore)
  if (!showControls && !onLimitChange) return null

  const atStart = numbered ? current === 1 : !onFirst
  const atEnd = numbered ? current === last : !hasMore
  const start = numbered && limit ? (current - 1) * limit + 1 : undefined
  const range =
    start !== undefined && rowCount > 0 && total != null
      ? `${start}–${start + rowCount - 1} из ${total}`
      : pagerRangeLabel(rowCount, total)
  const pages = numbered ? visiblePages(current, last) : []
  const sizes =
    limit && !pageSizes.includes(limit) ? [...pageSizes, limit].sort((a, b) => a - b) : pageSizes

  function numberedControl(
    number: number,
    label: string,
    text: number | string,
    disabled = false,
    active = false,
  ) {
    const currentPage = active ? 'page' : undefined
    if (pageHref && !disabled) {
      return (
        <a
          href={pageHref(number)}
          aria-label={label}
          aria-current={currentPage}
          title={label}
          onClick={(event) => {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return
            event.preventDefault()
            if (!active) onPageChange?.(number)
          }}
        >
          {text}
        </a>
      )
    }
    return (
      <button
        type="button"
        aria-label={label}
        aria-current={currentPage}
        title={label}
        disabled={disabled}
        onClick={() => {
          if (!active) onPageChange?.(number)
        }}
      >
        {text}
      </button>
    )
  }

  return (
    <nav className={styles.pager} aria-label={label}>
      <span className={styles.range} aria-live="polite">
        {range}
      </span>
      {onLimitChange ? (
        <label className={styles.limit}>
          <span>На странице</span>
          <select
            value={limit ?? pageSizes[0]}
            onChange={(event) => onLimitChange(Number(event.target.value))}
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {showControls ? (
        <div className={styles.navigation}>
          {numbered ? (
            numberedControl(1, 'Первая страница', '«', atStart)
          ) : (
            <button
              type="button"
              aria-label="Первая страница"
              title="Первая страница"
              disabled={atStart}
              onClick={onFirst}
            >
              «
            </button>
          )}
          {numbered ? (
            numberedControl(current - 1, 'Предыдущая страница', '‹', atStart)
          ) : (
            <button
              type="button"
              aria-label="Предыдущая страница"
              title="Предыдущая страница"
              disabled={!onPrevious}
              onClick={onPrevious}
            >
              ‹
            </button>
          )}
          {pages.map((number, index) => (
            <span key={number} className={styles.page}>
              {index > 0 && number - pages[index - 1] > 1 ? (
                <span aria-hidden="true">…</span>
              ) : null}
              {numberedControl(number, `Страница ${number}`, number, false, number === current)}
            </span>
          ))}
          {numbered ? (
            numberedControl(current + 1, 'Следующая страница', '›', atEnd)
          ) : (
            <button
              type="button"
              aria-label="Следующая страница"
              title="Следующая страница"
              disabled={atEnd}
              onClick={onNext}
            >
              ›
            </button>
          )}
          {numbered ? numberedControl(last, 'Последняя страница', '»', atEnd) : null}
        </div>
      ) : null}
    </nav>
  )
}
