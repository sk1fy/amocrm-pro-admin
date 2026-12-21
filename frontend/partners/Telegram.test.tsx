import { render, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, it, expect, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TelegramCard } from './Telegram'
import { telegram } from './api'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
})
function view(demo = false, pro = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <TelegramCard
        partner={{
          id: 'fixture',
          name: 'Тест',
          inn: '',
          pro,
          phones: [],
          trial_available: false,
          accounting_email: null,
          cabinet_type: demo ? 'test' : 'simple',
        }}
      />
    </QueryClientProvider>,
  )
}
async function click(name: string) {
  const b = await screen.findByRole('button', { name })
  await waitFor(() => expect(b).toBeEnabled())
  fireEvent.click(b)
}
it('simulates the complete flow without a network request', async () => {
  const req = vi.fn()
  vi.stubGlobal('fetch', req)
  view(true)
  await click('Подключить Telegram')
  await click('Имитировать запуск бота')
  expect(await screen.findByText(/@example/)).toBeVisible()
  await click('Подтвердить подключение')
  await click('Сменить профиль')
  await click('Имитировать запуск бота')
  expect(await screen.findByText(/@example_two/)).toBeVisible()
  await click('Отменить подключение')
  expect(await screen.findByText(/Анна/)).toBeVisible()
  await click('Отключить Telegram')
  await click('Отключить')
  expect(await screen.findByText('Не подключён')).toBeVisible()
  expect(req).not.toHaveBeenCalled()
})
it('renders a local QR and cancels the original request', async () => {
  const link = 'https://t.me/fixture_bot?start=' + 'a'.repeat(43)
  const req = vi.fn(async (_url: string, init: RequestInit) => {
    const action = init.body && JSON.parse(String(init.body)).action
    return Response.json({
      observed_at: new Date().toISOString(),
      ...(action === 'issue'
        ? {
            state: 'pending',
            link,
            id: 'example',
            expires_at: new Date(Date.now() + 900000).toISOString(),
          }
        : { state: 'disconnected' }),
    })
  })
  vi.stubGlobal('fetch', req)
  view()
  await click('Подключить Telegram')
  expect(await screen.findByRole('link', { name: 'Открыть Telegram' })).toHaveAttribute(
    'href',
    link,
  )
  expect(screen.getByTitle('QR-код для подключения Telegram')).toBeInTheDocument()
  await click('Отменить подключение')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(JSON.parse(String(req.mock.calls.at(-1)?.[1].body))).toEqual({
    action: 'cancel',
    id: 'example',
  })
})
it('rejects unknown destinations', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      state: 'pending',
      id: 'example',
      link: 'https://example.invalid',
      observed_at: new Date().toISOString(),
      expires_at: new Date().toISOString(),
    }),
  )
  await expect(telegram()).rejects.toThrow()
})

it('can restart a replacement when the link lapses and the old binding remains', async () => {
  const observed_at = new Date().toISOString()
  const current = { state: 'reconnect', can_reconnect: true, id: 'original', observed_at }
  const pending = {
    state: 'pending',
    id: 'new',
    link: 'https://t.me/fixture_bot?start=' + 'a'.repeat(43),
    expires_at: new Date(Date.now() + 900000).toISOString(),
    replacing: true,
    observed_at,
  }
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
    Response.json(init.method === 'POST' ? pending : current),
  )
  view()
  await click('Переподключить')
  expect(await screen.findByText(/Текущий профиль останется/)).toBeVisible()
  expect(
    await screen.findByText(/Запрос на смену профиля больше не действует/, {}, { timeout: 4200 }),
  ).toBeVisible()
  await click('Получить новую ссылку')
  expect(await screen.findByText(/Текущий профиль останется/)).toBeVisible()
}, 10000)
it('confirms a demo group, cancels a replacement and switches back to personal', async () => {
  const req = vi.fn()
  vi.stubGlobal('fetch', req)
  view(true, true)
  await click('Подключить Telegram')
  await click('Имитировать запуск бота')
  await click('Подтвердить подключение')
  await click('Выбрать группу')
  expect(await screen.findByText(/анонимный администратор/)).toBeVisible()
  await click('Имитировать выбор группы')
  expect(await screen.findByText('Отдел внедрения')).toBeVisible()
  await click('Подтвердить группу')
  await click('Настроить')
  await click('Имитировать выбор группы')
  await click('Отменить выбор')
  expect(await screen.findByText('Отдел внедрения')).toBeVisible()
  await click('Настроить')
  await click('Вернуться в личный чат')
  expect(await screen.findByText('Личный чат')).toBeVisible()
  expect(req).not.toHaveBeenCalled()
})

it('distinguishes a connected account from an enabled sender', async () => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      state: 'connected',
      id: 'fixture-binding',
      name: 'Тест',
      destination: 'private',
      delivery_enabled: false,
      observed_at: new Date().toISOString(),
    }),
  )
  view()
  expect(await screen.findByText(/Автоматическая отправка выключена/)).toBeVisible()
  expect(screen.getByText('Личный чат')).toBeVisible()
})
