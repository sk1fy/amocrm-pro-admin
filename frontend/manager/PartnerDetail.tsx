import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { isApiError } from '../src/api/client'
import { DetailDrawer } from '../src/components/DetailDrawer'
import { createRequestKey } from '../src/features/operations/intents'
import { formatTime, formatRelativeTime } from '../src/lib/format'
import { ReadFailure, useAccountAccessError } from './AccountsPage'
import { formatActivationPhone } from './installationsApi'
import {
  getPartner,
  getWallet,
  submitPartner,
  type Command,
  type Partner,
  type Wallet,
} from './partnersApi'
import { address, type Props } from './partnerLocation'
import { PartnerPayments } from './PartnerPayments'
import common from './StaffPage.module.css'
import s from './PartnerDetail.module.css'

type Submit = (command: Command, done?: () => void, showGenerated?: boolean) => void
type DetailProps = Props & { id: string }
type Issued = { id: string; value: string; at: string | null }

const shortDate = (date: string) => new Date(date).toLocaleDateString('ru-RU')
const phone = (number: string) => formatActivationPhone('+' + number)
const money = (amount: number) => amount.toLocaleString('ru-RU') + ' ₽'

function generatePassword() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))
}

type Fields = Exclude<Extract<Command, { action: 'save' }>['data'], { demo: true }>
function change(p: Partner, fields: Partial<Fields>): Command {
  const { name, contact, email, phones, inn, enabled, version } = p
  return {
    action: 'save',
    data: { name, contact, email, phones, inn, enabled, version, ...fields },
  }
}

// Keep generated credentials outside query data and navigation. Only the
// transition from creation to the corresponding card carries them over.
export function PartnerDetail(props: DetailProps) {
  const [issued, setIssued] = useState<Issued>()
  const [previous, setPrevious] = useState(props.id)
  if (previous !== props.id) {
    setPrevious(props.id)
    if (previous !== 'new' || issued?.id !== props.id) setIssued(undefined)
  }
  return (
    <PartnerDialog
      {...props}
      key={props.id}
      issued={issued?.id === props.id ? issued : undefined}
      onIssue={setIssued}
    />
  )
}

function PartnerDialog({
  id,
  search,
  navigate,
  scope,
  onExpired,
  onForbidden,
  issued,
  onIssue,
}: DetailProps & { issued?: Issued; onIssue: (value?: Issued) => void }) {
  const client = useQueryClient()
  const creating = id === 'new'
  const drawer = useRef<HTMLDivElement>(null)
  const active = useRef(false)
  const locked = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    const node = drawer.current
    function preventPendingClose(event: Event) {
      if (locked.current) event.preventDefault()
    }
    node?.addEventListener('cancel', preventPendingClose, true)
    const trigger = document.activeElement
    return () => {
      active.current = false
      node?.removeEventListener('cancel', preventPendingClose, true)
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true })
    }
  }, [])
  const profile = useQuery({
    queryKey: ['partners', scope, id],
    queryFn: ({ signal }) => getPartner(id, signal),
    refetchOnMount: 'always',
    enabled: !creating,
  })
  const wallet = useQuery({
    queryKey: ['partners', scope, id, 'wallet'],
    queryFn: ({ signal }) => getWallet(id, signal),
    enabled: profile.isSuccess && profile.data.cabinet_type !== 'test',
  })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState<null | (() => void)>(null)
  useAccountAccessError(profile.error, onExpired, onForbidden)
  useAccountAccessError(wallet.error, onExpired, onForbidden)
  useAccountAccessError(error, onExpired, onForbidden)

  const back = () => navigate(address(search, { id: '' }))
  const close = () => {
    if (!locked.current) back()
  }
  const submit: Submit = (command, done, showGenerated = false) => {
    if (locked.current || retry) return
    const key = createRequestKey()
    async function run() {
      if (locked.current) return
      locked.current = true
      setPending(true)
      setMessage('')
      setError(null)
      setRetry(null)
      try {
        const updated = await submitPartner(id, command, key)
        if (!active.current) {
          void client.invalidateQueries({ queryKey: ['partners', scope] })
          return
        }
        if (updated && creating) client.setQueryData(['partners', scope, updated.id], updated)
        if (command.action === 'archive') {
          back()
          void client.invalidateQueries({ queryKey: ['partners', scope] })
          return
        }
        if (command.action === 'save' && updated && command.data.password) {
          onIssue(
            creating || showGenerated
              ? { id: updated.id, value: command.data.password, at: updated.credential_at }
              : undefined,
          )
        }
        if (creating && updated) {
          navigate(address(search, { id: updated.id }))
          void client.invalidateQueries({ queryKey: ['partners', scope] })
          return
        }
        await client.invalidateQueries({ queryKey: ['partners', scope] })
        if (!active.current) return
        done?.()
        setMessage('Изменения сохранены.')
      } catch (err) {
        if (command.action === 'payment' || (isApiError(err) && err.status === 409))
          void client.invalidateQueries({ queryKey: ['partners', scope, id] })
        if (!isApiError(err) || err.status >= 500) setRetry(() => () => void run())
        setError(err)
      } finally {
        locked.current = false
        setPending(false)
      }
    }
    void run()
  }

  const feedback = pending ? (
    <div className={s.notice} role="status">
      Сохраняем…
    </div>
  ) : error ? (
    <div role="alert" className={s.notice}>
      {isApiError(error) && error.status < 500
        ? error.message
        : 'Результат неизвестен. Проверьте состояние или повторите запрос с тем же ключом.'}
      {retry && (
        <button type="button" onClick={retry}>
          Повторить запрос
        </button>
      )}
    </div>
  ) : message ? (
    <div role="status" className={s.notice}>
      {message}
    </div>
  ) : null
  const disabled = pending || !!retry
  if (creating)
    return (
      <CreatePartner close={close} submit={submit} disabled={disabled} pending={pending}>
        {feedback}
      </CreatePartner>
    )
  const p = profile.isSuccess ? profile.data : undefined
  const funds = wallet.isSuccess ? wallet.data : undefined
  return (
    <div ref={drawer} className={s.drawer}>
      <DetailDrawer
        open
        title={p ? 'Партнёр «' + p.name + '»' : 'Карточка партнёра'}
        subtitle={p ? p.contact + ' · ' + p.email : undefined}
        onClose={close}
        footer={
          <>
            {p && (
              <button
                type="button"
                disabled={disabled}
                data-variant="danger"
                onClick={() => {
                  if (
                    window.confirm(
                      'Удалить партнёра «' +
                        p.name +
                        '» из справочника и закрыть доступ? Сеансы завершатся. История, ИНН и номера останутся в архиве. До удаления сверьте просроченные счета. После удаления подтвердить их оплату не получится.',
                    )
                  )
                    submit({ action: 'archive', data: {} })
                }}
              >
                Удалить партнёра
              </button>
            )}
            <button type="button" onClick={close} disabled={pending}>
              Закрыть
            </button>
            {p?.portal_origin && (
              <a
                className={s.portal}
                href={p.portal_origin}
                target="_blank"
                rel="noopener noreferrer"
                title="Откроется отдельный кабинет со входом по логину партнёра"
              >
                Открыть кабинет партнёра
              </a>
            )}
          </>
        }
      >
        {feedback}
        {issued && p && issued.at === p.credential_at && (
          <div className={s.issued}>
            <div>
              Новый пароль <strong>{issued.value}</strong>
              <br />
              Передайте его партнёру. После закрытия карточки пароль больше не появится.
            </div>
            <button type="button" onClick={() => onIssue()}>
              Скрыть
            </button>
          </div>
        )}
        {profile.isPending ? (
          <p role="status">Загружаем карточку…</p>
        ) : profile.isError ? (
          <ReadFailure error={profile.error} retry={() => void profile.refetch()} />
        ) : (
          p && (
            <fieldset className={s.controls} disabled={disabled}>
              <Access key={p.version} p={p} submit={submit} />
              {p.cabinet_type === 'test' ? (
                <Section
                  icon="widgets"
                  title="Тестовый кабинет"
                  hint="Учебные компании, установки и бонусы доступны только в кабинете партнёра."
                >
                  <p>
                    Изменения сбрасываются при перезагрузке. У этого кабинета нет доступа к реальным
                    клиентам, оплатам и промокодам. Для работы с клиентами создайте отдельного
                    партнёра.
                  </p>
                </Section>
              ) : (
                <>
                  <Company p={p} submit={submit} />
                  <Pro p={p} wallet={funds} submit={submit} />
                  <Phones p={p} submit={submit} />
                  {wallet.isPending ? (
                    <p role="status">Загружаем оплаты…</p>
                  ) : wallet.isError ? (
                    <ReadFailure error={wallet.error} retry={() => void wallet.refetch()} />
                  ) : (
                    <Bonus wallet={wallet.data} name={p.name} submit={submit} />
                  )}
                  <Installations p={p} />
                  {funds && (
                    <>
                      <Operations wallet={funds} />
                      <PartnerPayments wallet={funds} name={p.name} submit={submit} />
                    </>
                  )}
                </>
              )}
            </fieldset>
          )
        )}
      </DetailDrawer>
    </div>
  )
}

function CreatePartner({
  submit,
  close,
  disabled,
  pending,
  children,
}: {
  submit: Submit
  close: () => void
  disabled: boolean
  pending: boolean
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [demo, setDemo] = useState(false)
  useLayoutEffect(() => {
    const node = dialog.current
    if (!node) return
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      className={common.inviteDialog + ' ' + s.create}
      ref={dialog}
      aria-labelledby="new-partner-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header className={common.inviteHeader}>
        <div>
          <h2 id="new-partner-title">Новый партнёр</h2>
          <p>Логин — телефон. Сгенерируем пароль и покажем его в карточке партнёра.</p>
        </div>
        <button
          type="button"
          onClick={close}
          className={common.inviteClose}
          aria-label="Закрыть окно"
          disabled={pending}
        >
          ×
        </button>
      </header>
      <div className={common.inviteBody}>
        {children}
        <form
          id="new-partner"
          onSubmit={(e) => {
            e.preventDefault()
            if (disabled) return
            const data = new FormData(e.currentTarget)
            const field = (key: string) => String(data.get(key) ?? '').trim()
            if (demo) {
              submit({
                action: 'save',
                data: {
                  name: field('name'),
                  demo: true,
                  enabled: true,
                  password: generatePassword(),
                },
              })
              return
            }
            submit({
              action: 'save',
              data: {
                name: field('name'),
                contact: field('contact'),
                email: field('email'),
                phones: [field('phone')],
                inn: field('inn'),
                enabled: true,
                password: generatePassword(),
              },
            })
          }}
        >
          <fieldset className={s.fields} disabled={disabled}>
            <label className={s.wide}>
              Тип кабинета
              <select
                value={demo ? 'test' : 'simple'}
                onChange={(e) => setDemo(e.target.value === 'test')}
              >
                <option value="simple">Простой</option>
                <option value="test">Тестовый</option>
              </select>
            </label>
            <label className={s.wide}>
              Название
              <input name="name" placeholder="Компания партнёра" maxLength={200} required />
            </label>
            {demo ? (
              <small className={s.wide}>
                Сгенерируем тестовый номер и пароль. Данные и оплаты вымышлены, изменения действуют
                до перезагрузки страницы.
              </small>
            ) : (
              <>
                <label className={s.wide}>
                  Контакт
                  <input name="contact" placeholder="Имя" maxLength={200} required />
                </label>
                <label>
                  Телефон — логин
                  <input type="tel" name="phone" placeholder="+7…" maxLength={64} required />
                </label>
                <label>
                  Почта
                  <input type="email" name="email" maxLength={254} placeholder="…@…" required />
                </label>
                <label className={s.wide}>
                  ИНН
                  <input
                    name="inn"
                    inputMode="numeric"
                    pattern="[0-9]{10}([0-9]{2})?"
                    placeholder="10 цифр — организация, 12 — ИП"
                    maxLength={12}
                    required
                  />
                </label>
                <small className={s.wide}>
                  Проверьте ИНН и принадлежность номера. Партнёр получит доступ к связанным
                  установкам.
                </small>
              </>
            )}
          </fieldset>
        </form>
      </div>
      <footer className={common.inviteFooter}>
        <button type="button" onClick={close} disabled={pending}>
          Отмена
        </button>
        <button form="new-partner" data-variant="primary" disabled={disabled}>
          Добавить партнёра
        </button>
      </footer>
    </dialog>
  )
}

const icons = {
  login: 'M5 12l5 5 9-10',
  edit: 'M4 16L16 4l4 4L8 20H4z M14 6l4 4',
  card: 'M3 10h18 M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 20q2-10 16 0',
  widgets: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  operations: 'M20 5v5h-5 M20 10a8 8 0 1 0-1 7 M12 8v5l3 2',
}
function Section({
  icon,
  title,
  hint,
  children,
}: {
  icon: keyof typeof icons
  title: string
  hint: string
  children: ReactNode
}) {
  return (
    <section className={common.inviteSection}>
      <header className={common.inviteSectionHeading}>
        <span className={common.inviteSectionIcon}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={icons[icon]} />
          </svg>
        </span>
        <div>
          <h3>{title}</h3>
          <p>{hint}</p>
        </div>
      </header>
      <div className={s.body}>{children}</div>
    </section>
  )
}

type Editor = { p: Partner; submit: Submit }
function Access({ p, submit }: Editor) {
  const [editing, setEditing] = useState(false)
  return (
    <Section
      icon="login"
      title="Вход в кабинет"
      hint={
        p.cabinet_type === 'test'
          ? 'Тестовый кабинет. Тестовый номер используется только для входа.'
          : p.enabled
            ? 'Логин — первый номер телефона партнёра. Если пароль утерян, выдайте новый.'
            : 'Вход отключён. Разрешить вход можно в настройках партнёра.'
      }
    >
      <dl className={s.list}>
        <div>
          <dt>Логин</dt>
          <dd>{phone(p.phones[0])}</dd>
        </div>
        <div>
          <dt>Почта</dt>
          <dd>{p.email}</dd>
        </div>
        <div>
          <dt>Последний вход в кабинет</dt>
          <dd>
            {p.last_login_at
              ? formatTime(p.last_login_at) + ' · ' + formatRelativeTime(p.last_login_at)
              : 'ещё не заходил'}
          </dd>
        </div>
        <div>
          <dt>Пароль</dt>
          <dd>
            {p.credential_at
              ? 'выдан ' +
                shortDate(p.credential_at) +
                (p.credential_by ? ' · ' + p.credential_by : '')
              : 'дата выдачи неизвестна'}
          </dd>
        </div>
      </dl>
      <div className={s.inline}>
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                'Выдать новый пароль партнёру «' +
                  p.name +
                  '»? Старый пароль перестанет работать, все сеансы завершатся.',
              )
            )
              submit(change(p, { password: generatePassword() }), undefined, true)
          }}
        >
          Сменить пароль
        </button>
        <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Отмена' : 'Изменить данные'}
        </button>
      </div>
      {editing && (
        <form
          className={s.fields}
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            const values = new FormData(form)
            const text = (k: string) => String(values.get(k) ?? '').trim()
            const enabled = values.has('enabled')
            const password = String(values.get('password') ?? '')
            const login = text('phone')
            if (
              (password || (!enabled && p.enabled) || login !== p.phones[0]) &&
              !window.confirm('Сохранить изменения и завершить сеансы партнёра «' + p.name + '»?')
            )
              return
            submit(
              change(p, {
                name: text('name'),
                contact: text('contact'),
                email: text('email'),
                phones: [login, ...p.phones.slice(1)],
                enabled,
                ...(password ? { password } : {}),
              }),
              () => form.reset(),
            )
          }}
        >
          <label>
            Название
            <input required name="name" defaultValue={p.name} maxLength={200} />
          </label>
          <label>
            Контакт
            <input required name="contact" defaultValue={p.contact} maxLength={200} />
          </label>
          <label>
            Телефон — логин
            <input
              name="phone"
              type="tel"
              required
              defaultValue={p.phones[0]}
              maxLength={64}
              readOnly={p.cabinet_type === 'test'}
            />
          </label>
          <label>
            Почта
            <input
              name="email"
              type="email"
              required
              defaultValue={p.email}
              maxLength={254}
              readOnly={p.cabinet_type === 'test'}
            />
          </label>
          <label>
            Новый пароль
            <input
              type="password"
              name="password"
              minLength={12}
              maxLength={256}
              autoComplete="new-password"
              placeholder="Без изменений"
            />
          </label>
          <label className={common.access}>
            <input name="enabled" type="checkbox" defaultChecked={p.enabled} />
            Вход разрешён
          </label>
          <button type="submit" data-variant="primary">
            Сохранить данные
          </button>
        </form>
      )}
    </Section>
  )
}

const companyStatus: Record<string, string> = {
  ACTIVE: 'действует',
  LIQUIDATING: 'в процессе ликвидации',
  LIQUIDATED: 'ликвидировано',
  BANKRUPT: 'банкротство',
  REORGANIZING: 'реорганизация',
}
function Company({ p, submit }: Editor) {
  const legal = p.legal
  return (
    <Section
      icon="edit"
      title="Юрлицо для счетов и УПД"
      hint={
        p.legal_lookup
          ? 'Обновите реквизиты по ИНН через DaData перед выставлением счёта.'
          : 'Проверка реквизитов через DaData не настроена.'
      }
    >
      <dl className={s.list}>
        <div>
          <dt>Название</dt>
          <dd>{legal?.name || '—'}</dd>
        </div>
        <div>
          <dt>ИНН / КПП</dt>
          <dd>
            {p.inn} / {legal?.kpp || '—'}
          </dd>
        </div>
        <div>
          <dt>{p.inn.length === 12 ? 'ОГРНИП' : 'ОГРН'}</dt>
          <dd>{legal?.ogrn || '—'}</dd>
        </div>
        <div>
          <dt>Адрес</dt>
          <dd>{legal?.address || '—'}</dd>
        </div>
        <div>
          <dt>Статус</dt>
          <dd>
            {legal
              ? (Object.hasOwn(companyStatus, legal.status)
                  ? companyStatus[legal.status]
                  : legal.status || '—') +
                ' · обновлено ' +
                shortDate(legal.updated_at)
              : 'нет данных'}
          </dd>
        </div>
        <div>
          <dt>Почта для документов</dt>
          <dd>{p.accounting_email || 'не указана'}</dd>
        </div>
      </dl>
      <form
        className={s.inline}
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          const inn = String(new FormData(form).get('inn')).trim()
          if (
            inn !== p.inn &&
            window.confirm(
              'Заменить ИНН партнёра «' +
                p.name +
                '» на ' +
                inn +
                '? Проверьте реквизиты перед выставлением счёта.',
            )
          )
            submit(change(p, { inn }), () => form.reset())
        }}
      >
        <input
          aria-label="ИНН партнёра"
          name="inn"
          inputMode="numeric"
          pattern="[0-9]{10}([0-9]{2})?"
          maxLength={12}
          placeholder="Другой ИНН"
          required
        />
        <button>Заменить</button>
        <button
          type="button"
          data-variant="primary"
          disabled={!p.legal_lookup}
          onClick={() => submit({ action: 'legal', data: {} })}
        >
          Обновить из DaData
        </button>
      </form>
    </Section>
  )
}

function Pro({ p, submit, wallet }: Editor & { wallet?: Wallet }) {
  const trial = p.pro
    ? p.cabinet_type === 'trial_pro'
    : p.trial_until &&
      (!p.paid_pro_until || Date.parse(p.trial_until) > Date.parse(p.paid_pro_until))
  const end = trial ? p.trial_until : p.paid_pro_until
  const title = !end
    ? 'Простой кабинет'
    : (!p.pro ? 'PRO закончился ' : trial ? 'Тестовый PRO до ' : 'PRO до ') + shortDate(end)
  return (
    <Section
      title={title}
      icon="card"
      hint="PRO — 20 000 ₽ в год. Промокоды работают только в PRO, а привлечённые клиенты остаются у партнёра и после его окончания."
    >
      {end && (
        <div className={s.reminders}>
          <b>Напомнить вручную {trial ? 'о конце теста' : 'о продлении'}</b>
          {(trial ? [3, 0] : [14, 7, 3, 0]).map((days) => {
            const d = new Date(end)
            d.setDate(d.getDate() - days)
            return (
              <span key={days}>
                {days ? 'за ' + days + ' дн.' : 'в день отключения'} ·{' '}
                {d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' })}
              </span>
            )
          })}
        </div>
      )}
      {(!p.pro || trial) && (
        <>
          <form
            className={s.inline}
            onSubmit={(e) => {
              e.preventDefault()
              const days = Number(new FormData(e.currentTarget).get('days'))
              if (
                window.confirm(
                  'Добавить ' +
                    days +
                    ' дн. пробного PRO для «' +
                    p.name +
                    '»? Партнёр получит доступ к промокодам и контактам администраторов.',
                )
              )
                submit({ action: 'trial', data: { days } })
            }}
          >
            <label>
              {p.pro ? 'Продлить тест на' : 'Тестовый доступ к PRO на'}{' '}
              <input
                type="number"
                name="days"
                aria-label="Дней тестового PRO"
                required
                min={1}
                max={90}
                defaultValue={14}
              />{' '}
              дн.
            </label>
            <button data-variant="primary">{p.pro ? 'Продлить тест' : 'Дать тестовый PRO'}</button>
            {p.pro && (
              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      'Отключить тестовый PRO для «' + p.name + '»? Оплаченный срок сохранится.',
                    )
                  )
                    submit({ action: 'trial', data: { days: 0 } })
                }}
              >
                Отключить тест
              </button>
            )}
          </form>
          <small>
            На время теста доступны все функции PRO, включая промокоды и контакты администраторов.
          </small>
        </>
      )}
      {wallet &&
        (wallet.promos_unavailable || !wallet.promos ? (
          <small>Сведения о промокодах недоступны.</small>
        ) : wallet.promos.length ? (
          <dl className={s.list}>
            {wallet.promos.map((promo) => (
              <div key={promo.code}>
                <dt>
                  {promo.code}
                  {!promo.enabled ? ' · выключен' : ''}
                </dt>
                <dd>
                  {promo.accounts} акк. · новых клиентов {promo.clients}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <small>Промокодов нет.</small>
        ))}
    </Section>
  )
}

function Phones({ p, submit }: Editor) {
  return (
    <Section
      icon="person"
      title="Номера телефонов"
      hint="Установки с этими номерами отображаются в кабинете партнёра. Первый номер служит логином."
    >
      <div className={s.phones}>
        {p.phones.map((number, i) => (
          <div key={number}>
            <b>{phone(number)}</b>
            {i === 0 && <small>логин</small>}
            <button
              type="button"
              data-variant="ghost"
              disabled={p.phones.length === 1}
              aria-label={'Убрать номер ' + phone(number)}
              onClick={() => {
                const next = p.phones.filter((item) => item !== number)
                if (!next.length) return
                if (
                  window.confirm(
                    'Убрать ' +
                      phone(number) +
                      ' у партнёра «' +
                      p.name +
                      '»?' +
                      (i === 0
                        ? ' Все сеансы завершатся. Новый логин — ' + phone(next[0]) + '.'
                        : ' Изменится доступ к установкам.'),
                  )
                )
                  submit(change(p, { phones: next }))
              }}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      {p.phones.length < 4 ? (
        <form
          className={s.inline}
          onSubmit={(e) => {
            e.preventDefault()
            const form = e.currentTarget
            const number = String(new FormData(form).get('phone')).trim()
            if (
              number &&
              window.confirm(
                'Номер ' +
                  number +
                  ' принадлежит партнёру «' +
                  p.name +
                  '»? Он получит доступ к связанным установкам.',
              )
            )
              submit(change(p, { phones: [...p.phones, number] }), () => form.reset())
          }}
        >
          <input
            type="tel"
            name="phone"
            required
            maxLength={64}
            placeholder="+7 (___) ___-__-__"
            aria-label="Новый номер"
          />
          <button>Добавить номер</button>
        </form>
      ) : (
        <small>Можно привязать до четырёх номеров.</small>
      )}
    </Section>
  )
}

function Bonus({ wallet, name, submit }: { wallet: Wallet; name: string; submit: Submit }) {
  return (
    <Section
      icon="card"
      title={'Бонусный баланс · ' + money(wallet.balance)}
      hint="Только бонусы Ракурса — скидка до 100% при оплате виджетов и PRO. Деньгами не пополняется."
    >
      <form
        className={s.inline}
        onSubmit={(e) => {
          e.preventDefault()
          const form = e.currentTarget
          const values = new FormData(form)
          const amount = Number(values.get('amount'))
          const detail = String(values.get('detail')).trim()
          if (
            detail &&
            window.confirm(
              'Начислить ' + amount + ' бонусов партнёру «' + name + '»? Причина — ' + detail,
            )
          )
            submit({ action: 'bonus', data: { amount, detail } }, () => form.reset())
        }}
      >
        <input
          aria-label="Бонусы"
          type="number"
          name="amount"
          min={1}
          max={1000000}
          placeholder="Сумма, ₽"
          required
        />
        <input
          aria-label="Причина"
          name="detail"
          maxLength={300}
          pattern=".*\S.*"
          placeholder="Причина, например «Акция ноябрь»"
          required
        />
        <button data-variant="primary">Начислить</button>
      </form>
      <small>Начисление и причина появятся в операциях партнёра.</small>
    </Section>
  )
}

function Installations({ p }: { p: Partner }) {
  const [expanded, setExpanded] = useState(false)
  const items = p.installations
  const latest = items?.reduce(
    (a, b) => (Date.parse(a.installed_at) >= Date.parse(b.installed_at) ? a : b),
    items[0],
  )
  return (
    <Section
      icon="widgets"
      title={'Виджеты партнёра · ' + (items?.length ?? '—')}
      hint={
        items
          ? 'Аккаунтов — ' +
            new Set(items.map((i) => i.account_id)).size +
            (latest
              ? ' · последняя установка ' + shortDate(latest.installed_at) + ' — ' + latest.widget
              : '')
          : 'Сведения об установках временно недоступны.'
      }
    >
      {items?.length ? (
        <>
          <dl className={s.list}>
            {(expanded ? items : items.slice(0, 8)).map((i) => (
              <div key={i.episode_id}>
                <dt>
                  {i.domain || i.account || i.account_id} · {i.widget}
                </dt>
                <dd>{i.paid_until ? 'до ' + shortDate(i.paid_until) : i.status || '—'}</dd>
              </div>
            ))}
          </dl>
          {items.length > 8 && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Свернуть' : 'Показать все установки'}
            </button>
          )}
        </>
      ) : items ? (
        <small>Пока нет установок у партнёра.</small>
      ) : null}
    </Section>
  )
}

function Operations({ wallet }: { wallet: Wallet }) {
  return (
    <Section
      icon="operations"
      title="Операции по бонусному балансу"
      hint="Начисления, скидки на виджеты и PRO, списания"
    >
      {wallet.operations?.length ? (
        <div className={s.scroll} role="region" aria-label="История операций">
          <table className={common.table}>
            <thead>
              <tr>
                {['Дата', 'Операция', 'Подробности', 'Кто', 'Сумма'].map((t) => (
                  <th key={t} scope="col">
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {wallet.operations.map((o, i) => (
                <tr key={o.created_at + '-' + i}>
                  <td>{shortDate(o.created_at)}</td>
                  <td>{o.title}</td>
                  <td>{o.detail}</td>
                  <td>{o.actor}</td>
                  <td className={o.amount > 0 ? s.positive : s.negative}>
                    {o.amount > 0 ? '+' : ''}
                    {money(o.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <small>{wallet.operations ? 'Операций пока нет.' : 'Операции недоступны.'}</small>
      )}
    </Section>
  )
}
