// Run after the partners build with: node partners/screens.mjs
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { chromium } from 'playwright'

const sections = [
  'widgets',
  'accounts',
  'clients',
  'promos',
  'catalog',
  'notifications',
  'operations',
]
const products = ['TOP', 'FREE', 'PRO'].map((tier, i) => ({
  id: String(i),
  tier,
  name: ['Задачи клиента', 'Срок сделки', 'Отчёт по задачам'][i],
  price_rub: [10000, 0, 25000][i],
  trial_days: [90, 0, 14][i],
  description: 'Описание виджета',
  category: 'Аналитика',
  install_url: 'https://fixture.example.invalid/install',
}))
const accounts = Array.from({ length: 7 }, (_, i) => ({
  id: String(100 + i),
  domain: 'fixture-' + i,
  name: 'Организация ' + i,
}))
const scope = {
  observed_at: '2026-11-09T00:00:00Z',
  products,
  accounts,
  installations: accounts.map((a, i) => ({
    episode_id: String(i),
    account_id: a.id,
    product_id: String(i % 3),
    installed_at: '2026-11-09',
    paid_until: '2027-02-07',
    price_rub: [5000, 0, 12500][i % 3],
    status: 'Тест',
    trial_available: true,
    approval_required: i === 3,
  })),
}
const wallet = {
  balance: 5000,
  promos: [{ code: 'EXAMPLE', enabled: true, created_at: '2026-11-02', accounts: 1, clients: 1 }],
  orders: [],
  clients: [
    {
      name: 'Пётр',
      phone: '+70000000000',
      account_id: '100',
      domain: 'fixture-0',
      code: 'EXAMPLE',
      widget: 'Задачи клиента',
      created_at: '2026-11-03',
    },
  ],
  requests: [],
  operations: [
    {
      created_at: '2026-11-05',
      title: 'Начисление бонусов',
      detail: 'Акция',
      actor: 'Менеджер',
      amount: 5000,
    },
  ],
}
const me = {
  id: 'fixture',
  name: 'Партнёр',
  phones: ['+70000000000'],
  pro: false,
  pro_until: '2026-10-27',
  trial_available: false,
  inn: '0000000000',
}
function serveAsset(route, pathname) {
  if (pathname !== '/' && !/^\/assets\/[a-zA-Z0-9_.-]+$/.test(pathname)) return route.abort()
  return route.fulfill({
    path: fileURLToPath(
      new URL('../dist-partners' + (pathname === '/' ? '/index.html' : pathname), import.meta.url),
    ),
  })
}

// Exercise real cookie persistence with a fresh browser profile and a fixture API.
async function checkSession(remember) {
  const dir = await mkdtemp(join(tmpdir(), 'partner-session-'))
  let context
  let activities = 0
  let logins = 0
  const start = async () => {
    context = await chromium.launchPersistentContext(dir)
    const page = context.pages()[0]
    await page.route('**/*', async (route) => {
      const request = route.request()
      const { origin, pathname } = new URL(request.url())
      if (origin !== 'https://fixture.example.invalid') return route.abort()
      if (!pathname.startsWith('/api/')) return serveAsset(route, pathname)
      const cookie = 'partner_session=fixture'
      if (pathname === '/api/v1/partners/login') {
        assert.equal(request.postDataJSON().remember_device, remember)
        logins++
        return route.fulfill({
          json: { ok: true },
          headers: {
            'set-cookie':
              cookie +
              '; Secure; HttpOnly; Path=/; SameSite=Strict' +
              (remember ? '; Max-Age=108000' : ''),
          },
        })
      }
      if (!(await request.headerValue('cookie'))?.includes(cookie))
        return route.fulfill({ status: 401 })
      if (pathname === '/api/v1/partners/me') {
        return route.fulfill({ json: { ...me, cabinet_type: 'test', tracks_activity: true } })
      }
      assert.equal(pathname, '/api/v1/partners/activity')
      assert.equal(request.method(), 'POST')
      assert.equal(await request.headerValue('x-requested-with'), 'admin-ui')
      assert.ok(await request.headerValue('idempotency-key'))
      activities++
      return route.fulfill({ json: { ok: true } })
    })
    await page.goto('https://fixture.example.invalid/')
    return page
  }
  try {
    let page = await start()
    await page.getByLabel('Телефон').fill('70000000000')
    await page.getByLabel('Пароль', { exact: true }).fill('fixture')
    const checkbox = page.getByRole('checkbox', { name: 'Запомнить устройство' })
    assert.equal(await checkbox.isChecked(), false)
    if (remember) await checkbox.press('Space')
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await page.getByText('demo-stroy').waitFor()
    await context.close()
    page = await start()
    if (remember) {
      await page.getByText('demo-stroy').waitFor()
      await page.evaluate(() =>
        globalThis.document.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Tab' })),
      )
      assert.equal(activities, 0)
      const activity = page.waitForResponse((response) =>
        response.url().endsWith('/partners/activity'),
      )
      await page.keyboard.press('Tab')
      assert.equal((await activity).status(), 200)
      await page.keyboard.press('Tab')
      await page.waitForLoadState('networkidle')
      assert.equal(activities, 1)
    } else {
      await page.getByLabel('Телефон').waitFor()
    }
    assert.equal(logins, 1)
  } finally {
    await context?.close()
    await rm(dir, { recursive: true, force: true })
  }
}
await checkSession(false)
await checkSession(true)
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ locale: 'ru-RU' })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'https://fixture.example.invalid') return route.abort()
    if (pathname.startsWith('/api/')) {
      if (me.cabinet_type === 'test' && pathname !== '/api/v1/partners/me')
        errors.push('Live request in test mode ' + pathname)
      const payload = { me, scope, wallet }[pathname.split('/').pop()]
      if (!payload || route.request().method() !== 'GET') {
        errors.push(pathname)
        return route.abort()
      }
      return route.fulfill({ json: payload })
    }
    return serveAsset(route, pathname)
  })
  const profile = '**/api/v1/partners/me'
  await page.route(profile, (route) => route.fulfill({ status: 401 }))
  await page.goto('https://fixture.example.invalid/')
  await page.getByLabel('Телефон').waitFor()
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    const form = page.getByTestId('login-form')
    assert.ok(await form.getByRole('button', { name: 'Войти' }).isVisible())
    assert.equal(
      await page.locator('body').evaluate((body) => body.scrollWidth <= globalThis.innerWidth),
      true,
    )
    await page.screenshot({ fullPage: true, path: 'test-results/partners/' + width + '-login.png' })
  }
  await page.unroute(profile)
  await page.goto('https://fixture.example.invalid/')
  await page.locator('table tbody tr').first().waitFor()
  for (const width of [2000, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1200 })
    for (const section of sections) {
      await page.locator('nav a[href="?section=' + section + '"]').click()
      await page.locator('main h1').waitFor()
      await page.evaluate(async () => {
        await globalThis.document.fonts.ready
      })
      assert.equal(await page.locator('main').getByText('Демо-данные', { exact: false }).count(), 0)
      assert.equal(
        await page.locator('body').evaluate((body) => body.scrollWidth <= globalThis.innerWidth),
        true,
        section + ' overflows ' + width,
      )
      if (section === 'notifications')
        assert.equal(await page.locator('main button:enabled').count(), 0)
      await page.screenshot({
        fullPage: true,
        path: 'test-results/partners/' + width + '-' + section + '.png',
      })
    }
  }
  // Check the one-time trial and bonus preview without placing an order.
  me.pro_until = null
  me.trial_available = true
  await page.clock.setFixedTime(new Date('2026-11-06T12:00:00Z'))
  await page.goto('https://fixture.example.invalid/')
  const drawer = page.getByRole('dialog', { name: 'PRO-кабинет', exact: true })
  const help = page.getByRole('button', { name: 'Условия PRO' })
  const buy = page.getByRole('button', { name: /Подключить PRO/ })
  for (const [width, height] of [
    [1768, 1264],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await help.click()
    await drawer.getByRole('button', { name: 'Попробовать 14 дней' }).waitFor()
    await page.evaluate(() => globalThis.document.fonts.ready)
    const rect = await drawer.boundingBox()
    assert.ok(rect && rect.x + rect.width === width && rect.height === height)
    assert.ok(await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth))
    const action = drawer.getByRole('button', { name: /Подключить за/ })
    const button = await action.boundingBox()
    assert.ok(button && button.y + button.height <= height && button.x + button.width <= width)
    await drawer.screenshot({ path: 'test-results/partners/' + width + '-pro.png' })
    const benefits = drawer.getByRole('term')
    assert.equal(await benefits.count(), 6)
    for (const target of [benefits.last(), drawer.getByText('15 000 ₽', { exact: true })]) {
      await target.scrollIntoViewIfNeeded({ timeout: 3000 })
      assert.ok(
        await target.evaluate((node) => {
          const rect = node.getBoundingClientRect()
          const hit = globalThis.document.elementFromPoint(
            rect.x + rect.width / 2,
            rect.y + rect.height / 2,
          )
          return node.contains(hit)
        }),
        'PRO content is clipped at ' + width,
      )
    }
    await page.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    assert.ok(await help.evaluate((node) => node.matches(':focus')))
    await buy.click()
    await drawer.getByRole('button', { name: 'Закрыть панель' }).click()
    await drawer.waitFor({ state: 'hidden' })
    assert.ok(await buy.evaluate((node) => node.matches(':focus')))
  }
  // Another tab changed the session while a draft checkout was open.
  await page.locator('nav a[href="?section=widgets"]').click()
  await page.getByRole('button', { name: 'Оплатить', exact: true }).first().click()
  await page.getByRole('dialog').waitFor()
  me.id = 'another'
  me.name = 'Другой интегратор'
  scope.accounts = []
  scope.installations = []
  await page.evaluate(() => {
    const channel = new globalThis.BroadcastChannel('partners.session')
    channel.postMessage('changed')
    channel.close()
  })
  await page.getByText('Пока нет виджетов, установленных с вашими номерами.').waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  assert.equal(await page.getByText('fixture-0').count(), 0)
  me.id = 'practice'
  me.cabinet_type = 'test'
  me.trial_available = false
  await page.setViewportSize({ width: 1600, height: 950 })
  await page.reload()
  await page.getByText('demo-stroy').waitFor()
  assert.equal(await page.locator('tbody tr').count(), 7)
  await page.screenshot({ path: 'test-results/partners/test-cabinet.png', fullPage: true })
  await page.getByRole('button', { name: 'Оплатить', exact: true }).first().click()
  await page.getByText('Имитировать оплату').click()
  await page.getByText('Тестовая оплата выполнена. Деньги не списаны.').waitFor()
  await page.getByRole('button', { name: 'Условия PRO' }).click()
  await page.getByRole('button', { name: 'Попробовать 14 дней' }).click()
  await page.getByRole('button', { name: /Продлить PRO/ }).waitFor()
  await page.locator('nav a[href="?section=clients"]').click()
  assert.equal(await page.locator('tbody tr').count(), 4)
  await page.locator('nav a[href="?section=promos"]').click()
  assert.equal(await page.locator('tbody tr').count(), 3)
  await page.getByLabel('Новый промокод').fill('LOCAL')
  await page.getByRole('button', { name: 'Создать' }).click()
  await page.getByText('LOCAL', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('CRM-DEMO').waitFor()
  assert.equal(await page.getByText('LOCAL', { exact: true }).count(), 0)
  assert.ok(await page.getByLabel('Новый промокод').isDisabled())
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
