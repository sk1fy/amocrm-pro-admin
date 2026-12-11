import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resetApiSession } from '../src/api/client'
import {
  accountSearch,
  getAccountLocation,
  getAccountSearch,
  listSearch,
  portraitTextField,
  ratingField,
  updateAccountSearch,
} from './accountsLocation'
import { defaultSubscriptionEnd } from './AccountSubscription'
import { ManagerApp } from './ManagerApp'
import { setPortraitFilterOwner } from './portraitFilterStorage'

const account = '661cf98b-8df1-42cc-beb4-443745c9a1c5'
const path = '/api/v1/managers/accounts/' + account
const manager = {
  id: 'employee',
  email: 'operator@example.invalid',
  name: 'Оператор',
  grants: ['clients.read', 'clients.write'],
}
const unknown = { state: 'unknown', source: 'amoCRM' }

function managerCard(
  update: (init?: RequestInit) => Response,
  current: () => { version: number; note: string | null },
  renew = false,
  refresh = false,
  widget?: Record<string, unknown>,
  market?:
    | { status: 'fresh' | 'unknown' | 'stale'; current: number; uncertain: number }
    | 401
    | 503,
  roster = [
    { id: '10001', name: 'Ирина', is_active: true, is_admin: true },
    { id: '10002', name: 'Алексей', is_active: false, is_admin: false },
  ],
) {
  window.history.replaceState(null, '', '/managers?' + accountSearch('section=clients', account))
  const dispatch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/v1/managers/me')
      return Response.json(
        renew ? { ...manager, grants: [...manager.grants, 'clients.renew'] } : manager,
      )
    if (
      url === path + '/renewals' ||
      url === path + '/subscription' ||
      url === path + '/profile' ||
      (refresh && url === path + '/refresh')
    )
      return update(init)
    if (url === path + '/crm-users')
      return Response.json({
        state: 'fresh',
        source: 'amoCRM',
        observed_at: '2026-11-18T19:30:00Z',
        value: roster,
      })
    if (url.startsWith(path + '/amo-market-widgets')) {
      if (typeof market === 'number') {
        return Response.json({ error: { code: 'fixture_error' } }, { status: market })
      }
      return Response.json({
        revision: 1,
        as_of: '2026-11-18T19:30:00Z',
        account_count: 22,
        account_covered: market !== undefined,
        next_cursor: null,
        items: [],
        sources: [{ backend: 'platform', status: 'fresh', observed_at: '2026-11-18T19:30:00Z' }],
        ...(market ? { summary: { ...market, removed: 2 } } : {}),
      })
    }
    if (url.startsWith(path + '/widgets?') || url === path + '/history')
      return Response.json({
        items: widget && url.includes('/widgets?') ? [widget] : [],
        next_cursor: null,
        snapshot_at: '2026-11-18T19:30:00Z',
        query_hash: 'fixture',
      })
    if (url !== path) throw new Error('unexpected request ' + url)
    const detail = current()
    const { version } = detail
    return Response.json(
      {
        account_id: account,
        amo_account_id: '9007199254740993',
        current_domain: null,
        domain_aliases: null,
        display_name: 'Клиент',
        classification: null,
        active_products_count: 0,
        license: { state: 'unsupported', source: 'amoCRM' },
        active_users: unknown,
        ...detail,
        region: null,
        time_zone: null,
        amostart: unknown,
        capabilities: [
          { action: 'account.profile', allowed: true },
          { action: 'account.refresh', allowed: refresh },
          { action: 'account.subscription', allowed: renew },
          { action: 'account.renewal', allowed: renew },
        ],
      },
      { headers: { ETag: '"' + version + '"' } },
    )
  })
  vi.stubGlobal('fetch', dispatch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ManagerApp />
    </QueryClientProvider>,
  )
  return dispatch
}

async function editNote(value: string) {
  const add = await screen.findByRole('region', { name: 'Примечание' })
  const edit = within(add).queryByRole('button', { name: /^(Добавить|Изменить)$/ })
  if (edit) fireEvent.click(edit)
  fireEvent.change(await screen.findByRole('textbox', { name: 'Заметка' }), {
    target: { value },
  })
}

afterEach(() => {
  resetApiSession()
  vi.unstubAllGlobals()
})

it('keeps list and card navigation state separate and forwards the same portrait tree with an opaque cursor', () => {
  const filter = JSON.stringify({ condition: { field_id: ratingField, op: 'gte', value: 3 } })
  const query = updateAccountSearch('q=installation&tab=7', {
    q: 'pilot',
    classification: ['Свободный клиент', 'Запрет работы'],
    cursor: 'opaque+/=',
    portrait: filter,
  })
  const request = getAccountSearch(query)
  expect(request.query.get('q')).toBe('pilot')
  expect(request.query.getAll('classification')).toEqual(['Свободный клиент', 'Запрет работы'])
  expect(request.filter).toBe(filter)
  expect(request.query.get('cursor')).toBe('opaque+/=')
  expect(request.query.has('tab')).toBe(false)
  expect(listSearch(accountSearch(query, account, 'portrait'))).toBe(query)
  const auditLocation = 'section=clients&clients_q=pilot&account=' + account + '&tab=audit'
  expect(getAccountLocation(auditLocation)).toMatchObject({ id: account, tab: 'audit' })
  expect(listSearch(auditLocation)).toBe('section=clients&clients_q=pilot')
})

it('resolves text search only for its storage owner and clears it on identity change', () => {
  const filter = JSON.stringify({
    condition: { field_id: portraitTextField, op: 'contains', value: 'Служебная заметка' },
  })
  const search = updateAccountSearch('section=clients', { portrait: filter }, 'original')
  try {
    expect(new URLSearchParams(search).has('clients_portrait')).toBe(false)
    expect(getAccountSearch(search, 'original').filter).toBe(filter)
    expect(getAccountSearch(search, 'replacement').invalid).toBe(true)
    expect(
      getAccountSearch(new URLSearchParams({ clients_portrait: filter }).toString(), 'original')
        .invalid,
    ).toBe(true)
    setPortraitFilterOwner('replacement')
    expect(getAccountSearch(search, 'original').invalid).toBe(true)
    setPortraitFilterOwner('original')
    expect(getAccountSearch(search, 'original').invalid).toBe(true)
  } finally {
    setPortraitFilterOwner(null)
  }
})

it('applies the group and classification from a card row, then clears only the classification from the card heading', async () => {
  const snapshot = '2026-11-18T19:30:00Z'
  const calls: URLSearchParams[] = []
  window.history.replaceState(null, '', '/managers?section=clients&clients_q=fixture')
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin)
    if (url.pathname === '/api/v1/managers/me') return Response.json(manager)
    if (url.pathname !== '/api/v1/managers/accounts') throw new Error('unexpected request')
    calls.push(url.searchParams)
    return Response.json({
      items: [],
      next_cursor: null,
      snapshot_at: snapshot,
      query_hash: 'fixture',
      summary: {
        total: 0,
        overview: {
          all: { total: 2, by_classification: { 'Клиент партнёра': 1 } },
          receiving: { total: 1, by_classification: { 'Клиент партнёра': 1 } },
          no_data: { total: 1, by_classification: {} },
          blocked: { total: 0, by_classification: {} },
        },
      },
      sources: [{ backend: 'platform', status: 'available', observed_at: snapshot }],
    })
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ManagerApp />
    </QueryClientProvider>,
  )

  await screen.findByText('Найдено 0 из 2', {}, { timeout: 5000 })
  const row = screen.getByRole('button', { name: 'получаем данные · Клиенты партнёров · 1' })
  fireEvent.click(row)
  await waitFor(() => {
    expect(calls.at(-1)?.get('data_group')).toBe('receiving')
    expect(calls.at(-1)?.get('classification')).toBe('Клиент партнёра')
  })
  expect(row).toHaveAttribute('aria-pressed', 'true')

  const heading = screen.getByRole('button', { name: '1 получаем данные' })
  fireEvent.click(heading)
  await waitFor(() => expect(calls.at(-1)?.has('classification')).toBe(false))
  expect(calls.at(-1)?.get('data_group')).toBe('receiving')
  expect(calls.at(-1)?.get('q')).toBe('fixture')
  expect(heading).toHaveAttribute('aria-pressed', 'true')
  expect(row).toHaveAttribute('aria-pressed', 'false')
})

it('shows fresh, missing and stale CRM tariffs separately from widget categories', async () => {
  const snapshot = '2026-11-18T19:30:00Z'
  window.history.replaceState(null, '', '/managers?section=clients&clients_tariff=TOP')
  const requests = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin)
    if (url.pathname === '/api/v1/managers/me') return Response.json(manager)
    if (url.pathname !== '/api/v1/managers/accounts') throw new Error('unexpected request')
    const items = [
      { state: 'fresh', value: { tariff: 'Расширенный' }, observed_at: snapshot },
      { state: 'unknown' },
      { state: 'stale', value: { tariff: 'Базовый' }, observed_at: snapshot },
    ].map((license, index) => ({
      account_id: `661cf98b-8df1-42cc-beb4-443745c9a1c${index}`,
      amo_account_id: String(100000 + index),
      current_domain: null,
      domain_aliases: null,
      display_name: 'Fixture ' + index,
      classification: null,
      license: { source: 'amoSTART', ...license },
      active_users: unknown,
      active_products_count: 0,
      widget_tariffs: ['TOP'],
      version: 1,
    }))
    return Response.json({
      items,
      next_cursor: null,
      snapshot_at: snapshot,
      query_hash: 'fixture',
      summary: { total: items.length },
      sources: [{ backend: 'platform', status: 'available', observed_at: snapshot }],
    })
  })
  vi.stubGlobal('fetch', requests)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ManagerApp />
    </QueryClientProvider>,
  )
  await screen.findByRole('columnheader', { name: /^Тариф$/ })
  const accountRow = (name: string) => within(screen.getByRole('row', { name: new RegExp(name) }))
  expect(accountRow('Fixture 0').getAllByRole('cell')[3]).toHaveTextContent('Расширенный')
  expect(accountRow('Fixture 1').getAllByRole('cell')[3]).toHaveTextContent('Не указано')
  expect(accountRow('Fixture 2').getAllByRole('cell')[3]).toHaveTextContent(
    /Базовый.*Данные устарели/,
  )
  expect(accountRow('Fixture 0').getAllByRole('cell')[1]).toHaveTextContent('TOP')
  expect(requests.mock.calls.some(([input]) => String(input).includes('tariff=TOP'))).toBe(true)
})

it('retains a stale note draft and uses the current version only after explicit rebase', async () => {
  let current = { version: 1, note: 'Исходная заметка' }
  const calls: { key: string | null; version: string | null; body: RequestInit['body'] }[] = []
  managerCard(
    (init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        key: headers.get('Idempotency-Key'),
        version: headers.get('If-Match'),
        body: init?.body,
      })
      if (calls.length === 1) {
        current = { version: 2, note: 'Коллега сохранил заметку' }
        return Response.json(
          {
            error: { code: 'conflict', details: { code: 'version_conflict', current_version: 2 } },
          },
          { status: 409 },
        )
      }
      current = { version: 3, note: 'Мой черновик' }
      return Response.json({ account_id: account, version: 3 }, { headers: { ETag: '"3"' } })
    },
    () => current,
  )
  await editNote('Мой черновик')
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Текущая версия 2')
  expect(screen.getByRole('textbox', { name: 'Заметка' })).toHaveValue('Мой черновик')
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  const rebase = screen.getByRole('button', { name: 'Применить черновик к текущей версии' })
  await waitFor(() => expect(rebase).toBeEnabled())
  fireEvent.click(rebase)
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  await screen.findByText('Мой черновик')
  expect(calls).toHaveLength(2)
  expect(calls[0]?.version).toBe('"1"')
  expect(calls[1]?.version).toBe('"2"')
  expect(calls[1]?.key).not.toBe(calls[0]?.key)
  expect(calls[1]?.body).toBe(calls[0]?.body)
})

it('keeps an uncertain command across tabs and repeats the exact request', async () => {
  const calls: { key: string | null; version: string | null; body: RequestInit['body'] }[] = []
  managerCard(
    (init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        key: headers.get('Idempotency-Key'),
        version: headers.get('If-Match'),
        body: init?.body,
      })
      if (calls.length === 1) throw new TypeError('response lost')
      return Response.json(
        { id: '1945171c-e361-4045-b94c-ddb23890b2be', state: 'unknown_outcome' },
        { status: 202 },
      )
    },
    () => ({ version: 1, note: null }),
  )
  await editNote('Одна команда')
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
  await screen.findByText('Результат команды пока неизвестен.')
  fireEvent.click(screen.getByRole('link', { name: 'История' }))
  fireEvent.click(screen.getByRole('link', { name: 'Наши виджеты' }))
  expect(screen.getByRole('textbox', { name: 'Заметка' })).toHaveValue('Одна команда')
  fireEvent.click(screen.getByRole('button', { name: 'Повторить ту же команду' }))
  await screen.findByRole('button', { name: 'Проверить результат' })
  expect(calls).toHaveLength(2)
  expect(calls[1]).toEqual(calls[0])
})

it('defaults to active CRM users and sorts by administrator and numeric ID', async () => {
  managerCard(
    () => {
      throw new Error('unexpected write')
    },
    () => ({ version: 1, note: null }),
    false,
    false,
    undefined,
    undefined,
    [
      { id: '2', name: 'Дмитрий', is_active: true, is_admin: false },
      { id: '9007199254740993', name: 'Ирина', is_active: true, is_admin: true },
      { id: '10002', name: 'Алексей', is_active: false, is_admin: false },
      { id: '9007199254740992', name: 'Ольга', is_active: true, is_admin: true },
    ],
  )
  fireEvent.click(await screen.findByRole('link', { name: 'Пользователи' }))
  expect(await screen.findByRole('link', { name: 'Активные · 3' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  const table = screen.getByRole('table', { name: '' })
  expect(
    within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => within(row).getAllByRole('cell')[0]?.textContent),
  ).toEqual(['Ольга', 'Ирина', 'Дмитрий'])
  expect(screen.queryByRole('cell', { name: 'Алексей' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: 'Администраторы · 2' }))
  expect(new URLSearchParams(window.location.search).get('users_filter')).toBe('admins')
  expect(screen.queryByRole('cell', { name: 'Дмитрий' })).not.toBeInTheDocument()
  fireEvent.change(screen.getByRole('searchbox', { name: 'Имя или ID пользователя' }), {
    target: { value: '10002' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Найти' }))
  expect(screen.getByText('Пользователи по фильтру не найдены.')).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: 'Все · 4' }))
  expect(new URLSearchParams(window.location.search).get('users_filter')).toBe('all')
  expect(screen.getByRole('cell', { name: 'Алексей' })).toBeVisible()
  expect(screen.queryByRole('cell', { name: 'Ирина' })).not.toBeInTheDocument()
})

it('shows both account tab counts on other tabs without loading the user roster', async () => {
  const requests = managerCard(
    () => {
      throw new Error('unexpected write')
    },
    () => ({
      version: 1,
      note: null,
      crm_users_summary: { state: 'stale', source: 'amoCRM', value: { active: 2, total: 3 } },
    }),
    false,
    false,
    undefined,
    { status: 'fresh', current: 10, uncertain: 2 },
  )
  const users = await screen.findByRole('link', { name: 'Пользователи' })
  expect(users).toHaveTextContent('2/3')
  expect(users).toHaveAccessibleDescription(/Активных 2 из 3.*Устаревший снимок/)
  const market = screen.getByRole('link', { name: 'Установленные виджеты' })
  await waitFor(() => expect(market).toHaveTextContent('10'))
  expect(market).toHaveAccessibleDescription(
    'Подтверждённых текущих установок: 10 · Без свежего подтверждения: 2',
  )
  expect(requests.mock.calls.some(([url]) => String(url).endsWith('/crm-users'))).toBe(false)
  fireEvent.click(users)
  await waitFor(() => expect(users).toHaveTextContent('1/2'))
  fireEvent.click(screen.getByRole('link', { name: 'Активные · 1' }))
  expect(users).toHaveTextContent('1/2')
  fireEvent.click(market)
  const filters = await screen.findByRole('navigation', { name: 'Присутствие виджетов' })
  fireEvent.click(within(filters).getByRole('link', { name: 'Пропали' }))
  await waitFor(() =>
    expect(
      requests.mock.calls.some(
        ([url]) =>
          new URL(String(url), 'https://fixture.example.invalid').searchParams.get('presence') ===
          'removed',
      ),
    ).toBe(true),
  )
  await waitFor(() => expect(market).toHaveTextContent('10'))
})

it.each([
  { status: 'fresh' as const, uncertain: 0, label: 'Подтверждённых текущих установок: 0' },
  {
    status: 'fresh' as const,
    uncertain: 2,
    label: 'Данных недостаточно для подтверждения нуля · Без свежего подтверждения: 2',
  },
  { status: 'stale' as const, uncertain: 2, label: 'Снимок аккаунта устарел' },
])(
  'separates confirmed zero from stale or uncertain counts ($status, $uncertain)',
  async ({ status, uncertain, label }) => {
    managerCard(
      () => {
        throw new Error('unexpected write')
      },
      () => ({ version: 1, note: null }),
      false,
      false,
      undefined,
      { status, current: 0, uncertain },
    )
    const market = await screen.findByRole('link', { name: 'Установленные виджеты' })
    fireEvent.click(market)
    await screen.findByRole('navigation', { name: 'Присутствие виджетов' })
    expect(market).toHaveAccessibleDescription(label)
  },
)

it('distinguishes an empty CRM roster from an unavailable widget snapshot', async () => {
  managerCard(
    () => {
      throw new Error('unexpected write')
    },
    () => ({
      version: 1,
      note: null,
      crm_users_summary: { state: 'fresh', source: 'amoCRM', value: { active: 0, total: 0 } },
    }),
    false,
    false,
    undefined,
    503,
  )
  const users = await screen.findByRole('link', { name: 'Пользователи' })
  expect(users).toHaveTextContent('0/0')
  const market = screen.getByRole('link', { name: 'Установленные виджеты' })
  await waitFor(() =>
    expect(market).toHaveAccessibleDescription('Не удалось получить снимок amoМаркета'),
  )
  expect(market).toHaveTextContent('—')
  expect(users).toBeVisible()
})

it('closes the manager account on an expired session reported by the background widget request', async () => {
  managerCard(
    () => {
      throw new Error('unexpected write')
    },
    () => ({ version: 1, note: null }),
    false,
    false,
    undefined,
    401,
  )
  await screen.findByRole('heading', { name: 'Кабинет менеджеров' })
  expect(screen.queryByRole('link', { name: 'Установленные виджеты' })).not.toBeInTheDocument()
})

it('previews the TOP classification and sends the package, deal and seat limit together', async () => {
  let version = 1
  let sent: unknown
  managerCard(
    (init) => {
      sent = JSON.parse(String(init?.body))
      version = 2
      return Response.json({ account_id: account, version }, { headers: { ETag: '"2"' } })
    },
    () => ({
      version,
      note: null,
      active_users: { state: 'fresh', value: 3, source: 'amoCRM' },
      ...(version === 2
        ? {
            classification: 'Наш клиент',
            subscription: {
              plan: 'top',
              seats: 3,
              deal_id: '123',
              ends_on: '2030-12-31',
              state: 'active',
              changed_at: '2026-11-25T00:00:00Z',
            },
          }
        : {}),
    }),
    true,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Выдать подписку' }))
  expect(screen.getByText(/После выдачи статус клиента изменится/)).toHaveTextContent('Наш клиент')
  expect(screen.getByLabelText('Лимит пользователей')).toHaveValue(3)
  expect(screen.getByRole('button', { name: 'Выдать' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Действует до'), { target: { value: '2030-12-31' } })
  fireEvent.change(screen.getByLabelText('Сделка в amoCRM — основание'), {
    target: { value: 'https://rakurscrm.amocrm.ru/leads/detail/123' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Выдать' }))
  expect(await screen.findByRole('link', { name: '№123 ↗' })).toHaveAttribute(
    'href',
    'https://rakurscrm.amocrm.ru/leads/detail/123',
  )
  expect(sent).toEqual({
    action: 'grant',
    plan: 'top',
    seats: 3,
    ends_on: '2030-12-31',
    deal_id: '123',
  })
})

it('defaults to three Moscow calendar months and clamps to the last day of February', () => {
  expect(defaultSubscriptionEnd(new Date('2026-11-30T20:59:59Z'))).toBe('2027-02-28')
  expect(defaultSubscriptionEnd(new Date('2026-11-30T21:00:00Z'))).toBe('2027-03-01')
  expect(defaultSubscriptionEnd(new Date('2023-11-30T12:00:00Z'))).toBe('2024-02-29')
})

it.each([
  { state: 'active', seats_warning: true, text: /Подписка пока действует/ },
  { state: 'suspended', seats_warning: undefined, text: /на двух проверках подряд/ },
])('shows the subscription limit result for $state', async ({ state, seats_warning, text }) => {
  managerCard(
    () => new Response(null, { status: 503 }),
    () => ({
      version: 1,
      note: null,
      active_users: { state: 'fresh', value: 2, source: 'amoCRM' },
      subscription: {
        plan: 'unified',
        seats: 3,
        deal_id: '123',
        ends_on: '2030-12-31',
        changed_at: '2026-11-25T00:00:00Z',
        state,
        seats_warning,
      },
    }),
  )
  const section = within(await screen.findByRole('region', { name: 'Подписка клиента' }))
  expect(section.getByRole('status')).toHaveTextContent(text)
  expect(section.getByText(/Единая подписка — TOP и PRO/)).toBeVisible()
})

it('refreshes account data, users and amoSTART together and shows the confirmed date', async () => {
  let refreshed = false
  const update = vi.fn((init?: RequestInit) => {
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body)).components).toEqual(['users', 'license', 'amostart'])
    refreshed = true
    return Response.json(
      {
        id: '5ed4f098-e3c3-4a18-822e-ca494e4a20e9',
        state: 'platform_operation',
        operation: { target_id: account, kind: 'account.refresh', state: 'succeeded' },
      },
      { status: 202 },
    )
  })
  managerCard(
    update,
    () => ({
      version: 1,
      note: null,
      ...(refreshed
        ? {
            active_users: {
              state: 'stale',
              source: 'core.gateway.amocrm.users',
              observed_at: '2026-11-17T19:30:00Z',
              value: 0,
            },
            license: {
              state: 'fresh',
              source: 'amoSTART',
              observed_at: '2026-11-18T19:30:00Z',
              value: { license_until: '2030-03-14T21:00:00Z', tariff: 'Расширенный' },
            },
            amo_license_status: {
              state: 'paid',
              source: 'amostart',
              observed_at: '2026-11-18T19:30:00Z',
            },
          }
        : {}),
    }),
    false,
    true,
  )
  const refreshButton = await screen.findByRole('button', { name: 'Обновить' })
  fireEvent.click(refreshButton)
  expect(await screen.findByText('15.03.2030')).toBeVisible()
  expect(screen.getByText('оплачен')).toHaveAttribute('title', 'Оплата подтверждена')
  expect(screen.getByText(/Данные аккаунта обновлены/)).toBeVisible()
  expect(screen.getByText('Расширенный')).toBeVisible()
  const summary = within(screen.getByRole('region', { name: 'Сводка аккаунта' }))
  expect(summary.getByRole('link', { name: 'Пользователи amoCRM, активных 0' })).toBeVisible()
  expect(summary.getByText('Данные устарели')).toBeVisible()
  expect(summary.queryByText('Актуально')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть сообщение об обновлении' }))
  expect(screen.queryByText('Данные обновлены.')).not.toBeInTheDocument()
  expect(refreshButton).toHaveFocus()
  expect(update).toHaveBeenCalledTimes(1)
})

it.each([
  ['unknown', 'fresh', '2026-10-20', 'Действует до', /истёк 17\sдней назад/, true],
  ['unpaid', 'fresh', '2026-10-20', 'Действует до', /истёк 17\sдней назад/, true],
  ['unknown', 'stale', '2026-10-20', 'Последний срок по amoSTART', /истёк 17\sдней назад/, false],
  ['unknown', 'fresh', '2026-11-06', 'Последний срок по amoSTART', /срок сегодня/, false],
] as const)(
  'shows expiry for status %s and %s amoSTART data ending on %s',
  async (status, state, day, heading, age, expired) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-05T22:00:00Z'))
    try {
      managerCard(
        () => Response.error(),
        () => ({
          version: 1,
          note: null,
          ...(status === 'unknown' ? { license_ends_on: day } : {}),
          license_history_count: 1,
          license_renewal_channel: 'direct',
          license: {
            state,
            source: 'amoSTART',
            observed_at: state === 'fresh' ? '2026-11-05T21:30:00Z' : '2026-11-04T00:00:00Z',
            value: { tariff: 'Профессиональный', license_until: `${day}T00:00:00Z` },
          },
          amo_license_status: { state: status },
        }),
      )
      const summary = within(await screen.findByRole('region', { name: 'Сводка аккаунта' }))
      expect(summary.getByText(heading)).toBeVisible()
      expect(summary.getByText(age)).toBeVisible()
      if (expired) {
        expect(summary.getByText('лицензия истекла')).toBeVisible()
        expect(summary.getByText('20.10.2026')).toBeVisible()
        expect(summary.getByRole('button', { name: /история \(1\)/i })).toBeVisible()
        expect(summary.getByText(/продлевает: напрямую/i)).toBeVisible()
      } else {
        expect(summary.queryByText('лицензия истекла')).not.toBeInTheDocument()
      }
      if (state === 'stale') expect(summary.getByText('Данные устарели')).toBeVisible()
    } finally {
      vi.useRealTimers()
    }
  },
)

it.each([
  ['trial', 'widget', '2026-11-27T09:30:00Z', 'Пробный период'],
  ['trial', 'widget', undefined, 'Дата окончания неизвестна'],
  [
    'expired_pending',
    'widget',
    '2026-11-27T09:30:00Z',
    'Пробный период закончился · статус лицензии уточняется',
  ],
  ['unpaid', 'amocrm', undefined, 'Лицензия не оплачена'],
])(
  'shows %s from Platform even with an older amoSTART observation',
  async (state, source, trialEnd, label) => {
    managerCard(
      () => Response.error(),
      () => ({
        version: 1,
        note: null,
        license: {
          state: 'stale',
          source: 'amoSTART',
          observed_at: '2026-11-22T15:00:00Z',
          value: { license_until: '2030-03-14T21:00:00Z', tariff: 'Расширенный' },
        },
        amo_license_status: {
          state,
          source,
          observed_at: '2026-11-26T15:00:00Z',
          trial_end: trialEnd,
        },
      }),
    )
    expect(await screen.findByText(label)).toBeVisible()
    if (trialEnd) {
      expect(screen.getByText('27.11.2026')).toHaveAttribute('datetime', trialEnd)
      expect(screen.getByText('27.11.2026')).toHaveAttribute('title', '27.11.2026, 12:30')
      expect(screen.getByText(/Конец пробного периода по данным amoCRM/)).toBeVisible()
    }
    if (state === 'trial') expect(screen.getByText('пробный период')).toBeVisible()
    expect(screen.queryByText('15.03.2030')).not.toBeInTheDocument()
    expect(screen.queryByText('оплачен')).not.toBeInTheDocument()
  },
)

it('does not format a local trial date beyond year 9999', async () => {
  managerCard(
    () => Response.error(),
    () => ({
      version: 1,
      note: null,
      amo_license_status: {
        state: 'trial',
        source: 'widget',
        observed_at: '2026-11-26T15:00:00Z',
        trial_end: '9999-12-31T23:59:59Z',
      },
    }),
  )
  expect(await screen.findByText('Пробный период')).toBeVisible()
  expect(screen.getByText('Дата окончания неизвестна')).toBeVisible()
  expect(screen.queryByText(/10000|9999/)).not.toBeInTheDocument()
})

it('confirms or cancels a status change without asking for a reason', async () => {
  let changed = false
  const update = vi.fn((init?: RequestInit) => {
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body)).classification).toBe('Свободный клиент')
    changed = true
    return Response.json({ account_id: account, version: 2 }, { headers: { ETag: '"2"' } })
  })
  managerCard(update, () => ({
    version: changed ? 2 : 1,
    note: null,
    ...(changed
      ? {
          classification: 'Свободный клиент',
          classification_change: {
            occurred_at: '2026-11-18T19:30:00Z',
            source: 'manual',
            current: 'Свободный клиент',
          },
        }
      : {}),
  }))
  const select = await screen.findByRole('combobox', { name: 'Статус клиента' })
  fireEvent.change(select, { target: { value: 'Свободный клиент' } })
  expect(screen.queryByRole('textbox', { name: 'Причина изменения' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Отменить изменение статуса' }))
  expect(select).toHaveValue('')
  expect(update).not.toHaveBeenCalled()
  fireEvent.change(select, { target: { value: 'Свободный клиент' } })
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить изменение статуса' }))
  expect(await screen.findByText(/Не указан → Свободный клиент/)).toBeVisible()
  expect(update).toHaveBeenCalledTimes(1)
})

it('shows the widget reason and lets the manager keep an automatic ban manually', async () => {
  let confirmed = false
  const update = vi.fn((init?: RequestInit) => {
    expect(new Headers(init?.headers).get('If-Match')).toBe('"3"')
    expect(JSON.parse(String(init?.body))).toEqual({
      classification: 'Запрет работы',
      reason: 'Изменение статуса клиента',
    })
    confirmed = true
    return Response.json({ account_id: account, version: 4 }, { headers: { ETag: '"4"' } })
  })
  managerCard(update, () => ({
    version: confirmed ? 4 : 3,
    note: null,
    classification: 'Запрет работы',
    technical_tariff: true,
    classification_change: confirmed
      ? {
          occurred_at: '2026-11-27T00:00:00Z',
          source: 'manual',
          previous: 'Запрет работы',
          current: 'Запрет работы',
        }
      : {
          occurred_at: '2026-11-26T00:00:00Z',
          source: 'widget_tariff',
          reason: 'technical_tariff_detected',
          previous: 'Клиент партнёра',
          current: 'Запрет работы',
        },
  }))

  expect(await screen.findByText(/Обнаружен технический тариф amoCRM/)).toHaveTextContent(
    'Клиент партнёра → Запрет работы',
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'Сохранить запрет вручную' }))
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить изменение статуса' }))
  expect(await screen.findByText(/Вручную/)).toHaveTextContent('Запрет работы')
  expect(screen.queryByRole('checkbox', { name: 'Сохранить запрет вручную' })).toBeNull()
  expect(update).toHaveBeenCalledTimes(1)
})

it.each([
  { classification: 'Запрет работы', technical_tariff: false },
  { classification: 'Свободный клиент', technical_tariff: true },
])(
  'does not preview a TOP status change with $classification and tariff $technical_tariff',
  async (profile) => {
    const update = vi.fn(() => new Response(null, { status: 503 }))
    managerCard(update, () => ({ version: 1, note: null, ...profile }), true)
    fireEvent.click(await screen.findByRole('button', { name: 'Выдать подписку' }))
    expect(screen.getByLabelText('Действует до')).toBeVisible()
    expect(screen.queryByText(/После выдачи статус клиента изменится/)).toBeNull()
  },
)

it.each(['active', 'suspended', 'awaiting_users'])(
  'changes the client status with a %s TOP subscription',
  async (state) => {
    let changed = false
    const update = vi.fn((init?: RequestInit) => {
      expect(init?.method).toBe('PATCH')
      expect(new Headers(init?.headers).get('If-Match')).toBe('"2"')
      expect(JSON.parse(String(init?.body))).toEqual({
        classification: 'Свободный клиент',
        reason: 'Изменение статуса клиента',
      })
      changed = true
      return Response.json({ account_id: account, version: 3 }, { headers: { ETag: '"3"' } })
    })
    managerCard(update, () => ({
      version: changed ? 3 : 2,
      note: null,
      classification: changed ? 'Свободный клиент' : 'Наш клиент',
      subscription: {
        plan: 'top',
        seats: 3,
        deal_id: '123',
        ends_on: '2030-12-31',
        state,
        changed_at: '2026-11-25T00:00:00Z',
      },
      ...(changed
        ? {
            classification_change: {
              occurred_at: '2026-11-26T00:00:00Z',
              source: 'manual',
              previous: 'Наш клиент',
              current: 'Свободный клиент',
            },
          }
        : {}),
    }))

    const select = await screen.findByRole('combobox', { name: 'Статус клиента' })
    fireEvent.change(select, { target: { value: 'Свободный клиент' } })
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить изменение статуса' }))

    expect(await screen.findByText(/Наш клиент → Свободный клиент/)).toBeVisible()
    expect(screen.getByRole('link', { name: /123/ })).toBeVisible()
    expect(update).toHaveBeenCalledTimes(1)
  },
)

it.each([
  { authorization: 'authorized', label: 'Работает' },
  { authorization: 'authorized', kind: 'observed', label: 'Работает' },
  { authorization: 'authorized', paid: true, ownPaid: true, label: 'Пауза' },
  { authorization: 'authorized', paid: true, subscription: 'top', label: 'Пауза' },
  { authorization: 'authorized', paid: 'PRO', subscription: 'unified', label: 'Пауза' },
  { authorization: 'authorized', paid: 'PRO', subscription: 'top', label: 'Работает' },
  { authorization: 'authorized', subscription: 'unified', label: 'Работает' },
  {
    authorization: 'authorized',
    paid: true,
    subscription: 'top',
    activeAccess: true,
    label: 'Работает',
  },
  {
    authorization: 'reauth_required',
    paid: true,
    ownPaid: true,
    label: 'Ошибка',
    reason: 'Нужна повторная авторизация',
  },
  { authorization: 'disabled', label: 'Ошибка', reason: 'Отключена' },
  {
    authorization: 'unknown',
    kind: 'observed',
    label: 'Ошибка',
    reason: 'Нет сведений об авторизации',
  },
  { authorization: 'disabled', removed: true, paid: true, ownPaid: true, label: 'Удалён' },
  { authorization: 'unknown', removed: true, kind: 'observed', label: 'Удалён' },
])(
  'shows $label for $authorization with paid $paid and subscription $subscription',
  async (scenario) => {
    const { authorization, label, reason, removed, ownPaid, subscription } = scenario
    const kind = scenario.kind ?? 'install'
    const product = '11111111-1111-4111-8111-111111111111'
    const installedAt = '2026-11-17T10:00:00Z'
    const computedAt = '2026-11-24T10:00:00Z'
    const removedAt = removed && kind === 'install' ? '2026-11-18T19:30:00Z' : null
    const paidUntil = ownPaid ? '2026-11-20T10:00:00Z' : null
    const productLine = scenario.paid === 'PRO' ? 'PRO' : scenario.paid ? 'TOP' : 'FREE'
    managerCard(
      () => {
        throw new Error('unexpected write')
      },
      () => ({
        version: 1,
        note: null,
        ...(subscription && {
          subscription: {
            plan: subscription,
            state: 'expired',
            ends_on: '2026-11-22',
            seats: 5,
            deal_id: '123',
            changed_at: installedAt,
          },
        }),
      }),
      false,
      false,
      {
        id: product,
        account_id: account,
        amo_account_id: '9007199254740993',
        product_id: product,
        product_code: 'fixture-widget',
        product_name: 'Тестовый виджет',
        product_line: productLine,
        generation: kind === 'observed' ? 0 : 1,
        kind,
        installed_by: '10001',
        installer_email: 'installer@example.invalid',
        installed_at: installedAt,
        removed_at: removedAt,
        last_lifecycle_event:
          kind === 'observed' ? 'unknown' : removedAt ? 'uninstalled' : 'installed',
        lifecycle: removed ? 'removed' : 'current',
        authorization,
        activation_status: 'unavailable',
        review: { reviewed: false },
        access: {
          account_id: account,
          product_id: product,
          entitlement_version: 1,
          active: scenario.activeAccess ?? false,
          source: ownPaid ? 'own_paid' : scenario.activeAccess ? 'free' : 'none',
          valid_until: scenario.activeAccess ? '2026-11-30T10:00:00Z' : paidUntil,
          own_until: paidUntil,
          computed_at: computedAt,
        },
        version: 1,
      },
    )
    const table = within(await screen.findByRole('region', { name: 'Установки виджетов' }))
    const status = table.getByText(label, { exact: true })
    expect(status).toBeVisible()
    if (reason) expect(status).toHaveAttribute('title', reason)
    const date = table.queryByText(/^Удалён /)
    if (removedAt) expect(date).toHaveAttribute('datetime', removedAt)
    else expect(date).not.toBeInTheDocument()
    if (label === 'Пауза') {
      expect(table.getByText(ownPaid ? '20.11.2026' : '22.11.2026', { exact: true })).toBeVisible()
    }
    expect(
      table.getByRole('cell', { name: new RegExp(productLine + ' Тестовый виджет') }),
    ).toBeVisible()
    expect(table.getByRole('columnheader', { name: 'Установил' })).toBeVisible()
    expect(table.getByText('ID 10001')).toBeVisible()
    expect(await table.findByText('Ирина')).toBeVisible()
    expect(table.getByText('installer@example.invalid')).toBeVisible()
    expect(table.queryByText('Не действует', { exact: true })).not.toBeInTheDocument()
  },
)

it('previews an expired trial from the Platform snapshot and waits for confirmation', async () => {
  const product = '11111111-1111-4111-8111-111111111111'
  const computed = '2026-11-17T10:00:00Z'
  const expired = '2026-11-10T10:00:00Z'
  const send = vi.fn(() => new Response(null, { status: 503 }))
  managerCard(send, () => ({ version: 1, note: null }), true, false, {
    id: product,
    account_id: account,
    amo_account_id: '9007199254740993',
    product_id: product,
    product_code: 'trial',
    product_name: 'Пробный виджет',
    product_line: 'PRO',
    trial_extension_days: 14,
    generation: 1,
    kind: 'widget',
    installed_at: expired,
    removed_at: null,
    last_lifecycle_event: 'installed',
    lifecycle: 'current',
    authorization: 'authorized',
    activation_status: 'unknown',
    review: { reviewed: false },
    access: {
      account_id: account,
      product_id: product,
      entitlement_version: 1,
      active: false,
      source: 'own_trial',
      own_until: expired,
      valid_until: expired,
      computed_at: computed,
    },
    version: 1,
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Продлить' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Тест +14 дней' }))
  expect(await screen.findByText(/Новый срок теста/)).toBeVisible()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Продлить доступ' }))
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('"target_until":"2026-12-01T10:00:00.000Z"'),
      }),
    ),
  )
})
