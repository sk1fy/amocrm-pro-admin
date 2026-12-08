import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { AccountAudit } from './AccountAudit'
import { AccountCommands } from './accountCommands'
import { isAccountId } from './accountsApi'

const account = '661cf98b-8df1-42cc-beb4-443745c9a1c5'
const initial = 'tab=audit&audit_from=2026-11-01&audit_to=2026-11-30'
const report = {
  state: 'fresh',
  observed_at: '2026-12-08T10:00:00Z',
  value: {
    time_zone: 'Europe/Moscow',
    pipelines: [
      {
        id: '21',
        name: 'Воронка',
        stages: [
          {
            id: '142',
            name: 'Успех',
            kind: 'won',
            created_count: 2,
            created_sum: 430,
            closed_count: 1,
            closed_sum: 120,
          },
          {
            id: '143',
            name: 'Отказ',
            kind: 'lost',
            created_count: 1,
            created_sum: 315,
            closed_count: 1,
            closed_sum: 314,
          },
        ],
      },
    ],
  },
}
const calls = {
  state: 'fresh',
  value: {
    observed_at: '2026-12-08T10:00:00Z',
    average: { calls_count: 50, display_minutes: 76 },
    months: [
      { from: '2026-09-01', calls_count: 50, calls_time_seconds: 4510 },
      { from: '2026-10-01', calls_count: 0, calls_time_seconds: 0 },
      { from: '2026-11-01', calls_count: 100, calls_time_seconds: 9170 },
    ],
  },
}

const catalog = { pipelines: report.value.pipelines }

function auditResponse(input: string) {
  if (input.endsWith('/pipeline-catalog')) return Response.json(catalog)
  if (input.endsWith('/call-report')) return Response.json(calls)
  return Response.json(report)
}

function renderAudit(canWrite: boolean, searchAtOpen = initial, canDeleteReports = false) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnMount: false, refetchOnWindowFocus: false },
    },
  })
  function Page() {
    const [search, navigate] = useState(searchAtOpen)
    if (!isAccountId(account)) throw new Error('invalid fixture account')
    return (
      <AccountAudit
        account={account}
        scope="fixture"
        search={search}
        navigate={navigate}
        timeZone="Europe/Moscow"
        canWrite={canWrite}
        canDeleteReports={canDeleteReports}
        onExpired={vi.fn()}
        onForbidden={vi.fn()}
      />
    )
  }
  render(
    <QueryClientProvider client={client}>
      <AccountCommands>
        <Page />
      </AccountCommands>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})

afterEach(() => vi.unstubAllGlobals())

it('shows calls, successful deals and both pipeline totals in the same audit', async () => {
  const fetch = vi.fn(async (input: string) => auditResponse(input))
  vi.stubGlobal('fetch', fetch)
  renderAudit(true)
  expect(await screen.findByText('В среднем в месяц')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Портрет → «Звонки»' })).toBeDisabled()
  const table = await screen.findByRole('table', { name: 'Воронка' })
  const total = within(table).getByRole('rowheader', { name: 'Итого' }).closest('tr')
  if (!total) throw new Error('missing totals row')
  expect(
    within(total)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(['3', '745', '2', '434'])
  expect(screen.getByText(/успешно закрыто: 1 на 120/)).toBeVisible()
})

it('lets a read-only manager look up another saved period without collecting data', async () => {
  const fetch = vi.fn(async (input: string, _init?: RequestInit) => auditResponse(input))
  vi.stubGlobal('fetch', fetch)
  renderAudit(false)
  expect(await screen.findByRole('table', { name: 'Воронка' })).toBeVisible()
  fireEvent.change(screen.getByLabelText('Дата с'), { target: { value: '2026-10-01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Показать период' }))
  await waitFor(() =>
    expect(fetch.mock.calls.some(([input]) => input.includes('from=2026-10-01'))).toBe(true),
  )
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true)
})

it('sends the selected period in the write command and renders the confirmed report', async () => {
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith('/pipeline-report/refresh') && init?.method === 'POST') {
      return Response.json(
        { id: '9e1bf64a-6435-480f-bfa2-2847ac52939f', state: 'completed' },
        { status: 202 },
      )
    }
    return auditResponse(input)
  })
  vi.stubGlobal('fetch', fetch)
  renderAudit(true)
  expect(await screen.findByRole('table', { name: 'Воронка' })).toBeVisible()
  fireEvent.change(screen.getByLabelText('Дата с'), { target: { value: '2026-10-01' } })
  fireEvent.click(screen.getByRole('button', { name: 'Загрузить по периоду' }))
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([path, init]) =>
          path.endsWith('/pipeline-report/refresh') &&
          init?.body === '{"from":"2026-10-01","to":"2026-11-30"}',
      ),
    ).toBe(true),
  )
  expect(await screen.findByText('Данные загружены.')).toBeVisible()
})

const november = {
  from: '2026-11-01',
  to: '2026-11-30',
  revision: '661cf98b-8df1-42cc-beb4-443745c9a1c6',
  observed_at: '2026-12-08T10:00:00.654321Z',
}
const october = {
  from: '2026-10-01',
  to: '2026-10-31',
  revision: '661cf98b-8df1-42cc-beb4-443745c9a1c7',
  observed_at: '2026-11-03T09:00:00Z',
}

it('opens the latest saved period from a fresh session and switches periods without collecting', async () => {
  const fetch = vi.fn(async (input: string, _init?: RequestInit) => {
    if (input.endsWith('/pipeline-reports')) return Response.json({ items: [november, october] })
    if (input.endsWith('/call-report') || input.endsWith('/pipeline-catalog'))
      return auditResponse(input)
    const query = new URL(input, 'https://test.invalid').searchParams
    if ([...query.keys()].sort().join(',') !== 'from,to') {
      return Response.json({ error: { code: 'validation_failed' } }, { status: 400 })
    }
    return Response.json({
      ...report,
      value: {
        ...report.value,
        pipelines: [
          ...report.value.pipelines,
          { ...report.value.pipelines[0], id: '99', name: 'Архивная воронка' },
        ],
      },
    })
  })
  vi.stubGlobal('fetch', fetch)
  renderAudit(true, 'tab=audit')
  expect(await screen.findByDisplayValue(november.from)).toBeVisible()
  expect(await screen.findByRole('table', { name: 'Воронка' })).toBeVisible()
  expect(screen.queryByRole('table', { name: 'Архивная воронка' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Сохранённые отчёты' }))
  const drawer = screen.getByRole('dialog')
  expect(within(drawer).queryByRole('button', { name: /Удалить/ })).toBeNull()
  fireEvent.click(within(drawer).getByRole('button', { name: /31\.10\.2026/ }))
  expect(await screen.findByDisplayValue(october.from)).toBeVisible()
  expect(fetch.mock.calls.some(([path]) => path.includes('from=2026-10-01&to=2026-10-31'))).toBe(
    true,
  )
  await waitFor(() =>
    expect(fetch.mock.calls.filter(([path]) => path.endsWith('/pipeline-catalog'))).toHaveLength(2),
  )
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true)
})

it('shows real pipeline stages with dashes when no report has been collected', async () => {
  vi.stubGlobal('fetch', async (input: string) => {
    if (input.endsWith('/pipeline-reports')) return Response.json({ items: [] })
    if (input.endsWith('/pipeline-catalog'))
      return Response.json({
        pipelines: [
          { id: '21', name: 'Квалификация', stages: [{ id: '142', name: 'Успех', kind: 'won' }] },
        ],
      })
    return Response.json(input.endsWith('/call-report') ? calls : { state: 'unknown' })
  })
  renderAudit(true, 'tab=audit')
  const table = await screen.findByRole('table', { name: 'Квалификация' })
  expect(within(table).getByRole('rowheader', { name: 'Успех' })).toBeVisible()
  expect(
    within(table)
      .getAllByRole('cell')
      .map((cell) => cell.textContent),
  ).toEqual(Array(8).fill('—'))
})

it('requires confirmation, sends the exact revision and switches to the next saved report', async () => {
  let deleted = false
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    if (input.endsWith('/pipeline-reports/delete') && init?.method === 'POST') {
      deleted = true
      return new Response(null, { status: 204 })
    }
    if (input.endsWith('/pipeline-reports'))
      return Response.json({ items: deleted ? [october] : [november, october] })
    return auditResponse(input)
  })
  vi.stubGlobal('fetch', fetch)
  renderAudit(false, initial, true)
  expect(await screen.findByRole('table', { name: 'Воронка' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Сохранённые отчёты' }))
  const drawer = screen.getByRole('dialog')
  fireEvent.click(
    await within(drawer).findByRole('button', { name: /Удалить отчёт за .*30\.11\.2026/ }),
  )
  expect(deleted).toBe(false)
  fireEvent.click(within(drawer).getByRole('button', { name: 'Подтвердить удаление' }))
  expect(await screen.findByDisplayValue(october.from)).toBeVisible()
  const sent = fetch.mock.calls.find(([path]) => path.endsWith('/pipeline-reports/delete'))
  expect(JSON.parse(String(sent?.[1]?.body))).toEqual(november)
  expect(new Headers(sent?.[1]?.headers).get('Idempotency-Key')).toMatch(/^[a-f0-9-]{36}$/)
})
