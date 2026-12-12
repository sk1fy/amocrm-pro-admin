// Run after the partners build with: node partners/screens.mjs
import { strict as assert } from 'node:assert'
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
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ locale: 'ru-RU' })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'https://fixture.example.invalid') return route.abort()
    if (pathname.startsWith('/api/')) {
      const payload = { me, scope, wallet }[pathname.split('/').pop()]
      if (!payload || route.request().method() !== 'GET') {
        errors.push(pathname)
        return route.abort()
      }
      return route.fulfill({ json: payload })
    }
    if (pathname !== '/' && !/^\/assets\/[a-zA-Z0-9_.-]+$/.test(pathname)) return route.abort()
    return route.fulfill({
      path: fileURLToPath(
        new URL(
          '../dist-partners' + (pathname === '/' ? '/index.html' : pathname),
          import.meta.url,
        ),
      ),
    })
  })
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
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
