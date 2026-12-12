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

function parsePartner(value: unknown) {
  const p = record(value)
  const phones = list(p.phones).map(text)
  if (!phones.length || phones.length > 4) invalid()
  return {
    id: uuid(p.id),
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

export async function listPartners(search: string, cursor: string, signal: AbortSignal) {
  const page = record(await apiFetch(base + queryString({ search, cursor, limit: 25 }), { signal }))
  return { items: list(page.items).map(parsePartner), next_cursor: text(page.next_cursor) }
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
export type Wallet = Awaited<ReturnType<typeof getWallet>>

export type Command =
  | {
      action: 'save'
      data: Pick<Partner, 'name' | 'contact' | 'email' | 'inn' | 'enabled' | 'phones'> & {
        password?: string
      }
    }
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
  if (command.action === 'save' || command.action === 'trial') {
    const partner = parsePartner(data)
    if (id !== 'new' && id !== partner.id) invalid()
    return partner
  }
  if (record(data).ok !== true) invalid()
  return null
}
