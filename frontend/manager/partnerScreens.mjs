import { chromium } from 'playwright'
import { strict as assert } from 'node:assert'
import { fileURLToPath, URL } from 'node:url'
import { randomUUID } from 'node:crypto'

const origin = 'https://fixture.example.invalid'
const now = '2026-11-06T12:00:00Z'
const items = Array.from({ length: 15 }, (_, i) => {
  const partner = {
    id: randomUUID(),
    name: ['Интегратор Про', 'Студия CRM', 'АмоЭксперт', 'Сделай CRM'][i] ?? 'Партнёр ' + (i + 1),
    contact: ['Олег', 'Елена', 'Сергей'][i % 3],
    email: 'example' + i + '@example.invalid',
    phones: ['7000000' + String(i + 1).padStart(4, '0')],
    inn: '9900000017',
    enabled: true,
    accounting_email: '',
    cabinet_type: i === 4 ? 'test' : i === 5 ? 'trial_pro' : i % 2 ? 'pro' : 'simple',
    trial_until: i === 5 ? '2026-11-15T10:00:00Z' : null,
    paid_pro_until:
      i === 4 || i === 5 ? null : i % 2 ? '2027-01-10T10:00:00Z' : '2026-10-27T10:00:00Z',
    pro: i % 2 === 1,
    last_login_at: i < 8 ? now : null,
    version: 1,
    credential_at: now,
    credential_by: 'Менеджер',
    portal_origin: 'https://partners.example.invalid',
    legal_lookup: true,
    legal: {
      name: 'ООО «Пример»',
      kpp: '000000000',
      ogrn: '0000000000000',
      address: 'г. Казань, Примерная ул., 1',
      status: 'ACTIVE',
      updated_at: now,
    },
  }
  const installations = Array.from({ length: i === 0 ? 8 : i < 4 ? 1 : 0 }, (_, j) => ({
    episode_id: randomUUID(),
    account_id: String(10000 + i * 10 + j),
    domain: 'fixture-' + (10 * i + j),
    account: 'Компания ' + (i + j + 1),
    widget: i % 2 ? 'Задачи клиента' : 'Отчёт по задачам',
    tier: 'TOP',
    status: 'Тест',
    installed_at: '2026-11-04T10:00:00Z',
    paid_until: new Date(Date.parse(now) + (j ? 90 : 14 * i - 13) * 86400000).toISOString(),
  }))
  return {
    partner,
    installations,
    observed_at: now,
    revenue: i % 3 ? 0 : 20000,
    payments: i % 3 ? 0 : 1,
    last_payment: i % 3 ? null : '2026-08-04T10:00:00Z',
    last_amount: i % 3 ? null : 20000,
    last_widget_payment: null,
    top_until: null,
    requests:
      i < 2
        ? [
            {
              episode_id: installations[0].episode_id,
              title: 'Задачи клиента',
              status: i ? 'approved' : 'pending',
              created_at: now,
            },
          ]
        : [],
  }
})
const wallet = {
  balance: 5000,
  orders: [],
  requests: [],
  operations: [
    {
      title: 'Начисление бонусов',
      detail: 'Осенний старт',
      amount: 5000,
      created_at: now,
      actor: 'Менеджер',
    },
  ],
  promos: [{ code: 'EXAMPLE', accounts: 4, clients: 3, enabled: true }],
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 2000, height: 1200 } })
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(new Date(now))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    const path = url.pathname
    if (path.startsWith('/api/v1/managers/')) {
      const json = (data) => route.fulfill({ json: data })
      if (path.endsWith('/me'))
        return json({
          ...items[0].partner,
          grants: ['identity.manage', 'clients.renew', 'clients.read'],
        })
      if (path.endsWith('/overview')) return json({ items, next_cursor: '' })
      if (path.endsWith('/pending'))
        return json({ pending: items.filter((i) => i.requests[0]?.status === 'pending').length })
      if (path.endsWith('/wallet')) return json(wallet)
      if (path.endsWith('/review')) {
        Object.assign(items[0].requests[0], {
          status: 'approved',
          reviewed_by: 'Менеджер',
          reviewed_at: now,
        })
        return json({ ok: true })
      }
      if (path.endsWith('/reminder')) {
        const w = items
          .flatMap((i) => i.installations)
          .find((w) => w.episode_id === req.postDataJSON().episode_id)
        Object.assign(w, { reminded_at: now, reminded_by: 'Менеджер' })
        return json({ ok: true })
      }
      if (path.endsWith('/partners') && req.method() === 'POST') {
        const { password, ...fields } = req.postDataJSON()
        assert.equal(password.length, 24)
        const p = { ...items[0].partner, ...fields, id: randomUUID() }
        items.unshift({ ...items[0], partner: p, installations: [], requests: [] })
        return json(p)
      }
      const item = items.find((i) => path.endsWith('/' + i.partner.id))
      if (item) return json({ ...item.partner, installations: item.installations })
      errors.push(path)
      return route.abort()
    }
    if (path !== '/managers' && !/^\/assets\/[\w.-]+$/.test(path)) return route.abort()
    return route.fulfill({
      path: fileURLToPath(
        new URL(
          '../dist-managers' + (path === '/managers' ? '/index.html' : path),
          import.meta.url,
        ),
      ),
    })
  })
  const shot = async (name, locator = page) =>
    locator.screenshot({ path: 'test-results/manager-partners/' + name + '.png' })
  await page.goto(origin + '/managers?section=partners')
  await page.getByRole('button', { name: 'Разрешить', exact: true }).waitFor()
  await page.evaluate(() => globalThis.document.fonts.ready)
  await shot('directory')
  await page.getByLabel('Тип кабинета').selectOption('test')
  await page.getByText('Учебные данные', { exact: false }).waitFor()
  assert.equal(await page.locator('main table').last().locator('tbody tr').count(), 1)
  await page.getByLabel('Тип кабинета').selectOption('')
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: /Добавить партнёра/ }).click()
  await shot('create', dialog)
  await dialog.getByText('Отмена').click()
  await page.getByRole('button', { name: 'Разрешить', exact: true }).click()
  await page.getByText('Новых запросов нет').waitFor()
  await page.getByText('Решённые: 2').click()
  await page.getByText(/Разрешено · Менеджер/).waitFor()
  await shot('reviewed')
  await page.getByRole('button', { name: /Виджеты партнёров/ }).click()
  await shot('widgets')
  await page.getByText('Напомнил', { exact: true }).first().click()
  await page.getByText('Напомнил ещё раз').waitFor()
  await page.getByRole('link', { name: 'Интегратор Про', exact: true }).first().click()
  await dialog.getByText('Обновить из DaData').waitFor()
  const portal = dialog.getByRole('link', { name: 'Открыть кабинет партнёра' })
  assert.equal(await portal.getAttribute('href'), 'https://partners.example.invalid')
  await shot('detail', dialog)
  await dialog.getByText('Операции по бонусному балансу').scrollIntoViewIfNeeded()
  await shot('operations', dialog)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile', dialog)
  assert.ok(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth))
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.ok(await page.locator('body').evaluate((n) => n.scrollWidth <= globalThis.innerWidth))
  await page.getByRole('button', { name: /Добавить партнёра/ }).click()
  for (const [name, value] of [
    ['name', 'Новый интегратор'],
    ['contact', 'Тест'],
    ['email', 'test@example.invalid'],
    ['phone', '70000000099'],
    ['inn', '9900000017'],
  ])
    await dialog.locator('input[name=' + name + ']').fill(value)
  await dialog.getByText('Добавить партнёра', { exact: true }).click()
  await dialog.getByText('Скрыть', { exact: true }).waitFor()
  await page.reload()
  await dialog.getByText('Сменить пароль').waitFor()
  assert.equal(await dialog.getByText('Скрыть', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
