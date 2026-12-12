import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isApiError } from '../src/api/client'
import { Pagination } from '../src/components/Pagination'
import { paginateArray } from '../src/components/useArrayPagination'
import { createRequestKey } from '../src/features/operations/intents'
import { formatRelativeTime, formatTime } from '../src/lib/format'
import { ReadFailure, useAccountAccessError } from './AccountsPage'
import { ManagerLink } from './accountsLocation'
import { formatActivationPhone, isUUID } from './installationsApi'
import { PartnerDetail } from './PartnerDetail'
import { address, type Props } from './partnerLocation'
import {
  cabinetLabels,
  partnerOverview,
  submitPartner,
  reviewLabels,
  type Command,
  type Overview,
  type Partner,
  type PartnerWidget,
} from './partnersApi'
import s from './PartnersPage.module.css'

const date = (v: string) => new Date(v).toLocaleDateString('ru-RU')
const money = (n: number) => n.toLocaleString('ru-RU') + ' ₽'
const phone = (p: Partner) => formatActivationPhone('+' + p.phones[0])
const calendar = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
const left = (v: string, now: Date) => (calendar(new Date(v)) - calendar(now)) / 86400000
const plural = new Intl.PluralRules('ru')
function count(n: number, one: string, two: string, many: string) {
  const form = plural.select(n)
  return n + ' ' + (form === 'one' ? one : form === 'few' ? two : many)
}
const days = (n: number) => count(n, 'день', 'дня', 'дней')
function proEnd(p: Partner) {
  return [p.paid_pro_until, p.trial_until]
    .filter((v): v is string => !!v)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
}
function Pro({ p, now }: { p: Partner; now: Date }) {
  const end = proEnd(p)
  const label = cabinetLabels[p.cabinet_type]
  const n = end ? left(end, now) : null
  return (
    <>
      <span
        className={s.pill}
        data-tone={
          p.cabinet_type === 'test' || p.cabinet_type === 'trial_pro'
            ? 'blue'
            : p.pro
              ? n !== null && n <= 30
                ? 'warning'
                : 'ok'
              : undefined
        }
      >
        {label}
      </span>
      {!p.enabled && <small className={s.bad}>Вход отключён</small>}
      {end && (
        <small>
          {p.pro
            ? 'до ' +
              date(end) +
              ' · ' +
              (n !== null && n > 0 ? 'осталось ' + days(n) : 'заканчивается сегодня')
            : 'PRO закончился ' + date(end)}
        </small>
      )}
    </>
  )
}
function PartnerLink({ p, props }: { p: Partner; props: Props }) {
  return (
    <ManagerLink search={address(props.search, { id: p.id })} navigate={props.navigate}>
      {p.name}
    </ManagerLink>
  )
}
function Product({ item }: { item: PartnerWidget }) {
  return (
    <>
      <span className={s.tier} data-tier={item.tier}>
        {item.tier || 'Тариф неизвестен'}
      </span>{' '}
      {item.widget || 'Виджет вне каталога'}
    </>
  )
}
const modes = [
  ['', 'как в справочнике'],
  ['money', 'больше принёс денег'],
  ['pay', 'недавно платил'],
  ['payOld', 'давно не платил'],
  ['inst', 'свежие установки'],
  ['instOld', 'давно не ставили'],
  ['pro', 'PRO скоро закончится'],
  ['login', 'недавно заходили'],
  ['loginOld', 'давно не заходили'],
]
function rank(row: Overview, mode: string) {
  if (mode === 'money') return -row.revenue
  const value =
    mode === 'pro'
      ? row.partner.pro
        ? proEnd(row.partner)
        : null
      : mode.startsWith('pay')
        ? row.last_payment
        : mode.startsWith('inst')
          ? row.installations?.[0]?.installed_at
          : row.partner.last_login_at
  if (!value) return Number.MAX_SAFE_INTEGER
  return Date.parse(value) * (mode === 'pro' || mode.endsWith('Old') ? 1 : -1)
}

function Directory({ items, props, now }: { items: Overview[]; props: Props; now: Date }) {
  const params = new URLSearchParams(props.search)
  const q = params.get('partner_search') ?? ''
  const sort = params.get('partner_sort') ?? ''
  const filter = (changes: Record<string, string>) =>
    props.navigate(address(props.search, { page: '', cursor: '', ...changes }))
  const type = params.get('partner_type') ?? ''
  const term = q.trim().toLowerCase()
  const digits = /^[+()\d\s-]+$/.test(term)
    ? term.replace(/\D/g, '').replace(/^8(?=\d{10}$)/, '7')
    : ''
  const rows = items
    .filter((row) => !Object.hasOwn(cabinetLabels, type) || row.partner.cabinet_type === type)
    .filter(
      ({ partner: p }) =>
        [p.name, p.contact, p.inn, p.email, ...p.phones].some((v) =>
          v.toLowerCase().includes(term),
        ) ||
        (digits && p.phones.some((v) => v.includes(digits))),
    )
  if (sort && modes.some(([value]) => sort === value))
    rows.sort((a, b) => rank(a, sort) - rank(b, sort))
  const page = paginateArray(rows, 'partner', params, props.navigate)
  return (
    <>
      <div className={s.tools}>
        <span>
          {term ? 'Нашли' : 'Всего'} {count(rows.length, 'партнёр', 'партнёра', 'партнёров')}
        </span>
        <label>
          Тип кабинета{' '}
          <select value={type} onChange={(e) => filter({ type: e.target.value })}>
            <option value="">Все</option>
            {Object.entries(cabinetLabels).map(([key, title]) => (
              <option value={key} key={key}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          Сортировка{' '}
          <select value={sort} onChange={(e) => filter({ sort: e.target.value })}>
            {modes.map(([k, label]) => (
              <option value={k} key={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <input
          type="search"
          aria-label="Поиск партнёра"
          placeholder="Название, имя, телефон, почта или ИНН"
          value={q}
          onChange={(e) => filter({ search: e.target.value })}
        />
      </div>
      <div className={s.card}>
        <div className={s.scroll}>
          <table className={s.directory}>
            <thead>
              <tr>
                {[
                  'Партнёр',
                  'Принёс денег',
                  'Последний платёж',
                  'Бонус TOP',
                  'Последняя установка',
                  'Вход в кабинет',
                  'Тип кабинета',
                  'Клиентов',
                ].map((title) => (
                  <th key={title} scope="col">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((r) => {
                const p = r.partner
                const recent = r.installations?.[0]
                return (
                  <tr key={p.id}>
                    <td>
                      <b>
                        <PartnerLink p={p} props={props} />
                      </b>
                      <small>
                        {p.contact} · {phone(p)}
                        {p.phones.length > 1 ? ' (+' + (p.phones.length - 1) + ')' : ''}{' '}
                        {p.cabinet_type !== 'test' && ' · ИНН ' + p.inn}
                      </small>
                    </td>
                    {p.cabinet_type === 'test' ? (
                      <td colSpan={4} className={s.demo}>
                        Учебные данные · без реальных оплат и установок
                      </td>
                    ) : (
                      <>
                        <td>
                          <b>{money(r.revenue)}</b>
                          {r.payments > 0 && (
                            <small>{count(r.payments, 'платёж', 'платежа', 'платежей')}</small>
                          )}
                        </td>
                        <td>
                          {r.last_payment && r.last_amount != null ? (
                            <>
                              {date(r.last_payment)}
                              <small>
                                {money(r.last_amount)} · {formatRelativeTime(r.last_payment, now)}
                              </small>
                            </>
                          ) : (
                            <span className={s.muted}>не платил</span>
                          )}
                        </td>
                        <td>
                          {r.top_until ? (
                            <>
                              <span className={s.pill} data-tone="ok">
                                может дарить
                              </span>
                              <small>до {date(r.top_until)}</small>
                            </>
                          ) : (
                            <>
                              <span className={s.pill}>нет</span>
                              <small>
                                {r.last_widget_payment
                                  ? 'оплата виджета ' + date(r.last_widget_payment)
                                  : 'оплат виджетов не было'}
                              </small>
                            </>
                          )}
                        </td>
                        <td
                          title={
                            r.observed_at ? 'Данные на ' + formatTime(r.observed_at) : undefined
                          }
                        >
                          {recent ? (
                            <>
                              {date(recent.installed_at)}
                              <small>
                                {recent.widget || 'Виджет'} ·{' '}
                                {formatRelativeTime(recent.installed_at, now)}
                              </small>
                            </>
                          ) : (
                            <span className={s.muted}>
                              {r.installations ? 'не ставил' : 'нет данных'}
                            </span>
                          )}
                        </td>
                      </>
                    )}
                    <td>
                      {p.last_login_at ? (
                        <>
                          {date(p.last_login_at)}
                          <small className={left(p.last_login_at, now) < -60 ? s.warn : undefined}>
                            {formatRelativeTime(p.last_login_at, now)}
                          </small>
                        </>
                      ) : (
                        <span className={s.muted}>не заходил</span>
                      )}
                    </td>
                    <td>
                      <Pro p={p} now={now} />
                    </td>
                    <td>
                      {r.installations
                        ? new Set(r.installations.map((w) => w.account_id)).size
                        : '—'}
                    </td>
                  </tr>
                )
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={8}>{term ? 'Партнёры не найдены.' : 'Список пуст.'}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination {...page.pagination} label="Страницы справочника партнёров" />
      </div>
    </>
  )
}

type Decision = {
  id: string
  command: Extract<Command, { action: 'review' | 'reminder' }>
  key: string
}
type Controls = { props: Props; now: Date; submit: (d: Decision) => void; busy: boolean }
function Requests({ items, props, now, submit, busy }: Controls & { items: Overview[] }) {
  const all = items
    .flatMap((row) =>
      row.requests.map((r) => ({
        p: row.partner,
        r,
        w: row.installations?.find((w) => w.episode_id === r.episode_id),
      })),
    )
    .sort((a, b) => Date.parse(b.r.created_at) - Date.parse(a.r.created_at))
  const pending = all.filter((x) => x.r.status === 'pending')
  const resolved = all.length - pending.length
  const show = new URLSearchParams(props.search).get('partner_resolved') === '1'
  const rows = show ? [...pending, ...all.filter((x) => x.r.status !== 'pending')] : pending
  const page = paginateArray(
    rows,
    'partner_requests',
    new URLSearchParams(props.search),
    props.navigate,
  )
  return (
    <section className={s.card}>
      <div className={s.cap}>
        <h2>Запросы на оплату через партнёра</h2>
        <span className={s.badge} data-hot={!!pending.length}>
          {pending.length}
        </span>
        <span>
          Клиент раньше платил напрямую. Оплата со скидкой через партнёра доступна только после
          вашего разрешения.
        </span>
      </div>
      <div className={s.scroll}>
        <table aria-label="Запросы на оплату">
          <thead>
            <tr>
              {['Запрос', 'Партнёр', 'Аккаунт', 'Виджет', 'Как клиент платил раньше', ''].map(
                (v) => (
                  <th key={v}>{v}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {page.rows.map(({ p, r, w }) => (
              <tr
                key={p.id + r.episode_id}
                className={r.status === 'pending' ? undefined : s.resolved}
              >
                <td>
                  {date(r.created_at)}
                  <small>{formatRelativeTime(r.created_at, now)}</small>
                </td>
                <td>
                  <PartnerLink p={p} props={props} />
                  <small>{p.contact}</small>
                </td>
                <td>
                  {w?.domain || r.title.split(' · ID ')[1] || '—'}
                  {w && (
                    <small>
                      {w.account} · ID {w.account_id}
                    </small>
                  )}
                </td>
                <td>{w ? <Product item={w} /> : r.title.split(' · ID ')[0]}</td>
                <td>
                  Напрямую<small>Сумма и дата не переданы</small>
                </td>
                <td>
                  {r.status === 'pending' ? (
                    <div className={s.actions}>
                      {[true, false].map((approved) => {
                        const label = approved ? 'Разрешить' : 'Отказать'
                        return (
                          <button
                            key={label}
                            data-variant={approved ? 'primary' : undefined}
                            disabled={busy}
                            onClick={() => {
                              if (
                                window.confirm(
                                  label +
                                    ' оплату через «' +
                                    p.name +
                                    '» по запросу «' +
                                    r.title +
                                    '»?',
                                )
                              )
                                submit({
                                  id: p.id,
                                  key: createRequestKey(),
                                  command: {
                                    action: 'review',
                                    data: { episode_id: r.episode_id, approved },
                                  },
                                })
                            }}
                          >
                            {label}
                          </button>
                        )
                      })}
                    </div>
                  ) : (
                    <small>
                      {[reviewLabels[r.status], r.reviewed_by, r.reviewed_at && date(r.reviewed_at)]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6}>Новых запросов нет</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination {...page.pagination} label="Страницы запросов" />
      {resolved > 0 && (
        <button
          className={s.link}
          onClick={() =>
            props.navigate(address(props.search, { resolved: show ? '' : '1', requests_page: '' }))
          }
        >
          {show ? 'Скрыть решённые' : 'Решённые: ' + resolved}
        </button>
      )}
    </section>
  )
}

const periods = [
  ['expired', 'Истекли'],
  ['7', '≤ 7 дней'],
  ['30', '≤ 30 дней'],
  ['90', '≤ 90 дней'],
  ['all', 'Все'],
]
function expiring(items: Overview[], now: Date) {
  return items
    .flatMap((row) =>
      (row.installations ?? []).flatMap((w) =>
        w.paid_until && w.tier !== 'FREE'
          ? [
              {
                w,
                p: row.partner,
                until: w.paid_until,
                n: left(w.paid_until, now),
                expired: Date.parse(w.paid_until) <= now.getTime(),
              },
            ]
          : [],
      ),
    )
    .sort((a, b) => Date.parse(a.until) - Date.parse(b.until))
}
function Widgets({
  entries,
  props,
  now,
  busy,
  submit,
}: Controls & { entries: ReturnType<typeof expiring> }) {
  const params = new URLSearchParams(props.search)
  const q = params.get('partner_widget_q') ?? ''
  const filter = params.get('partner_period') ?? '30'
  const selected = periods.some(([k]) => k === filter) ? filter : '30'
  const matches = (v: string, { n, expired }: (typeof entries)[number]) =>
    v === 'all' || (v === 'expired' ? expired : n <= Number(v))
  const update = (changes: Record<string, string>) =>
    props.navigate(address(props.search, { widgets_page: '', ...changes }))
  const rows = entries.filter(
    (entry) =>
      matches(selected, entry) &&
      [
        entry.p.name,
        entry.p.contact,
        entry.w.account_id,
        entry.w.domain,
        entry.w.account,
        entry.w.widget,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  )
  const page = paginateArray(rows, 'partner_widgets', params, props.navigate)
  return (
    <>
      <div className={s.tools}>
        {periods.map(([k, label]) => (
          <button key={k} aria-pressed={k === selected} onClick={() => update({ period: k })}>
            {label} <span>{entries.filter((entry) => matches(k, entry)).length}</span>
          </button>
        ))}
        <input
          type="search"
          placeholder="Партнёр, аккаунт, ID или виджет"
          aria-label="Поиск по виджетам партнёров"
          value={q}
          onChange={(e) => update({ widget_q: e.target.value })}
        />
      </div>
      <section className={s.card}>
        <div className={s.cap}>
          <h2>
            {selected === 'expired'
              ? 'Истекли — у клиента не оплачено'
              : selected === 'all'
                ? 'Все виджеты партнёров со сроком оплаты'
                : 'Заканчиваются в ближайшие ' + selected + ' дней (и уже истекшие)'}
          </h2>
          <span className={s.badge}>{rows.length}</span>
          <span>Сначала ближайшие сроки. Отметьте, когда напомнили партнёру сами.</span>
        </div>
        <div className={s.scroll}>
          <table>
            <thead>
              <tr>
                {[
                  'Оплачен до ↑',
                  'Партнёр',
                  'Аккаунт клиента',
                  'Виджет',
                  'Чем покрыт',
                  'Напоминание',
                  '',
                ].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {page.rows.map(({ p, w, until, n, expired }) => (
                <tr key={w.episode_id}>
                  <td>
                    <b>{date(until)}</b>
                    <small className={n <= 7 ? s.bad : n <= 30 ? s.warn : undefined}>
                      {n < 0
                        ? 'истёк ' + days(-n) + ' назад'
                        : n === 0
                          ? expired
                            ? 'истёк сегодня'
                            : 'заканчивается сегодня'
                          : 'через ' + days(n)}
                    </small>
                  </td>
                  <td>
                    <PartnerLink p={p} props={props} />
                    <small>
                      {p.contact} · {phone(p)}
                    </small>
                  </td>
                  <td>
                    <b>{w.domain || w.account_id}</b>
                    <small>
                      {w.account} · ID {w.account_id}
                    </small>
                  </td>
                  <td>
                    <Product item={w} />
                  </td>
                  <td>
                    <span
                      className={s.pill}
                      data-tone={
                        expired || w.status === 'Нет доступа'
                          ? 'red'
                          : w.status === 'Тест'
                            ? 'blue'
                            : w.status === 'Требуется авторизация'
                              ? 'warning'
                              : w.status
                                ? 'ok'
                                : undefined
                      }
                    >
                      {expired ? 'Срок истёк' : w.status || '—'}
                    </span>
                  </td>
                  <td>
                    <small>
                      {w.reminded_at
                        ? w.reminded_by + ' · ' + formatRelativeTime(w.reminded_at, now)
                        : 'ещё не напоминали'}
                    </small>
                  </td>
                  <td>
                    <button
                      disabled={busy || !['TOP', 'PRO'].includes(w.tier)}
                      title={
                        !w.tier ? 'Для напоминания нужен подтверждённый платный тариф' : undefined
                      }
                      onClick={() =>
                        submit({
                          id: p.id,
                          key: createRequestKey(),
                          command: {
                            action: 'reminder',
                            data: { episode_id: w.episode_id, paid_until: until },
                          },
                        })
                      }
                    >
                      {w.reminded_at ? 'Напомнил ещё раз' : 'Напомнил'}
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={7}>По выбранным условиям виджетов нет.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination {...page.pagination} label="Страницы виджетов партнёров" />
      </section>
    </>
  )
}

export function PartnersPage(props: Props) {
  const { search, scope, navigate, onExpired, onForbidden } = props
  const params = new URLSearchParams(search)
  const id = params.get('partner_id')
  const widgets = params.get('partner_tab') === 'widgets'
  const query = useQuery({
    queryKey: ['partners', scope, 'overview'],
    queryFn: ({ signal }) => partnerOverview(signal),
    refetchInterval: 60000,
  })
  const client = useQueryClient()
  const command = useMutation({
    mutationFn: ({ id, command, key }: Decision) => submitPartner(id, command, key),
    onSettled: () => client.invalidateQueries({ queryKey: ['partners', scope] }),
  })
  useAccountAccessError(query.error, onExpired, onForbidden)
  useAccountAccessError(command.error, onExpired, onForbidden)
  const now = new Date(query.dataUpdatedAt)
  const items = query.data ?? []
  const real = items.filter((row) => row.partner.cabinet_type !== 'test')
  const entries = expiring(real, now)
  const soon = entries.filter((x) => x.n <= 30).length
  const missing = items.filter(
    (row) => row.partner.cabinet_type !== 'test' && !row.installations,
  ).length
  const change = (tab: string) => navigate(address(search, { tab }))
  const uncertain = command.error && (!isApiError(command.error) || command.error.status >= 500)
  const controls = { props, now, busy: command.isPending || !!uncertain, submit: command.mutate }
  return (
    <>
      <section className={s.page}>
        <div className={s.heading}>
          <div>
            <h1>Партнёры</h1>
            <p>
              Справочник партнёров. По номеру телефона при установке определяем партнёра и
              закрепляем за ним новых клиентов. Здесь же можно разрешить оплату через партнёра.
            </p>
            <p>
              Как узнаём продление amoCRM через партнёра? К лицензии на 6, 8, 10 или 18 месяцев
              добавляются 0, 1, 2 или 6 подарочных месяцев. Партнёр добавляет ещё месяц. Напрямую
              получается 6, 9, 12 или 24 месяца, через партнёра — 7, 10, 13 или 25.
            </p>
          </div>
          <button data-variant="primary" onClick={() => navigate(address(search, { id: 'new' }))}>
            + Добавить партнёра
          </button>
        </div>
        {query.isPending ? (
          <p role="status">Загружаем партнёров…</p>
        ) : query.isError ? (
          <ReadFailure error={query.error} retry={() => void query.refetch()} />
        ) : (
          <>
            <div className={s.tabs}>
              <button aria-pressed={!widgets} onClick={() => change('')}>
                Список партнёров <span className={s.badge}>{items.length}</span>
              </button>
              <button aria-pressed={widgets} onClick={() => change('widgets')}>
                Виджеты партнёров{' '}
                <span className={s.badge} data-hot={soon > 0}>
                  {missing && !soon ? '—' : soon}
                </span>
              </button>
            </div>
            {missing > 0 && (
              <div role="status" className={s.warn}>
                Ожидаем данные об установках для {missing} из {real.length} партнёров. Счётчики
                виджетов могут быть неполными.{' '}
                <button onClick={() => void query.refetch()}>Обновить</button>
              </div>
            )}
            {command.error && (
              <div role="alert" className={s.bad}>
                {uncertain
                  ? 'Результат неизвестен. Проверьте данные или повторите запрос.'
                  : command.error.message}{' '}
                {uncertain && command.variables && (
                  <button onClick={() => command.mutate(command.variables)}>
                    Повторить запрос
                  </button>
                )}
              </div>
            )}
            {widgets ? (
              <Widgets {...controls} entries={entries} />
            ) : (
              <>
                <Requests {...controls} items={real} />
                <Directory {...{ items, props, now }} />
              </>
            )}
          </>
        )}
      </section>
      {id &&
        (id === 'new' || isUUID(id) ? (
          <PartnerDetail key={scope} {...props} id={id} />
        ) : (
          <p role="alert">Неверный идентификатор партнёра.</p>
        ))}
    </>
  )
}
