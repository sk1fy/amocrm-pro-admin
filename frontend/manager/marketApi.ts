import { apiFetch, apiFetchResponse } from '../src/api/client'
import { date, integer, isAmoAccountId, isUUID, record } from './installationsApi'
import { managerApi } from './session'

export const marketKey = ['managers', 'amo-market'] as const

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

function parsePreferences(raw: unknown) {
  const preference = record(raw)
  if (typeof preference.in_portrait !== 'boolean') invalid()
  return {
    mark: enumValue(preference.mark, ['unknown', 'partner', 'ours'] as const),
    inPortrait: preference.in_portrait,
    version: integer(preference.version, 1),
  }
}

export type MarketPreferencePatch = { mark: 'unknown' | 'partner' } | { in_portrait: boolean }

export async function setMarketPreferences(
  code: string,
  version: number,
  key: string,
  patch: MarketPreferencePatch,
) {
  const path = '/amo-market/widgets/' + encodeURIComponent(code) + '/preferences'
  const response = await apiFetchResponse<unknown>(managerApi + path, {
    method: 'PUT',
    headers: { 'If-Match': '"' + version + '"', 'Idempotency-Key': key },
    body: JSON.stringify(patch),
  })
  const preferences = parsePreferences(response.data)
  if (response.etag !== '"' + preferences.version + '"') invalid()
  return preferences
}

export type MarketCategory = { code: string; name: string; widgetCount: number }

export type MarketCategoryChange =
  | { action: 'create'; name: string }
  | { action: 'rename'; code: string; name: string }
  | { action: 'delete'; code: string }
  | { action: 'assign'; code: string; widget_code: string }

export async function changeMarketCategory(
  revision: number,
  key: string,
  change: MarketCategoryChange,
) {
  const response = record(
    await apiFetch<unknown>(managerApi + '/amo-market/categories', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ ...change, revision }),
    }),
  )
  return text(response.code)
}

function parseCategory(raw: unknown): MarketCategory {
  const category = record(raw)
  return {
    code: text(category.code),
    name: text(category.name),
    widgetCount: integer(category.widget_count, 0),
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
    total: item.total === undefined ? undefined : integer(item.total, 0),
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
  const counts = response.mark_counts === undefined ? undefined : record(response.mark_counts)
  return {
    ...parsePage(response, (raw) => {
      const item = record(raw)
      return {
        widget: parseWidget(item.widget),
        firstSeenAt: date(item.first_seen_at),
        current: integer(item.current, 0),
        removed: integer(item.removed, 0),
        uncertain: integer(item.uncertain, 0),
        preferences:
          item.preferences === undefined ? undefined : parsePreferences(item.preferences),
      }
    }),
    categories:
      response.categories === undefined ? undefined : array(response.categories, parseCategory),
    editingEnabled: response.editing_enabled === true,
    markCounts: counts && {
      unknown: integer(counts.unknown, 0),
      partner: integer(counts.partner, 0),
      ours: integer(counts.ours, 0),
    },
  }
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

export async function listAccountMarketWidgets(
  id: string,
  query: URLSearchParams,
  signal?: AbortSignal,
) {
  const path = '/accounts/' + encodeURIComponent(id) + '/amo-market-widgets'
  const response = record(
    await apiFetch<unknown>(managerApi + path + queryString(query), { signal }),
  )
  if (typeof response.account_covered !== 'boolean') invalid()
  const summary = response.summary === undefined ? undefined : record(response.summary)
  return {
    ...parsePage(response, (raw) => {
      const item = record(raw)
      return { widget: parseWidget(item.widget), observation: parseObservation(item.observation) }
    }),
    covered: response.account_covered,
    summary: summary && {
      current: integer(summary.current, 0),
      removed: integer(summary.removed, 0),
      uncertain: integer(summary.uncertain, 0),
      status: enumValue(summary.status, ['fresh', 'stale', 'unknown'] as const),
      observedAt: summary.observed_at === undefined ? null : date(summary.observed_at),
    },
  }
}

export type MarketCatalog = Awaited<ReturnType<typeof listMarket>>
export type MarketObservation = ReturnType<typeof parseObservation>
