import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { keys } from '../../api/queries'
import { ExternalWidgetSources } from './ExternalWidgetSources'

afterEach(() => vi.unstubAllGlobals())

function show(permissions: string[], accountId?: string, enabled = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(keys.me, { id: 'operator', permissions, external_widgets: enabled })
  const fetcher = vi.fn(async () =>
    Response.json({
      items: [
        {
          enabled: true,
          rejected: 4,
          product_code: 'sona_a5x',
          last_received_at: null,
          widget_version: null,
        },
      ],
    }),
  )
  vi.stubGlobal('fetch', fetcher)
  render(
    <QueryClientProvider client={client}>
      <ExternalWidgetSources accountId={accountId} />
    </QueryClientProvider>,
  )
  return fetcher
}

it('keeps account diagnostics hidden without all technical permissions', () => {
  const fetcher = show(['integrations:read', 'accounts:read'], '12345')
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.queryByText('Внешние виджеты')).toBeNull()
})
it('does not request diagnostics for a disabled receiver UI', () => {
  expect(show(['integrations:read'], undefined, false)).not.toHaveBeenCalled()
})
it('displays read-only diagnostics without a Core connection link', async () => {
  const fetcher = show(['integrations:read', 'accounts:read', 'connections:read'], '12345')
  expect(await screen.findByText('Приём включён')).toBeVisible()
  expect(fetcher).toHaveBeenCalledWith('/api/v1/accounts/12345/external-widgets', expect.anything())
  expect(screen.getByText('4')).toBeVisible()
  expect(screen.queryByRole('link')).toBeNull()
})
