export type Partner = {
  notifications?: Record<string, boolean>
  tracks_activity?: boolean
  cabinet_type?: 'simple' | 'test' | 'trial_pro' | 'pro'
  id: string
  name: string
  phones: string[]
  pro: boolean
  pro_until?: string | null
  trial_available: boolean
  accounting_email: string | null
  legal_name?: string
  inn: string
}
export type Product = {
  id: string
  name: string
  tier: 'FREE' | 'TOP' | 'PRO'
  category?: string | null
  description?: string | null
  price_rub?: number | null
  trial_days?: number | null
  install_url?: string | null
  instruction_url?: string | null
}
export type Installation = {
  over_limit?: boolean
  access_source?: string
  episode_id: string
  product_id: string
  account_id: string
  installed_at: string
  paid_until?: string | null
  status?: string | null
  price_rub?: number | null
  renewal: boolean
  trial_available: boolean
  approval_required: boolean
}
export type Account = {
  over_limit?: boolean
  roster_state?: string
  roster_observed_at?: string
  history_complete?: boolean
  own_history?: { product_id: string; name: string; installed_at: string; removed_at: string }[]
  license_history?:
    | {
        id: string
        observed_at: string
        previous_until: string
        license_until: string
        duration_months?: number
        renewal_channel: string
      }[]
    | null
  data_at?: string
  market_at?: string
  inventory_stale?: boolean
  has_widget_source?: boolean
  archived_inventory?: boolean
  renewal_months?: number
  renewal_channel?: string
  inventory?: {
    owner?: string
    name: string
    active: boolean
    status_unknown?: boolean
    first_seen_at?: string
    removal_observed_at?: string
  }[]
  id: string
  domain: string
  name?: string | null
  tariff?: string | null
  amo_until?: string | null
  users?: number | null
  admins?: { name: string; phone?: string | null; email?: string | null }[] | null
  widgets?: string[] | null
  subscription_until?: string
  subscription_seats?: number
  suspension_at?: string
  subscription_available?: boolean
  subscription_reason?: string | null
}
export type Scope = {
  last_payment_at?: string
  payment_active?: boolean
  observed_at: string
  products: Product[]
  installations: Installation[]
  accounts: Account[]
}
type Promo = {
  code: string
  enabled: boolean
  created_at: string
  accounts: number
  clients: number
}
type Client = {
  over_limit?: boolean
  source?: 'promo' | 'phone' | 'both'
  tier?: string
  created_at: string
  name: string
  phone: string
  account_id: string
  domain: string
  widget: string
  code: string
}
type Operation = {
  created_at: string
  title: string
  detail: string
  actor: string
  amount: number
}
type Order = {
  places?: number
  places_until?: string
  id: string
  created_at: string
  paid_at?: string | null
  issued_at?: string | null
  rejected_at?: string | null
  expires_at: string | null
  title: string
  amount: number
  bonus: number
  method: 'invoice' | 'card'
  status: 'pending' | 'paid' | 'cancelled' | 'expired' | 'processing' | 'rejected'
  episode_id?: string | null
  url?: string | null
  document_url?: string | null
}
export type Wallet = {
  place_offers?: { places: number; price_rub: number; places_until: string }[]
  promos_unavailable?: boolean
  balance: number
  promos: Promo[]
  clients: Client[]
  operations: Operation[]
  orders: Order[]
  requests: {
    episode_id: string
    created_at: string
    status: 'pending' | 'approved' | 'rejected'
  }[]
}
type Commands = {
  login: { phone: string; password: string; remember_device: boolean }
  logout: object
  subscription: { episode_id: string }
  trial: { episode_id: string }
  'pro-trial': object
  notifications: { topic: string; enabled: boolean }
  accounting: { email: string }
  promo: { code: string; enabled?: boolean }
  request: { episode_id: string }
  order: {
    places?: number
    places_until?: string
    price_rub: number
    episode_id?: string
    method: Order['method']
    bonus: number
  }
  cancel: { id: string }
}
export type Action = { [K in keyof Commands]: { path: K; body: Commands[K] } }[keyof Commands]
export type Run = (action: Action, message?: string) => void
export type Checkout = {
  places?: number
  places_until?: string
  title: string
  price: number
  episode?: string
}
class Declined extends Error {}
export class SessionExpired extends Error {}
const base = '/api/v1/partners/'
async function request(path: string, init?: RequestInit) {
  const response = await fetch(base + path, {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
  })
  if (response.status === 401) throw new SessionExpired('Проверьте телефон и пароль.')
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const Failure =
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
        ? Declined
        : Error
    throw new Failure(
      typeof data?.error?.message === 'string'
        ? data.error.message
        : 'Сервис недоступен. Обновите страницу и повторите попытку.',
    )
  }
  return response
}
export async function recordPartnerActivity(signal: AbortSignal): Promise<void> {
  await request('activity', {
    method: 'POST',
    signal,
    headers: {
      'X-Requested-With': 'admin-ui',
      'Idempotency-Key': crypto.randomUUID(),
    },
  })
}

export async function read<T extends 'me' | 'scope' | 'wallet'>(
  path: T,
  signal: AbortSignal,
): Promise<{ me: Partner; scope: Scope; wallet: Wallet }[T]> {
  const result = await (await request(path, { signal })).json()
  const lists =
    path === 'scope'
      ? ['products', 'accounts', 'installations']
      : path === 'wallet'
        ? ['promos', 'clients', 'orders', 'operations', 'requests']
        : ['phones']
  for (const key of lists) {
    if (result[key] === null) result[key] = []
    if (!Array.isArray(result[key])) throw new Error('Некорректный ответ сервера.')
  }
  return result
}

type PendingOrder = { key: string; body: Commands['order'] }
const orderSlot = (owner: string) => 'partners.order.' + owner

// Only checkout data is retained. Login credentials never enter browser storage.
export function pendingOrder(owner: string): PendingOrder | undefined {
  try {
    const raw = sessionStorage.getItem(orderSlot(owner))
    if (!raw) return
    const parsed = JSON.parse(raw)
    if (
      typeof parsed?.key === 'string' &&
      typeof parsed.body?.price_rub === 'number' &&
      typeof parsed.body?.bonus === 'number' &&
      ['card', 'invoice'].includes(parsed.body.method) &&
      (parsed.body.episode_id === undefined || typeof parsed.body.episode_id === 'string')
    )
      return parsed
  } catch {
    return
  }
}

export async function submit({ path, body }: Action, owner?: string) {
  const slot = path === 'order' && owner ? orderSlot(owner) : undefined
  const previous = slot && owner ? pendingOrder(owner) : undefined
  if (previous && JSON.stringify(previous.body) !== JSON.stringify(body)) {
    throw new Error('Сначала завершите предыдущий заказ.')
  }
  const key = previous?.key ?? crypto.randomUUID()
  if (slot) {
    try {
      sessionStorage.setItem(slot, JSON.stringify({ key, body }))
    } catch {
      throw new Error('Для безопасного оформления заказа нужен доступ к хранилищу вкладки.')
    }
  }
  try {
    const response = await request(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'admin-ui',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    })
    if (slot && (await response.json()).ok !== true)
      throw new Error('Не получено подтверждение заказа.')
    if (slot) sessionStorage.removeItem(slot)
  } catch (error) {
    if (slot && error instanceof Declined) sessionStorage.removeItem(slot)
    if (slot && !(error instanceof Declined || error instanceof SessionExpired))
      throw new Error('Подтверждение заказа не получено.')
    throw error
  }
}

export type TelegramState = {
  delivery_enabled?: boolean
  destination?: 'private' | 'group' | 'paused'
  destination_id?: string
  group_name?: string
  group_link?: string
  proposal_id?: string
  proposed_group?: string
  replacing?: boolean
  can_reconnect?: boolean
  state: 'disabled' | 'disconnected' | 'pending' | 'confirm' | 'expired' | 'connected' | 'reconnect'
  id?: string
  observed_at: string
  expires_at?: string
  name?: string
  username?: string
  link?: string
}
export type TelegramAction =
  | 'private'
  | 'group'
  | 'dismiss'
  | 'issue'
  | 'confirm'
  | 'disconnect'
  | 'cancel'
export async function telegram(
  signal?: AbortSignal,
  action?: TelegramAction,
  id?: string,
): Promise<TelegramState> {
  const response = await request(
    'telegram',
    action
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'admin-ui',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ action, id }),
        }
      : { signal },
  )
  const value: TelegramState = await response.json()
  if (
    value.group_link &&
    !/^https:\/\/t\.me\/[a-zA-Z0-9_]{5,32}\?start=group$/.test(value.group_link)
  )
    throw new Error('Некорректная ссылка Telegram.')
  if (
    ![
      'disabled',
      'disconnected',
      'pending',
      'confirm',
      'expired',
      'connected',
      'reconnect',
    ].includes(value.state) ||
    !Number.isFinite(Date.parse(value.observed_at)) ||
    (!['disabled', 'disconnected'].includes(value.state) && !value.id) ||
    (value.state === 'pending' &&
      (!value.link ||
        !/^https:\/\/t\.me\/[a-zA-Z0-9_]{5,32}\?start=[a-zA-Z0-9_-]{43}$/.test(value.link))) ||
    (['pending', 'confirm'].includes(value.state) &&
      !Number.isFinite(Date.parse(value.expires_at ?? ''))) ||
    (['connected', 'confirm'].includes(value.state) && !value.name)
  )
    throw new Error('Не удалось проверить подключение Telegram.')
  return value
}
