import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

const origin = process.env.E2E_MANAGER_ORIGIN ?? ''
const managersFrontend = process.env.E2E_MANAGER_FRONTEND_URL ?? origin
const email = process.env.E2E_MANAGER_EMAIL ?? ''
const password = process.env.E2E_MANAGER_PASSWORD ?? ''
const readerEmail = process.env.E2E_MANAGER_READ_ONLY_EMAIL ?? ''
const noReadEmail = process.env.E2E_MANAGER_NO_READ_EMAIL ?? ''
const accountId = process.env.E2E_MANAGER_AMO_ACCOUNT_ID ?? ''
const productCode = process.env.E2E_MANAGER_PRODUCT_CODE ?? ''
const phase = process.env.E2E_MANAGER_INSTALLATIONS_PHASE
const path = '/api/v1/managers/installations'

test('refreshes the installations snapshot in place and preserves filters', async ({ page }) => {
  test.skip(!managersFrontend, 'requires the Managers frontend URL')
  const requests: URLSearchParams[] = []
  let snapshot = 1
  let releaseRefresh = () => {}
  const pendingRefresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve
  })
  await page.route('**/api/v1/managers/me', (route) =>
    route.fulfill({
      json: {
        id: '0bf87452-f1a3-44ac-a267-394e311ef5ef',
        email: 'manager@example.invalid',
        name: 'Менеджер',
        grants: ['clients.read', 'catalog.manage'],
      },
    }),
  )
  await page.route('**/api/v1/managers/installations?**', async (route) => {
    requests.push(new URL(route.request().url()).searchParams)
    const number = snapshot
    if (number === 2) await pendingRefresh
    const snapshotAt = `2026-12-06T12:0${number}:00Z`
    await route.fulfill({
      json: {
        items: [],
        next_cursor: null,
        snapshot_at: snapshotAt,
        summary: { total: 0, reviewed: 0, unreviewed: 0 },
        sources: [{ backend: 'platform', status: 'available', observed_at: snapshotAt }],
      },
    })
  })
  const params = 'section=installations&q=fixture&review=reviewed&cursor=fixture-cursor&page=2'
  await page.goto(new URL('/managers?' + params, managersFrontend).href)
  const refresh = page.getByRole('button', { name: 'Обновить установки' })
  const settings = page.getByRole('button', { name: 'Настройка сделок' })
  await expect(refresh).toBeEnabled()
  await expect(settings).toBeVisible()
  expect(requests[0].get('page')).toBe('2')
  let documentLoads = 0
  page.on('load', () => {
    documentLoads++
  })

  snapshot = 2
  await refresh.click()
  await expect(refresh).toBeDisabled()
  await expect(page.getByText('Загружаем установки…')).toBeVisible()
  releaseRefresh()
  await expect(page.locator('time[datetime="2026-12-06T12:02:00Z"]')).toBeVisible()
  await expect(page).not.toHaveURL(/cursor=|page=/)
  expect(requests.at(-1)?.get('q')).toBe('fixture')
  expect(requests.at(-1)?.get('review')).toBe('reviewed')
  expect(requests.at(-1)?.has('cursor')).toBe(false)

  snapshot = 3
  await refresh.click()
  await expect(page.locator('time[datetime="2026-12-06T12:03:00Z"]')).toBeVisible()
  expect(documentLoads).toBe(0)
})

test('the unspecified client status explains where to set it', async ({ page }) => {
  test.skip(!managersFrontend, 'requires the Managers frontend URL')
  const timestamp = '2026-12-06T12:00:00Z'
  const account = '0bf87452-f1a3-44ac-a267-394e311ef5ef'
  const installation = {
    id: 'c307eb26-3a0a-4573-9250-ce388be35cce',
    account_id: account,
    amo_account_id: '100100',
    account_domain: 'fixture-retail.amocrm.test',
    product_code: 'fixture-widget',
    product_name: 'Тестовый виджет',
    generation: 1,
    kind: 'install',
    installed_at: timestamp,
    removed_at: null,
    last_lifecycle_event: 'installed',
    lifecycle: 'current',
    authorization: 'authorized',
    activation_status: 'unavailable',
    review: { reviewed: false },
    access: {
      active: false,
      source: 'none',
      valid_until: null,
      own_until: null,
      computed_at: timestamp,
    },
    version: 1,
  }
  await page.route('**/api/v1/managers/me', (route) =>
    route.fulfill({
      json: {
        id: account,
        email: 'manager@example.invalid',
        name: 'Менеджер',
        grants: ['clients.read'],
      },
    }),
  )
  await page.route('**/api/v1/managers/installations?**', (route) =>
    route.fulfill({
      json: {
        items: [
          installation,
          {
            ...installation,
            id: 'd510991c-8394-4a5b-b379-636e119eec7b',
            account_id: '85eb5b0c-45fa-48b8-865c-137f34641ff8',
            amo_account_id: '100101',
            account_classification: 'Наш клиент',
          },
        ],
        next_cursor: null,
        snapshot_at: timestamp,
        summary: { total: 2, reviewed: 0, unreviewed: 2 },
        sources: [{ backend: 'platform', status: 'available', observed_at: timestamp }],
      },
    }),
  )

  await page.goto(new URL('/managers?section=installations', managersFrontend).href)
  const status = page.getByRole('button', { name: 'Не указано' })
  const hint = page.getByRole('tooltip')
  await expect(status).toBeVisible()
  await expect(hint).toBeHidden()
  await status.hover()
  await expect(hint).toBeVisible()
  await expect(hint).toHaveText(
    'Для этого аккаунта не задан статус клиента. Его можно выбрать в карточке клиента.',
  )
  await hint.hover()
  await expect(hint).toBeVisible()
  await page.getByRole('heading', { name: 'Установки' }).hover()
  await expect(hint).toBeHidden()

  await status.focus()
  await expect(hint).toBeVisible()
  await expect(status).toHaveAccessibleDescription(/статус клиента/)
  await page.keyboard.press('Escape')
  await expect(hint).toBeHidden()
  const assigned = page.getByText('Наш клиент', { exact: true })
  await expect(assigned).toBeVisible()
  await assigned.hover()
  await expect(hint).toBeHidden()
})

test('keeps the Moscow offset to the right of account metadata', async ({ page }) => {
  test.skip(!managersFrontend, 'requires the Managers frontend URL')
  const timestamp = '2026-12-06T12:00:00Z'
  const account = '0bf87452-f1a3-44ac-a267-394e311ef5ef'
  const installation = {
    id: 'c307eb26-3a0a-4573-9250-ce388be35cce',
    account_id: account,
    amo_account_id: '100100',
    account_domain: 'fixture-retail.amocrm.test',
    account_name: 'Тестовый магазин, Екатеринбург',
    account_time_zone: 'Asia/Yekaterinburg',
    account_classification: 'Свободный клиент',
    product_code: 'fixture-widget',
    product_name: 'Тестовый виджет',
    generation: 1,
    kind: 'install',
    installed_at: timestamp,
    removed_at: null,
    last_lifecycle_event: 'installed',
    lifecycle: 'current',
    authorization: 'authorized',
    activation_status: 'unavailable',
    review: { reviewed: false },
    access: {
      active: false,
      source: 'none',
      valid_until: null,
      own_until: null,
      computed_at: timestamp,
    },
    version: 1,
  }
  await page.route('**/api/v1/managers/me', (route) =>
    route.fulfill({
      json: {
        id: account,
        email: 'manager@example.invalid',
        name: 'Менеджер',
        grants: ['clients.read'],
      },
    }),
  )
  await page.route('**/api/v1/managers/installations?**', (route) =>
    route.fulfill({
      json: {
        items: [
          installation,
          {
            ...installation,
            id: 'd510991c-8394-4a5b-b379-636e119eec7b',
            account_id: '85eb5b0c-45fa-48b8-865c-137f34641ff8',
            amo_account_id: '100101',
            account_domain: 'fixture-other.amocrm.test',
            account_name: null,
            account_classification: null,
          },
        ],
        next_cursor: null,
        snapshot_at: timestamp,
        summary: { total: 2, reviewed: 0, unreviewed: 2 },
        sources: [{ backend: 'platform', status: 'available', observed_at: timestamp }],
      },
    }),
  )

  await page.goto(new URL('/managers?section=installations', managersFrontend).href)
  const link = page.getByRole('link', { name: 'fixture-retail', exact: true })
  const accountCell = page.getByRole('cell').filter({ has: link })
  const name = accountCell.getByText('Тестовый магазин, Екатеринбург')
  const status = accountCell.getByText('Свободный клиент', { exact: true })
  const zone = accountCell.getByText('+2 МСК', { exact: true })
  await expect(link).toBeVisible()
  await expect(name).toBeVisible()
  await expect(status).toBeVisible()
  await expect(zone).toBeVisible()
  const [nameBox, statusBox, zoneBox] = await Promise.all([
    name.boundingBox(),
    status.boundingBox(),
    zone.boundingBox(),
  ])
  expect(zoneBox!.x).toBeGreaterThanOrEqual(
    Math.max(nameBox!.x + nameBox!.width, statusBox!.x + statusBox!.width),
  )
  expect(zoneBox!.y).toBeLessThan(statusBox!.y + statusBox!.height)

  const otherCell = page
    .getByRole('cell')
    .filter({ has: page.getByRole('link', { name: 'fixture-other', exact: true }) })
  const otherStatus = otherCell.getByRole('button', { name: 'Не указано' })
  const otherZone = otherCell.getByText('+2 МСК', { exact: true })
  await expect(otherStatus).toBeVisible()
  await expect(otherZone).toBeVisible()
  const [otherStatusBox, otherZoneBox] = await Promise.all([
    otherStatus.boundingBox(),
    otherZone.boundingBox(),
  ])
  expect(otherZoneBox!.x).toBeGreaterThanOrEqual(otherStatusBox!.x + otherStatusBox!.width)
  expect(otherZoneBox!.y).toBeLessThan(otherStatusBox!.y + otherStatusBox!.height)
})

function queueUrl(review: 'reviewed' | 'unreviewed'): URL {
  const url = new URL('/managers', origin)
  url.search = new URLSearchParams({ section: 'installations', q: accountId, review }).toString()
  return url
}

async function signIn(page: Page, address: string, url: URL) {
  await page.goto(url.href)
  await expect(page.getByRole('heading', { name: 'Кабинет менеджеров' })).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await page.getByLabel('Email').fill(address)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible()
  await expect(page).toHaveURL(url.href)
}

function installationRow(page: Page) {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: accountId, exact: true }) })
    .filter({ has: page.getByTitle(productCode, { exact: true }) })
}

async function openAccount(page: Page) {
  await installationRow(page).getByRole('button', { name: 'Подробнее', exact: true }).click()
  const card = page.getByRole('region', { name: 'Аккаунт amoCRM ' + accountId })
  await expect(card).toBeVisible()
  await expect(card.getByText('Авторизована', { exact: true })).toBeVisible()
  await expect(card.getByText('Нет сведений об активации', { exact: true })).toBeVisible()
  await expect(card.getByText('Пробный период', { exact: true })).toBeVisible()
  await expect(card.getByRole('link', { name: 'История клиента' })).toBeVisible()
  await expect(
    card.getByText('Действует до', { exact: true }).locator('xpath=following-sibling::dd[1]/time'),
  ).toHaveAttribute('datetime', /T/)
  await expect(card.getByText('Platform · снимок на').locator('time')).toHaveAttribute(
    'datetime',
    /T/,
  )
  return card
}

function installationIdentity(value: unknown) {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('items' in value) ||
    !Array.isArray(value.items)
  ) {
    throw new Error('expected installations list')
  }
  const rows: unknown[] = value.items
  const row = rows.find(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      'amo_account_id' in item &&
      item.amo_account_id === accountId &&
      'product_code' in item &&
      item.product_code === productCode,
  )
  if (
    typeof row !== 'object' ||
    row === null ||
    !('id' in row) ||
    typeof row.id !== 'string' ||
    !('version' in row) ||
    typeof row.version !== 'number'
  ) {
    throw new Error('missing OAuth installation identity')
  }
  return { id: row.id, version: row.version }
}

test('the live OAuth installation can be reviewed and grants protect direct requests', async ({
  page,
  browser,
}) => {
  test.skip(
    phase !== 'before-restart' ||
      !origin ||
      !email ||
      !password ||
      !readerEmail ||
      !noReadEmail ||
      !accountId ||
      !productCode,
    'requires a running A03 OAuth fixture, three manager accounts, and the before-restart phase',
  )

  const listUrl = new URL(path + '?q=' + encodeURIComponent(accountId), origin).href
  expect((await page.request.get(listUrl)).status()).toBe(401)
  await signIn(page, email, queueUrl('unreviewed'))
  const row = installationRow(page)
  await expect(row.getByRole('button', { name: 'Проверен' })).toBeVisible()
  await openAccount(page)

  await page
    .getByRole('searchbox', { name: 'Поиск по установкам' })
    .fill('a03-no-matching-installation')
  await expect(page.getByText('Установки не найдены')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('q')).toBe('a03-no-matching-installation')
  await page.goBack()
  await expect(page).toHaveURL(queueUrl('unreviewed').href)
  await expect(row).toBeVisible()

  const put = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/review'),
  )
  await row.getByRole('button', { name: 'Проверен' }).click()
  const result = await put
  expect(result.status()).toBe(200)
  expect(result.headers().etag).toMatch(/^"\d+"$/)
  await expect(page.getByText('Установки не найдены')).toBeVisible()

  await page.getByRole('button', { name: /^Проверенные/ }).click()
  await expect(row.getByRole('button', { name: 'Вернуть' })).toBeVisible()
  const reader = await browser.newPage()
  const limited = await browser.newPage()
  try {
    await signIn(reader, readerEmail, queueUrl('reviewed'))
    await expect(installationRow(reader)).toBeVisible()
    await expect(installationRow(reader).getByRole('button', { name: 'Вернуть' })).toHaveCount(0)
    const readerList = await reader.request.get(listUrl)
    expect(readerList.status()).toBe(200)
    const { id, version } = installationIdentity(await readerList.json())
    const deniedReview = await reader.request.put(
      new URL(path + '/' + id + '/review', origin).href,
      {
        headers: {
          Origin: new URL(origin).origin,
          'X-Requested-With': 'admin-ui',
          'Idempotency-Key': randomUUID(),
          'If-Match': '"' + version + '"',
        },
        data: { reviewed: false },
      },
    )
    expect(deniedReview.status()).toBe(403)

    await signIn(limited, noReadEmail, queueUrl('reviewed'))
    await expect(limited.getByText('Нет доступа к установкам.')).toBeVisible()
    await expect(installationRow(limited)).toHaveCount(0)
    expect((await limited.request.get(listUrl)).status()).toBe(403)
    await expect(installationRow(page).getByRole('button', { name: 'Вернуть' })).toBeVisible()
  } finally {
    await Promise.all([reader.close(), limited.close()])
  }
})

test('the review and account details survive Admin and Platform restart', async ({ page }) => {
  test.skip(
    phase !== 'after-restart' || !origin || !email || !password || !accountId || !productCode,
    'requires a running A03 OAuth fixture and the after-restart phase',
  )

  await signIn(page, email, queueUrl('reviewed'))
  const row = installationRow(page)
  await expect(row.getByRole('button', { name: 'Вернуть' })).toBeVisible()
  const card = await openAccount(page)
  await expect(card.getByText('ID проверившего', { exact: true })).toBeHidden()
  await card.getByText('Технические данные', { exact: true }).click()
  await expect(
    card.getByText('ID проверившего', { exact: true }).locator('xpath=following-sibling::dd[1]'),
  ).toHaveText(/^[a-f0-9-]{36}$/)
  await expect(
    card.getByText('Дата проверки', { exact: true }).locator('xpath=following-sibling::dd[1]/time'),
  ).toHaveAttribute('datetime', /T/)

  const put = page.waitForResponse(
    (response) => response.request().method() === 'PUT' && response.url().endsWith('/review'),
  )
  await row.getByRole('button', { name: 'Вернуть' }).click()
  expect((await put).status()).toBe(200)
  await expect(page.getByText('Установки не найдены')).toBeVisible()
  await page.getByRole('button', { name: /^Непроверенные/ }).click()
  await expect(row.getByRole('button', { name: 'Проверен' })).toBeVisible()
  await page.reload()
  await expect(row.getByRole('button', { name: 'Проверен' })).toBeVisible()
})
