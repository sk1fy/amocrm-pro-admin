import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PartnerApp } from './PartnerApp'
import { safeUrl } from './ui'
import type { Partner, Scope, Wallet } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})
function api({ logged = true, pro = false, offline = false, promosUnavailable = false } = {}) {
  const me: Partner = {
    id: 'test',
    name: 'Пример',
    inn: '0123456789',
    phones: ['70000000000'],
    pro,
    trial_available: !pro,
    accounting_email: '',
  }
  const scope: Scope = {
    observed_at: '2026-01-01',
    accounts: [
      {
        id: '111',
        domain: 'domain',
        users: 4,
        amo_until: '2027-06-01',
        subscription_available: pro,
        admins: [
          { name: 'Администратор аккаунта', email: 'admin@example.invalid', phone: '+70000000002' },
        ],
      },
    ],
    products: [
      {
        name: 'Проверка',
        id: '1',
        tier: 'TOP',
        price_rub: 10000,
        category: 'Аналитика',
        description: 'Статистика результатов',
      },
    ],
    installations: [
      {
        account_id: '111',
        product_id: '1',
        episode_id: 'abc',
        price_rub: 5000,
        trial_available: true,
        approval_required: false,
        renewal: false,
        installed_at: '2026-01-01',
      },
    ],
  }
  const wallet: Wallet = {
    balance: 0,
    promos_unavailable: promosUnavailable,
    clients: [],
    promos: [],
    orders: [],
    operations: [],
    requests: [],
  }
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toMatch(/^\/api\/v1\/partners\//)
    const path = url.split('/').pop()
    if (init.method === 'POST') {
      if (path === 'login') logged = true
      if (path === 'logout') logged = false
      return Response.json({ ok: true })
    }
    if (!logged) return new Response(null, { status: 401 })
    if (path === 'scope' && offline) return new Response(null, { status: 503 })
    return Response.json(path === 'me' ? me : path === 'scope' ? scope : wallet)
  })
  vi.stubGlobal('fetch', request)
  return request
}
it('isolates login, refreshes partner data and clears the session on logout', async () => {
  const request = api({ logged: false })
  render(<PartnerApp />)
  fireEvent.change(await screen.findByLabelText('Телефон'), { target: { value: '70000000000' } })
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'example' } })
  fireEvent.click(screen.getByText('Войти'))
  expect(await screen.findByText('Проверка')).toBeInTheDocument()
  expect(request).toHaveBeenCalledWith(
    '/api/v1/partners/login',
    expect.objectContaining({
      headers: expect.objectContaining({
        'X-Requested-With': 'admin-ui',
        'Idempotency-Key': expect.any(String),
      }),
    }),
  )
  fireEvent.click(screen.getByText('Выйти'))
  await screen.findByText('Войти')
  expect(screen.queryByText('Проверка')).not.toBeInTheDocument()
})
it('filters by URL, locks sensitive data and leaves notification controls inert', async () => {
  const request = api()
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'other' } })
  expect(location.search).toContain('q=other')
  expect(screen.queryByText('Проверка')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  expect(screen.queryByText('Администратор аккаунта')).not.toBeInTheDocument()
  expect(screen.queryByText(/admin@example.invalid/)).not.toBeInTheDocument()
  expect(screen.getAllByText('PRO')).toHaveLength(5)
  fireEvent.click(screen.getByRole('link', { name: /Уведомления/ }))
  expect(screen.getByText('Подключить Telegram')).toBeDisabled()
  expect(screen.getByText('Подключить Max')).toBeDisabled()
  for (const control of screen.getAllByRole('switch')) expect(control).toBeDisabled()
  expect(request.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0)
})
it('keeps wallet available on platform errors and submits promo intents', async () => {
  const request = api({ offline: true, pro: true })
  render(<PartnerApp />)
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('link', { name: /Промокоды/ }))
  fireEvent.change(await screen.findByLabelText('Новый промокод'), {
    target: { value: 'sample-code' },
  })
  fireEvent.click(screen.getByText('Создать'))
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/api/v1/partners/promo',
      expect.objectContaining({ body: JSON.stringify({ code: 'SAMPLE-CODE' }) }),
    ),
  )
})
it('only accepts external HTTPS links without credentials', () => {
  expect(safeUrl('javascript:alert(1)')).toBeUndefined()
  expect(safeUrl('https://user@example.invalid')).toBeUndefined()
  expect(safeUrl('https://example.invalid/install')).toBe('https://example.invalid/install')
})

it('requires confirmation before requesting an eligible subscription for the current episode', async () => {
  const request = api({ pro: true })
  vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true))
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  expect(screen.getByText('+70000000002 · admin@example.invalid')).toBeInTheDocument()
  const grant = screen.getByText('Выдать подписку')
  fireEvent.click(grant)
  expect(request.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0)
  fireEvent.click(grant)
  await screen.findByText('Партнёрская подписка выдана.')
  expect(request).toHaveBeenCalledWith(
    '/api/v1/partners/subscription',
    expect.objectContaining({ body: JSON.stringify({ episode_id: 'abc' }) }),
  )
})
it('distinguishes unavailable promo records from an empty directory', async () => {
  api({ promosUnavailable: true })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Мои клиенты/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('временно недоступны')
  expect(screen.queryByText('Клиентов по промокодам пока нет.')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: /^Бонусы и операции/ }))
  expect(screen.getByText('Бонусный баланс')).toBeInTheDocument()
})

it('recovers an uncertain checkout with the same key and payload after a reload', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
  sessionStorage.clear()
  const mocked = api()
  const handle = mocked.getMockImplementation()!
  const attempts: RequestInit[] = []
  mocked.mockImplementation(async (url, init) => {
    if (url.endsWith('/order')) {
      attempts.push(init)
      if (attempts.length === 1) throw new Error('lost response')
    }
    return handle(url, init)
  })
  const view = render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('button', { name: 'Оплатить' }))
  fireEvent.click(screen.getByRole('button', { name: /Запросить оплату ·/ }))
  await screen.findByText('Повторить исходный запрос')
  view.unmount()
  render(<PartnerApp />)
  fireEvent.click(await screen.findByText('Повторить исходный запрос'))
  await screen.findByText(/Запрос обработан/)
  expect(attempts).toHaveLength(2)
  expect(attempts[1].body).toBe(attempts[0].body)
  expect(new Headers(attempts[1].headers).get('Idempotency-Key')).toEqual(
    new Headers(attempts[0].headers).get('Idempotency-Key'),
  )
  expect(sessionStorage.getItem('partners.order.test')).toBeNull()
})

it('filters published products by exact category and words in the description', async () => {
  api()
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Наши виджеты/ }))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Аналитика' } })
  expect(new URLSearchParams(location.search).get('category')).toBe('Аналитика')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'РЕЗУЛЬТАТ' } })
  expect(screen.getByText('Статистика результатов')).toBeInTheDocument()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'неизвестно' } })
  expect(screen.queryByText('Статистика результатов')).not.toBeInTheDocument()
})
