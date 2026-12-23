import type { ReactNode } from 'react'
import { isUUID, record } from './installationsApi'
import { isAccountId, isCalendarDate } from './accountsApi'
import { readPortraitFilter, storePortraitFilter } from './portraitFilterStorage'

export const accountTabs = {
  widgets: 'Наши виджеты',
  portrait: 'Портрет клиента',
  audit: 'Аудит',
  history: 'История',
  users: 'Пользователи',
  market_widgets: 'Установленные виджеты',
}
export type AccountTab = keyof typeof accountTabs

function isTab(value: string | null): value is AccountTab {
  return value !== null && Object.hasOwn(accountTabs, value)
}

export function getAccountLocation(search: string) {
  const params = new URLSearchParams(search)
  const id = params.get('account')?.toLowerCase()
  if (!isAccountId(id)) return null
  const tab = params.get('tab')
  return {
    id,
    tab: isTab(tab) ? tab : ('widgets' as const),
    productCursor: params.get('widget_cursor') ?? '',
    episode: params.get('episode'),
  }
}

export function getExternalLocation(search: string) {
  const params = new URLSearchParams(search)
  const id = params.get('external_account')
  if (!isUUID(id) || params.has('account')) return null
  const tab = params.get('tab')
  return { id, tab: isTab(tab) && tab !== 'audit' ? tab : ('widgets' as const) }
}

export function externalAccountSearch(search: string, id: string, tab: AccountTab = 'widgets') {
  const params = new URLSearchParams(listSearch(search))
  params.set('external_account', id)
  params.set('tab', tab)
  return params.toString()
}

function resetExternalPage(params: URLSearchParams) {
  for (const key of ['external_account', 'external_filter', 'external_page', 'external_limit'])
    params.delete(key)
}

export function accountSearch(search: string, id: string, tab: AccountTab = 'widgets') {
  const params = new URLSearchParams(search)
  resetExternalPage(params)
  if (!isAccountId(params.get('account'))) {
    const priorTab = params.get('tab')
    if (priorTab !== null && !isTab(priorTab)) params.set('list_tab', priorTab)
    params.delete('widget_cursor')
  }
  if (params.get('account') !== id) {
    params.delete('widget_cursor')
    params.delete('users_filter')
    params.delete('users_q')
    params.delete('users_page')
    params.delete('users_limit')
    params.delete('market_account_cursor')
    params.delete('market_account_page')
    params.delete('market_account_presence')
    params.delete('market_account_revision')
    params.delete('market_account_as_of')
    params.delete('history_cursor')
    params.delete('history_page')
    params.delete('audit_from')
    params.delete('audit_to')
  }
  params.delete('product')
  params.delete('product_new')
  params.set('account', id)
  params.set('tab', tab)
  params.delete('episode')
  return params.toString()
}

export function getAccountMarketSnapshot(params: URLSearchParams) {
  const revision = params.get('market_account_revision')
  const asOf = params.get('market_account_as_of')
  return revision && asOf ? { revision, asOf } : undefined
}

export function latestAccountMarketSearch(search: string) {
  const params = new URLSearchParams(search)
  params.delete('market_account_cursor')
  params.delete('market_account_page')
  params.delete('market_account_revision')
  params.delete('market_account_as_of')
  return params.toString()
}

export function listSearch(search: string, section?: string) {
  const params = new URLSearchParams(search)
  if (isAccountId(params.get('account')) || isUUID(params.get('external_account'))) {
    resetExternalPage(params)
    const priorTab = params.get('list_tab')
    if (priorTab !== null) params.set('tab', priorTab)
    else params.delete('tab')
    params.delete('list_tab')
    params.delete('widget_cursor')
    params.delete('account')
    params.delete('users_filter')
    params.delete('users_q')
    params.delete('users_page')
    params.delete('users_limit')
    params.delete('market_account_cursor')
    params.delete('market_account_page')
    params.delete('market_account_presence')
    params.delete('market_account_revision')
    params.delete('market_account_as_of')
    params.delete('history_cursor')
    params.delete('history_page')
    params.delete('audit_from')
    params.delete('audit_to')
  }
  params.delete('product')
  params.delete('product_new')
  params.delete('episode')
  if (section) params.set('section', section)
  return params.toString()
}

export function ManagerLink({
  search,
  navigate,
  current,
  label,
  describedBy,
  className,
  children,
}: {
  search: string
  navigate: (search: string) => void
  current?: boolean
  label?: string
  describedBy?: string
  className?: string
  children: ReactNode
}) {
  return (
    <a
      className={className}
      href={search ? '?' + search : window.location.pathname}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      aria-describedby={describedBy}
      title={label}
      onClick={(event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(search)
      }}
    >
      {children}
    </a>
  )
}

const accountFilters = [
  'q',
  'classification',
  'data_group',
  'tariff',
  'renewal_channel',
  'product_id',
  'activation_episode_id',
  'license_from',
  'license_to',
  'active_users_min',
  'active_users_max',
  'sort',
  'limit',
  'cursor',
  'page',
  'portrait',
] as const
type Filter = (typeof accountFilters)[number]
type Updates = Partial<Record<Filter, string | string[] | null>>

export const ratingField = '99a241de-d761-526b-bd53-184170aa88f2'
export const nicheField = '31f2f50b-f168-5fa5-ae3a-edfa6aed7f49'
export const portraitDateField = 'fddde812-2f81-5bc6-befe-75368d192ec7'
export const portraitTextField = '0d6a0525-8644-5635-8e13-b8c9ad928362'

type PortraitFilterBudget = { leaves: number; hasPrivateText: boolean }

export function readPortraitDateRange(value: unknown): { from?: string; to?: string } | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const range = value as Record<string, unknown>
  const { from, to } = range
  if (Object.keys(range).some((key) => key !== 'from' && key !== 'to')) return null
  if (from !== undefined && !isCalendarDate(from)) return null
  if (to !== undefined && !isCalendarDate(to)) return null
  if ((!from && !to) || (from && to && from > to)) return null
  return { from, to }
}

function validFilter(value: unknown, depth: number, budget: PortraitFilterBudget): boolean {
  if (depth > 3) return false
  const node = record(value)
  if (Object.keys(node).length !== 1) return false
  const children = node.and ?? node.or
  if (Array.isArray(children)) {
    return (
      children.length > 0 &&
      children.length <= 30 &&
      children.every((item: unknown) => validFilter(item, depth + 1, budget))
    )
  }
  const predicate = record(node.condition)
  budget.leaves += 1
  if (
    budget.leaves > 30 ||
    !Object.keys(predicate).every((key) => ['field_id', 'op', 'value'].includes(key)) ||
    !isUUID(predicate.field_id) ||
    typeof predicate.op !== 'string'
  )
    return false

  if (predicate.field_id === portraitDateField) {
    return predicate.op === 'between' && readPortraitDateRange(predicate.value) !== null
  }
  if (predicate.field_id === portraitTextField) {
    budget.hasPrivateText = true
    const term = predicate.value
    return (
      predicate.op === 'contains' &&
      typeof term === 'string' &&
      !!term.trim() &&
      !term.includes('\0') &&
      Array.from(term).length <= 200
    )
  }
  return ['eq', 'in', 'exists', 'lt', 'gte'].includes(predicate.op)
}

function inspectPortraitFilter(filter: string) {
  try {
    const budget = { leaves: 0, hasPrivateText: false }
    if (filter.length <= 4000 && validFilter(JSON.parse(filter), 1, budget)) return budget
  } catch {
    // Reject malformed portal links before sending a request.
  }
  return null
}

export function getAccountSearch(search: string, managerId?: string) {
  const params = new URLSearchParams(search)
  const query = new URLSearchParams()
  for (const key of accountFilters) {
    if (key === 'portrait') continue
    for (const value of params.getAll('clients_' + key)) query.append(key, value)
  }
  const raw = params.getAll('clients_portrait')
  const references = params.getAll('clients_portrait_ref')
  if (references.length > 0) {
    const reference = references[0]
    if (references.length === 1 && raw.length === 0) {
      const filter = readPortraitFilter(managerId, reference)
      if (filter && inspectPortraitFilter(filter)?.hasPrivateText) {
        return { query, filter, filterKey: reference, invalid: false }
      }
    }
  } else if (raw.length === 0 || (raw.length === 1 && !raw[0])) {
    return { query, filter: null, filterKey: null, invalid: false }
  } else if (raw.length === 1) {
    const filter = inspectPortraitFilter(raw[0])
    if (filter && !filter.hasPrivateText) {
      return { query, filter: raw[0], filterKey: raw[0], invalid: false }
    }
  }
  return { query, filter: null, filterKey: null, invalid: true }
}

export function updateAccountSearch(search: string, updates: Updates, managerId?: string) {
  const params = new URLSearchParams(search)
  if (updates.cursor === null) params.delete('clients_page')
  for (const key of accountFilters) {
    const value = updates[key]
    if (value === undefined) continue
    const name = 'clients_' + key
    params.delete(name)
    if (key === 'portrait') {
      params.delete('clients_portrait_ref')
      if (typeof value !== 'string' || value === '') continue
      const inspected = inspectPortraitFilter(value)
      if (inspected && !inspected.hasPrivateText) params.set(name, value)
      else
        params.set(
          'clients_portrait_ref',
          storePortraitFilter(inspected ? managerId : undefined, value),
        )
      continue
    }
    if (Array.isArray(value)) {
      for (const item of value) if (item) params.append(name, item)
    } else if (value) params.set(name, value)
  }
  return params.toString()
}

export function resetAccountSearch(search: string) {
  const params = new URLSearchParams(search)
  for (const key of accountFilters) {
    if (key !== 'limit') params.delete('clients_' + key)
  }
  params.delete('clients_portrait_ref')
  return params.toString()
}
