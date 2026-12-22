import { apiFetch } from '../src/api/client'
import { managerApi } from './session'
import {
  date,
  integer,
  isAmoAccountId,
  isUUID,
  parseExternalInstallation,
  record,
} from './installationsApi'

function invalid(): never {
  throw new Error('invalid external widget response')
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : invalid()
}
function list<T>(value: unknown, parse: (row: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(parse) : invalid()
}
function when(value: unknown) {
  return value === null ? null : date(value)
}
function count(value: unknown) {
  return value === null ? null : integer(value, 0)
}
function flag(value: unknown) {
  return typeof value === 'boolean' ? value : invalid()
}
function timestamp(value: unknown) {
  if (value === undefined) return
  const seconds = integer(value, 1)
  if (seconds > 253402300799) invalid()
  return new Date(seconds * 1000).toISOString()
}
function component(value: unknown) {
  const item = record(value)
  const state = item.state
  if (
    state !== 'fresh' &&
    state !== 'unknown' &&
    state !== 'unavailable' &&
    state !== 'partial' &&
    state !== 'stale'
  )
    invalid()
  return {
    state,
    observed: when(item.observed_at),
    received: when(item.received_at),
    complete: item.complete === null ? null : flag(item.complete),
    error: item.error_code === null ? null : text(item.error_code),
    partial: when(item.partial_at),
  }
}
export type Collection = ReturnType<typeof component>

function history(value: unknown) {
  const item = record(value)
  return {
    kind: text(item.kind),
    observed: when(item.observed_at),
    received: date(item.received_at),
    component: item.component === null ? null : text(item.component),
    actor: item.actor_name == null ? undefined : text(item.actor_name),
  }
}

export async function getExternalDetails(
  id: string,
  target: 'account' | 'installation',
  signal: AbortSignal,
) {
  if (!isUUID(id)) invalid()
  const path = target === 'account' ? '/external-accounts/' : '/external-installations/'
  const data = record(await apiFetch<unknown>(managerApi + path + id, { signal }))
  const row = parseExternalInstallation(data.installation)
  if (
    target === 'account'
      ? row.external_account_id !== id || row.status !== 'installed_reported'
      : row.id !== id
  )
    invalid()
  const components = record(data.components)
  const license = record(data.license)
  const active = count(data.users_active),
    total = count(data.users_total)
  if (
    (active === null) !== (total === null) ||
    (active !== null && total !== null && active > total)
  )
    invalid()
  return {
    row,
    components: {
      account: component(components.account),
      users: component(components.users),
      widgets: component(components.widgets),
      license: component(components.license),
    },
    license: {
      tariffId: license.tariff_id === undefined ? undefined : integer(license.tariff_id, 1),
      name: license.tariffName === undefined ? undefined : text(license.tariffName),
      payType: license.pay_type === undefined ? undefined : text(license.pay_type),
      trialEnd: license.pay_type === 'trial' ? timestamp(license.trial_end) : undefined,
      paidTill: timestamp(license.paid_till),
    },
    active,
    total,
    widgets: count(data.widgets_active),
    attempts: list(data.attempts, (value) => {
      const attempt = record(value)
      return {
        start: when(attempt.started_at),
        installed: when(attempt.installed_at),
        existing: attempt.mode === 'existing',
      }
    }),
    history: list(data.history, history),
  }
}
export type ExternalDetails = Awaited<ReturnType<typeof getExternalDetails>>

export async function linkedWidgets(account: string, signal: AbortSignal) {
  if (!isUUID(account)) invalid()
  const data = record(
    await apiFetch<unknown>(managerApi + '/accounts/' + account + '/external-installations', {
      signal,
    }),
  )
  return list(data.items, (value) => {
    const item = parseExternalInstallation(value)
    if (
      item.account_id !== account ||
      item.link_state !== 'verified' ||
      item.status !== 'installed_reported'
    )
      invalid()
    return item
  })
}

function user(value: unknown) {
  const item = record(value)
  if (!isAmoAccountId(item.id)) invalid()
  return {
    id: item.id,
    name: text(item.name),
    active: item.is_active === undefined ? undefined : flag(item.is_active),
    admin: item.is_admin === undefined ? undefined : flag(item.is_admin),
  }
}
function widget(value: unknown) {
  const item = record(value)
  if (item.is_active_in_account !== true || item.code === 'sona_a5x') invalid()
  return {
    code: text(item.code),
    version: item.version === undefined ? undefined : text(item.version),
  }
}

export type ExternalResource = 'users' | 'widgets' | 'history'
export async function externalPage(
  id: string,
  resource: ExternalResource,
  params: URLSearchParams,
  signal: AbortSignal,
) {
  if (!isUUID(id)) invalid()
  const response = record(
    await apiFetch<unknown>(
      managerApi + '/external-accounts/' + id + '/' + resource + '?' + params.toString(),
      { signal },
    ),
  )
  const total = integer(response.total, 0)
  if (resource === 'users') return { resource, total, items: list(response.items, user) }
  if (resource === 'widgets') return { resource, total, items: list(response.items, widget) }
  return { resource, total, items: list(response.items, history) }
}

export async function externalMetrics(id: string, search: string, signal: AbortSignal) {
  if (!isUUID(id)) invalid()
  const row = record(
    await apiFetch<unknown>(
      managerApi + '/products/' + id + '/external-metrics' + (search ? '?' + search : ''),
      { signal },
    ),
  )
  return {
    started: integer(row.started, 0),
    newInstallations: integer(row.new_installations, 0),
    activated: integer(row.activated_reported, 0),
    contacts: integer(row.with_contact, 0),
    reviewed: integer(row.reviewed, 0),
    observed: integer(row.observed_30d, 0),
    usage: integer(row.active_usage, 0),
    threshold: integer(row.usage_days_required, 1),
    window: integer(row.usage_window_days, 1),
    months: list(row.months, (value) => {
      const item = record(value)
      if (typeof item.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(item.month)) invalid()
      return {
        month: item.month,
        count: integer(item.new_installations, 0),
        existing: integer(item.existing, 0),
      }
    }),
  }
}
export type ExternalMetrics = Awaited<ReturnType<typeof externalMetrics>>
