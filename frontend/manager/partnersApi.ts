import { apiFetch, queryString } from '../src/api/client'
import { date, integer, isUUID, record } from './installationsApi'
import { managerApi } from './session'

const base = managerApi + '/partners'

function invalid(): never {
  throw new Error('invalid partner response')
}
function text(value: unknown) {
  return typeof value === 'string' ? value : invalid()
}
function flag(value: unknown) {
  return typeof value === 'boolean' ? value : invalid()
}
function uuid(value: unknown) {
  return isUUID(value) ? value : invalid()
}
function optionalDate(value: unknown) {
  return value === null ? null : date(value)
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid()
}

function widget(value: unknown) {
  const w = record(value)
  return {
    episode_id: uuid(w.episode_id),
    account_id: text(w.account_id),
    account: text(w.account),
    domain: text(w.domain),
    widget: text(w.widget),
    tier: text(w.tier),
    status: text(w.status),
    installed_at: date(w.installed_at),
    paid_until: optionalDate(w.paid_until),
    reminded_at: optionalDate(w.reminded_at ?? null),
    reminded_by: text(w.reminded_by ?? ''),
  }
}
export type PartnerWidget = ReturnType<typeof widget>
function legal(value: unknown) {
  if (value == null) return null
  const l = record(value)
  return {
    name: text(l.name),
    kpp: text(l.kpp ?? ''),
    ogrn: text(l.ogrn ?? ''),
    address: text(l.address ?? ''),
    status: text(l.status),
    updated_at: date(l.updated_at),
  }
}
function portalOrigin(value: unknown) {
  if (!value) return ''
  const url = new URL(text(value))
  if (
    url.protocol !== 'https:' &&
    !(window.location.protocol === 'http:' && url.protocol === 'http:')
  )
    return ''
  return url.origin
}
export const cabinetLabels = {
  simple: 'Простой',
  test: 'Тестовый',
  trial_pro: 'Тестовый PRO',
  pro: 'PRO',
}
export type CabinetType = keyof typeof cabinetLabels
function parsePartner(value: unknown) {
  const p = record(value)
  const phones = list(p.phones).map(text)
  if (!phones.length || phones.length > 4) invalid()
  const cabinet_type = status(
    p.cabinet_type ??
      (p.pro ? (p.trial_until && !p.paid_pro_until ? 'trial_pro' : 'pro') : 'simple'),
    cabinetLabels,
  )
  return {
    cabinet_type,
    id: uuid(p.id),
    credential_at: optionalDate(p.credential_at ?? null),
    credential_by: text(p.credential_by ?? ''),
    version: p.version == null ? undefined : integer(p.version, 1),
    legal: legal(p.legal),
    portal_origin: portalOrigin(p.portal_origin),
    legal_lookup: flag(p.legal_lookup ?? false),
    installations: p.installations == null ? null : list(p.installations).map(widget),
    name: text(p.name),
    contact: text(p.contact),
    email: text(p.email),
    inn: text(p.inn),
    accounting_email: text(p.accounting_email),
    phones,
    enabled: flag(p.enabled),
    pro: flag(p.pro),
    trial_until: optionalDate(p.trial_until),
    paid_pro_until: optionalDate(p.paid_pro_until),
    last_login_at: optionalDate(p.last_login_at),
  }
}
export type Partner = ReturnType<typeof parsePartner>

function review(value: unknown) {
  const r = record(value)
  return {
    episode_id: uuid(r.episode_id),
    title: text(r.title),
    created_at: date(r.created_at),
    status: status(r.status, reviewLabels),
    reviewed_by: text(r.reviewed_by ?? ''),
    reviewed_at: optionalDate(r.reviewed_at ?? null),
  }
}
function parseOverview(value: unknown) {
  const v = record(value)
  return {
    partner: parsePartner(v.partner),
    revenue: integer(v.revenue, 0),
    payments: integer(v.payments, 0),
    last_payment: optionalDate(v.last_payment),
    last_amount: v.last_amount == null ? null : integer(v.last_amount, 0),
    top_until: optionalDate(v.top_until),
    last_widget_payment: optionalDate(v.last_widget_payment),
    observed_at: optionalDate(v.observed_at),
    installations: v.installations === null ? null : list(v.installations).map(widget),
    requests: list(v.requests).map(review),
  }
}
export type Overview = ReturnType<typeof parseOverview>
export async function partnerOverview(signal: AbortSignal) {
  const items: Overview[] = []
  let cursor = ''
  do {
    const page = record(
      await apiFetch(base + '/overview' + queryString({ cursor, limit: 100 }), { signal }),
    )
    items.push(...list(page.items).map(parseOverview))
    const next = text(page.next_cursor)
    if (next && (!isUUID(next) || next <= cursor)) invalid()
    cursor = next
  } while (cursor)
  return items
}
export async function pendingPartners(signal: AbortSignal) {
  return integer(record(await apiFetch(base + '/pending', { signal })).pending, 0)
}
export async function getPartner(id: string, signal: AbortSignal) {
  const p = parsePartner(await apiFetch(base + '/' + uuid(id), { signal }))
  if (p.id !== id) invalid()
  return p
}

export const orderLabels = {
  pending: 'Ждёт оплаты',
  processing: 'Проводится',
  paid: 'Оплачен',
  cancelled: 'Отменён',
  expired: 'Срок истёк',
  rejected: 'Продление отклонено',
}
export const reviewLabels = { pending: 'Ждёт решения', approved: 'Разрешено', rejected: 'Отказано' }
function status<T extends object>(value: unknown, labels: T): keyof T {
  if (typeof value !== 'string' || !Object.hasOwn(labels, value)) invalid()
  return value as keyof T
}
export async function getWallet(id: string, signal: AbortSignal) {
  const w = record(await apiFetch(base + '/' + uuid(id) + '/wallet', { signal }))
  return {
    balance: integer(w.balance, 0),
    promos_unavailable: flag(w.promos_unavailable ?? false),
    promos: list(w.promos ?? []).map((item) => {
      const p = record(item)
      return {
        code: text(p.code),
        enabled: flag(p.enabled),
        accounts: integer(p.accounts, 0),
        clients: integer(p.clients, 0),
      }
    }),
    operations: list(w.operations ?? []).map((item) => {
      const o = record(item)
      return {
        created_at: date(o.created_at),
        title: text(o.title),
        actor: text(o.actor),
        detail: text(o.detail),
        amount: integer(o.amount, Number.MIN_SAFE_INTEGER),
      }
    }),
    requests: list(w.requests).map((item) => {
      const r = record(item)
      return {
        episode_id: uuid(r.episode_id),
        title: text(r.title),
        created_at: date(r.created_at),
        status: status(r.status, reviewLabels),
      }
    }),
    orders: list(w.orders).map((item) => {
      const o = record(item)
      if (o.method !== 'invoice' && o.method !== 'card') invalid()
      return {
        id: uuid(o.id),
        title: text(o.title),
        amount: integer(o.amount, 0),
        bonus: integer(o.bonus, 0),
        method: o.method,
        status: status(o.status, orderLabels),
        created_at: date(o.created_at),
        expires_at: optionalDate(o.expires_at ?? null),
        url: o.url == null ? '' : text(o.url),
        document_url: o.document_url == null ? '' : text(o.document_url),
      }
    }),
  }
}
type FullWallet = Awaited<ReturnType<typeof getWallet>>
type Extra = 'operations' | 'promos' | 'promos_unavailable'
export type Wallet = Omit<FullWallet, Extra> & Partial<Pick<FullWallet, Extra>>

export type Command =
  | {
      action: 'save'
      data: Pick<Partner, 'name' | 'contact' | 'email' | 'inn' | 'enabled' | 'phones'> & {
        password?: string
        version?: number
      }
    }
  | { action: 'save'; data: { demo: true; name: string; enabled: true; password: string } }
  | { action: 'archive' | 'legal'; data: Record<string, never> }
  | { action: 'reminder'; data: { episode_id: string; paid_until: string } }
  | { action: 'trial'; data: { days: number } }
  | { action: 'bonus'; data: { amount: number; detail: string } }
  | { action: 'review'; data: { episode_id: string; approved: boolean } }
  | {
      action: 'payment'
      data: { id: string; action: 'confirm' | 'cancel' | 'link' | 'document'; url?: string }
    }

export async function submitPartner(id: string, command: Command, key: string) {
  const endpoint =
    base +
    (id === 'new' ? '' : '/' + uuid(id)) +
    (command.action === 'save' ? '' : '/' + command.action)
  const data = await apiFetch(endpoint, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(command.data),
  })
  if (command.action === 'save' || command.action === 'trial' || command.action === 'legal') {
    const partner = parsePartner(data)
    if (id !== 'new' && id !== partner.id) invalid()
    return partner
  }
  if (record(data).ok !== true) invalid()
  return null
}
