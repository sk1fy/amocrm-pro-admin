import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { BrandLogo } from './BrandLogo'
import styles from './LoginScreen.module.css'

type LoginScreenProps = {
  product: string
  heading: string
  caption?: string
  footer?: string
  children: ReactNode
}

export function LoginScreen({
  product,
  heading,
  caption = 'Для команды Ракурс',
  footer = 'Вход для сотрудников',
  children,
}: LoginScreenProps) {
  return (
    <main className={styles.page}>
      <section className={styles.poster} aria-label={`Ракурс — ${product.toLowerCase()}`}>
        <div className={styles.brand}>
          <BrandLogo />
          <span>Ракурс</span>
        </div>
        <div className={styles.art} aria-hidden="true">
          <span className={styles.orbit} />
          <span className={styles.frameOuter} />
          <span className={styles.frameMiddle} />
          <span className={styles.frameInner} />
          <span className={styles.aperture} />
          <span className={styles.artLine} />
        </div>
        <div className={styles.posterCopy}>
          <span className={styles.eyebrow}>{product}</span>
          <p className={styles.statement}>
            Всё в своём
            <br />
            ракурсе.
          </p>
          <p className={styles.description}>
            Аккаунты, виджеты и события —<br />
            единое пространство для вашей работы.
          </p>
        </div>
        <span className={styles.posterFoot} aria-hidden="true">
          Ракурс / рабочее пространство
        </span>
      </section>
      <section className={styles.entry} aria-labelledby="login-heading">
        <div className={styles.entryCaption}>{caption}</div>
        <div className={styles.formWrap}>
          <div className={styles.welcomeMark} aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M13 4h6v16h-6M3 12h12m-4-4 4 4-4 4" />
            </svg>
          </div>
          <h1 id="login-heading">{heading}</h1>
          <p className={styles.intro}>Войдите, чтобы продолжить работу.</p>
          {children}
        </div>
        <div className={styles.entryFoot}>{footer}</div>
      </section>
    </main>
  )
}

type LoginFormProps = {
  error: string | null
  pending: boolean
  clearPasswordOnSubmit?: boolean
  allowRememberDevice?: boolean
  identifier?: 'email' | 'phone'
  help?: ReactNode
  onLogin: (identifier: string, password: string, rememberDevice: boolean) => Promise<void> | void
}

export function LoginForm({
  error,
  pending,
  clearPasswordOnSubmit = false,
  allowRememberDevice = false,
  identifier = 'email',
  help = 'Нет доступа? Обратитесь к администратору вашей команды.',
  onLogin,
}: LoginFormProps) {
  const [showPassword, setShowPassword] = useState(false)
  const rememberLabelId = useId()
  const rememberHintId = useId()

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return

    const form = event.currentTarget
    const fields = new FormData(form)
    const login = fields.get(identifier)
    const password = fields.get('password')
    if (typeof login !== 'string' || typeof password !== 'string') return

    if (clearPasswordOnSubmit) {
      const passwordInput = form.querySelector<HTMLInputElement>('[name="password"]')
      if (passwordInput) passwordInput.value = ''
      setShowPassword(false)
    }
    await onLogin(login, password, allowRememberDevice && fields.has('remember_device'))
  }

  return (
    <>
      <form
        className={styles.form}
        onSubmit={(event) => void onSubmit(event)}
        data-testid="login-form"
        aria-busy={pending}
      >
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <label className={styles.field}>
          <span>{identifier === 'phone' ? 'Телефон' : 'Email'}</span>
          <input
            name={identifier}
            type={identifier === 'phone' ? 'tel' : 'email'}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={identifier === 'phone' ? 'Ваш телефон' : 'Ваш email'}
            required
          />
        </label>
        <div className={styles.field}>
          <label htmlFor="login-password">Пароль</label>
          <div className={styles.passwordWrap}>
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Введите пароль"
              required
            />
            <button
              type="button"
              className={styles.passwordToggle}
              aria-label={showPassword ? 'Скрыть пароль' : 'Показать пароль'}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((visible) => !visible)}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                <circle cx="12" cy="12" r="2.5" />
                {showPassword ? <path d="m4 3 16 18" /> : null}
              </svg>
            </button>
          </div>
        </div>
        {allowRememberDevice ? (
          <label className={styles.rememberDevice}>
            <span className={styles.rememberCopy}>
              <span id={rememberLabelId}>Запомнить устройство</span>
              <span id={rememberHintId} className={styles.rememberHint}>
                Сохранить вход с этого устройства
              </span>
            </span>
            <span className={styles.rememberSwitch}>
              <input
                type="checkbox"
                name="remember_device"
                aria-labelledby={rememberLabelId}
                aria-describedby={rememberHintId}
                disabled={pending}
              />
              <span className={styles.rememberTrack} aria-hidden="true" />
            </span>
          </label>
        ) : null}
        <button type="submit" className={styles.submit} disabled={pending}>
          Войти
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            <path d="M4 12h15m-6-6 6 6-6 6" />
          </svg>
        </button>
        <div className={styles.progress} role="status">
          {pending ? 'Выполняется вход…' : ''}
        </div>
      </form>
      <p className={styles.help}>{help}</p>
    </>
  )
}
