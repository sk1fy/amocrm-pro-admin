import type { PaginationProps } from '../src/components/Pagination'

export function snapshotPagination(
  params: URLSearchParams,
  total: number,
  nextCursor: string | null,
  navigate: (cursor: string | null, page?: number) => void,
): Omit<PaginationProps, 'rowCount'> {
  const limit = Number(params.get('limit') ?? 25)
  const cursor = params.get('cursor')
  const requested = params.get('page')
  const pageCount = Math.ceil(total / limit)
  const hasMore = Boolean(nextCursor)
  const page = requested === null ? (cursor ? undefined : 1) : Number(requested)
  const anchor = cursor ?? nextCursor
  return {
    total,
    limit,
    page: hasMore && pageCount < 2 ? undefined : page,
    pageCount,
    onPageChange: anchor ? (page) => navigate(anchor, page) : undefined,
    hasMore,
    onFirst: cursor ? () => navigate(null) : undefined,
    onNext: nextCursor ? () => navigate(nextCursor) : undefined,
  }
}
