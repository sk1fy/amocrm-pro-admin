import { expect, test } from '@playwright/test'

const origin = process.env.E2E_MANAGER_MARKET_URL
const channel = process.env.E2E_MANAGER_MARKET_CHANNEL
const account = '661cf98b-8df1-42cc-beb4-443745c9a1c5'
const market = '/amo-market/widgets'
const accountPath = '/accounts/' + account
const timestamp = '2026-12-02T12:00:00Z'
const widget = {
  code: 'fixture-calendar',
  name: 'Календарь пилота',
  category: 'Финансы',
  mark: 'partner',
}
const snapshot = {
  revision: 1,
  as_of: timestamp,
  next_cursor: null,
  account_count: 3,
  sources: [{ backend: 'platform', status: 'fresh', observed_at: timestamp }],
}
const observation = {
  state: 'fresh',
  source: 'platform',
  first_seen_at: timestamp,
  observed_at: timestamp,
  value: 'current',
}

test.use(channel ? { channel } : {})

test('working Managers bundle navigates observations and recovers after a newer snapshot', async ({
  page,
}) => {
  test.skip(!origin, 'requires the Managers frontend URL')
  let available = false
  let newRevision = false
  let conflictNext = false
  let restricted = false
  let requestedCatalog = ''
  let automatic = false
  let settingsVersion = 1
  let requiresReauthorization = false
  const reauthorizationURL =
    'https://core.example.invalid/oauth/amocrm/start?installation_id=661cf98b-8df1-42cc-beb4-443745c9a1c5&lifecycle_sequence=2'
  await page.route('**/api/v1/managers/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice('/api/v1/managers'.length)
    if (path === '/me') {
      await route.fulfill({
        json: {
          id: account,
          name: 'Менеджер пилота',
          email: 'market@example.invalid',
          grants: restricted
            ? ['catalog.read']
            : ['clients.read', 'clients.write', 'configuration.manage'],
        },
      })
    } else if (path === '/amo-market/settings') {
      if (route.request().method() === 'PUT') {
        expect(route.request().headers()['idempotency-key']).toBeTruthy()
        expect(route.request().headers()['if-match']).toBe('"' + settingsVersion + '"')
        automatic = route.request().postDataJSON().enabled
        settingsVersion++
      }
      await route.fulfill({
        headers: { ETag: '"' + settingsVersion + '"' },
        json: { enabled: automatic, version: settingsVersion },
      })
    } else if (path === market) {
      requestedCatalog = url.searchParams.get('q') ?? ''
      await route.fulfill({
        json: available
          ? {
              ...snapshot,
              revision: newRevision ? 2 : 1,
              items: [{ widget, first_seen_at: timestamp, current: 2, removed: 1, uncertain: 1 }],
            }
          : {
              ...snapshot,
              revision: 0,
              account_count: 0,
              items: [],
              sources: [{ backend: 'platform', status: 'unknown' }],
            },
      })
    } else if (path === market + '/' + widget.code + '/accounts') {
      const state = url.searchParams.get('state')
      if (conflictNext && url.searchParams.get('revision') === '1') {
        newRevision = true
        await route.fulfill({ status: 409, json: { error: { code: 'conflict' } } })
        return
      }
      expect(url.searchParams.get('as_of')).toBe(timestamp)
      const row = {
        id: account,
        amo_account_id: '9007199254740993',
        name: state === 'current' ? 'Текущий клиент' : 'Клиент с удалением',
        domain: 'fixture-calendar.amocrm.test',
        observation: { ...observation, value: state },
      }
      await route.fulfill({
        json: {
          ...snapshot,
          widget,
          total: state === 'current' ? 2 : 1,
          items:
            state === 'current'
              ? [
                  row,
                  {
                    ...row,
                    id: '744329a5-322e-4130-b998-b829815066d6',
                    amo_account_id: '101',
                    name: 'Второй клиент',
                  },
                ]
              : [row],
        },
      })
    } else if (path === accountPath) {
      await route.fulfill({
        headers: { ETag: '"1"' },
        json: {
          account_id: account,
          amo_account_id: '9007199254740993',
          current_domain: 'fixture-calendar.amocrm.test',
          domain_aliases: null,
          display_name: 'Текущий клиент',
          classification: null,
          active_products_count: 0,
          version: 1,
          note: null,
          region: null,
          time_zone: null,
          license: { state: 'unsupported', source: 'amocrm' },
          active_users: { state: 'unknown', source: 'amocrm' },
          amostart: { state: 'unknown', source: 'amocrm' },
          capabilities: [],
          ...(requiresReauthorization
            ? { market_reauthorization: [{ name: 'Календарь пилота', url: reauthorizationURL }] }
            : {}),
        },
      })
    } else if (path === accountPath + '/amo-market-widgets') {
      expect(url.searchParams.get('revision')).toBe('1')
      expect(url.searchParams.get('as_of')).toBe(timestamp)
      await route.fulfill({
        json: {
          ...snapshot,
          account_covered: true,
          items: [
            { widget, observation },
            {
              widget: { ...widget, code: 'fixture-stale', name: 'Старое наблюдение' },
              observation: { ...observation, state: 'stale' },
            },
          ],
        },
      })
    } else {
      await route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
    }
  })
  const address = new URL('?section=market', origin!).href
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(address)
  await expect(page.getByText('Проверок amoМаркета ещё не было.')).toBeVisible()
  const settings = page.getByRole('button', { name: 'Настройки', exact: true })
  await settings.click()
  const automaticChecks = page.getByRole('switch', {
    name: 'Проверять виджеты при автообновлении аккаунтов',
  })
  await expect(automaticChecks).not.toBeChecked()
  await automaticChecks.check()
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Сохранено.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await page.reload()
  await settings.click()
  await expect(automaticChecks).toBeChecked()
  await automaticChecks.uncheck()
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(automaticChecks).not.toBeChecked()
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  available = true
  await page.getByRole('searchbox', { name: 'Виджет' }).fill('календарь')
  await page.getByRole('searchbox', { name: 'Виджет' }).press('Enter')
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  expect(requestedCatalog).toBe('календарь')
  await page.getByRole('link', { name: /Календарь пилота · Стоит сейчас · 2/ }).click()
  await expect(page.getByText('Найдено: 2')).toBeVisible()
  await page.getByRole('link', { name: 'Текущий клиент', exact: true }).click()
  await expect(
    page.getByRole('link', { name: 'Установленные виджеты', exact: true }),
  ).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('Данные устарели', { exact: true })).toBeVisible()
  const deepLink = page.url()
  await page.goto(deepLink)
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Обновить виджеты amoМаркета' })).toHaveCount(0)
  const copyReauthorization = page.getByRole('button', { name: 'Скопировать ссылку для клиента' })
  await expect(copyReauthorization).toHaveCount(0)
  requiresReauthorization = true
  await page.goto(deepLink)
  await expect(page.getByRole('heading', { name: 'Требуется переавторизация' })).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('clipboard unavailable')) },
    })
  })
  await copyReauthorization.click()
  await expect(page.getByRole('textbox', { name: 'Ссылка для клиента' })).toHaveValue(
    reauthorizationURL,
  )
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.resolve() },
    })
  })
  await copyReauthorization.click()
  await expect(page.getByText('Ссылка скопирована', { exact: true })).toBeVisible()
  requiresReauthorization = false
  await page.goto(deepLink)
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  await expect(copyReauthorization).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Путь к карточке аккаунта' }).getByRole('link').click()
  await expect(page.getByText('Найдено: 2')).toBeVisible()
  await page.getByRole('link', { name: 'amoМаркет', exact: true }).last().click()
  await page.getByRole('link', { name: /Календарь пилота · Стоял — удалили · 1/ }).click()
  await expect(page.getByText('Найдено: 1')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Клиент с удалением' })).toBeVisible()
  await page.goBack()
  conflictNext = true
  await page.getByRole('link', { name: /Календарь пилота · Стоял — удалили · 1/ }).click()
  await page.getByRole('button', { name: 'Открыть свежий снимок' }).click()
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  restricted = true
  await page.goto(address)
  await expect(page.getByRole('alert')).toContainText('Нет доступа к клиентам.')
  await expect(page.getByRole('link', { name: 'amoМаркет', exact: true })).toHaveCount(0)
})
