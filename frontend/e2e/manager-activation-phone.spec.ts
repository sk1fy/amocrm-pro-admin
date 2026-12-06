import { expect, test } from '@playwright/test'

const origin = process.env.E2E_MANAGER_FRONTEND_URL ?? process.env.E2E_MANAGER_ORIGIN
const episode = 'c307eb26-3a0a-4573-9250-ce388be35cce'
const accountId = '0bf87452-f1a3-44ac-a267-394e311ef5ef'
const phone = '+79990000000'
const snapshot = '2026-12-06T12:00:00Z'
const account = {
  account_id: accountId,
  amo_account_id: '100100',
  current_domain: 'fixture-retail.amocrm.test',
  domain_aliases: null,
  display_name: 'Клиент проверки',
  classification: null,
  active_products_count: 1,
  active_users: { state: 'unknown', source: 'amoCRM' },
  license: { state: 'unknown', source: 'amoSTART' },
  version: 1,
}
const sources = [{ backend: 'platform', status: 'available', observed_at: snapshot }]

test('opens and removes the activation phone filter without putting a number in the URL', async ({
  page,
}) => {
  test.skip(!origin, 'requires the Managers frontend URL')
  let sourceVisible = true
  let releaseRevocation = () => {}
  const pendingRevocation = new Promise<void>((resolve) => {
    releaseRevocation = resolve
  })
  await page.route('**/api/v1/managers/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice('/api/v1/managers'.length)
    if (path === '/me') {
      return route.fulfill({
        json: {
          id: accountId,
          email: 'manager@example.invalid',
          name: 'Менеджер',
          grants: ['clients.read'],
        },
      })
    }
    if (path === '/installations') {
      return route.fulfill({
        json: {
          items: [
            {
              id: episode,
              account_id: accountId,
              amo_account_id: '100100',
              account_domain: account.current_domain,
              product_code: 'fixture-widget',
              product_name: 'Тестовый виджет',
              generation: 1,
              kind: 'install',
              installed_at: snapshot,
              removed_at: null,
              last_lifecycle_event: 'installed',
              lifecycle: 'current',
              authorization: 'authorized',
              activation_status: 'activated',
              review: { reviewed: false },
              access: {
                active: false,
                source: 'none',
                valid_until: null,
                own_until: null,
                computed_at: snapshot,
              },
              version: 1,
              contact: { amo_user_id: '42', name: 'Тестовый контакт', phone },
              activation_phone_account_count: 1,
            },
          ],
          next_cursor: null,
          snapshot_at: snapshot,
          summary: { total: 1, reviewed: 0, unreviewed: 1 },
          sources,
        },
      })
    }
    if (path === '/accounts') {
      const selected = url.searchParams.get('activation_episode_id')
      expect(url.searchParams.get('q')).toBeNull()
      if (selected) {
        expect(selected).toBe(episode)
        expect(url.href).not.toContain('9990000000')
        if (url.searchParams.has('cursor')) {
          return route.fulfill({
            status: 400,
            json: { error: { code: 'invalid_argument', details: { code: 'invalid_cursor' } } },
          })
        }
        if (url.searchParams.get('limit') === '999') {
          return route.fulfill({ status: 400, json: { error: { code: 'invalid_argument' } } })
        }
        if (!sourceVisible) {
          await pendingRevocation
          return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
        }
      }
      return route.fulfill({
        json: {
          items: [account],
          next_cursor: null,
          snapshot_at: snapshot,
          query_hash: 'fixture',
          summary: { total: 1 },
          sources,
          ...(selected ? { activation_phone: phone } : {}),
        },
      })
    }
    if (path === '/accounts/' + accountId) {
      return route.fulfill({
        headers: { ETag: '"1"' },
        json: {
          ...account,
          note: null,
          region: null,
          time_zone: null,
          amostart: { state: 'unknown', source: 'amoSTART' },
          capabilities: [],
        },
      })
    }
    return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
  })

  await page.goto(new URL('/managers?section=installations&clients_q=other', origin).href)
  await expect(page.getByText('+7 (999) 000-00-00', { exact: true })).toBeVisible()
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0)
  const matches = page.getByRole('link', { name: 'Клиенты по телефону активации (1)' })
  await matches.click()
  await expect(page).toHaveURL(
    new RegExp('section=clients&clients_activation_episode_id=' + episode),
  )
  expect(page.url()).not.toContain('9990000000')
  const filter = page.getByRole('button', { name: /Снять фильтр по телефону из активаций/ })
  await expect(filter).toBeVisible()
  await expect(page.getByText('Найдено 1')).toBeVisible()

  await page.getByRole('link', { name: account.amo_account_id, exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Вкладки клиента' })).toBeVisible()
  sourceVisible = false
  const revalidation = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('activation_episode_id') === episode,
  )
  await page
    .getByRole('navigation', { name: 'Путь к карточке аккаунта' })
    .getByRole('link', { name: 'Клиенты' })
    .click()
  try {
    await revalidation
    await expect(page.getByText('Загружаем клиентов…')).toBeVisible()
    await expect(filter).toHaveCount(0)
    await expect(page.getByText('Клиент проверки')).toHaveCount(0)
  } finally {
    releaseRevocation()
  }
  await expect(page.getByRole('alert')).toContainText('Телефон исходной активации недоступен')
  await expect(filter).toHaveCount(0)
  await expect(page.getByText('Клиент проверки')).toHaveCount(0)
  await page.getByRole('button', { name: 'Снять фильтр', exact: true }).click()
  await expect(page).not.toHaveURL(/clients_activation_episode_id/)
  await expect(page.getByText('Клиент проверки')).toBeVisible()

  const filtered = new URL(
    '/managers?section=clients&clients_activation_episode_id=' + episode,
    origin,
  )
  filtered.searchParams.set('clients_limit', '999')
  await page.goto(filtered.href)
  await expect(page.getByRole('alert')).toContainText('Проверьте параметры запроса')
  await expect(page.getByText('Телефон исходной активации недоступен.')).toHaveCount(0)

  filtered.searchParams.delete('clients_limit')
  filtered.searchParams.set('clients_cursor', 'expired')
  await page.goto(filtered.href)
  await expect(page.getByRole('alert')).toContainText('Курсор недействителен')
})
