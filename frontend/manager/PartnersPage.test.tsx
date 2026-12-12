import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { resetApiSession } from '../src/api/client'
import { ManagerApp } from './ManagerApp'
import { PartnersPage } from './PartnersPage'
import { getPartner } from './partnersApi'
import { PartnerPayments } from './PartnerPayments'

const id = '535dfcc0-062c-42a2-88bd-e8906924da27'
const partner = {
  id,
  name: 'Партнёр',
  inn: '9900000017',
  email: 'partner@example.invalid',
  contact: 'Иван',
  phones: ['70000000001'],
  enabled: true,
  pro: false,
  accounting_email: '',
  trial_until: null,
  paid_pro_until: null,
  last_login_at: null,
}
const order = {
  id,
  title: 'Доступ',
  amount: 750,
  bonus: 250,
  method: 'card',
  status: 'pending' as const,
  created_at: '2026-11-01T00:00:00Z',
  url: 'https://pay.example.invalid/test',
  expires_at: null,
  document_url: '',
}
const wallet = {
  balance: 45,
  orders: [order],
  requests: [
    { episode_id: id, title: 'Запрос', created_at: order.created_at, status: 'pending' as const },
  ],
}
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
const installation = {
  episode_id: id,
  account_id: '101',
  domain: 'fixture-1',
  account: 'Компания',
  widget: 'Задачи',
  tier: 'TOP',
  status: 'Тест',
  paid_until: '2026-11-09T10:00:00Z',
  installed_at: order.created_at,
}
const summary = {
  partner,
  revenue: 750,
  payments: 1,
  last_payment: order.created_at,
  last_amount: 750,
  top_until: null,
  last_widget_payment: null,
  observed_at: order.created_at,
  installations: [installation],
  requests: [],
}
const overview = { items: [summary], next_cursor: '' }
function wrap(children: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </QueryClientProvider>,
  )
}
function page(search: string) {
  const navigate = vi.fn()
  wrap(
    <PartnersPage
      search={search}
      navigate={navigate}
      scope="test"
      onExpired={vi.fn()}
      onForbidden={vi.fn()}
    />,
  )
  return navigate
}
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  resetApiSession()
  window.history.replaceState(null, '', '/managers')
})

it.each(['clients.renew', 'identity.manage'])(
  'denies direct links and hides navigation with just %s',
  async (grant) => {
    window.history.replaceState(null, '', '/managers?section=partners')
    const fetcher = vi.fn(async () => Response.json({ ...partner, grants: [grant] }))
    vi.stubGlobal('fetch', fetcher)
    wrap(<ManagerApp />)
    await screen.findByText('Нет доступа к партнёрам.')
    expect(screen.queryByRole('link', { name: 'Партнёры' })).not.toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)
  },
)

it('collects the full directory before sorting, resets pagination and preserves unrelated URL state', async () => {
  const fetcher = vi.fn(async (path: RequestInfo | URL) =>
    Response.json(
      String(path).includes('cursor=')
        ? { items: [], next_cursor: '' }
        : { ...overview, next_cursor: id },
    ),
  )
  vi.stubGlobal('fetch', fetcher)
  const navigate = page('section=partners&partner_page=3&clients_q=test')
  await screen.findByRole('link', { name: partner.name })
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/managers/partners/overview?cursor=' + id + '&limit=100',
    expect.anything(),
  )
  fireEvent.change(screen.getByLabelText('Поиск партнёра'), { target: { value: '7700' } })
  expect(navigate).toHaveBeenLastCalledWith('section=partners&clients_q=test&partner_search=7700')
  fireEvent.change(screen.getByRole('combobox', { name: /Сортировка/ }), {
    target: { value: 'money' },
  })
  expect(navigate).toHaveBeenLastCalledWith('section=partners&clients_q=test&partner_sort=money')
})
it('reviews a pending request on the overview and hides resolved ones by default', async () => {
  const accept = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const posts: RequestInit[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      if (init.method === 'POST') {
        posts.push(init)
        expect(path).toBe('/api/v1/managers/partners/' + id + '/review')
        return Response.json({ ok: true })
      }
      return Response.json({
        items: [
          {
            ...summary,
            requests: [{ ...wallet.requests[0], status: posts.length ? 'approved' : 'pending' }],
          },
        ],
        next_cursor: '',
      })
    }),
  )
  const navigate = page('section=partners')
  const button = await screen.findByText('Разрешить')
  fireEvent.click(button)
  expect(posts).toHaveLength(0)
  fireEvent.click(button)
  fireEvent.click(await screen.findByText('Решённые: 1'))
  expect(accept).toHaveBeenCalledTimes(2)
  expect(JSON.parse(String(posts[0].body))).toEqual({ episode_id: id, approved: true })
  expect(navigate).toHaveBeenCalledWith('section=partners&partner_resolved=1')
})
it('filters out free widgets and records a reminder for the selected paid period only', async () => {
  const posts: RequestInit[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      if (init.method === 'POST') {
        posts.push(init)
        expect(path).toBe('/api/v1/managers/partners/' + id + '/reminder')
        return Response.json({ ok: true })
      }
      return Response.json({
        items: [
          {
            ...summary,
            installations: [installation, { ...installation, tier: 'FREE', widget: 'Бесплатный' }],
          },
        ],
        next_cursor: '',
      })
    }),
  )
  const navigate = page('section=partners&partner_tab=widgets&partner_period=all')
  fireEvent.click(await screen.findByText('Напомнил'))
  await waitFor(() => expect(posts).toHaveLength(1))
  expect(JSON.parse(String(posts[0].body))).toEqual({
    episode_id: id,
    paid_until: installation.paid_until,
  })
  expect(screen.queryByText('Бесплатный')).toBeNull()
  fireEvent.click(screen.getByText('≤ 7 дней'))
  expect(navigate).toHaveBeenCalledWith('section=partners&partner_tab=widgets&partner_period=7')
})

it('creates a partner with a generated password that never enters the URL', async () => {
  const fetcher = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) =>
    Response.json(init?.method === 'POST' ? partner : overview),
  )
  vi.stubGlobal('fetch', fetcher)
  const navigate = page('section=partners&partner_id=new')
  for (const [label, value] of [
    ['Название', partner.name],
    ['ИНН', partner.inn],
    ['Контакт', partner.contact],
    ['Почта', partner.email],
    ['Телефон — логин', partner.phones[0]],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByText('Добавить партнёра'))
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('section=partners&partner_id=' + id))
  const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(posts).toHaveLength(1)
  expect(posts[0][0]).toBe('/api/v1/managers/partners')
  expect(JSON.parse(String(posts[0][1]?.body))).toEqual({
    name: partner.name,
    contact: partner.contact,
    inn: partner.inn,
    email: partner.email,
    phones: partner.phones,
    enabled: true,
    password: expect.stringMatching(/^.{24}$/),
  })
})

it('requires confirmation and reuses the command UUID after a lost payment response', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const posts: RequestInit[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        expect(path).toBe('/api/v1/managers/partners/' + id + '/payment')
        posts.push(init)
        if (posts.length === 1) throw new Error('offline')
        return Response.json({ ok: true })
      }
      return Response.json(
        String(path).includes('/overview?')
          ? overview
          : String(path).endsWith('/wallet')
            ? wallet
            : partner,
      )
    }),
  )
  page('section=partners&partner_id=' + id)
  const pay = await screen.findByText('Подтвердить оплату')
  fireEvent.click(pay)
  expect(posts).toHaveLength(0)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('750 ₽'))
  fireEvent.click(pay)
  fireEvent.click(await screen.findByText('Повторить запрос'))
  await screen.findByText('Изменения сохранены.')
  expect(posts).toHaveLength(2)
  const first = new Headers(posts[0].headers)
  expect(first.get('Idempotency-Key')).toMatch(/^[a-f0-9-]{36}$/)
  expect(first.get('Idempotency-Key')).toEqual(new Headers(posts[1].headers).get('Idempotency-Key'))
  expect(JSON.parse(String(posts[0].body))).toEqual({ id, action: 'confirm' })
})

it('offers only operations supported by each order state', () => {
  const submit = vi.fn()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const view = render(<PartnerPayments name={partner.name} wallet={wallet} submit={submit} />)
  fireEvent.click(screen.getByText('Разрешить'))
  expect(submit).toHaveBeenCalledWith({
    action: 'review',
    data: { episode_id: id, approved: true },
  })
  const url = 'https://pay.example.invalid/doc'
  fireEvent.change(screen.getByLabelText('Ссылка для оплаты'), { target: { value: url } })
  fireEvent.click(screen.getByText('Передать ссылку'))
  expect(submit).toHaveBeenCalledWith({ action: 'payment', data: { action: 'link', id, url } })
  fireEvent.click(screen.getByText('Отменить заказ'))
  expect(submit).toHaveBeenCalledWith({ action: 'payment', data: { action: 'cancel', id } })
  view.rerender(
    <PartnerPayments
      name={partner.name}
      wallet={{ ...wallet, orders: [{ ...order, status: 'processing' }] }}
      submit={submit}
    />,
  )
  expect(screen.queryByText('Отменить заказ')).not.toBeInTheDocument()
  fireEvent.click(screen.getByText('Повторить проведение'))
  expect(submit).toHaveBeenCalledWith({ action: 'payment', data: { action: 'confirm', id } })
  view.rerender(
    <PartnerPayments
      name={partner.name}
      wallet={{ ...wallet, orders: [{ ...order, status: 'paid' }] }}
      submit={submit}
    />,
  )
  fireEvent.change(screen.getByLabelText('Ссылка на документ'), { target: { value: url } })
  fireEvent.click(screen.getByText('Прикрепить документ'))
  expect(submit).toHaveBeenCalledWith({ action: 'payment', data: { action: 'document', id, url } })
})

it('updates access, extends PRO and grants bonuses with separate keys', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const posts: { url: string; key: string | null; data: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: RequestInfo | URL, init?: RequestInit) => {
      const url = String(path)
      if (init?.method === 'POST') {
        posts.push({
          url,
          key: new Headers(init.headers).get('Idempotency-Key'),
          data: JSON.parse(String(init.body)),
        })
        if (url.endsWith('/bonus')) return Response.json({ ok: true })
      }
      return Response.json(
        url.includes('/overview?') ? overview : url.endsWith('/wallet') ? wallet : partner,
      )
    }),
  )
  page('section=partners&partner_id=' + id)
  fireEvent.click(await screen.findByText('Изменить данные'))
  const password = crypto.randomUUID()
  fireEvent.change(await screen.findByLabelText('Новый пароль'), { target: { value: password } })
  fireEvent.click(screen.getByLabelText('Вход разрешён'))
  fireEvent.click(screen.getByText('Сохранить данные'))
  await screen.findByText('Изменения сохранены.')
  expect(posts[0].data).toMatchObject({ password, enabled: false })
  expect(screen.getByLabelText('Новый пароль')).toHaveValue('')
  fireEvent.click(screen.getByText('Дать тестовый PRO'))
  await screen.findByText('Изменения сохранены.')
  expect(posts[1].data).toEqual({ days: 14 })
  expect(posts[1].url).toBe('/api/v1/managers/partners/' + id + '/trial')
  fireEvent.change(screen.getByLabelText('Бонусы'), { target: { value: '500' } })
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Акция' } })
  fireEvent.click(screen.getByText('Начислить'))
  await screen.findByText('Изменения сохранены.')
  expect(posts[2].data).toEqual({ amount: 500, detail: 'Акция' })
  expect(posts[2].url).toBe('/api/v1/managers/partners/' + id + '/bonus')
  expect(new Set(posts.map((post) => post.key)).size).toBe(3)
})

it('accepts late invoices only and distinguishes rejected orders from processing', () => {
  const submit = vi.fn()
  const view = render(
    <PartnerPayments
      name="Тест"
      wallet={{ ...wallet, orders: [{ ...order, status: 'expired' }] }}
      submit={submit}
    />,
  )
  expect(screen.queryByText('Подтвердить позднюю оплату')).toBeNull()
  view.rerender(
    <PartnerPayments
      name="Тест"
      wallet={{ ...wallet, orders: [{ ...order, status: 'expired', method: 'invoice' }] }}
      submit={submit}
    />,
  )
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByText('Подтвердить позднюю оплату'))
  expect(submit).toHaveBeenCalledWith({ action: 'payment', data: { id, action: 'confirm' } })
  view.rerender(
    <PartnerPayments
      name="Тест"
      wallet={{ ...wallet, orders: [{ ...order, status: 'rejected' }] }}
      submit={submit}
    />,
  )
  expect(screen.queryByText('Повторить проведение')).toBeNull()
  expect(screen.getByText(/Резерв бонусов снят/)).toBeInTheDocument()
})

it('compares the expiration instant within today and retains unknown products without reminders', async () => {
  const now = new Date(2026, 10, 6, 14)
  vi.setSystemTime(now)
  const earlier = new Date(now.getTime() - 3600000).toISOString()
  const later = new Date(now.getTime() + 3600000).toISOString()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        items: [
          {
            ...summary,
            installations: [
              { ...installation, tier: '', widget: '', paid_until: earlier },
              {
                ...installation,
                episode_id: crypto.randomUUID(),
                widget: 'Действующий',
                paid_until: later,
              },
            ],
          },
        ],
        next_cursor: '',
      }),
    ),
  )
  page('section=partners&partner_tab=widgets&partner_period=expired')
  await screen.findByText('истёк сегодня')
  expect(screen.queryByText('Действующий')).toBeNull()
  expect(screen.getByText('Тариф неизвестен')).toBeInTheDocument()
  expect(screen.getByText('Напомнил')).toBeDisabled()
})

it('uses the configured portal in local builds and hides the link when disabled', async () => {
  const read = async (origin: string) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ ...partner, portal_origin: origin })),
    )
    const p = await getPartner(id, new AbortController().signal)
    return p.portal_origin
  }
  expect(await read('https://portal.example.invalid')).toBe('https://portal.example.invalid')
  expect(await read('http://partners.localhost:5175')).toBe(
    window.location.protocol === 'http:' ? 'http://partners.localhost:5175' : '',
  )
  expect(await read('')).toBe('')
  expect(await read('javascript:alert(1)')).toBe('')
})

it('creates a test login without collecting a real INN, email or phone', async () => {
  const fetcher = vi.fn(async (_path: RequestInfo | URL, init?: RequestInit) =>
    Response.json(init?.method === 'POST' ? { ...partner, cabinet_type: 'test' } : overview),
  )
  vi.stubGlobal('fetch', fetcher)
  page('section=partners&partner_id=new')
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Тип кабинета'), { target: { value: 'test' } })
  expect(dialog.queryByLabelText('Телефон — логин')).toBeNull()
  expect(dialog.queryByLabelText('ИНН')).toBeNull()
  fireEvent.change(dialog.getByLabelText('Название'), { target: { value: 'Практика' } })
  fireEvent.click(dialog.getByText('Добавить партнёра'))
  await waitFor(() => expect(fetcher.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(true))
  const post = fetcher.mock.calls.find(([, i]) => i?.method === 'POST')
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    name: 'Практика',
    enabled: true,
    demo: true,
    password: expect.stringMatching(/^.{24}$/),
  })
})
it('identifies the test profile separately and never reads a production wallet', async () => {
  const demo = { ...partner, cabinet_type: 'test' }
  const fetcher = vi.fn(async (path: string) =>
    Response.json(
      path.includes('/overview?')
        ? { items: [{ ...summary, partner: demo, installations: null }], next_cursor: '' }
        : demo,
    ),
  )
  vi.stubGlobal('fetch', fetcher)
  page('section=partners&partner_id=' + id)
  await screen.findByText('Тестовый кабинет')
  expect(screen.queryByText('Начислить')).toBeNull()
  expect(screen.queryByText('Дать тестовый PRO')).toBeNull()
  expect(screen.queryByText(/Ожидаем данные/)).toBeNull()
  expect(fetcher.mock.calls.some(([url]) => url.endsWith('/wallet'))).toBe(false)
})
