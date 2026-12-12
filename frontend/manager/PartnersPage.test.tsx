import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resetApiSession } from '../src/api/client'
import { ManagerApp } from './ManagerApp'
import { PartnersPage } from './PartnersPage'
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

it('keeps other URL state and restarts cursor on search', async () => {
  const fetcher = vi.fn(async () => Response.json({ items: [partner], next_cursor: id }))
  vi.stubGlobal('fetch', fetcher)
  const navigate = page('section=partners&partner_search=owner&partner_cursor=old&clients_q=test')
  await screen.findByRole('link', { name: partner.name })
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/managers/partners?search=owner&cursor=old&limit=25',
    expect.anything(),
  )
  fireEvent.click(screen.getByText('Далее'))
  expect(navigate).toHaveBeenCalledWith(expect.stringContaining('partner_cursor=' + id))
  fireEvent.change(screen.getByLabelText('Поиск партнёра'), { target: { value: '7700' } })
  fireEvent.click(screen.getByText('Найти'))
  expect(navigate).toHaveBeenLastCalledWith('section=partners&partner_search=7700&clients_q=test')
})

it('creates the profile and opens its card without putting credentials in the URL', async () => {
  const fetcher = vi.fn(async (_path: RequestInfo | URL, _init?: RequestInit) =>
    Response.json(partner),
  )
  vi.stubGlobal('fetch', fetcher)
  const navigate = page('section=partners&partner_id=new')
  const password = crypto.randomUUID()
  for (const [label, value] of [
    ['Название', partner.name],
    ['ИНН', partner.inn],
    ['Контактное лицо', partner.contact],
    ['Электронная почта', partner.email],
    ['Телефон для входа', partner.phones[0]],
    ['Пароль', password],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  fireEvent.click(screen.getByText('Создать партнёра'))
  await waitFor(() => expect(navigate).toHaveBeenCalledWith('section=partners&partner_id=' + id))
  expect(fetcher.mock.calls[0][0]).toBe('/api/v1/managers/partners')
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
    name: partner.name,
    contact: partner.contact,
    inn: partner.inn,
    email: partner.email,
    phones: partner.phones,
    enabled: true,
    password,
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
      return Response.json(String(path).endsWith('/wallet') ? wallet : partner)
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
      return Response.json(url.endsWith('/wallet') ? wallet : partner)
    }),
  )
  page('section=partners&partner_id=' + id)
  const password = crypto.randomUUID()
  fireEvent.change(await screen.findByLabelText('Новый пароль'), { target: { value: password } })
  fireEvent.click(screen.getByLabelText('Вход разрешён'))
  fireEvent.click(screen.getByText('Сохранить данные'))
  await screen.findByText('Изменения сохранены.')
  expect(posts[0].data).toMatchObject({ password, enabled: false })
  expect(screen.getByLabelText('Новый пароль')).toHaveValue('')
  fireEvent.click(screen.getByText('Добавить дни PRO'))
  await screen.findByText('Изменения сохранены.')
  expect(posts[1].data).toEqual({ days: 14 })
  expect(posts[1].url).toBe('/api/v1/managers/partners/' + id + '/trial')
  fireEvent.change(screen.getByLabelText('Бонусы'), { target: { value: '500' } })
  fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'Акция' } })
  fireEvent.click(screen.getByText('Начислить бонусы'))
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
