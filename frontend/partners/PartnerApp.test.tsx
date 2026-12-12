import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { PartnerApp } from './PartnerApp'
import { safeUrl } from './ui'
import type { Partner, Scope, Wallet } from './api'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})
function api({
  logged = true,
  pro = false,
  offline = false,
  promosUnavailable = false,
  proUntil = '',
  balance = 0,
  orders = [] as Wallet['orders'],
} = {}) {
  const me: Partner = {
    id: 'test',
    name: 'Пример',
    inn: '0123456789',
    phones: ['70000000000'],
    pro,
    trial_available: !pro,
    pro_until: proUntil || null,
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
    balance,
    promos_unavailable: promosUnavailable,
    clients: [],
    promos: [],
    orders,
    operations: [],
    requests: [],
  }
  const request = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toMatch(/^\/api\/v1\/partners\//)
    const path = url.split('/').pop()
    if (init.method === 'POST') {
      if (path === 'pro-trial') {
        me.pro = true
        me.trial_available = false
        me.pro_until = '2026-11-20T12:00:00Z'
      }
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
  const phone = await screen.findByLabelText('Телефон')
  expect(phone).toHaveAttribute('type', 'tel')
  expect(screen.getByText('Вход для партнёров')).toBeVisible()
  expect(screen.getByRole('link', { name: '+7 (921) 437-78-86' })).toHaveAttribute(
    'href',
    'tel:+79214377886',
  )
  expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Запомнить устройство' })).not.toBeChecked()
  fireEvent.change(phone, { target: { value: ' 70000000000 ' } })
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'example' } })
  fireEvent.click(screen.getByText('Войти'))
  expect(await screen.findByText('Проверка')).toBeInTheDocument()
  expect(request).toHaveBeenCalledWith(
    '/api/v1/partners/login',
    expect.objectContaining({
      body: JSON.stringify({ phone: '70000000000', password: 'example', remember_device: false }),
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
it('opts in to a remembered partner session only when selected', async () => {
  const request = api({ logged: false })
  render(<PartnerApp />)
  fireEvent.change(await screen.findByLabelText('Телефон'), { target: { value: '70000000000' } })
  fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'example' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Запомнить устройство' }))
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }))
  await screen.findByText('Проверка')
  expect(request).toHaveBeenCalledWith(
    '/api/v1/partners/login',
    expect.objectContaining({
      body: JSON.stringify({ phone: '70000000000', password: 'example', remember_device: true }),
    }),
  )
  fireEvent.click(screen.getByText('Выйти'))
  expect(await screen.findByRole('checkbox', { name: 'Запомнить устройство' })).not.toBeChecked()
})
it('shows the partner login error in the shared form and lets the user retry', async () => {
  const request = api({ logged: false })
  render(<PartnerApp />)
  const phone = await screen.findByLabelText('Телефон')
  const password = screen.getByLabelText('Пароль')
  fireEvent.change(phone, { target: { value: '70000000000' } })
  fireEvent.change(password, { target: { value: 'example' } })
  fireEvent.click(screen.getByRole('button', { name: 'Показать пароль' }))
  expect(password).toHaveAttribute('type', 'text')
  fireEvent.click(screen.getByRole('button', { name: 'Скрыть пароль' }))
  expect(password).toHaveAttribute('type', 'password')
  request.mockResolvedValueOnce(new Response(null, { status: 401 }))
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте телефон и пароль.')
  expect(phone).toHaveValue('70000000000')
  fireEvent.click(screen.getByRole('button', { name: 'Войти' }))
  expect(await screen.findByText('Проверка')).toBeInTheDocument()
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

it('opens the same PRO drawer from both controls and carries the preview into checkout', async () => {
  vi.setSystemTime(new Date('2026-11-06T12:00:00Z'))
  const request = api({ balance: 5000 })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('button', { name: 'Условия PRO' }))
  const drawer = within(screen.getByRole('dialog', { name: 'PRO-кабинет' }))
  expect(drawer.getByText('Что даёт PRO')).toBeInTheDocument()
  expect(drawer.getByText(/20\.11\.2026/)).toBeInTheDocument()
  expect(drawer.getByText('06.11.2027')).toBeInTheDocument()
  expect(drawer.getByText('15 000 ₽')).toBeInTheDocument()
  fireEvent.click(drawer.getByRole('button', { name: 'Закрыть' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Подключить PRO/ }))
  const reopened = within(screen.getByRole('dialog', { name: 'PRO-кабинет' }))
  fireEvent.click(reopened.getByRole('button', { name: /Подключить за 20\s000\s₽/ }))
  const checkout = within(screen.getByRole('dialog', { name: 'PRO-кабинет на год' }))
  expect(checkout.getByRole('spinbutton')).toHaveValue(5000)
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(request.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0)
  fireEvent.click(checkout.getByRole('button', { name: /Запросить оплату · 15\s000\s₽/ }))
  await screen.findByText(/Заказ принят/)
  const orders = request.mock.calls.filter(([url]) => url.endsWith('/order'))
  expect(orders).toHaveLength(1)
  expect(JSON.parse(String(orders[0][1].body))).toEqual({
    price_rub: 20000,
    method: 'invoice',
    bonus: 5000,
  })
})

it('starts the one-time PRO trial only after the explicit trial action', async () => {
  vi.setSystemTime(new Date('2026-11-06T12:00:00Z'))
  const request = api()
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('button', { name: /Подключить PRO/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Попробовать 14 дней' }))
  await screen.findByRole('button', { name: /Продлить PRO/ })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(
    request.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => url),
  ).toEqual(['/api/v1/partners/pro-trial'])
  fireEvent.click(screen.getByRole('button', { name: /Продлить PRO/ }))
  const dialog = screen.getByRole('dialog', { name: 'PRO-кабинет' })
  expect(dialog).toHaveTextContent('20.11.2027')
  expect(within(dialog).queryByRole('button', { name: /Попробовать/ })).not.toBeInTheDocument()
})

it('renews from the active expiry and caps the bonus discount at the annual price', async () => {
  vi.setSystemTime(new Date('2027-12-01T12:00:00Z'))
  api({ pro: true, proUntil: '2028-02-29T12:00:00Z', balance: 25000 })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('button', { name: /Продлить PRO/ }))
  const dialog = screen.getByRole('dialog', { name: 'PRO-кабинет' })
  expect(dialog).toHaveTextContent('28.02.2029')
  expect(within(dialog).getByText('0 ₽')).toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: /Продлить за/ }))
  expect(screen.getByRole('spinbutton')).toHaveValue(20000)
  expect(screen.getByRole('button', { name: 'Оплатить бонусами' })).toBeInTheDocument()
})

it('keeps an open PRO invoice in place of a second checkout', async () => {
  api({
    orders: [
      {
        id: 'open',
        created_at: '2026-11-02',
        expires_at: null,
        title: 'PRO',
        amount: 20000,
        bonus: 0,
        method: 'invoice',
        status: 'pending',
      },
    ],
  })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  expect(screen.getByRole('link', { name: 'Заказ PRO в обработке' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Подключить PRO/ })).not.toBeInTheDocument()
})

it('keeps demo orders, trial and promo changes entirely within the tab', async () => {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url)
      if (!url.endsWith('/me')) throw new Error('unexpected live API')
      return Response.json({
        id: 'practice',
        cabinet_type: 'test',
        name: 'Учебный',
        pro: false,
        trial_available: false,
        phones: ['70000000001'],
        inn: '0000000000',
      })
    }),
  )
  const view = render(<PartnerApp />)
  await screen.findByText('demo-stroy')
  expect(screen.getByText(/Клиенты и оплаты вымышлены/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Условия PRO' }))
  fireEvent.click(screen.getByText('Попробовать 14 дней'))
  await screen.findByRole('button', { name: /Продлить PRO/ })
  fireEvent.click(screen.getByRole('link', { name: /^Промокоды/ }))
  fireEvent.change(screen.getByLabelText('Новый промокод'), { target: { value: 'LOCAL' } })
  fireEvent.click(screen.getByText('Создать'))
  await screen.findByText('LOCAL')
  fireEvent.click(screen.getByRole('link', { name: /^Мои виджеты/ }))
  fireEvent.click(screen.getAllByRole('button', { name: 'Оплатить' })[0])
  fireEvent.click(screen.getByText('Имитировать оплату'))
  await screen.findByText('Тестовая оплата выполнена. Деньги не списаны.')
  expect(sessionStorage.getItem('partners.order.practice')).toBeNull()
  view.unmount()
  history.replaceState(null, '/', '/?section=promos')
  render(<PartnerApp />)
  await screen.findByText('CRM-DEMO')
  expect(screen.queryByText('LOCAL')).toBeNull()
  expect(screen.getByLabelText('Новый промокод')).toBeDisabled()
  expect(new Set(calls)).toEqual(new Set(['/api/v1/partners/me']))
})
