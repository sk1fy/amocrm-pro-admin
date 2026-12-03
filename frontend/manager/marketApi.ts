import { apiFetch } from '../src/api/client'
import { date, integer, isAmoAccountId, isUUID, record } from './installationsApi'
import { managerApi } from './session'

function invalid(): never {
  throw new Error('invalid amoMarket response')
}

function text(value: unknown): string {
  if (typeof value !== 'string') invalid()
  return value
}

function enumValue<T extends string>(value: unknown, values: readonly T[]): T {
  return values.find((entry) => entry === value) ?? invalid()
}

function array<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) invalid()
  return value.map(parse)
}

function parseWidget(raw: unknown) {
  const widget = record(raw)
  return {
    code: text(widget.code),
    name: text(widget.name),
    category: widget.category === null ? null : text(widget.category),
    mark: enumValue(widget.mark, ['unknown', 'partner', 'ours'] as const),
  }
}

function parseSource(raw: unknown) {
  const item = record(raw)
  return {
    backend: enumValue(item.backend, ['platform'] as const),
    status: enumValue(item.status, ['fresh', 'stale', 'unknown'] as const),
    observedAt: item.observed_at === undefined ? null : date(item.observed_at),
  }
}

function parseObservation(raw: unknown) {
  const item = record(raw)
  return {
    state: enumValue(item.state, ['fresh', 'stale', 'unknown'] as const),
    firstSeenAt: date(item.first_seen_at),
    observedAt: item.observed_at === undefined ? null : date(item.observed_at),
    value: item.value === undefined ? null : enumValue(item.value, ['current', 'removed'] as const),
  }
}

function parsePage<T>(item: Record<string, unknown>, parse: (raw: unknown) => T) {
  return {
    items: array(item.items, parse),
    revision: integer(item.revision, 0),
    asOf: date(item.as_of),
    accountCount: integer(item.account_count, 0),
    nextCursor: item.next_cursor === null ? null : text(item.next_cursor),
    sources: array(item.sources, parseSource),
  }
}

function queryString(query: URLSearchParams) {
  const value = query.toString()
  return value ? '?' + value : ''
}

export async function listMarket(query: URLSearchParams, signal?: AbortSignal) {
  const response = record(
    await apiFetch<unknown>(managerApi + '/amo-market/widgets' + queryString(query), { signal }),
  )
  return parsePage(response, (raw) => {
    const item = record(raw)
    return {
      widget: parseWidget(item.widget),
      firstSeenAt: date(item.first_seen_at),
      current: integer(item.current, 0),
      removed: integer(item.removed, 0),
      uncertain: integer(item.uncertain, 0),
    }
  })
}

export async function listMarketAccounts(
  code: string,
  query: URLSearchParams,
  signal?: AbortSignal,
) {
  const path = '/amo-market/widgets/' + encodeURIComponent(code) + '/accounts'
  const response = record(
    await apiFetch<unknown>(managerApi + path + queryString(query), { signal }),
  )
  return {
    ...parsePage(response, (raw) => {
      const item = record(raw)
      if (!isUUID(item.id) || !isAmoAccountId(item.amo_account_id)) invalid()
      return {
        id: item.id,
        amoId: item.amo_account_id,
        name: text(item.name),
        domain: text(item.domain),
        observation: parseObservation(item.observation),
      }
    }),
    widget: parseWidget(response.widget),
    total: integer(response.total, 0),
  }
}

export async function listAccountMarketWidgets(id: string, cursor: string, signal?: AbortSignal) {
  const path = '/accounts/' + encodeURIComponent(id) + '/amo-market-widgets'
  const query = cursor ? new URLSearchParams({ cursor }) : new URLSearchParams()
  const response = record(
    await apiFetch<unknown>(managerApi + path + queryString(query), { signal }),
  )
  if (typeof response.account_covered !== 'boolean') invalid()
  return {
    ...parsePage(response, (raw) => {
      const item = record(raw)
      return { widget: parseWidget(item.widget), observation: parseObservation(item.observation) }
    }),
    covered: response.account_covered,
  }
}

export type MarketCatalog = Awaited<ReturnType<typeof listMarket>>
export type MarketObservation = ReturnType<typeof parseObservation>
