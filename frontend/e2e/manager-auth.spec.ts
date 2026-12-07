import { chromium, expect, test, type BrowserContext } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
      expect(route.request().postDataJSON()).toEqual({ ...fixture, remember_device: false })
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
  const rememberDevice = page.getByRole('checkbox', { name: 'Запомнить устройство' })
  await expect(rememberDevice).not.toBeChecked()
  await expect(rememberDevice).toHaveAccessibleDescription('Сохранить вход с этого устройства')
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

test('remembered manager login survives a browser restart and reports deliberate activity', async () => {
  const frontend = process.env.E2E_MANAGER_FRONTEND_URL
  test.skip(!frontend, 'requires the Managers frontend URL')
  const profile = await mkdtemp(join(tmpdir(), 'manager-remembered-profile-'))
  const destination = new URL('/managers?section=staff', frontend).href
  const manager = {
    id: 'fixture-manager',
    email: 'fixture@example.invalid',
    name: 'Менеджер',
    grants: ['staff.manage'],
    tracks_activity: true,
  }
  const cookie = 'manager_session=fixture-remembered-session'
  let loginCalls = 0
  let activityCalls = 0
  let context: BrowserContext | undefined

  async function launch() {
    const browser = await chromium.launchPersistentContext(profile, {
      channel: process.env.E2E_MANAGER_AUTH_CHANNEL,
    })
    await browser.route('**/api/v1/managers/**', async (route) => {
      const request = route.request()
      const endpoint = new URL(request.url()).pathname
      if (endpoint === '/api/v1/managers/auth/login') {
        expect(request.postDataJSON()).toEqual({
          email: manager.email,
          password: 'fixture-password',
          remember_device: true,
        })
        loginCalls++
        return route.fulfill({
          json: manager,
          headers: { 'set-cookie': cookie + '; Max-Age=108000; Path=/; HttpOnly; SameSite=Strict' },
        })
      }
      if (endpoint === '/api/v1/managers/me') {
        if ((await request.headerValue('cookie'))?.includes(cookie)) {
          return route.fulfill({ json: manager })
        }
        return route.fulfill({ status: 401, json: { error: { code: 'unauthenticated' } } })
      }
      if (endpoint === '/api/v1/managers/auth/activity') {
        expect(request.method()).toBe('POST')
        expect(await request.headerValue('x-requested-with')).toBe('admin-ui')
        activityCalls++
        return route.fulfill({ status: 204 })
      }
      return route.fulfill({ json: { items: [] } })
    })
    return browser
  }

  try {
    context = await launch()
    let page = context.pages()[0]
    await page.goto(destination)
    await page.getByLabel('Email', { exact: true }).fill(manager.email)
    await page.getByLabel('Пароль', { exact: true }).fill('fixture-password')
    const rememberDevice = page.getByRole('checkbox', { name: 'Запомнить устройство' })
    await rememberDevice.press('Space')
    await expect(rememberDevice).toBeChecked()
    await page.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
    expect(loginCalls).toBe(1)
    const before = activityCalls

    await context.close()
    context = await launch()
    page = context.pages()[0]
    await page.goto(destination)
    await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
    expect(loginCalls).toBe(1)
    expect(activityCalls).toBe(before)

    const backgroundStatus = await page.evaluate(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
      return (await fetch('/api/v1/managers/me')).status
    })
    expect(backgroundStatus).toBe(200)
    expect(activityCalls).toBe(before)

    const activity = page.waitForResponse((response) => response.url().endsWith('/auth/activity'))
    await page.keyboard.press('Tab')
    expect((await activity).status()).toBe(204)
    expect(activityCalls).toBe(before + 1)
  } finally {
    await context?.close()
    await rm(profile, { recursive: true, force: true })
  }
})
