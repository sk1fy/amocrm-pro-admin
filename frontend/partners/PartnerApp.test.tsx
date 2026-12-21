import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  localStorage.removeItem('partners.compact')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})
function api({
  stale = false,
  source = true,
  licenseHistory = [] as Scope['accounts'][number]['license_history'],
  logged = true,
  pro = false,
  offline = false,
  promosUnavailable = false,
  proUntil = '',
  accountCount = 1,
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
        license_history: licenseHistory,
        market_at: '2026-01-01T12:00:00Z',
        has_widget_source: source,
        inventory_stale: stale,
        id: '111',
        domain: 'domain',
        users: 4,
        inventory: [
          {
            name: 'Пример CRM',
            active: true,
            first_seen_at: '2026-01-05T12:00:00Z',
            removal_observed_at: '2026-02-04T12:00:00Z',
          },
          {
            name: 'Почта',
            active: false,
            first_seen_at: '2026-01-08T12:00:00Z',
            removal_observed_at: '2026-03-09T12:00:00Z',
          },
        ],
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
  if (accountCount > 1) {
    const first = scope.installations[0]
    scope.installations.push({ ...first, episode_id: 'duplicate-account' })
    for (let i = 1; i < accountCount; i++) {
      scope.installations.push({ ...first, account_id: 'fixture-' + i, episode_id: 'extra-' + i })
    }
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
      if (path === 'notifications') {
        const body = JSON.parse(String(init.body))
        me.notifications = { [body.topic]: body.enabled }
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
it('filters by URL, locks sensitive data and locks four PRO notifications', async () => {
  const request = api()
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'other' } })
  expect(location.search).toContain('q=other')
  expect(screen.queryByText('Проверка')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  expect(screen.queryByText('Администратор аккаунта')).not.toBeInTheDocument()
  expect(screen.queryByText(/admin@example.invalid/)).not.toBeInTheDocument()
  expect(screen.getAllByRole('cell')[3]).toHaveTextContent(/^4$/)
  expect(screen.getAllByText('PRO')).toHaveLength(1)
  fireEvent.click(screen.getByText('1 админ'))
  const admins = within(screen.getByRole('dialog', { name: 'Администраторы аккаунта' }))
  expect(admins.getByText('admin@example.invalid')).toBeVisible()
  expect(admins.getByText('Администратор аккаунта')).toBeVisible()
  fireEvent.click(admins.getByText('Закрыть'))
  expect(screen.getAllByRole('cell')[6]).toHaveTextContent('PRO')
  expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('Аккаунт')
  fireEvent.click(screen.getByRole('link', { name: /Уведомления/ }))
  expect(screen.getByText('Подключить Telegram')).toBeDisabled()
  expect(screen.getByText('Подключить Max')).toBeDisabled()
  expect(screen.getAllByRole('switch').filter((x) => x.hasAttribute('disabled'))).toHaveLength(4)
  expect(screen.getByRole('switch', { name: /Изменилось число/ })).toBeDisabled()
  expect(screen.queryByRole('switch', { name: /Заканчивается PRO/ })).toBeNull()
  expect(screen.getByText('Всегда')).toBeVisible()
  expect(screen.getByText(/21:00.*09:00.*Москве/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /Подробнее — Новый клиент/ }))
  expect(screen.getByText(/Доступно с PRO. Имя/)).toBeVisible()
  fireEvent.click(screen.getByRole('switch', { name: /Новый клиент/ }))
  expect(screen.getByRole('switch', { name: /Начисления/ })).toBeDisabled()
  expect(screen.getByRole('switch', { name: /Установка виджета/ })).toBeEnabled()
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
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  expect(screen.queryByText('admin@example.invalid')).not.toBeInTheDocument()
  expect(screen.getAllByRole('columnheader')[3]).toHaveTextContent('Пользователи')
  expect(screen.getAllByRole('cell')[3]).toHaveTextContent(/^4$/)
  expect(screen.getAllByRole('cell')[3]).not.toHaveTextContent('Пользователей')
  fireEvent.click(screen.getByText('1 админ'))
  const drawer = screen.getByRole('dialog', { name: 'Администраторы аккаунта' })
  expect(within(drawer).getByText('admin@example.invalid')).toBeInTheDocument()
  fireEvent.click(within(drawer).getByText('Закрыть'))
  fireEvent.click(screen.getByText('Показать'))
  const inventory = screen.getByRole('dialog', { name: 'Виджеты в аккаунте' })
  expect(within(inventory).getByText('Почта')).toBeInTheDocument()
  expect(within(inventory).getByText('Разработчик')).toBeVisible()
  expect(within(inventory).getByText('05.01.2026')).toBeVisible()
  expect(within(inventory).queryByText('04.02.2026')).toBeNull()
  expect(within(inventory).getByText('08.01.2026')).toBeVisible()
  expect(within(inventory).getByText('09.03.2026')).toBeVisible()
  expect(within(inventory).getByText('Был раньше')).toBeInTheDocument()
  fireEvent.click(within(inventory).getByText('Закрыть'))
  const grant = screen.getByText('Выдать подписку')
  fireEvent.click(grant)
  const modal = () => within(screen.getByRole('dialog', { name: 'Партнёрская подписка' }))
  expect(modal().getByText('domain')).toBeVisible()
  expect(modal().getByText('01.06.2027')).toBeVisible()
  expect(modal().getByText('Проверка')).toBeVisible()
  fireEvent.click(modal().getByText('Отмена'))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(request.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0)
  fireEvent.click(grant)
  fireEvent.click(modal().getByText('Выдать подписку'))
  await screen.findByText(/Для domain доступны все TOP-виджеты до 01.06.2027/)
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
  expect(drawer.getByText('До 15 аккаунтов')).toBeVisible()
  expect(drawer.getByText('Партнёрская подписка на все TOP')).toBeVisible()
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
  await waitFor(() => expect(screen.getByRole('button', { name: /Продлить PRO/ })).toBeEnabled())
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
  expect(screen.getByText('Аккаунтов 10 · В тарифе 3')).toBeVisible()
  expect(screen.getByText('Сверх лимита 7')).toBeVisible()
  const locked = () => screen.getAllByText('Сверх лимита')
  expect(locked()).toHaveLength(7)
  fireEvent.click(screen.getByRole('link', { name: 'Аккаунты' }))
  expect(locked()).toHaveLength(7)
  expect(within(screen.getByText('demo-mebel').closest('tr')!).queryByRole('button')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Ваши виджеты · demo-stroy' }))
  const own = within(screen.getByRole('dialog', { name: 'Ваши виджеты' }))
  expect(own.getAllByText('Сделки клиента')).toHaveLength(2)
  expect(own.getByText('Сделки по телефону')).toBeVisible()
  fireEvent.click(own.getByRole('button', { name: 'Закрыть' }))
  fireEvent.click(screen.getByRole('link', { name: 'Мои клиенты' }))
  expect(locked()).toHaveLength(7)
  expect(screen.queryByText('Роман')).toBeNull()
  expect(screen.getByText('Промокод и телефон')).toBeVisible()
  fireEvent.click(screen.getByRole('link', { name: 'Мои виджеты' }))
  expect(screen.getByText(/Клиенты и оплаты вымышлены/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Условия PRO' }))
  fireEvent.click(screen.getByText('Попробовать 14 дней'))
  await waitFor(() => expect(screen.getByRole('button', { name: /Продлить PRO/ })).toBeEnabled())
  fireEvent.click(screen.getByRole('link', { name: /^Промокоды/ }))
  expect(screen.queryByText(/Пробный PRO подключён/)).toBeNull()
  expect(screen.getByText('Пробный PRO')).toBeVisible()
  expect(screen.getByText('Аккаунтов 10 · В тарифе 15')).toBeVisible()
  expect(screen.getByText('выключен', { selector: 'span[data-tone="off"]' })).toBeVisible()
  fireEvent.change(screen.getByLabelText('Новый промокод'), { target: { value: 'LOCAL' } })
  fireEvent.click(screen.getByText('Создать'))
  await screen.findByText('LOCAL')
  fireEvent.change(screen.getByLabelText('Новый промокод'), { target: { value: 'local' } })
  expect(screen.getByText('Создать')).toBeDisabled()
  expect(screen.getByText(/Такой промокод уже есть/)).toBeInTheDocument()
  for (let i = 0; i < 6; i++) {
    fireEvent.change(screen.getByLabelText('Новый промокод'), { target: { value: 'TEST-' + i } })
    fireEvent.click(screen.getByText('Создать'))
    await screen.findByText('TEST-' + i)
  }
  expect(screen.getByText('Создать')).toBeDisabled()
  expect(screen.getByLabelText('Новый промокод')).toBeDisabled()
  fireEvent.click(screen.getByRole('link', { name: /^Мои виджеты/ }))
  fireEvent.click(screen.getAllByRole('button', { name: 'Оплатить' })[0])
  fireEvent.click(screen.getByText('Имитировать оплату'))
  await screen.findByText('Тестовая оплата выполнена. Деньги не списаны.')
  fireEvent.click(screen.getByText('Показать 20 аккаунтов'))
  await screen.findByText('Сверх лимита 5')
  for (const size of [3, 5]) {
    fireEvent.click(screen.getByText('Докупить места'))
    fireEvent.click(screen.getByText('Выбрать +' + size))
    fireEvent.click(screen.getByText('Имитировать оплату'))
    await screen.findByText('Аккаунтов 20 · В тарифе ' + (size === 3 ? 18 : 23))
    expect(screen.queryAllByText('Сверх лимита')).toHaveLength(size === 3 ? 2 : 0)
  }
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  expect(screen.getByText('Выдано · 3')).toBeVisible()
  expect(screen.getByText('Из них сверх лимита · 2')).toBeVisible()
  expect(screen.getByText('Приостановлена')).toBeVisible()
  fireEvent.click(screen.getByText('Завершить PRO'))
  await screen.findByText('Сверх лимита 17')
  fireEvent.click(screen.getByRole('link', { name: /^Наши виджеты/ }))
  expect(screen.getByText('После модерации')).toBeDisabled()
  expect(screen.getByText('Недоступно')).toBeDisabled()
  fireEvent.click(screen.getAllByText('Установить')[0])
  expect(screen.getByText(/Установка смоделирована/)).toBeVisible()
  fireEvent.click(screen.getByText('Закрыть'))
  fireEvent.click(screen.getByRole('link', { name: /^Бонусы и операции/ }))
  fireEvent.click(screen.getByText('Пример УПД'))
  expect(screen.getByText(/Документ не имеет/)).toBeVisible()
  fireEvent.click(screen.getByText('Закрыть'))
  fireEvent.click(screen.getAllByText('Имитировать истечение')[0])
  await waitFor(() => expect(screen.getAllByText('Отменить')).toHaveLength(1))
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true)
  fireEvent.click(screen.getByText('Отменить'))
  await screen.findByText('Неоплаченных счетов и ссылок нет.')
  expect(sessionStorage.getItem('partners.order.practice')).toBeNull()
  view.unmount()
  history.replaceState(null, '/', '/?section=promos')
  render(<PartnerApp />)
  await screen.findByText('CRM-DEMO')
  expect(screen.queryByText('LOCAL')).toBeNull()
  expect(screen.getByLabelText('Новый промокод')).toBeDisabled()
  expect(new Set(calls)).toEqual(new Set(['/api/v1/partners/me']))
})

it('persists a PRO preference through the partner profile', async () => {
  const request = api({ pro: true })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /Уведомления/ }))
  const billing = screen.getByRole('switch', { name: /Начисления/ })
  expect(billing).toHaveAttribute('aria-checked', 'false')
  expect(screen.getAllByRole('switch').every((x) => !x.hasAttribute('disabled'))).toBe(true)
  request.mockClear()
  fireEvent.click(billing)
  await waitFor(() => expect(billing).toHaveAttribute('aria-checked', 'true'))
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/v1/partners/notifications',
    '/api/v1/partners/me',
  ])
  expect(request).toHaveBeenCalledWith(
    '/api/v1/partners/notifications',
    expect.objectContaining({ body: JSON.stringify({ topic: 'billing', enabled: true }) }),
  )
})

it.each([false, true])('opens amoCRM license changes for pro=%s', async (pro) => {
  api({
    pro,
    licenseHistory: [
      {
        id: 'change',
        observed_at: '2026-06-01T12:00:00Z',
        previous_until: '2026-06-01T12:00:00Z',
        license_until: '2027-06-01T12:00:00Z',
        duration_months: 12,
        renewal_channel: 'direct',
      },
    ],
  })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  fireEvent.click(screen.getByRole('button', { name: 'история' }))
  const panel = within(screen.getByRole('dialog', { name: 'История «amoCRM до»' }))
  expect(panel.getByText('domain · ID 111')).toBeVisible()
  expect(panel.getByText('+12 мес.')).toBeVisible()
  expect(panel.getByRole('cell', { name: 'напрямую' })).toBeVisible()
  fireEvent.click(panel.getByRole('button', { name: 'Закрыть' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})
it.each([
  [[], 'Изменений пока не было.'],
  [null, 'История пока недоступна.'],
] as const)('distinguishes license history %j', async (history, message) => {
  api({ licenseHistory: history ? [] : null })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  fireEvent.click(screen.getByRole('button', { name: 'история' }))
  expect(screen.getByText(message)).toBeVisible()
})

it('covers all TOP installations on the selected account without shortening longer access', async () => {
  const { examples, simulate } = await import('./practice')
  const data = examples({
    id: 'partner',
    name: 'Демо',
    inn: '0000000000',
    phones: [],
    pro: false,
    trial_available: true,
    accounting_email: null,
  })
  data.partner.pro = true
  const { accounts, installations } = data.scope
  const target = accounts[1]
  const base = installations[1]
  const add = (product_id: string, paid_until = base.paid_until) =>
    installations.push({ ...base, product_id, episode_id: product_id, paid_until })
  const start = installations.length
  add('deals')
  add('calls', '2099-01-01')
  add('activity')
  add('age')
  const command = { path: 'subscription', body: { episode_id: 'activity' } } as const
  const result = simulate(data, command)
  const updated = result.scope.installations
  for (const item of [updated[1], updated[start]])
    expect(item).toMatchObject({
      status: 'Подписка',
      paid_until: target.amo_until,
      price_rub: null,
      trial_available: false,
    })
  expect(updated[start + 1].paid_until).toBe('2099-01-01')
  expect(updated.slice(start + 2)).toEqual(installations.slice(start + 2))
  expect(updated[0]).toEqual(installations[0])
  expect(() => simulate(result, command)).toThrow('Подписка недоступна')
})

it.each([true, false])('separates stale inventory from missing source (%s)', async (source) => {
  api({ pro: true, stale: true, source })
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  fireEvent.click(screen.getByRole('link', { name: /^Аккаунты/ }))
  fireEvent.click(screen.getByText('Показать'))
  const drawer = within(screen.getByRole('dialog', { name: 'Виджеты в аккаунте' }))
  expect(drawer.getAllByText('Неизвестно')).toHaveLength(2)
  expect(drawer.queryByText(/Установлено сейчас/)).toBeNull()
  expect(drawer.getByText(/Последнее обновление: 01.01.2026/)).toBeVisible()
  expect(drawer.getByText('09.03.2026')).toBeVisible()
  expect(!!drawer.queryByText(/нет активного виджета Ракурса/)).toBe(!source)
})

it('keeps all seven sections named and counted when the menu is collapsed', async () => {
  api()
  render(<PartnerApp />)
  await screen.findByText('Проверка')
  const nav = within(screen.getByRole('navigation', { name: 'Кабинет партнёра' }))
  fireEvent.click(screen.getByRole('button', { name: 'Свернуть меню' }))
  expect(nav.getAllByRole('link')).toHaveLength(7)
  for (const link of nav.getAllByRole('link')) {
    expect(link).toHaveAccessibleName(link.title)
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  }
  const accounts = nav.getByRole('link', { name: 'Аккаунты' })
  expect(accounts.querySelector('em')).toHaveTextContent('1')
  fireEvent.click(accounts)
  expect(accounts).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('button', { name: 'Развернуть меню' }))
  expect(screen.getByRole('button', { name: 'Свернуть меню' })).toHaveAttribute(
    'aria-expanded',
    'true',
  )
})

it('updates the displayed PRO limit at expiry without a reload', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-11-06T20:59:59Z'))
  api({ pro: true, proUntil: '2026-11-06T21:00:01Z' })
  render(<PartnerApp />)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
  })
  expect(screen.getByText(/До 07.11.2026 · осталось 1/)).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(600)
  })
  expect(screen.getByText(/срок сегодня/)).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200)
  })
  expect(screen.getByText(/PRO закончился 07.11.2026/)).toBeVisible()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50)
  })
  expect(screen.getByText('Аккаунтов 1 · В тарифе 3')).toBeVisible()
})

it.each([
  [false, 3, 3],
  [false, 4, 3],
  [true, 15, 15],
  [true, 16, 15],
] as const)(
  'counts distinct account IDs at tariff boundaries (PRO %s, accounts %i)',
  async (pro, accountCount, limit) => {
    api({ pro, accountCount })
    render(<PartnerApp />)
    await screen.findByText('Аккаунтов ' + accountCount + ' · В тарифе ' + limit)
    expect(!!screen.queryByText('Сверх лимита 1')).toBe(accountCount > limit)
    expect(!!screen.queryByText(/Пакеты \+3 и \+5/)).toBe(pro)
  },
)
