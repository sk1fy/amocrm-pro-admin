import { test, expect } from '@playwright/test'
import {
  details,
  directoryPage,
  installed,
  manager,
  metrics,
  product,
  received,
  started,
  users,
} from '../src/test/externalWidgetFixture'

const frontend = process.env.E2E_MANAGER_FRONTEND_URL ?? process.env.E2E_MANAGER_ORIGIN
const screenshots = process.env.SONA_SCREENSHOT_DIR

for (const width of [1360, 390]) {
  test('external activation, review and account tabs at ' + width + 'px', async ({ page }) => {
    test.skip(!frontend, 'requires Managers frontend')
    await page.setViewportSize({ width, height: 900 })
    async function checkLayout(name: string) {
      await page.evaluate(() => window.scrollTo(0, 0))
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          ),
        )
        .toBe(true)
      if (screenshots)
        await page.screenshot({
          path: screenshots + '/sona-' + name + '-' + width + '.png',
          fullPage: true,
        })
    }
    let pending = true
    let row = installed
    const unexpected: string[] = []
    const commands: boolean[] = []
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url())
      const path = url.pathname.replace('/api/v1/managers', '')
      if (path === '/me') return route.fulfill({ json: manager })
      if (path === '/widget-directory/installations') {
        expect(url.searchParams.get('review')).toBe('unreviewed')
        expect(url.searchParams.get('state')).toBe('current')
        expect(url.searchParams.get('line')).toBe('FREE')
        return route.fulfill({ json: directoryPage(pending ? started : row) })
      }
      if (path === '/external-installations/' + row.id + '/review') {
        expect(req.method()).toBe('PUT')
        expect(req.headers()['if-match']).toBe('"' + row.version + '"')
        expect(req.headers()['x-requested-with']).toBe('admin-ui')
        expect(req.headers()['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/)
        const { reviewed } = req.postDataJSON()
        commands.push(reviewed)
        const review = reviewed
          ? { reviewed: true, reviewed_by_name: manager.name, reviewed_at: received }
          : { reviewed: false }
        row = { ...row, review, version: row.version + 1 }
        return route.fulfill({ json: row, headers: { ETag: '"' + row.version + '"' } })
      }
      const account = '/external-accounts/' + row.external_account_id
      if (path === account || path === '/external-installations/' + row.id)
        return route.fulfill({ json: { ...details, installation: row } })
      if (path === account + '/users') {
        const items = url.searchParams.get('filter') === 'inactive' ? users.slice(-1) : users
        return route.fulfill({ json: { items, total: items.length } })
      }
      if (path === account + '/widgets') {
        expect(url.searchParams.get('exclude_ours')).toBe('true')
        return route.fulfill({
          json: {
            items: [{ code: 'demo_public_notes', version: '1.1', is_active_in_account: true }],
            total: 1,
          },
        })
      }
      if (path === account + '/history')
        return route.fulfill({ json: { items: details.history, total: 2 } })
      unexpected.push(req.method() + ' ' + path)
      return route.fulfill({ status: 404, json: {} })
    })
    await page.goto(new URL('/managers?section=installations&line=FREE&q=sona', frontend).href)
    await expect(page.getByText('Активация начата')).toBeVisible()
    await expect(page.getByText('Ожидаем подключение')).toBeVisible()
    await expect(page.getByText('Анна Примерова')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Проверен', exact: true })).toHaveCount(0)
    await checkLayout('started')
    pending = false
    await page.getByRole('button', { name: 'Обновить установки' }).click()
    await expect(page.getByText('Активирована по данным виджета')).toBeVisible()
    await page.getByRole('button', { name: 'Подробнее' }).press('Enter')
    await expect(page.getByText('Контакт получен')).toBeVisible()
    await checkLayout('installed')
    await page.getByRole('link', { name: row.amo_account_id }).click()
    await expect(page).toHaveURL(/external_account=/)
    await expect(page.getByText('2 из 3 активны')).toBeVisible()
    await page.getByRole('button', { name: 'Проверен', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Вернуть', exact: true })).toBeEnabled()
    await checkLayout('account')
    await page.getByRole('button', { name: 'Вернуть', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Проверен', exact: true })).toBeVisible()
    expect(commands).toEqual([true, false])
    await page.getByRole('link', { name: /Пользователи/ }).click()
    await expect(page.getByText('Олег Тестов')).toBeVisible()
    await checkLayout('users')
    await page.getByRole('link', { name: 'Деактивированные' }).click()
    await expect(page.getByText('Ирина Тестова')).toBeVisible()
    await expect(page.getByText('Олег Тестов')).toHaveCount(0)
    await page.getByRole('link', { name: /Установленные виджеты/ }).click()
    await expect(page.getByText('demo_public_notes')).toBeVisible()
    await page.getByRole('link', { name: 'История' }).click()
    await expect(page.getByText('Виджет сообщил о подключении')).toBeVisible()
    await page
      .getByRole('navigation', { name: 'Путь к карточке аккаунта' })
      .getByRole('link', { name: 'Установки' })
      .click()
    await expect(page).toHaveURL(/section=installations&line=FREE&q=sona$/)
    await expect(page.getByText('Активирована по данным виджета')).toBeVisible()
    expect(unexpected).toEqual([])
  })
}

test('FREE catalog separates browser metrics and links to the product queue', async ({ page }) => {
  test.skip(!frontend, 'requires Managers frontend')
  const unexpected: string[] = []
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1/managers', '')
    if (path === '/me') return route.fulfill({ json: manager })
    if (path === '/products') {
      expect(url.searchParams.get('line')).toBe('FREE')
      expect(url.searchParams.get('overview')).toBe('true')
      return route.fulfill({
        json: {
          ...directoryPage(product),
          overview: {
            summary: {
              total: 1,
              by_line: { FREE: 1, TOP: 0, PRO: 0 },
              installations: 0,
              current: 0,
              recent: 0,
              activation_eligible: 0,
              activated: 0,
              attention: 0,
              connection_count: 0,
            },
            statistics: {},
            connections: [],
          },
        },
      })
    }
    if (path === '/products/' + product.id)
      return route.fulfill({ json: product, headers: { ETag: '"1"' } })
    if (path === '/products/' + product.id + '/external-metrics')
      return route.fulfill({
        json: {
          ...metrics,
          months: Array.from({ length: 12 }, (_, i) => ({
            month: '2026-' + String(i + 1).padStart(2, '0'),
            new_installations: i === 11 ? 1 : 0,
            existing: 0,
          })),
        },
      })
    if (path === '/widget-directory/installations') {
      expect(url.searchParams.get('product_id')).toBe(product.id)
      return route.fulfill({ json: directoryPage(installed) })
    }
    unexpected.push(path)
    return route.fulfill({ status: 404, json: {} })
  })
  await page.goto(new URL('/managers?section=widgets&products_line=FREE', frontend).href)
  await expect(page.getByRole('link', { name: 'Установки Соны' })).toBeVisible()
  await expect(page.getByText('Мало записанных активаций')).toHaveCount(0)
  if (screenshots)
    await page.screenshot({ path: screenshots + '/sona-catalog.png', fullPage: true })
  await page.getByRole('link', { name: product.display_name }).click()
  await expect(page.getByText('Активированы по данным виджета')).toBeVisible()
  await expect(page.getByText('Подтверждённые установки за период')).toHaveCount(0)
  await page.getByRole('button', { name: 'Закрыть настройки' }).click()
  await page.getByRole('link', { name: 'Установки Соны' }).click()
  await expect(page.getByText('Анна Примерова')).toBeVisible()
  expect(unexpected).toEqual([])
})
