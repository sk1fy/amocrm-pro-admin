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
  data_at: '2026-11-06T04:36:00Z',
  tariff: 'Расширенный',
  amo_until: '2027-11-09',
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
      const telegram = { state: 'disconnected', observed_at: '2026-11-09T00:00:00Z' }
      const payload = { me, scope, wallet, telegram }[pathname.split('/').pop()]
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
      if (section === 'notifications') {
        assert.equal(await page.locator('main [role=switch]:disabled').count(), 4)
        assert.equal(await page.getByRole('switch').count(), 10)
        await page.getByText('Всегда', { exact: true }).waitFor()
        const hint = page.getByRole('button', { name: /Подробнее — Новый клиент/ })
        await hint.focus()
        await hint.press('Enter')
        await page.getByText(/Доступно с PRO. Имя/).waitFor()
        await hint.press('Escape')
        assert.equal(await hint.getAttribute('aria-expanded'), 'false')
      }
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
    assert.equal(await benefits.count(), 5)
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
  // Long widget names can wrap, status labels must stay on one line.
  me.pro = true
  const examples = ['Закрытие задачи с результатом', 'Сделки клиента']
  for (const [i, name] of examples.entries()) {
    accounts[i].market_at = scope.observed_at
    accounts[i].inventory = [
      { name, active: true },
      { name: 'Почта', active: true },
      { name: 'Аналитика', active: false },
    ]
  }
  await page.reload()
  await page.locator('nav a[href="?section=accounts"]').click()
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 900 })
    for (const [i, name] of examples.entries()) {
      await page
        .getByRole('row')
        .filter({ hasText: 'fixture-' + i })
        .locator('td:nth-child(7)')
        .getByRole('button', { name: 'Показать' })
        .click()
      const panel = page.getByRole('dialog', { name: 'Виджеты в аккаунте' })
      await panel.getByText(name, { exact: true }).waitFor()
      const former = panel.getByText('Был раньше', { exact: true })
      assert.ok(
        await former.evaluate(
          (node) =>
            node.clientHeight < 2 * parseFloat(globalThis.getComputedStyle(node).lineHeight),
        ),
      )
      assert.ok(
        await panel
          .locator('table')
          .evaluate((node) => node.clientWidth <= node.parentElement.clientWidth),
      )
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  me.pro = false
  await page.reload()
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
  assert.equal(await page.locator('tbody tr').count(), 10)
  for (const [width, height] of [
    [1280, 720],
    [1366, 768],
    [1440, 900],
    [1920, 1080],
  ]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    await page.getByText('demo-stroy').waitFor()
    await page.evaluate(() => globalThis.document.fonts.ready)
    assert.ok(
      await page
        .getByRole('button', { name: width < 1440 ? 'Развернуть меню' : 'Свернуть меню' })
        .isVisible(),
    )
    assert.ok(await page.getByText('Сверх лимита 7').isVisible())
    assert.ok(
      await page.locator('body').evaluate((body) => body.scrollWidth <= globalThis.innerWidth),
    )
    const fullRows = await page
      .locator('tbody tr')
      .evaluateAll(
        (rows) =>
          rows.filter((row) => row.getBoundingClientRect().bottom <= globalThis.innerHeight).length,
      )
    assert.ok(
      fullRows >= (width < 1366 ? 4 : width < 1440 ? 5 : 7),
      width + ' visible rows: ' + fullRows,
    )
    await page.screenshot({ path: 'test-results/partners/' + width + '-places.png' })
  }
  await page.setViewportSize({ width: 1600, height: 950 })
  for (const [section, number] of [
    ['accounts', 7],
    ['clients', 7],
    ['widgets', 7],
  ]) {
    await page.locator('nav a[href="?section=' + section + '"]').click()
    const rows = page.locator('tr[aria-disabled=true]')
    assert.equal(await rows.count(), number)
    assert.equal(await rows.locator('button,a,input').count(), 0)
    await page.screenshot({ path: 'test-results/partners/locked-' + section + '.png' })
  }
  const menu = page.getByRole('navigation', { name: 'Кабинет партнёра' })
  const toggle = page.getByRole('button', { name: 'Свернуть меню' })
  assert.equal(await toggle.getAttribute('title'), 'Свернуть меню')
  const background = (node) => globalThis.getComputedStyle(node).backgroundColor
  await page.mouse.move(450, 150)
  await page.waitForFunction(
    () =>
      globalThis.getComputedStyle(globalThis.document.querySelector('aside button'))
        .backgroundColor === 'rgba(0, 0, 0, 0)',
  )
  await toggle.hover()
  await toggle.evaluate((node) =>
    Promise.all(node.getAnimations().map((animation) => animation.finished)),
  )
  assert.notEqual(await toggle.evaluate(background), 'rgba(0, 0, 0, 0)')
  await page.locator('aside').screenshot({ path: 'test-results/partners/menu-hover.png' })
  await toggle.click()
  assert.equal(
    await page.getByRole('button', { name: 'Развернуть меню' }).getAttribute('title'),
    'Развернуть меню',
  )
  assert.equal(await menu.locator('svg:visible').count(), 7)
  assert.equal(await menu.locator('em:visible').count(), 4)
  await menu.getByRole('link', { name: 'Аккаунты' }).click()
  await page.getByRole('heading', { name: 'Мои аккаунты' }).waitFor()
  const sidebar = page.locator('aside')
  await sidebar.screenshot({ path: 'test-results/partners/menu-compact.png' })
  await page.getByRole('button', { name: 'Развернуть меню' }).click()
  assert.equal(await menu.locator('svg:visible').count(), 0)
  assert.equal(await menu.locator('small:visible').count(), 7)
  await sidebar.screenshot({ path: 'test-results/partners/menu-open.png' })
  await menu.getByRole('link', { name: 'Мои виджеты' }).click()
  await page.screenshot({ path: 'test-results/partners/test-cabinet.png', fullPage: true })
  await page.getByRole('button', { name: 'Оплатить', exact: true }).first().click()
  await page.getByText('Имитировать оплату').click()
  await page.getByText('Тестовая оплата выполнена. Деньги не списаны.').waitFor()
  await page.locator('nav a[href="?section=accounts"]').click()
  await page.getByRole('button', { name: '1 админ' }).first().click()
  await page
    .getByRole('dialog', { name: 'Администраторы аккаунта' })
    .getByText('admin0@example.invalid')
    .waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Условия PRO' }).click()
  await page.getByRole('button', { name: 'Попробовать 14 дней' }).click()
  await page.getByRole('button', { name: /Продлить PRO/ }).waitFor()
  assert.ok(await page.getByText('Аккаунтов 10 · В тарифе 15').isVisible())
  assert.equal(await page.getByText(/Пробный PRO подключён/).count(), 0)
  await page.screenshot({ path: 'test-results/partners/active-status.png' })
  await page.locator('nav a[href="?section=accounts"]').click()
  for (const width of [1600, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page
      .getByRole('row')
      .filter({ hasText: 'demo-remont' })
      .getByRole('button', { name: 'Показать' })
      .click()
    const stalePanel = page.getByRole('dialog', { name: 'Виджеты в аккаунте' })
    await stalePanel.getByText('В аккаунте нет активного виджета Ракурса').waitFor()
    assert.equal(await stalePanel.getByText('Неизвестно', { exact: true }).count(), 3)
    assert.ok(await stalePanel.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await stalePanel.screenshot({ path: 'test-results/partners/' + width + '-stale-widgets.png' })
    await page.keyboard.press('Escape')
    await stalePanel.waitFor({ state: 'hidden' })
    await page
      .getByRole('row')
      .filter({ hasText: 'demo-logistic' })
      .getByRole('button', { name: 'Показать' })
      .click()
    const mixed = page.getByRole('dialog', { name: 'Виджеты в аккаунте' })
    await mixed.getByText('Почта', { exact: true }).waitFor()
    for (const label of ['Стоит', 'Был раньше', 'Неизвестно'])
      assert.equal(await mixed.getByText(label, { exact: true }).count(), 1)
    await mixed.screenshot({ path: 'test-results/partners/' + width + '-mixed.png' })
    await page.keyboard.press('Escape')
    await mixed.waitFor({ state: 'hidden' })
    const users = page.getByRole('columnheader', { name: 'Пользователи' })
    assert.ok(await users.evaluate((node) => node.clientWidth < 120))
    assert.equal(
      await page
        .locator('tbody tr:first-child td:nth-child(4)')
        .first()
        .evaluate((node) => globalThis.getComputedStyle(node).textAlign),
      'left',
    )
    await page.getByRole('button', { name: 'Выдать подписку' }).click()
    const grant = page.getByRole('dialog', { name: 'Партнёрская подписка' })
    await grant.getByText('demo-remont').waitFor()
    assert.equal(await grant.getByRole('listitem').count(), 3)
    assert.ok(await grant.evaluate((node) => node.scrollWidth <= node.clientWidth))
    await page.screenshot({ path: 'test-results/partners/' + width + '-grant.png' })
    await page.keyboard.press('Escape')
    await grant.waitFor({ state: 'hidden' })
    for (const [label, heading] of [
      ['история', 'История «amoCRM до»'],
      ['1 админ', 'Администраторы аккаунта'],
      ['Показать', 'Виджеты в аккаунте'],
    ]) {
      await page.getByRole('button', { name: label, exact: true }).first().click()
      const panel = page.getByRole('dialog', { name: heading })
      await panel.locator('tbody tr').first().waitFor()
      await page.evaluate(async () => {
        await globalThis.document.fonts.ready
      })
      assert.ok(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth))
      await page.screenshot({ path: 'test-results/partners/' + width + '-' + heading + '.png' })
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  await page.setViewportSize({ width: 1600, height: 950 })
  await page.getByRole('button', { name: 'Выдать подписку' }).click()
  await page
    .getByRole('dialog', { name: 'Партнёрская подписка' })
    .getByRole('button', { name: 'Выдать подписку' })
    .click()
  await page.getByText(/Для demo-remont доступны все TOP-виджеты/).waitFor()
  await page.locator('nav a[href="?section=widgets"]').click()
  await page.getByText('Входит в подписку').waitFor()
  await page.locator('nav a[href="?section=clients"]').click()
  assert.equal(await page.locator('tbody tr').count(), 10)
  await page.locator('nav a[href="?section=promos"]').click()
  assert.equal(await page.locator('tbody tr').count(), 3)
  await page.screenshot({ path: 'test-results/partners/active-codes.png' })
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
