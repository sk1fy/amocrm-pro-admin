import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { apiGet } from '../../api/client'
import { keys } from '../../api/queries'
import { NoticePage } from './NoticePage'
vi.mock('../../app/hooks', () => ({
  useRouteSearch: () => ({ status: 'unknown' }),
  usePushSearch: () => vi.fn(),
}))
vi.mock('./SystemPage', () => ({ SystemNav: () => null }))
vi.mock('../../api/client', async (orig) => ({
  ...(await orig<typeof import('../../api/client')>()),
  apiGet: vi.fn(),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
function show(permissions: string[]) {
  const q = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  q.setQueryData(keys.me, { id: '1', permissions })
  render(
    <QueryClientProvider client={q}>
      <NoticePage />
    </QueryClientProvider>,
  )
}
it('does not request receipts without support permission', () => {
  show([])
  expect(screen.getByText('Нет доступа к журналу')).toBeTruthy()
  expect(apiGet).not.toHaveBeenCalled()
})
it('shows paused delivery and never renders unrecognised reasons', async () => {
  const time = '2026-12-21T08:10:00Z'
  vi.mocked(apiGet).mockResolvedValue({
    observed_at: time,
    deliver: false,
    collect: true,
    pending: 0,
    sending: 0,
    unknown: 1,
    cancelled: 0,
    failed: 0,
    items: [
      {
        id: 'one',
        binding_id: 'two',
        chat: 'private',
        topic: 'billing',
        attempts: 1,
        status: 'unknown',
        reason: 'sensitive',
        occurred_at: time,
        updated_at: time,
      },
    ],
  })
  show(['partner_notices:read'])
  expect(await screen.findByText('Причина неизвестна')).toBeTruthy()
  expect(screen.queryByText('sensitive')).toBeNull()
  expect(screen.getByText('выключена')).toBeTruthy()
  expect(apiGet).toHaveBeenCalledWith('/api/v1/system/partner-notices?status=unknown')
})
