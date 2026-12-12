import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, useRef, useEffect } from 'react'
import { isApiError } from '../src/api/client'
import { createRequestKey } from '../src/features/operations/intents'
import { formatTime } from '../src/lib/format'
import { ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import { ManagerLink } from './accountsLocation'
import { formatActivationPhone, isUUID } from './installationsApi'
import {
  getPartner,
  getWallet,
  listPartners,
  submitPartner,
  type Command,
  type Partner,
} from './partnersApi'
import { PartnerPayments } from './PartnerPayments'
import layout from './Accounts.module.css'
import common from './StaffPage.module.css'
import styles from './PartnersPage.module.css'

type Props = AccountAccess & { search: string; navigate: (search: string) => void }

function address(search: string, changes: Record<string, string>) {
  const params = new URLSearchParams(search)
  params.set('section', 'partners')
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set('partner_' + name, value)
    else params.delete('partner_' + name)
  }
  return params.toString()
}

export function PartnersPage(props: Props) {
  const id = new URLSearchParams(props.search).get('partner_id')
  return (
    <div className={common.workspace}>
      {!id ? (
        <Directory {...props} />
      ) : id === 'new' || isUUID(id) ? (
        <Detail key={id} {...props} id={id} />
      ) : (
        <p role="alert">Неверный идентификатор партнёра.</p>
      )}
    </div>
  )
}

function Directory({ search, navigate, scope, onExpired, onForbidden }: Props) {
  const params = new URLSearchParams(search)
  const q = params.get('partner_search') ?? ''
  const cursor = params.get('partner_cursor') ?? ''
  const result = useQuery({
    queryKey: ['partners', scope, 'list', q, cursor],
    queryFn: ({ signal }) => listPartners(q, cursor, signal),
  })
  useAccountAccessError(result.error, onExpired, onForbidden)
  return (
    <section className={layout.workspace}>
      <header className={common.heading}>
        <h1>Партнёры</h1>
        <button data-variant="primary" onClick={() => navigate(address(search, { id: 'new' }))}>
          Добавить партнёра
        </button>
      </header>
      <form
        key={q}
        className={common.search}
        onSubmit={(e) => {
          e.preventDefault()
          navigate(
            address(search, {
              search: String(new FormData(e.currentTarget).get('term')).trim(),
              cursor: '',
            }),
          )
        }}
      >
        <input
          type="search"
          name="term"
          aria-label="Поиск партнёра"
          placeholder="Название, контакт, телефон, ИНН, почта"
          defaultValue={q}
        />
        <button>Найти</button>
        {q && (
          <button
            type="button"
            onClick={() => navigate(address(search, { search: '', cursor: '' }))}
          >
            Сбросить
          </button>
        )}
      </form>
      {result.isPending ? (
        <p role="status">Загружаем партнёров…</p>
      ) : result.isError ? (
        <ReadFailure error={result.error} retry={() => void result.refetch()} />
      ) : (
        <div className={common.directory}>
          {!result.data.items.length ? (
            <p className={common.panelMessage}>{q ? 'Партнёры не найдены.' : 'Список пуст.'}</p>
          ) : (
            <div className={common.tableScroll}>
              <table className={common.table}>
                <thead>
                  <tr>
                    {['Партнёр', 'Контакт', 'Телефоны', 'Кабинет', 'Последний вход'].map(
                      (label) => (
                        <th key={label} scope="col">
                          {label}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {result.data.items.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">
                        <ManagerLink search={address(search, { id: p.id })} navigate={navigate}>
                          {p.name}
                        </ManagerLink>
                        <span className={common.employeeContact}>ИНН {p.inn}</span>
                      </th>
                      <td>
                        {p.contact}
                        <span className={common.employeeContact}>{p.email}</span>
                      </td>
                      <td>
                        {p.phones.map((number) => (
                          <div key={number}>{formatActivationPhone('+' + number)}</div>
                        ))}
                      </td>
                      <td>{!p.enabled ? 'Вход отключён' : p.pro ? 'PRO' : 'Базовый'}</td>
                      <td>
                        <span
                          className={
                            p.last_login_at &&
                            result.dataUpdatedAt - Date.parse(p.last_login_at) > 60 * 86400000
                              ? styles.inactive
                              : undefined
                          }
                        >
                          {p.last_login_at ? formatTime(p.last_login_at) : 'Не входил'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(cursor || result.data.next_cursor) && (
            <div className={common.pager}>
              {cursor && (
                <button onClick={() => navigate(address(search, { cursor: '' }))}>В начало</button>
              )}
              {result.data.next_cursor && (
                <button
                  onClick={() => navigate(address(search, { cursor: result.data.next_cursor }))}
                >
                  Далее
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

type Submit = (command: Command, done?: () => void) => void

function Detail({ search, navigate, scope, onExpired, onForbidden, id }: Props & { id: string }) {
  const client = useQueryClient()
  const creating = id === 'new'
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const profile = useQuery({
    queryKey: ['partners', scope, id],
    queryFn: ({ signal }) => getPartner(id, signal),
    enabled: !creating,
  })
  const wallet = useQuery({
    queryKey: ['partners', scope, id, 'wallet'],
    queryFn: ({ signal }) => getWallet(id, signal),
    enabled: !creating,
  })
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [retry, setRetry] = useState<null | (() => void)>(null)
  useAccountAccessError(profile.error, onExpired, onForbidden)
  useAccountAccessError(wallet.error, onExpired, onForbidden)
  useAccountAccessError(error, onExpired, onForbidden)
  const submit: Submit = (command, done) => {
    const key = createRequestKey()
    const run = async () => {
      setPending(true)
      setMessage('')
      setError(null)
      setRetry(null)
      try {
        const updated = await submitPartner(id, command, key)
        if (updated) client.setQueryData(['partners', scope, updated.id], updated)
        await client.invalidateQueries({ queryKey: ['partners', scope] })
        if (!active.current) return
        done?.()
        if (creating && updated) navigate(address(search, { id: updated.id }))
        else setMessage('Изменения сохранены.')
      } catch (err) {
        if (command.action === 'payment')
          await client.invalidateQueries({ queryKey: ['partners', scope, id] })
        if (!isApiError(err) || err.status >= 500) setRetry(() => () => void run())
        setError(err)
      } finally {
        setPending(false)
      }
    }
    void run()
  }
  const back = address(search, { id: '' })
  return (
    <section className={layout.workspace}>
      <header className={common.heading}>
        <div>
          <ManagerLink search={back} navigate={navigate}>
            ← Партнёры
          </ManagerLink>
          <h1>{creating ? 'Новый партнёр' : (profile.data?.name ?? 'Карточка партнёра')}</h1>
        </div>
        {!creating && (
          <button
            disabled={pending}
            onClick={() => {
              setRetry(null)
              setError(null)
              setMessage('')
              void client.invalidateQueries({ queryKey: ['partners', scope, id] })
            }}
          >
            Обновить
          </button>
        )}
      </header>
      {pending ? (
        <p role="status" className={common.feedbackStatus}>
          Сохраняем…
        </p>
      ) : error ? (
        <div role="alert" className={common.feedbackAlert}>
          {isApiError(error) && error.status < 500
            ? error.message
            : 'Результат неизвестен. Проверьте состояние или повторите запрос с тем же ключом.'}
          {retry && <button onClick={() => retry?.()}>Повторить запрос</button>}
        </div>
      ) : message ? (
        <p role="status" className={common.commandResult}>
          {message}
        </p>
      ) : null}
      <fieldset className={styles.controls} disabled={pending || !!retry}>
        {creating ? (
          <Profile submit={submit} />
        ) : profile.isPending ? (
          <p role="status">Загружаем карточку…</p>
        ) : profile.isError ? (
          <ReadFailure error={profile.error} retry={() => void profile.refetch()} />
        ) : (
          <>
            <Profile partner={profile.data} submit={submit} />
            <Trial partner={profile.data} submit={submit} />
            {wallet.isPending ? (
              <p role="status">Загружаем оплаты…</p>
            ) : wallet.isError ? (
              <ReadFailure error={wallet.error} retry={() => void wallet.refetch()} />
            ) : (
              <PartnerPayments wallet={wallet.data} name={profile.data.name} submit={submit} />
            )}
          </>
        )}
      </fieldset>
    </section>
  )
}

function Profile({ partner: p, submit }: { partner?: Partner; submit: Submit }) {
  return (
    <form
      className={common.surface}
      key={JSON.stringify([p?.name, p?.contact, p?.email, p?.inn, p?.phones, p?.enabled])}
      onSubmit={(e) => {
        e.preventDefault()
        const form = e.currentTarget
        const values = new FormData(form)
        const field = (key: string) => String(values.get(key) ?? '').trim()
        const password = String(values.get('password') ?? '')
        const phones = values
          .getAll('phone')
          .map((v) => String(v).trim())
          .filter(Boolean)
        const enabled = values.has('enabled')
        if (
          p &&
          (password || (!enabled && p.enabled) || phones[0] !== p.phones[0]) &&
          !window.confirm('Завершить все сеансы партнёра «' + p.name + '» и сохранить изменения?')
        )
          return
        submit(
          {
            action: 'save',
            data: {
              name: field('name'),
              contact: field('contact'),
              email: field('email'),
              inn: field('inn'),
              phones,
              enabled,
              ...(password ? { password } : {}),
            },
          },
          () => {
            const field = form.elements.namedItem('password')
            if (field instanceof HTMLInputElement) field.value = ''
          },
        )
      }}
    >
      <h2>Данные и доступ</h2>
      <div className={common.inviteFields}>
        <label>
          Название
          <input name="name" maxLength={200} defaultValue={p?.name} required />
        </label>
        <label>
          ИНН
          <input
            name="inn"
            inputMode="numeric"
            pattern="[0-9]{10}([0-9]{2})?"
            title="10 или 12 цифр"
            defaultValue={p?.inn}
            required
          />
        </label>
        <label>
          Контактное лицо
          <input name="contact" maxLength={200} defaultValue={p?.contact} required />
        </label>
        <label>
          Электронная почта
          <input type="email" name="email" defaultValue={p?.email} required />
        </label>
        {[0, 1, 2, 3].map((i) => (
          <label key={i}>
            {i === 0 ? 'Телефон для входа' : 'Телефон ' + (i + 1)}
            <input type="tel" name="phone" defaultValue={p?.phones[i]} required={i === 0} />
          </label>
        ))}
        <label>
          {p ? 'Новый пароль' : 'Пароль'}
          <input
            name="password"
            type="password"
            required={!p}
            minLength={12}
            maxLength={256}
            autoComplete="new-password"
            placeholder={p ? 'Оставьте пустым, чтобы сохранить пароль' : 'От 12 символов'}
          />
        </label>
        {p && (
          <span>
            Почта для документов
            <br />
            {p.accounting_email || '—'}
          </span>
        )}
      </div>
      <div className={common.staffActions}>
        <label className={common.access}>
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={p?.enabled ?? true}
            className={common.switch}
          />
          Вход разрешён
        </label>
        <button data-variant="primary">{p ? 'Сохранить данные' : 'Создать партнёра'}</button>
      </div>
    </form>
  )
}

function Trial({ partner: p, submit }: { partner: Partner; submit: Submit }) {
  return (
    <section className={common.surface}>
      <h2>Кабинет {p.pro ? 'PRO' : 'базовый'}</h2>
      <p>
        Оплачено до {formatTime(p.paid_pro_until)} · Пробный период до {formatTime(p.trial_until)}
      </p>
      <form
        className={common.staffActions}
        onSubmit={(e) => {
          e.preventDefault()
          const days = Number(new FormData(e.currentTarget).get('days'))
          if (window.confirm('Добавить ' + days + ' дн. пробного PRO для «' + p.name + '»?'))
            submit({ action: 'trial', data: { days } })
        }}
      >
        <label>
          Дней PRO <input name="days" type="number" required min={1} max={90} defaultValue={14} />
        </label>
        <button>Добавить дни PRO</button>
        {p.trial_until && (
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  'Отключить пробный PRO для «' + p.name + '»? Оплаченный срок сохранится.',
                )
              )
                submit({ action: 'trial', data: { days: 0 } })
            }}
          >
            Отключить пробный PRO
          </button>
        )}
      </form>
    </section>
  )
}
