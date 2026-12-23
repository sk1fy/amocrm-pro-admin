import { apiFetch, apiFetchResponse } from '../src/api/client'
import { createRequestKey } from '../src/features/operations/intents'
import { managerApi } from './session'

type InstallationId = string & { readonly __brand: 'InstallationId' }
type OperationId = string & { readonly __brand: 'OperationId' }
type AmoAccountId = string & { readonly __brand: 'AmoAccountId' }

export type InstallationContact = {
  amo_user_id: string
  name: string
  phone: string
  email?: string
  role?: string
}

export type InstallationDeal = {
  state: string
  id?: string
  url?: string
  reason?: string
  next_run_at?: string
  retry_version: number
  can_retry: boolean
}

export type Installation = {
  id: InstallationId
  account_id: string
  amo_account_id: AmoAccountId
  product_code: string
  product_name: string
  core_installation_id?: string
  first_installed_at?: string
  last_connected_at?: string
  reinstall_count?: number
  observed_at?: string
  disconnect_received_at?: string
  disconnect?: { status: string; received_at?: string; checked_at?: string; next_step?: string }
  widget_version_observed_at?: string
  widget_version?: string
  product_line?: string
  account_name?: string
  account_domain?: string
  account_classification?: string
  account_time_zone?: string
  generation: number
  kind: string
  installed_by?: string
  installer_email?: string
  installed_at: string
  removed_at: string | null
  last_lifecycle_event: string
  lifecycle: string
  authorization: string
  activation_status: string
  contact?: InstallationContact
  activation_phone_account_count?: number
  deal?: InstallationDeal
  review: {
    reviewed: boolean
    reviewed_by?: string
    reviewed_by_name?: string
    reviewed_at?: string
  }
  access: {
    active: boolean
    source: string
    valid_until: string | null
    own_until: string | null
    computed_at: string
  }
  version: number
}

type InstallationSummary = { total: number; reviewed: number; unreviewed: number }

export type ExternalInstallation = {
  source: 'widget_browser'
  id: InstallationId
  external_account_id: string
  account_id: string | null
  amo_account_id: AmoAccountId
  account_domain: string
  account_name: string | null
  timezone: string | null
  product_id: string
  product_code: 'sona_a5x'
  product_name: string
  product_line: 'FREE'
  status: 'started' | 'installed_reported'
  trust: 'unverified'
  link_state: 'unlinked' | 'matched' | 'conflict' | 'verified'
  started_at: string | null
  started_observed_at: string | null
  installed_observed_at: string | null
  first_installed_observed_at: string | null
  last_installed_at: string | null
  last_received_at: string
  mode: 'new' | 'existing' | null
  widget_version: string | null
  contact: Pick<InstallationContact, 'name' | 'phone'> | null
  review: Installation['review']
  version: number
  usage_days: number
  users_active: number | null
  tariff_name: string | null
  trial_end: number | null
}

export function parseExternalInstallation(value: unknown): ExternalInstallation {
  const row = record(value)
  const review = record(row.review)
  const contact = row.contact === null ? null : record(row.contact)
  const link = row.link_state
  if (
    row.source !== 'widget_browser' ||
    row.product_code !== 'sona_a5x' ||
    row.product_line !== 'FREE' ||
    row.trust !== 'unverified' ||
    !isInstallationId(row.id) ||
    !isUUID(row.product_id) ||
    !isUUID(row.external_account_id) ||
    !isAmoAccountId(row.amo_account_id) ||
    (link !== 'unlinked' && link !== 'matched' && link !== 'verified' && link !== 'conflict') ||
    (row.account_id !== null && (!isUUID(row.account_id) || link !== 'verified')) ||
    (row.status !== 'started' && row.status !== 'installed_reported') ||
    (row.mode !== 'new' && row.mode !== 'existing' && row.mode !== null) ||
    (row.trial_end !== null && integer(row.trial_end, 1) > 253402300799) ||
    typeof review.reviewed !== 'boolean' ||
    (review.reviewed_by !== undefined && !isUUID(review.reviewed_by)) ||
    (row.status === 'started' &&
      (review.reviewed ||
        !row.started_at ||
        row.mode !== null ||
        row.installed_observed_at !== null)) ||
    (row.status === 'installed_reported' && (!row.installed_observed_at || row.mode === null))
  )
    invalidResponse()
  const phone = contact?.phone
  if (contact && (!isActivationPhone(phone) || !/^\+7\d{10}$/.test(phone))) invalidResponse()
  return {
    source: row.source,
    id: row.id,
    external_account_id: row.external_account_id,
    account_id: row.account_id,
    amo_account_id: row.amo_account_id,
    account_domain: string(row.account_domain),
    account_name: row.account_name === null ? null : string(row.account_name),
    timezone: row.timezone === null ? null : string(row.timezone),
    product_id: row.product_id,
    product_code: row.product_code,
    product_name: string(row.product_name),
    product_line: row.product_line,
    status: row.status,
    trust: row.trust,
    link_state: link,
    started_at: nullableDate(row.started_at),
    started_observed_at: nullableDate(row.started_observed_at),
    installed_observed_at: nullableDate(row.installed_observed_at),
    first_installed_observed_at: nullableDate(row.first_installed_observed_at),
    last_installed_at: nullableDate(row.last_installed_at),
    last_received_at: date(row.last_received_at),
    mode: row.mode,
    widget_version: row.widget_version === null ? null : string(row.widget_version),
    contact: contact ? { name: string(contact.name), phone: string(phone) } : null,
    review: {
      reviewed: review.reviewed,
      reviewed_at: optionalDate(review.reviewed_at),
      reviewed_by: review.reviewed_by,
      reviewed_by_name: optionalString(review.reviewed_by_name),
    },
    version: integer(row.version, 1),
    usage_days: integer(row.usage_days, 0),
    users_active: row.users_active === null ? null : integer(row.users_active, 0),
    tariff_name: row.tariff_name === null ? null : string(row.tariff_name),
    trial_end: row.trial_end === null ? null : integer(row.trial_end, 1),
  }
}

export function directorySummary(page: Record<string, unknown>) {
  if (typeof page.external_available !== 'boolean') invalidResponse()
  return {
    available: page.external_available,
    count: integer(page.external_count, 0),
    attempts: integer(page.attempt_count, 0),
    queryHash: string(page.query_hash),
  }
}

export type InstallationPage = {
  items: (Installation | ExternalInstallation)[]
  directory?: ReturnType<typeof directorySummary>
  next_cursor: string | null
  snapshot_at: string
  summary: InstallationSummary
  queue_counts?: InstallationSummary
  source: { backend: 'platform'; status: 'available'; observed_at: string }
}

export type ReviewCommand = Readonly<{
  external?: boolean
  installationId: InstallationId
  reviewed: boolean
  key: string
  version: number
}>

export type ReviewResult =
  | { kind: 'completed' }
  | { kind: 'pending'; operationId: OperationId; retryNotBefore?: number }

const installationsPath = managerApi + '/installations'
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const nilUUID = '00000000-0000-0000-0000-000000000000'

export function isUUID(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value) && value !== nilUUID
}

function isInstallationId(value: unknown): value is InstallationId {
  return isUUID(value)
}

function isOperationId(value: unknown): value is OperationId {
  return isUUID(value)
}

export function isAmoAccountId(value: unknown): value is AmoAccountId {
  return (
    typeof value === 'string' &&
    /^[1-9][0-9]{0,18}$/.test(value) &&
    (value.length < 19 || value <= '9223372036854775807')
  )
}

function optionalString(value: unknown): string | undefined {
  return value == null ? undefined : string(value)
}

function invalidResponse(): never {
  throw new Error('invalid manager installation response')
}

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalidResponse()
  return { ...value }
}

function string(value: unknown): string {
  if (typeof value !== 'string') invalidResponse()
  return value
}

export function date(value: unknown): string {
  if (typeof value !== 'string' || !value.includes('T') || !Number.isFinite(Date.parse(value))) {
    invalidResponse()
  }
  return value
}

function nullableDate(value: unknown): string | null {
  return value === null ? null : date(value)
}

export function integer(value: unknown, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) invalidResponse()
  return value
}

export function isActivationPhone(value: unknown): value is string {
  return typeof value === 'string' && /^\+[1-9][0-9]{7,14}$/.test(value)
}

export function formatActivationPhone(phone: string): string {
  return phone.replace(/^(\+7)([0-9]{3})([0-9]{3})([0-9]{2})([0-9]{2})$/, '$1 ($2) $3-$4-$5')
}

function parseContact(value: unknown): InstallationContact | undefined {
  if (value === undefined) return undefined
  const contact = record(value)
  const phone = contact.phone
  if (!isAmoAccountId(contact.amo_user_id) || !isActivationPhone(phone)) invalidResponse()
  return {
    amo_user_id: contact.amo_user_id,
    name: string(contact.name),
    phone,
    email: optionalString(contact.email),
    role: optionalString(contact.role),
  }
}

function parseDeal(value: unknown): InstallationDeal | undefined {
  if (value === undefined) return undefined
  const deal = record(value)
  const url = optionalString(deal.url)
  const id = optionalString(deal.id)
  if (url) {
    const target = new URL(url)
    if (
      !isAmoAccountId(id) ||
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      target.port ||
      target.search ||
      target.hash ||
      !/\.(amocrm\.(ru|com)|kommo\.com)$/.test(target.hostname) ||
      target.pathname !== '/leads/detail/' + id
    )
      invalidResponse()
  }
  if (typeof deal.can_retry !== 'boolean') invalidResponse()
  return {
    state: string(deal.state),
    id,
    url,
    reason: optionalString(deal.reason),
    next_run_at: deal.next_run_at === undefined ? undefined : date(deal.next_run_at),
    retry_version: integer(deal.retry_version, 1),
    can_retry: deal.can_retry,
  }
}

export function retryInstallationDeal(installation: InstallationId, version: number) {
  return apiFetch<void>(installationsPath + '/' + installation + '/crm-deal/retry', {
    method: 'POST',
    headers: { 'If-Match': '"' + version + '"', 'Idempotency-Key': createRequestKey() },
    body: JSON.stringify({ reason: 'Повтор из очереди установок' }),
  })
}

function optionalDate(value: unknown) {
  return value == null ? undefined : date(value)
}

function parseDisconnect(item: Record<string, unknown>): Installation['disconnect'] {
  const absent = item.lifecycle === 'removed'
  const closed = absent && item.removed_at != null
  const info = item.disconnect === undefined ? undefined : record(item.disconnect)
  // Inventory-only absence is not proof of deletion, including on older snapshots.
  if ((absent && !closed) || (info?.status === 'confirmed' && !closed)) {
    return {
      status: 'unknown',
      received_at: optionalDate(info?.received_at),
      checked_at: optionalDate(info?.checked_at),
    }
  }
  if (!info) return undefined
  return {
    status: string(info.status),
    received_at: optionalDate(info.received_at),
    checked_at: optionalDate(info.checked_at),
    next_step: optionalString(info.next_step),
  }
}

export function parseInstallation(value: unknown): Installation {
  const item = record(value)
  const review = record(item.review)
  const access = record(item.access)
  if (
    !isInstallationId(item.id) ||
    !isUUID(item.account_id) ||
    !isAmoAccountId(item.amo_account_id) ||
    typeof review.reviewed !== 'boolean' ||
    typeof access.active !== 'boolean' ||
    (review.reviewed_by !== undefined && !isUUID(review.reviewed_by))
  ) {
    invalidResponse()
  }
  return {
    id: item.id,
    account_id: item.account_id,
    amo_account_id: item.amo_account_id,
    product_code: string(item.product_code),
    product_name: string(item.product_name),
    core_installation_id:
      item.core_installation_id === undefined
        ? undefined
        : isUUID(item.core_installation_id)
          ? item.core_installation_id
          : invalidResponse(),
    first_installed_at: optionalDate(item.first_installed_at),
    last_connected_at: optionalDate(item.last_connected_at),
    reinstall_count: item.reinstall_count == null ? undefined : integer(item.reinstall_count, 0),
    observed_at: optionalDate(item.observed_at),
    disconnect_received_at: optionalDate(item.disconnect_received_at),
    disconnect: parseDisconnect(item),
    widget_version_observed_at: optionalDate(item.widget_version_observed_at),
    widget_version: optionalString(item.widget_version),
    product_line: optionalString(item.product_line),
    account_name: optionalString(item.account_name),
    account_domain: optionalString(item.account_domain),
    account_classification: optionalString(item.account_classification),
    account_time_zone: optionalString(item.account_time_zone),
    generation: integer(item.generation, item.kind === 'observed' ? 0 : 1),
    kind: string(item.kind),
    installed_by: optionalString(item.installed_by),
    installer_email: optionalString(item.installer_email),
    installed_at: date(item.installed_at),
    removed_at: nullableDate(item.removed_at),
    last_lifecycle_event: string(item.last_lifecycle_event),
    lifecycle: string(item.lifecycle),
    authorization: string(item.authorization),
    activation_status: string(item.activation_status),
    contact: parseContact(item.contact),
    activation_phone_account_count:
      item.activation_phone_account_count === undefined
        ? undefined
        : integer(item.activation_phone_account_count, 1),
    deal: parseDeal(item.deal),
    review: {
      reviewed: review.reviewed,
      reviewed_by: review.reviewed_by,
      reviewed_by_name: optionalString(review.reviewed_by_name),
      reviewed_at: review.reviewed_at === undefined ? undefined : date(review.reviewed_at),
    },
    access: {
      active: access.active,
      source: string(access.source),
      valid_until: nullableDate(access.valid_until),
      own_until: nullableDate(access.own_until),
      computed_at: date(access.computed_at),
    },
    version: integer(item.version, 1),
  }
}

function parseSummary(value: unknown): InstallationSummary {
  const summary = record(value)
  return {
    total: integer(summary.total, 0),
    reviewed: integer(summary.reviewed, 0),
    unreviewed: integer(summary.unreviewed, 0),
  }
}

export async function listInstallations(
  search: string,
  signal: AbortSignal,
  directory = false,
): Promise<InstallationPage> {
  const path = directory ? managerApi + '/widget-directory/installations' : installationsPath
  const page = record(
    await apiFetch<unknown>(search ? path + '?' + search : path, {
      signal,
    }),
  )
  if (!Array.isArray(page.items) || !Array.isArray(page.sources) || page.sources.length !== 1) {
    invalidResponse()
  }
  const source = record(page.sources[0])
  if (source.backend !== 'platform' || source.status !== 'available') invalidResponse()

  return {
    items: page.items.map((item) => {
      if (!directory) return parseInstallation(item)
      const row = record(item)
      return row.source === 'core' ? parseInstallation(row.core) : parseExternalInstallation(row)
    }),
    directory: directory ? directorySummary(page) : undefined,
    next_cursor: page.next_cursor === null ? null : string(page.next_cursor),
    snapshot_at: date(page.snapshot_at),
    summary: parseSummary(page.summary),
    queue_counts: page.queue_counts === undefined ? undefined : parseSummary(page.queue_counts),
    source: {
      backend: source.backend,
      status: source.status,
      observed_at: date(source.observed_at),
    },
  }
}

export async function submitReview(
  command: ReviewCommand,
  signal: AbortSignal,
): Promise<ReviewResult> {
  const path = command.external ? managerApi + '/external-installations' : installationsPath
  const { data, status, retryNotBefore, etag } = await apiFetchResponse<unknown>(
    path + '/' + command.installationId + '/review',
    {
      signal,
      method: 'PUT',
      headers: { 'Idempotency-Key': command.key, 'If-Match': '"' + command.version + '"' },
      body: JSON.stringify({ reviewed: command.reviewed }),
    },
  )
  const result = record(data)
  if (status === 202 && result.state === 'unknown_outcome' && isOperationId(result.id)) {
    return { kind: 'pending', operationId: result.id, retryNotBefore }
  }
  if (status !== 200) invalidResponse()
  const installation = command.external
    ? parseExternalInstallation(result)
    : parseInstallation(result)
  if (command.external && etag !== '"' + installation.version + '"') invalidResponse()
  if (
    installation.id !== command.installationId ||
    installation.review.reviewed !== command.reviewed
  ) {
    invalidResponse()
  }
  return { kind: 'completed' }
}

export async function getReviewReceipt(
  id: OperationId,
  signal: AbortSignal,
): Promise<'completed' | 'rejected' | 'unknown_outcome'> {
  const result = record(await apiFetch<unknown>(managerApi + '/operations/' + id, { signal }))
  if (result.id !== id) invalidResponse()
  switch (result.state) {
    case 'completed':
    case 'rejected':
    case 'unknown_outcome':
      return result.state
    default:
      return invalidResponse()
  }
}
