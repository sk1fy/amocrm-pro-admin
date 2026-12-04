import { expect, test } from '@playwright/test'

const origin = process.env.E2E_MANAGER_ORIGIN ?? ''
const email = process.env.E2E_MANAGER_EMAIL ?? ''
const password = process.env.E2E_MANAGER_PASSWORD ?? ''

test('manager login screen accepts a retry and preserves the requested section', async ({
  page,
}) => {
  const frontend = process.env.E2E_MANAGER_FRONTEND_URL
  test.skip(!frontend, 'requires the Managers frontend URL')

  const fixture = { email: 'fixture@example.invalid', password: 'fixture-password' }
  const manager = {
    id: 'fixture-manager',
    email: fixture.email,
    name: 'Менеджер',
    grants: ['staff.manage'],
  }
  let attempts = 0
  let signedIn = false
  await page.route('**/api/v1/managers/**', async (route) => {
    const endpoint = new URL(route.request().url()).pathname
    if (endpoint === '/api/v1/managers/me') {
      if (signedIn) return route.fulfill({ json: manager })
      return route.fulfill({ status: 401, json: { error: { code: 'unauthenticated' } } })
    }
    if (endpoint === '/api/v1/managers/auth/login') {
      expect(route.request().postDataJSON()).toEqual(fixture)
      attempts++
      if (attempts === 1) {
        return route.fulfill({ status: 401, json: { error: { code: 'invalid_credentials' } } })
      }
      signedIn = true
      return route.fulfill({ json: manager })
    }
    return route.fulfill({ json: { items: [] } })
  })

  const destination = new URL('/managers?section=staff', frontend).href
  await page.goto(destination)
  await expect(page.getByRole('heading', { name: 'Кабинет менеджеров' })).toBeVisible()
  const passwordField = page.getByLabel('Пароль', { exact: true })
  const submit = page.getByRole('button', { name: 'Войти', exact: true })
  await page.getByLabel('Email', { exact: true }).fill(fixture.email)
  await passwordField.fill(fixture.password)
  await page.getByRole('button', { name: 'Показать пароль' }).click()
  await expect(passwordField).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Скрыть пароль' }).click()
  await expect(passwordField).toHaveAttribute('type', 'password')
  await submit.click()
  await expect(page.getByRole('alert')).toHaveText('Неверный email или пароль')
  await expect(passwordField).toHaveValue('')

  await passwordField.fill(fixture.password)
  await submit.click()
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
  await expect(page).toHaveURL(destination)
  expect(attempts).toBe(2)
})

test('manager direct links require an active authenticated session', async ({ page }) => {
  test.skip(!origin || !email || !password, 'requires the running manager artifact and test staff')

  await page.goto(new URL('/managers?section=staff', origin).href)
  await expect(page.getByRole('heading', { name: 'Кабинет менеджеров' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible()

  await page.getByLabel('Email').fill(email)
  const passwordField = page.getByLabel('Пароль', { exact: true })
  await passwordField.fill(password)
  await expect(passwordField).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Показать пароль' }).click()
  await expect(passwordField).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Скрыть пароль' }).click()
  await expect(passwordField).toHaveAttribute('type', 'password')
  const loggedIn = page.waitForResponse((response) =>
    response.url().endsWith('/api/v1/managers/auth/login'),
  )
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  expect((await loggedIn).status()).toBe(200)
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
  expect(page.url()).toBe(new URL('/managers?section=staff', origin).href)

  await page.reload()
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeVisible()
})
