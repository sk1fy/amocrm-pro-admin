import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resetApiSession } from '../src/api/client'
import {
  component,
  details,
  directoryPage,
  installed,
  manager,
  metrics,
  product,
  received,
  started,
} from '../src/test/externalWidgetFixture'
import { ManagerApp } from './ManagerApp'
import { linkedWidgets } from './externalApi'
import { parseExternalInstallation, parseInstallation } from './installationsApi'

const profile = '/external-accounts/' + installed.external_account_id
function open(
  search: string,
  handler: (url: URL, init?: RequestInit) => Response,
  grants = manager.grants,
) {
  window.history.replaceState(null, '', '/managers?' + search)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const requests = vi.fn<typeof fetch>().mockImplementation(async (path, init) => {
    const url = new URL(String(path), window.location.origin)
    url.pathname = url.pathname.replace('/api/v1/managers', '')
    if (url.pathname === '/me') return Response.json({ ...manager, grants })
    return handler(url, init)
  })
  vi.stubGlobal('fetch', requests)
  render(
    <QueryClientProvider client={client}>
      <ManagerApp />
    </QueryClientProvider>,
  )
  return requests
}
afterEach(() => {
  resetApiSession()
  vi.unstubAllGlobals()
})

it('keeps the Core installation and browser schemas distinct', () => {
  expect(() => parseInstallation(installed)).toThrow()
  expect(() => parseExternalInstallation({ ...installed, account_id: manager.id })).toThrow()
  expect(() => parseExternalInstallation({ ...started, review: { reviewed: true } })).toThrow()
  expect(() => parseExternalInstallation({ ...installed, trust: 'verified' })).toThrow()
  expect(
    parseExternalInstallation({ ...installed, contact: null, mode: 'existing' }).contact,
  ).toBeNull()
})

it('rejects linked reads when Platform has not verified the account relationship', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ items: [installed] }))
  await expect(linkedWidgets(manager.id, new AbortController().signal)).rejects.toThrow()
})

it('shows a filtered read-only queue alongside the Core row and no deal or OAuth controls for Sona', async () => {
  const core = {
    id: manager.id,
    account_id: manager.id,
    amo_account_id: '123',
    product_name: 'Тестовый виджет',
    product_code: 'demo',
    product_line: 'FREE',
    generation: 1,
    kind: 'install',
    installed_at: received,
    removed_at: null,
    last_lifecycle_event: 'installed',
    lifecycle: 'current',
    authorization: 'authorized',
    activation_status: 'activated',
    review: { reviewed: false },
    access: {
      active: true,
      source: 'free',
      valid_until: null,
      own_until: null,
      computed_at: received,
    },
    version: 1,
  }
  open(
    'section=installations&line=FREE',
    (url) => {
      expect(url.pathname).toBe('/widget-directory/installations')
      expect(url.searchParams.get('line')).toBe('FREE')
      return Response.json({
        ...directoryPage(installed),
        items: [
          { source: 'core', core },
          { ...installed, contact: null, mode: 'existing' },
        ],
      })
    },
    ['clients.read'],
  )
  expect(await screen.findByText('Тестовый виджет')).toBeVisible()
  const row = within(screen.getByText('Сона · A5X').closest('tr')!)
  expect(row.getByText('Контакт не получен')).toBeVisible()
  expect(row.getByText('Впервые замечена')).toBeVisible()
  expect(row.getByText('Не создаётся')).toBeVisible()
  expect(row.queryByRole('button', { name: 'Проверен' })).toBeNull()
})

it('reports external downtime without turning an empty partial result into an external zero', async () => {
  open('', () =>
    Response.json({
      ...directoryPage(installed),
      items: [],
      external_available: false,
      external_count: 0,
      summary: { total: 0, reviewed: 0, unreviewed: 0 },
    }),
  )
  expect(await screen.findByText(/Список и счётчики неполные/)).toBeVisible()
  expect(screen.queryByText(/установок 0/)).toBeNull()
})

it('keeps the current profile and original users observation after a timeout', async () => {
  open('section=clients&external_account=' + installed.external_account_id, (url) => {
    expect(url.pathname).toBe(profile)
    return Response.json({
      ...details,
      components: {
        ...details.components,
        users: { ...component, state: 'stale', error_code: 'timeout' },
      },
    })
  })
  expect(await screen.findByText('2 из 3 активны')).toBeVisible()
  expect(screen.getByText('Устарело')).toBeVisible()
  expect(screen.getByText('Истекло время ожидания')).toBeVisible()
  expect(screen.getByText('Демо-тариф')).toBeVisible()
  expect(screen.queryByText('Ошибка')).toBeNull()
})

it('preserves unknown user flags and unknown total on partial data, including after a filtered search', async () => {
  open(
    'section=clients&external_account=' + installed.external_account_id + '&tab=users',
    (url) => {
      if (url.pathname === profile)
        return Response.json({
          ...details,
          users_active: null,
          users_total: null,
          components: {
            ...details.components,
            users: { ...component, state: 'partial', complete: false },
          },
        })
      if (url.pathname === profile + '/users')
        return Response.json({ items: [{ id: '10001', name: 'Участник' }], total: 1 })
      throw Error('unexpected path')
    },
  )
  const row = within((await screen.findByText('Участник')).closest('tr')!)
  expect(row.getAllByText('—')).toHaveLength(2)
  expect(screen.getAllByText('Частично').length).toBeGreaterThan(0)
  expect(screen.queryByText('0/1')).toBeNull()
})

it('opens an independent client profile and keeps caller search when returning', async () => {
  open('section=clients&clients_q=sona&clients_cursor=first&clients_page=2', (url) => {
    if (url.pathname === profile) return Response.json(details)
    expect(url.pathname).toBe('/widget-directory/accounts')
    expect(url.searchParams.get('page')).toBe('2')
    return Response.json(directoryPage(installed))
  })
  fireEvent.click(await screen.findByRole('link', { name: 'Демо-компания' }))
  expect(await screen.findByText('2 из 3 активны')).toBeVisible()
  const back = within(
    screen.getByRole('navigation', { name: 'Путь к карточке аккаунта' }),
  ).getByRole('link', { name: 'Клиенты' })
  expect(back.getAttribute('href')).toContain('clients_cursor=first&clients_page=2')
  expect(back.getAttribute('href')).not.toContain('external_account')
})

it('reviews a browser installation via the separate versioned command and refreshes the current snapshot', async () => {
  let reviewed = false
  const calls = open('', (url, init) => {
    if (url.pathname.endsWith('/review')) {
      expect(url.pathname).toBe('/external-installations/' + installed.id + '/review')
      expect(init?.method).toBe('PUT')
      expect(new Headers(init?.headers).get('If-Match')).toBe('"2"')
      expect(new Headers(init?.headers).get('Idempotency-Key')).toMatch(/^[a-f\d-]{36}$/)
      expect(JSON.parse(String(init?.body))).toEqual({ reviewed: true })
      reviewed = true
      return Response.json(
        {
          ...installed,
          version: 3,
          review: { reviewed: true, reviewed_by: manager.id, reviewed_at: received },
        },
        { headers: { ETag: '"3"' } },
      )
    }
    return Response.json({ ...directoryPage(installed), items: reviewed ? [] : [installed] })
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Проверен' }))
  expect(await screen.findByText('Отметка проверки сохранена.')).toBeVisible()
  await waitFor(() => expect(screen.queryByText('Анна Примерова')).toBeNull())
  expect(calls.mock.calls.filter(([path]) => String(path).endsWith('/review'))).toHaveLength(1)
})

it('reads external metrics independently of paid products and computes the share of contacts', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  const calls = open('section=widgets&product=' + product.id, (url) => {
    if (url.pathname.endsWith('/external-metrics')) return Response.json(metrics)
    if (url.pathname.endsWith('/' + product.id))
      return Response.json(product, { headers: { ETag: '"1"' } })
    return Response.json({ ...directoryPage(product) })
  })
  expect(await screen.findByText('Начали активацию')).toBeVisible()
  expect(screen.getByText('Новые установки').nextElementSibling).toHaveTextContent('1')
  expect(screen.getByText('Получены контакты').nextElementSibling?.textContent).toMatch(/100\s?%/)
  expect(calls.mock.calls.some(([path]) => String(path).endsWith('/metrics'))).toBe(false)
})

function forbidden() {
  return Response.json({ error: { code: 'forbidden' } }, { status: 403 })
}

it('does not refresh grants or replace a Core client when the manager is outside the pilot', async () => {
  const id = '88b206d4-d1c5-4bde-b630-0c44f44ee6c1'
  const path = '/accounts/' + id
  const unknown = { state: 'unknown', source: 'amoCRM' }
  const calls = open('section=clients&account=' + id, (url) => {
    if (url.pathname === path)
      return Response.json(
        {
          account_id: id,
          amo_account_id: '12345678',
          current_domain: null,
          domain_aliases: null,
          display_name: 'Клиент Core',
          classification: null,
          active_products_count: 0,
          license: unknown,
          active_users: unknown,
          region: null,
          time_zone: null,
          amostart: unknown,
          note: null,
          version: 1,
          capabilities: [],
        },
        { headers: { ETag: '"1"' } },
      )
    if (url.pathname === path + '/external-installations') return forbidden()
    if (url.pathname === path + '/amo-market-widgets')
      return Response.json({
        revision: 1,
        as_of: received,
        account_count: 0,
        account_covered: false,
        next_cursor: null,
        items: [],
        sources: [{ backend: 'platform', status: 'fresh', observed_at: received }],
      })
    if (url.pathname === path + '/widgets')
      return Response.json({
        items: [],
        next_cursor: null,
        snapshot_at: received,
        query_hash: 'fixture',
      })
    throw Error('unexpected request')
  })
  expect(await screen.findByText('Установок пока нет.')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Клиент Core' })).toBeVisible()
  expect(screen.queryByText('Нет доступа')).toBeNull()
  expect(calls.mock.calls.some(([path]) => String(path).endsWith('/external-installations'))).toBe(
    true,
  )
  expect(calls.mock.calls.filter(([path]) => String(path).endsWith('/me'))).toHaveLength(1)
})

it('keeps the catalog open without reloading the session when the extra counters are forbidden', async () => {
  const calls = open('section=widgets', (url) => {
    if (url.pathname.endsWith('/external-metrics')) return forbidden()
    return Response.json({ ...directoryPage(product) })
  })
  expect(await screen.findByText(product.display_name)).toBeVisible()
  await waitFor(() =>
    expect(calls.mock.calls.some(([path]) => String(path).endsWith('/external-metrics'))).toBe(
      true,
    ),
  )
  expect(calls.mock.calls.filter(([path]) => String(path).endsWith('/me'))).toHaveLength(1)
  expect(screen.queryByText('Нет доступа')).toBeNull()
})

it('never shows counters or requests metrics when a catalog reader lacks stats.read', async () => {
  const calls = open(
    'section=widgets',
    (url) => {
      expect(url.searchParams.has('overview')).toBe(false)
      return Response.json({
        ...directoryPage(product),
        overview: {
          summary: {
            total: 1,
            by_line: { FREE: 1, TOP: 0, PRO: 0 },
            installations: 0,
            current: 0,
            recent: 0,
            activation_eligible: 1,
            activated: 1,
            attention: 0,
            connection_count: 0,
          },
          statistics: {},
          connections: [],
        },
      })
    },
    ['clients.read', 'catalog.read'],
  )
  expect(await screen.findByRole('link', { name: product.display_name })).toBeVisible()
  expect(screen.queryByRole('group', { name: 'Сводка каталога' })).toBeNull()
  expect(screen.queryByRole('columnheader', { name: 'Активировали' })).toBeNull()
  expect(screen.queryByText('0')).toBeNull()
  expect(calls.mock.calls.some(([path]) => String(path).includes('metrics'))).toBe(false)
})
