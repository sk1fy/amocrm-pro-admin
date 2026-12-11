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

test('numbered market pages preserve filters and restart after a revision change', async ({
  page,
}) => {
  test.skip(!origin, 'requires the Managers frontend URL')
  let revision = 1
  let isOurWidget = false
  const total = 52
  const longName = 'ОченьДлинноеНазваниеВиджета'.repeat(6)
  const longCode = 'fixture-' + 'identifier'.repeat(7)
  await page.route('**/api/v1/managers/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice('/api/v1/managers'.length)
    if (path === '/me') {
      return route.fulfill({
        json: {
          id: account,
          name: 'Менеджер',
          email: 'market@example.invalid',
          grants: ['clients.read'],
        },
      })
    }
    const catalog = path === market
    const clients = path === market + '/' + widget.code + '/accounts'
    const accountWidgets = path === accountPath + '/amo-market-widgets'
    if (accountWidgets) expect(url.searchParams.get('exclude_ours')).toBe('true')
    if (path === accountPath) {
      return route.fulfill({
        headers: { ETag: '"1"' },
        json: {
          account_id: account,
          amo_account_id: '101',
          current_domain: null,
          domain_aliases: null,
          display_name: 'Клиент проверки',
          classification: null,
          active_products_count: 0,
          version: 1,
          note: null,
          region: null,
          time_zone: null,
          capabilities: [],
          license: { state: 'unsupported', source: 'amocrm' },
          active_users: { state: 'unknown', source: 'amocrm' },
          amostart: { state: 'unknown', source: 'amocrm' },
        },
      })
    }
    if (!catalog && !clients && !accountWidgets) return route.fulfill({ status: 404 })
    const cursor = url.searchParams.get('cursor')
    if (accountWidgets && cursor === 'legacy-account-cursor') {
      return route.fulfill({ status: 400, json: { error: { code: 'invalid_argument' } } })
    }
    if (cursor && cursor !== 'cursor-' + revision) {
      return route.fulfill({ status: 409, json: { error: { code: 'conflict' } } })
    }
    const start = (Number(url.searchParams.get('page') ?? '1') - 1) * 25
    const items = Array.from({ length: Math.min(25, total - start) }, (_, index) => {
      const number = start + index + 1
      if (clients) {
        return {
          id: '661cf98b-8df1-42cc-beb4-' + String(number).padStart(12, '0'),
          amo_account_id: String(number),
          name: 'Клиент ' + number,
          domain: 'fixture.amocrm.test',
          observation,
        }
      }
      const row = { ...widget, code: 'fixture-' + number, name: 'Виджет ' + number }
      if (accountWidgets)
        return {
          widget: number === 1 ? { ...row, code: longCode, name: longName } : row,
          observation,
        }
      return { widget: row, first_seen_at: timestamp, current: 1, removed: 0, uncertain: 0 }
    })
    return route.fulfill({
      json: {
        ...snapshot,
        revision,
        total,
        items,
        widget: { ...widget, mark: isOurWidget ? 'ours' : widget.mark },
        account_covered: true,
        next_cursor: start + 25 < total ? 'cursor-' + revision : null,
      },
    })
  })

  await page.goto(
    new URL('/managers?section=market&market_mark=partner&market_sort=name', origin).href,
  )
  const last = page.getByRole('link', { name: 'Последняя страница', exact: true })
  await expect(last).toHaveAttribute('href', /market_page=3/)
  await last.click()
  await expect(page.getByText('51–52 из 52')).toBeVisible()
  await page.reload()
  await expect(page.getByText('51–52 из 52')).toBeVisible()
  revision++
  await page.getByRole('link', { name: 'Предыдущая страница', exact: true }).click()
  await expect(page.getByText('1–25 из 52')).toBeVisible()
  await expect(page).toHaveURL(/market_mark=partner&market_sort=name/)
  await expect(page).not.toHaveURL(/market_page=/)

  await page.goto(
    new URL(
      '/managers?section=market&market_widget=' + widget.code + '&market_state=current',
      origin,
    ).href,
  )
  await last.click()
  await expect(page).toHaveURL(/market_accounts_page=3/)
  await expect(page.getByText('Клиент 52', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Первая страница', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Клиент 1', exact: true })).toHaveAttribute(
    'href',
    /tab=market_widgets/,
  )
  isOurWidget = true
  await page.reload()
  await expect(page.getByRole('link', { name: 'Клиент 1', exact: true })).toHaveAttribute(
    'href',
    /tab=widgets/,
  )

  await page.goto(
    new URL(
      '/managers?section=clients&tab=market_widgets&account=' +
        account +
        '&market_account_cursor=legacy-account-cursor&market_account_page=2',
      origin,
    ).href,
  )
  const installed = page.getByRole('region', { name: 'Виджеты из amoМаркета в аккаунте' })
  await expect(installed).toBeVisible()
  await expect(page).not.toHaveURL(/legacy-account-cursor/)
  await expect(installed.getByRole('columnheader', { name: 'Чей', exact: true })).toHaveCount(0)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const longRow = installed.getByRole('row', { name: new RegExp(longName) })
    const title = longRow.getByRole('rowheader')
    await expect(title).toHaveCSS('font-size', '16px')
    await expect(longRow.getByRole('cell', { name: longCode })).toHaveCSS('font-size', '16px')
    await expect(longRow.getByRole('cell', { name: '02.12.2026', exact: true })).toHaveCSS(
      'font-size',
      '16px',
    )
    await expect(longRow.getByText('Стоит сейчас', { exact: true })).toHaveCSS('font-size', '12px')
    const titleLines = await title.evaluate((cell) => {
      const range = document.createRange()
      range.selectNodeContents(cell)
      return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size
    })
    expect(titleLines).toBeGreaterThan(1)
    await expect(longRow.getByRole('cell', { name: longCode })).toBeVisible()
    expect(
      await longRow.evaluate((row) => {
        const table = row.closest('table')
        const headers = Array.from(table?.querySelectorAll('thead th') ?? [])
        return Array.from(row.children).every((cell, index) => {
          const header = headers[index]
          return (
            header &&
            cell.clientWidth === header.clientWidth &&
            cell.clientWidth === cell.scrollWidth
          )
        })
      }),
    ).toBe(true)
  }
  await last.click()
  await expect(page).toHaveURL(/market_account_page=3/)
  await expect(page.getByRole('rowheader', { name: 'Виджет 52', exact: true })).toBeVisible()
})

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
  let portraitRestarted = false
  let changedAfterVisit = false
  let releaseMarketReads: () => void = () => undefined
  const marketReads = new Promise<void>((resolve) => {
    releaseMarketReads = resolve
  })
  const portraitQueries: Array<[string | null, string | null, string | null]> = []
  const freshAt = '2026-12-02T12:05:00Z'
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
              items: [
                {
                  widget,
                  first_seen_at: timestamp,
                  current: 2,
                  removed: 1,
                  uncertain: 1,
                  preferences: { mark: 'partner', in_portrait: true, version: 1 },
                },
              ],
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
    } else if (path === accountPath + '/portrait') {
      await route.fulfill({
        headers: { ETag: '"1"' },
        json: {
          account_id: account,
          template_version: 1,
          version: 1,
          company: {},
          topics: [],
          maturity_signals: [],
          audit_dates: [],
        },
      })
    } else if (path === '/portrait-template') {
      await route.fulfill({ headers: { ETag: '"1"' }, json: { version: 1, topics: [] } })
    } else if (path === '/portrait-niches') {
      await route.fulfill({
        json: { items: [], next_cursor: null, snapshot_at: timestamp, query_hash: 'fixture' },
      })
    } else if (path === accountPath + '/amo-market-widgets' && changedAfterVisit) {
      await marketReads
      await route.fulfill({
        json: {
          ...snapshot,
          revision: 3,
          as_of: freshAt,
          account_covered: true,
          items: [],
          summary: {
            current: 0,
            removed: 0,
            uncertain: 0,
            status: 'fresh',
            observed_at: freshAt,
          },
        },
      })
    } else if (
      path === accountPath + '/amo-market-widgets' &&
      url.searchParams.has('in_portrait')
    ) {
      const cursor = url.searchParams.get('cursor')
      const revision = url.searchParams.get('revision')
      const asOf = url.searchParams.get('as_of')
      portraitQueries.push([cursor, revision, asOf])
      if (cursor === 'portrait-changed') {
        portraitRestarted = true
        await route.fulfill({ status: 409, json: { error: { code: 'conflict' } } })
        return
      }
      const name = portraitRestarted
        ? 'Свежий снимок портрета'
        : cursor
          ? 'Вторая страница портрета'
          : 'Виджет из снимка каталога'
      await route.fulfill({
        json: {
          ...snapshot,
          revision: portraitRestarted ? 2 : 1,
          as_of: portraitRestarted ? freshAt : timestamp,
          account_covered: true,
          next_cursor: portraitRestarted ? null : cursor ? 'portrait-changed' : 'portrait-page-2',
          items: [{ widget: { ...widget, code: cursor ?? 'fixture-portrait', name }, observation }],
        },
      })
    } else if (path === accountPath + '/amo-market-widgets') {
      if (!portraitRestarted) {
        expect(url.searchParams.get('revision')).toBe('1')
        expect(url.searchParams.get('as_of')).toBe(timestamp)
      }
      await route.fulfill({
        json: {
          ...snapshot,
          account_covered: true,
          summary: {
            current: 1,
            removed: 0,
            uncertain: 1,
            status: 'fresh',
            observed_at: timestamp,
          },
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
  const marketTable = page.getByRole('region', { name: 'Каталог amoМаркета' })
  await expect(marketTable.getByRole('columnheader', { name: 'Всего', exact: true })).toBeVisible()
  await expect(marketTable.getByRole('cell', { name: '4', exact: true })).toBeVisible()
  await page.getByRole('link', { name: /У 2 · Клиенты с виджетом Календарь пилота/ }).click()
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
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  await expect(copyReauthorization).toHaveCount(0)
  await page.getByRole('link', { name: 'Наши виджеты', exact: true }).click()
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
  await page.getByRole('link', { name: 'Портрет клиента', exact: true }).click()
  const tracked = page.getByRole('region', { name: 'Виджеты из amoМаркета' })
  await expect(tracked.getByText('Виджет из снимка каталога')).toBeVisible()
  await tracked.getByRole('button', { name: 'Показать ещё' }).click()
  await expect(tracked.getByText('Вторая страница портрета')).toBeVisible()
  await tracked.getByRole('button', { name: 'Показать ещё' }).click()
  await expect(tracked.getByRole('alert')).toContainText('Снимок amoМаркета изменился')
  await tracked.getByRole('button', { name: 'Открыть свежий снимок' }).click()
  await expect(tracked.getByText('Свежий снимок портрета')).toBeVisible()
  const portraitSteps = portraitQueries.filter((query, index) =>
    query.some((value, part) => value !== portraitQueries[index - 1]?.[part]),
  )
  expect(portraitSteps).toEqual([
    [null, '1', timestamp],
    ['portrait-page-2', '1', timestamp],
    ['portrait-changed', '1', timestamp],
    [null, null, null],
  ])
  const freshPortrait = new URL(page.url())
  expect(freshPortrait.searchParams.get('tab')).toBe('portrait')
  expect(freshPortrait.searchParams.has('market_account_revision')).toBe(false)
  expect(freshPortrait.searchParams.has('market_account_as_of')).toBe(false)
  const installedTab = page.getByRole('link', { name: 'Установленные виджеты', exact: true })
  const portraitTab = page.getByRole('link', { name: 'Портрет клиента', exact: true })
  const breadcrumb = page.getByRole('navigation', { name: 'Путь к карточке аккаунта' })
  await installedTab.click()
  await expect(page.getByRole('rowheader', { name: 'Календарь пилота' })).toBeVisible()
  await expect(installedTab).toHaveAccessibleDescription(/Подтверждённых текущих установок: 1/)
  await portraitTab.click()
  await expect(tracked.getByText('Свежий снимок портрета')).toBeVisible()
  await breadcrumb.getByRole('link').click()
  await expect(page.getByText('Найдено: 2')).toBeVisible()
  changedAfterVisit = true
  const requestedMarket = (path: string, portrait: boolean) => {
    const url = new URL(path)
    return (
      url.pathname.endsWith('/amo-market-widgets') &&
      url.searchParams.has('in_portrait') === portrait
    )
  }
  const returnToPortrait = page.waitForRequest((request) => requestedMarket(request.url(), true))
  const refreshAccount = page.waitForRequest((request) => requestedMarket(request.url(), false))
  await page.goBack()
  try {
    await Promise.all([returnToPortrait, refreshAccount])
    await expect(tracked.getByRole('status')).toHaveText('Загружаем виджеты из amoМаркета…')
    await expect(tracked.getByText('Свежий снимок портрета')).toHaveCount(0)
    await expect(installedTab).toHaveAccessibleDescription('Загружается снимок amoМаркета')
    await installedTab.click()
    await expect(page.getByText('Загружаем установленные виджеты…')).toBeVisible()
    await expect(page.getByRole('rowheader', { name: 'Календарь пилота' })).toHaveCount(0)
  } finally {
    releaseMarketReads()
  }
  await expect(page.getByText('Для аккаунта нет записей о сторонних виджетах.')).toBeVisible()
  await expect(installedTab).toHaveAccessibleDescription('Подтверждённых текущих установок: 0')
  const newPortrait = page.waitForResponse((response) => requestedMarket(response.url(), true))
  await portraitTab.click()
  await newPortrait
  await expect(tracked).toHaveCount(0)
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

test('catalog preferences keep public installation counts and separate rights', async ({
  page,
}) => {
  test.skip(!origin, 'requires the Managers frontend URL')
  let reader = false
  let mark = 'unknown'
  let tracked = false
  let version = 1
  const methods: string[] = []
  await page.route('**/api/v1/managers/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice('/api/v1/managers'.length)
    if (path === '/me') {
      await route.fulfill({
        json: {
          id: account,
          name: 'Менеджер',
          email: 'market@example.invalid',
          grants: reader ? ['clients.read'] : ['clients.read', 'catalog.manage'],
        },
      })
      return
    }
    if (path === market) {
      const selectedMark = url.searchParams.get('mark')
      const items = [
        {
          widget: { ...widget, mark },
          first_seen_at: timestamp,
          current: 3,
          removed: 1,
          uncertain: 2,
          preferences: { mark, in_portrait: tracked, version },
        },
        {
          widget: { ...widget, code: 'fixture-own', name: 'Свой виджет', mark: 'ours' },
          first_seen_at: timestamp,
          current: 1,
          removed: 0,
          uncertain: 0,
          preferences: { mark: 'ours', in_portrait: false, version: 2 },
        },
      ]
      await route.fulfill({
        json: {
          ...snapshot,
          revision: version,
          editing_enabled: true,
          mark_counts: {
            unknown: Number(mark === 'unknown'),
            partner: Number(mark === 'partner'),
            ours: 1,
          },
          items: selectedMark ? items.filter((item) => item.widget.mark === selectedMark) : items,
        },
      })
      return
    }
    if (path === market + '/' + widget.code + '/preferences') {
      const request = route.request()
      expect(request.method()).toBe('PUT')
      expect(request.headers()['idempotency-key']).toMatch(/^[a-f0-9-]+$/)
      expect(request.headers()['if-match']).toBe('"' + version + '"')
      const patch = request.postDataJSON()
      methods.push(JSON.stringify(patch))
      if (patch.mark) {
        mark = patch.mark
      }
      tracked = mark === 'unknown' ? false : (patch.in_portrait ?? tracked)
      version++
      await route.fulfill({
        headers: { ETag: '"' + version + '"' },
        json: { mark, in_portrait: tracked, version },
      })
      return
    }
    await route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
  })

  await page.goto(new URL('/managers?section=market', origin).href)
  const table = page.getByRole('table', { name: '' })
  const row = page.getByRole('row').filter({ hasText: widget.name })
  const own = page.getByRole('row').filter({ hasText: 'Свой виджет' })
  const track = row.getByRole('switch')
  await expect(table.getByRole('columnheader')).toHaveCount(7)
  await expect(row.getByText('Без свежего подтверждения · 2')).toBeVisible()
  await row.getByText('Без свежего подтверждения · 2').press('Enter')
  await expect(row.getByText(/последнее подтверждение устарело/)).toBeVisible()
  await expect(track).toHaveCount(0)
  await expect(own.getByText('Наш', { exact: true })).toBeVisible()
  await expect(own.getByRole('button', { name: 'Партнёрский' })).toHaveCount(0)
  await expect(own.getByRole('switch')).not.toBeChecked()

  await row.getByRole('button', { name: 'Партнёрский' }).click()
  await expect(track).not.toBeChecked()
  await track.click()
  await expect(track).toBeChecked()
  await expect(row.getByText('У 3', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Партнёрские · 1' }).click()
  await expect(own).toHaveCount(0)
  await row.getByRole('button', { name: 'Неизвестно' }).click()
  await expect(page.getByText('По этим условиям виджеты не найдены.')).toBeVisible()
  await page.getByRole('button', { name: 'Все · 2' }).click()
  await expect(row.getByRole('button', { name: 'Неизвестно' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(track).toHaveCount(0)
  expect(methods).toEqual(['{"mark":"partner"}', '{"in_portrait":true}', '{"mark":"unknown"}'])

  reader = true
  await page.reload()
  await expect(row.getByText('Неизвестно', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Партнёрский' })).toHaveCount(0)
  await expect(own.getByRole('switch')).toHaveCount(0)
  await expect(own.getByRole('img', { name: 'Показ в портрете выключен' })).toBeVisible()
  mark = 'partner'
  tracked = true
  await page.reload()
  await expect(row.getByRole('switch')).toHaveCount(0)
  await expect(row.getByRole('img', { name: 'Показ в портрете включён' })).toBeVisible()
  await expect(row.getByText('У 3', { exact: true })).toBeVisible()
})

test('Managers category dictionary edits the catalog and keeps filters in the URL', async ({
  page,
}) => {
  test.skip(!origin, 'requires the Managers frontend URL')
  let category = 'telephony'
  let revision = 1
  let reader = false
  let failedRenameKey: string | undefined
  const names = new Map([
    ['telephony', 'Телефония'],
    ['amma', 'Амма и агенты'],
  ])
  await page.route('**/api/v1/managers/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.slice('/api/v1/managers'.length)
    if (path === '/me') {
      await route.fulfill({
        json: {
          id: account,
          name: 'Менеджер',
          email: 'market@example.invalid',
          grants: reader ? ['clients.read'] : ['clients.read', 'catalog.manage'],
        },
      })
      return
    }
    if (path === market) {
      const filter = url.searchParams.get('category')
      await route.fulfill({
        json: {
          ...snapshot,
          revision,
          categories: Array.from(names, ([code, name]) => ({
            code,
            name,
            widget_count: Number(code === category),
          })),
          items:
            !filter || filter === category
              ? [
                  {
                    widget: { ...widget, category },
                    first_seen_at: timestamp,
                    current: 1,
                    removed: 0,
                    uncertain: 0,
                  },
                ]
              : [],
        },
      })
      return
    }
    if (path === '/amo-market/categories') {
      const request = route.request()
      const body = request.postDataJSON()
      expect(request.method()).toBe('POST')
      expect(request.headers()['idempotency-key']).toMatch(/^[a-f0-9-]+$/)
      expect(body.revision).toBe(revision)
      let code = body.code
      switch (body.action) {
        case 'create':
          code = 'custom:fixture'
          names.set(code, body.name)
          break
        case 'rename':
          if (body.name === 'Архив команды') {
            const key = request.headers()['idempotency-key']
            if (!failedRenameKey) {
              failedRenameKey = key
              await route.fulfill({ status: 503, json: { error: { code: 'backend_unavailable' } } })
              return
            }
            expect(key).toBe(failedRenameKey)
          }
          names.set(code, body.name)
          break
        case 'assign':
          expect(body.widget_code).toBe(widget.code)
          category = code
          break
        case 'delete':
          names.delete(code)
          code = ''
          break
        default:
          throw Error('unsupported fixture category change')
      }
      revision++
      await route.fulfill({ json: { code } })
      return
    }
    await route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(new URL('/managers?section=market', origin).href)
  const dictionary = page.getByRole('button', { name: /Справочник ·/ })
  const dialog = page.getByRole('dialog', { name: 'Категории amoМаркета' })
  const widgetCategory = page.getByRole('combobox', { name: 'Категория: ' + widget.name })
  await expect(widgetCategory).toHaveValue('telephony')
  await expect(page.getByRole('rowheader', { name: /Календарь пилота/ })).toBeVisible()
  await page.getByRole('button', { name: 'Стоял — удалили', exact: true }).click()
  await expect(page).toHaveURL(/market_sort=removed/)
  const removed = page.getByRole('columnheader', { name: /Стоял — удалили/ })
  await expect(removed).toHaveAttribute('aria-sort', 'descending')
  const zero = page.getByRole('cell', { name: '0', exact: true })
  await expect(zero.getByText('0')).toHaveCSS('min-width', '44px')
  await dictionary.click()
  await expect(dialog.getByRole('button', { name: /Удалить категорию «Телефония»/ })).toHaveCount(0)
  const name = dialog.getByRole('textbox', { name: 'Новое значение' })
  await name.fill('Документы пилота')
  await dialog.getByRole('button', { name: '+ В справочник' }).click()
  const rename = dialog.getByRole('textbox', { name: 'Переименовать Документы пилота' })
  await expect(rename).toHaveValue('Документы пилота')
  await rename.fill('Документы команды')
  await rename.press('Enter')
  await expect(
    dialog.getByRole('textbox', { name: 'Переименовать Документы команды' }),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Готово' }).click()
  await dictionary.click()
  await dialog
    .getByRole('textbox', { name: 'Переименовать Документы команды' })
    .fill('Архив команды')
  await dialog.getByRole('button', { name: 'Готово' }).click()
  const saveError = page
    .getByRole('alert')
    .filter({ hasText: 'Сохранение категории не подтверждено.' })
  await expect(saveError).toBeVisible()
  await saveError.getByRole('button', { name: 'Проверить повтором' }).click()
  await expect(saveError).toHaveCount(0)
  await expect(widgetCategory.getByRole('option', { name: 'Архив команды' })).toHaveCount(1)
  await widgetCategory.selectOption('custom:fixture')
  await expect(widgetCategory).toHaveValue('custom:fixture')
  await dictionary.click()
  await dialog.getByRole('button', { name: 'Удалить категорию «Амма и агенты»' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Переименовать Амма и агенты' })).toHaveCount(0)
  await dialog
    .getByRole('button', { name: 'Показать виджеты категории «Архив команды» · 1' })
    .click()
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL(/market_category=custom%3Afixture/)
  await expect(page.getByRole('combobox', { name: 'Категория', exact: true })).toHaveValue(
    'custom:fixture',
  )

  reader = true
  await page.reload()
  await expect(widgetCategory).toHaveCount(0)
  await dictionary.click()
  await expect(dialog.getByText('Архив команды')).toBeVisible()
  await expect(dialog.getByRole('textbox')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})
