import { expect, test } from '@playwright/test'

const frontend = process.env.E2E_MANAGER_FRONTEND_URL
const id = '661cf98b-8df1-42cc-beb4-443745c9a1c5'
const snapshot = '2026-12-05T21:01:00Z'
const account = {
  account_id: id,
  amo_account_id: '9007199254740993',
  current_domain: null,
  domain_aliases: null,
  display_name: 'Клиент проверки',
  classification: null,
  active_products_count: 0,
  version: 1,
  amo_license_status: { state: 'unknown' },
  license_ends_on: '2026-12-05',
  license: {
    state: 'fresh',
    source: 'amoSTART',
    observed_at: snapshot,
    value: { tariff: 'Расширенный', license_until: '2026-12-04T21:00:00Z' },
  },
  active_users: { state: 'unknown', source: 'amoCRM' },
}
const snapshotPage = { items: [], next_cursor: null, snapshot_at: snapshot, query_hash: 'fixture' }
const counts = { total: 1, by_classification: { unclassified: 1 } }

test('manager client license and portrait filters survive navigation to a card and back', async ({
  page,
}) => {
  test.skip(!frontend, 'requires the Managers frontend URL')
  let signedIn = true
  let accountReads = 0
  await page.context().route('**/api/v1/managers/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.slice('/api/v1/managers'.length)
    if (pathname === '/auth/logout') {
      signedIn = false
      return route.fulfill({ status: 204 })
    }
    if (pathname === '/me') {
      if (!signedIn) return route.fulfill({ status: 401 })
      return route.fulfill({
        json: {
          id: 'fixture-manager',
          email: 'fixture@example.invalid',
          name: 'Менеджер',
          grants: ['clients.read'],
        },
      })
    }
    if (pathname === '/accounts' || pathname === '/accounts/search') {
      accountReads++
      return route.fulfill({
        json: {
          ...snapshotPage,
          items: [account],
          summary: {
            total: 1,
            overview: {
              all: counts,
              receiving: counts,
              no_data: counts,
              blocked: counts,
              trial: counts,
              expired: counts,
            },
          },
          sources: [{ backend: 'platform', status: 'available', observed_at: snapshot }],
        },
      })
    }
    if (pathname === '/accounts/' + id) {
      return route.fulfill({
        headers: { ETag: '"1"' },
        json: {
          ...account,
          time_zone: null,
          note: null,
          region: null,
          amostart: { state: 'fresh', source: 'amoSTART', value: snapshot },
          capabilities: [],
        },
      })
    }
    return route.fulfill({ json: snapshotPage })
  })

  await page.goto(new URL('/managers?section=clients', frontend).href)
  await page.getByRole('button', { name: '1 пробный период amoCRM' }).click()
  await expect(page).toHaveURL(/clients_data_group=trial/)
  await page.getByRole('button', { name: '1 истёкшие лицензии' }).click()
  await expect(page).toHaveURL(/clients_data_group=expired/)
  await page.getByRole('combobox', { name: 'Чей клиент' }).selectOption('unclassified')
  await page.getByLabel('Срок amoCRM с', { exact: true }).fill('2026-12-01')
  await page.getByLabel('Срок amoCRM по', { exact: true }).fill('2026-12-05')
  await page.getByRole('button', { name: 'Применить даты' }).click()

  await page.getByRole('button', { name: 'Портрет', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Клиенты по портрету' })
  await dialog.getByLabel('Дата отметки или аудита с', { exact: true }).fill('2026-12-03')
  await dialog.getByLabel('Дата отметки или аудита по', { exact: true }).fill('2026-12-04')
  await dialog
    .getByRole('searchbox', { name: 'Текст в заметках, паспорте и аудитах' })
    .fill('Tilda')
  const forwarded = page.waitForRequest((request) => request.url().includes('/accounts/search?'))
  await dialog.getByRole('button', { name: 'Показать клиентов' }).click()
  const request = await forwarded
  expect(Object.fromEntries(new URL(request.url()).searchParams)).toEqual({
    classification: 'unclassified',
    data_group: 'expired',
    license_from: '2026-12-01',
    license_to: '2026-12-05',
  })
  expect(request.postDataJSON()).toEqual({
    portrait_filter: {
      and: [
        {
          condition: {
            field_id: 'fddde812-2f81-5bc6-befe-75368d192ec7',
            op: 'between',
            value: { from: '2026-12-03', to: '2026-12-04' },
          },
        },
        {
          condition: {
            field_id: '0d6a0525-8644-5635-8e13-b8c9ad928362',
            op: 'contains',
            value: 'Tilda',
          },
        },
      ],
    },
  })
  const filtersURL = page.url()
  const filterLocation = new URL(filtersURL)
  expect(filterLocation.searchParams.get('clients_portrait_ref')).toMatch(/^[a-f0-9-]{36}$/)
  expect(filterLocation.searchParams.has('clients_portrait')).toBe(false)
  expect(filtersURL).not.toContain('Tilda')
  const reloaded = page.waitForRequest((request) => request.url().includes('/accounts/search?'))
  await page.reload()
  expect((await reloaded).postDataJSON()).toEqual(request.postDataJSON())
  const table = page.getByRole('table')
  await expect(table.locator('time[datetime="2026-12-05"]')).toHaveText('05.12.2026')
  await expect(table.getByText('Расширенный')).toBeVisible()
  await expect(table.getByText('Статус лицензии неизвестен')).toBeVisible()
  await table.getByRole('link', { name: 'Клиент проверки' }).click()
  const summary = page.getByRole('region', { name: 'Сводка аккаунта' })
  await expect(summary.locator('time[datetime="2026-12-05"]')).toHaveText('05.12.2026')
  await expect(summary.getByText('Расширенный')).toBeVisible()
  await expect(summary.getByText('Статус лицензии неизвестен')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(filtersURL)
  await page.getByRole('button', { name: 'Портрет', exact: true }).click()
  await expect(dialog.getByLabel('Дата отметки или аудита с', { exact: true })).toHaveValue(
    '2026-12-03',
  )
  await expect(dialog.getByRole('searchbox')).toHaveValue('Tilda')
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click()

  const otherTab = await page.context().newPage()
  const readsBeforeInvalidFilters = accountReads
  await otherTab.goto(filtersURL)
  const invalidFilter = otherTab
    .getByRole('alert')
    .filter({ hasText: 'Некорректный фильтр портрета' })
  await expect(invalidFilter).toBeVisible()
  expect(accountReads).toBe(readsBeforeInvalidFilters)
  filterLocation.searchParams.delete('clients_portrait_ref')
  filterLocation.searchParams.set(
    'clients_portrait',
    JSON.stringify({
      condition: { field_id: 'fddde812-2f81-5bc6-befe-75368d192ec7', op: 'between', value: null },
    }),
  )
  await otherTab.goto(filterLocation.href)
  await expect(invalidFilter).toBeVisible()
  expect(accountReads).toBe(readsBeforeInvalidFilters)
  await otherTab.getByRole('button', { name: 'Портрет', exact: true }).click()
  const cleanDialog = otherTab.getByRole('dialog', { name: 'Клиенты по портрету' })
  await expect(cleanDialog.getByLabel('Дата отметки или аудита с', { exact: true })).toHaveValue('')
  await cleanDialog.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await invalidFilter.getByRole('button', { name: 'Сбросить фильтр' }).click()
  await expect(otherTab.getByRole('table')).toBeVisible()
  await otherTab.close()

  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible()
  signedIn = true
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Некорректный фильтр портрета')
})
