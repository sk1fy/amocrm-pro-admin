import { useEffect, useState, useRef } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { BrandLogo } from '../src/components/BrandLogo'
import {
  read,
  submit,
  pendingOrder,
  SessionExpired,
  type Partner,
  type Action,
  type Checkout,
  type Run,
} from './api'
import { Link, date, money, sections, useLocation, type Section } from './ui'
import { Widgets, Accounts, Catalog } from './Widgets'
import { Clients, Promos, Notifications, Operations, Purchase } from './Wallet'
import s from './Portal.module.css'

function Header({ partner, logout }: { partner?: Partner; logout?: () => void }) {
  return (
    <header className={s.header}>
      <b>
        <BrandLogo />
        Ракурс
      </b>
      <strong>Сервер виджетов</strong>
      {partner && (
        <div className={s.me}>
          Вы вошли как <b>{partner.name} · партнёр</b>
          <button onClick={logout}>Выйти</button>
        </div>
      )}
    </header>
  )
}
function Portal() {
  const { section } = useLocation()
  const client = useQueryClient()
  const [compact, setCompact] = useState(false)
  const [item, setItem] = useState<Checkout & { owner: string }>()
  const sessionChannel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (!window.BroadcastChannel) return
    const channel = new BroadcastChannel('partners.session')
    sessionChannel.current = channel
    channel.onmessage = () => window.location.replace('/')
    return () => channel.close()
  }, [])
  const [message, setMessage] = useState('')
  const me = useQuery({ queryKey: ['me'], queryFn: ({ signal }) => read('me', signal) })
  const partner = me.isError ? undefined : me.data
  const scope = useQuery({
    queryKey: ['scope', partner?.id, partner?.pro],
    queryFn: ({ signal }) => read('scope', signal),
    enabled: !!partner,
  })
  const wallet = useQuery({
    queryKey: ['wallet', partner?.id],
    queryFn: ({ signal }) => read('wallet', signal),
    enabled: !!partner,
  })
  const action = useMutation({
    mutationFn: (command: Action) => submit(command, partner?.id),
    onError: async (_, command) => {
      if (command.path === 'order') await client.invalidateQueries()
    },
    gcTime: 0,
    onSuccess: async (_, command) => {
      if (command.path === 'logout' || command.path === 'login') {
        setItem(undefined)
        sessionChannel.current?.postMessage('changed')
        if (command.path === 'logout') {
          history.replaceState(null, '', '/')
          window.dispatchEvent(new PopStateEvent('popstate'))
        }
        client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
        await client.resetQueries({ queryKey: ['me'] })
        return
      }
      await client.invalidateQueries()
    },
  })
  const run: Run = (command: Action, success = '') => {
    if (action.isPending) return
    setMessage('')
    action.mutate(command, {
      onSuccess: () => {
        setMessage(success)
        document.documentElement.scrollTop = 0
      },
      onError: () => {
        document.documentElement.scrollTop = 0
      },
    })
  }
  const expired = [me.error, wallet.error, scope.error, action.error].some(
    (error) => error instanceof SessionExpired,
  )
  const alert = action.error ? (
    <div className={s.error} role="alert">
      {action.error.message}
    </div>
  ) : message ? (
    <div role="status" className={s.success}>
      {message}
    </div>
  ) : null
  if (expired || !partner)
    return (
      <>
        <Header />
        <main className={s.center}>
          {expired ? (
            <form
              className={s.login}
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                run({
                  path: 'login',
                  body: {
                    phone: String(data.get('phone')).trim(),
                    password: String(data.get('password')),
                  },
                })
              }}
            >
              <h1>Кабинет партнёра</h1>
              {alert}
              <label>
                Телефон
                <input type="tel" autoComplete="username" name="phone" required />
              </label>
              <label>
                Пароль
                <input type="password" autoComplete="current-password" name="password" required />
              </label>
              <button className={s.primary} disabled={action.isPending}>
                Войти
              </button>
              <small>
                Для восстановления доступа обратитесь в партнёрский отдел по телефону{' '}
                <a href="tel:+79214377886">+7 (921) 437-78-86</a>.
              </small>
            </form>
          ) : me.isError ? (
            <div role="alert">
              {me.error.message} <button onClick={() => void me.refetch()}>Повторить</button>
            </div>
          ) : (
            <div role="status">Загружаем кабинет…</div>
          )}
        </main>
      </>
    )
  const unresolved = pendingOrder(partner.id)
  const data = scope.isError ? undefined : scope.data
  const funds = wallet.isError ? undefined : wallet.data
  const counters: Partial<Record<Section, number>> = {
    widgets: data?.installations.length,
    accounts: data?.accounts.length,
    clients: funds?.promos_unavailable ? undefined : funds?.clients.length,
    promos: funds?.promos_unavailable ? undefined : funds?.promos.length,
  }
  const scopeNeeded = ['widgets', 'accounts', 'catalog'].includes(section)
  const walletNeeded = !['notifications', 'catalog'].includes(section)
  const unavailable = (section === 'clients' || section === 'promos') && funds?.promos_unavailable
  const failed = unavailable || (scopeNeeded && scope.isError) || (walletNeeded && wallet.isError)
  const showPro = walletNeeded && section !== 'operations'
  const proOrder = funds?.orders.find(
    (o) => !o.episode_id && ['pending', 'processing'].includes(o.status),
  )
  const buy = (checkout: Checkout) => {
    if (unresolved) {
      document.documentElement.scrollTop = 0
      return
    }
    setItem({ ...checkout, owner: partner.id })
  }
  const openPro = () => buy({ title: 'PRO-кабинет на год', price: 20000 })
  return (
    <>
      <Header partner={partner} logout={() => run({ path: 'logout', body: {} })} />
      <div key={partner.id} className={s.layout} data-compact={compact} inert={action.isPending}>
        <aside className={s.side}>
          <button
            aria-expanded={!compact}
            aria-label={compact ? 'Развернуть меню' : 'Свернуть меню'}
            onClick={() => setCompact(!compact)}
          >
            {compact ? '›' : '‹ Свернуть меню'}
          </button>
          <nav aria-label="Кабинет партнёра">
            {(Object.keys(sections) as Section[]).map((key) => {
              const [title, hint] = sections[key]
              return (
                <Link key={key} to={key} title={title}>
                  <span>
                    {compact
                      ? title
                          .split(' ')
                          .map((v) => v[0])
                          .join('')
                      : title}
                    {!compact && counters[key] != null && <em>{counters[key]}</em>}
                  </span>
                  {!compact && <small>{hint}</small>}
                </Link>
              )
            })}
          </nav>
          {!compact && (
            <div className={s.contact}>
              <b>Партнёрский отдел</b>
              <a href="tel:+79214377886">+7 (921) 437-78-86</a>
              <div>
                <a href="https://t.me/+79214377886" rel="noopener noreferrer" target="_blank">
                  Telegram
                </a>{' '}
                ·{' '}
                <a
                  href="https://max.ru/u/f9LHodD0cOKGsdNZ1wo62jq1Vc9g9x8nEG5LqNwpXJVaDLosI7e00Zfh9lU"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Max
                </a>
              </div>
            </div>
          )}
        </aside>
        <main className={s.main}>
          {alert}
          {unresolved && !action.isPending && (
            <section className={s.error} role="alert">
              <b>Проверьте предыдущий заказ</b>
              <p>
                {unresolved.body.episode_id ? 'Виджет' : 'PRO на год'} ·{' '}
                {money(unresolved.body.price_rub)} · бонусами {money(unresolved.body.bonus)}.
                Повторная отправка завершит исходный заказ с теми же условиями.
              </p>
              <button
                onClick={() =>
                  run(
                    { path: 'order', body: unresolved.body },
                    'Запрос обработан. Проверьте «Бонусы и операции».',
                  )
                }
              >
                Повторить исходный запрос
              </button>
            </section>
          )}
          {showPro && (
            <div className={s.bar}>
              <span className={s.badge}>{partner.pro ? 'PRO-КАБИНЕТ' : 'ПРОСТОЙ КАБИНЕТ'}</span>
              {partner.pro
                ? 'PRO действует до ' + date(partner.pro_until)
                : partner.pro_until
                  ? 'PRO закончился ' + date(partner.pro_until) + ' — промокоды сейчас не работают'
                  : 'PRO не подключён — промокоды сейчас не работают'}
              <div className={s.push} />
              {proOrder ? (
                <Link to="operations">Заказ PRO в обработке</Link>
              ) : (
                <>
                  <button
                    className={s.help}
                    disabled={!funds}
                    aria-label="Условия PRO"
                    onClick={openPro}
                  >
                    ?
                  </button>
                  <button className={s.primary} disabled={!funds} onClick={openPro}>
                    {partner.pro ? 'Продлить' : 'Подключить'} PRO — 20 000 ₽/год
                  </button>
                </>
              )}
            </div>
          )}
          {failed && (
            <div className={s.error} role="alert">
              {scopeNeeded && scope.isError ? 'Данные платформы недоступны. ' : ''}
              {unavailable ? 'Промокоды и клиенты по промокодам временно недоступны. ' : ''}
              {walletNeeded && wallet.isError ? 'Данные партнёра недоступны. ' : ''}
              <button onClick={() => void client.invalidateQueries()}>Повторить</button>
            </div>
          )}
          {((scopeNeeded && scope.isPending) || (walletNeeded && wallet.isPending)) && (
            <div role="status">Загружаем данные…</div>
          )}
          {section === 'widgets' && data && (
            <Widgets partner={partner} scope={data} wallet={funds} run={run} buy={buy} />
          )}
          {section === 'accounts' && data && (
            <Accounts partner={partner} scope={data} wallet={funds} run={run} />
          )}
          {section === 'clients' && funds && !unavailable && <Clients wallet={funds} />}
          {section === 'promos' && funds && !unavailable && (
            <Promos wallet={funds} partner={partner} run={run} />
          )}
          {section === 'catalog' && data && <Catalog scope={data} />}
          {section === 'notifications' && <Notifications />}
          {section === 'operations' && funds && (
            <Operations wallet={funds} partner={partner} run={run} />
          )}
          {scopeNeeded && data && (
            <small>Данные платформы на {new Date(data.observed_at).toLocaleString('ru-RU')}</small>
          )}
          {item?.owner === partner.id && funds && (
            <Purchase
              item={item}
              partner={partner}
              wallet={funds}
              run={run}
              close={() => setItem(undefined)}
            />
          )}
        </main>
      </div>
    </>
  )
}
export function PartnerApp() {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, gcTime: 0, refetchOnWindowFocus: true } },
      }),
  )
  return (
    <QueryClientProvider client={client}>
      <div className={s.app}>
        <Portal />
      </div>
    </QueryClientProvider>
  )
}
