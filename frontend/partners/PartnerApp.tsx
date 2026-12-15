import { useCallback, useEffect, useState, useRef } from 'react'
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { moscowDay } from '../src/lib/licenseDay'
import type { Practice } from './practice'
import { useSessionActivity } from '../src/app/useSessionActivity'
import { LoginForm, LoginScreen } from '../src/components/LoginScreen'
import { MenuToggle } from '../src/components/MenuToggle'
import { BrandLogo } from '../src/components/BrandLogo'
import {
  read,
  recordPartnerActivity,
  submit,
  pendingOrder,
  SessionExpired,
  type Partner,
  type Action,
  type Checkout,
  type Run,
} from './api'
import { Link, date, money, sections, SectionIcon, useLocation, type Section } from './ui'
import { Widgets, Accounts, Catalog } from './Widgets'
import { ProOffer } from './ProOffer'
import { Clients, Promos, Notifications, Operations, Purchase } from './Wallet'
import s from './Portal.module.css'

function isSessionExpired(error: unknown) {
  return error instanceof SessionExpired
}

function Header({ partner, logout }: { partner: Partner; logout: () => void }) {
  return (
    <header className={s.header}>
      <b>
        <BrandLogo />
        Ракурс
      </b>
      <strong>Сервер виджетов</strong>
      <div className={s.me}>
        Вы вошли как <b>{partner.name} · партнёр</b>
        <button onClick={logout}>Выйти</button>
      </div>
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
  const identity = me.isError ? undefined : me.data
  const demo = identity?.cabinet_type === 'test'
  const practiceKey = ['practice', identity?.id]
  const practice = useQuery({
    queryKey: practiceKey,
    enabled: demo,
    staleTime: Infinity,
    queryFn: async () => {
      if (!identity || identity.cabinet_type !== 'test') throw new Error('Нет тестовой сессии.')
      return (await import('./practice')).examples(identity)
    },
  })
  const partner = demo ? practice.data?.partner : identity
  const scope = useQuery({
    queryKey: ['scope', partner?.id, partner?.pro],
    queryFn: ({ signal }) => read('scope', signal),
    enabled: !!partner && !demo,
  })
  useEffect(() => {
    if (demo || !partner?.pro || section !== 'accounts') return
    // Ask Platform for the new day's status even if the panel stays open overnight.
    let today = moscowDay.format(new Date())
    const timer = window.setInterval(() => {
      const day = moscowDay.format(new Date())
      if (today === day) return
      today = day
      void client.invalidateQueries({ queryKey: ['scope', partner.id] })
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [client, demo, partner?.id, partner?.pro, section])
  const wallet = useQuery({
    queryKey: ['wallet', partner?.id],
    queryFn: ({ signal }) => read('wallet', signal),
    enabled: !!partner && !demo,
  })
  const action = useMutation({
    mutationFn: async (command: Action) => {
      if (command.path === 'login' || command.path === 'logout') return submit(command)
      if (!partner) throw new SessionExpired('Войдите снова.')
      if (!demo) return submit(command, partner.id)
      const { simulate } = await import('./practice')
      client.setQueryData<Practice>(practiceKey, (old) =>
        old ? simulate(old, command) : undefined,
      )
    },
    onError: async (_, command) => {
      if (!demo && command.path === 'order') await client.invalidateQueries()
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
      if (!demo) await client.invalidateQueries()
    },
  })
  const run: Run = (command: Action, success = '') => {
    if (action.isPending) return
    setMessage('')
    action.mutate(command, {
      onSuccess: () => {
        setMessage(
          demo && command.path !== 'logout'
            ? command.path === 'order'
              ? 'Тестовая оплата выполнена. Деньги не списаны.'
              : 'В примере · ' + success
            : success,
        )
        document.documentElement.scrollTop = 0
      },
      onError: () => {
        document.documentElement.scrollTop = 0
      },
    })
  }
  const expired = [me.error, wallet.error, scope.error, action.error].some(isSessionExpired)
  const expire = useCallback(() => {
    setItem(undefined)
    setMessage('')
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    void client.resetQueries({ queryKey: ['me'] })
  }, [client])
  useSessionActivity(
    identity?.tracks_activity === true &&
      !expired &&
      !(action.isPending && action.variables.path === 'logout'),
    recordPartnerActivity,
    isSessionExpired,
    expire,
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
      <LoginScreen
        product="Рабочее пространство"
        heading="Кабинет партнёра"
        caption="Для партнёров Ракурс"
        footer="Вход для партнёров"
      >
        {expired ? (
          <LoginForm
            identifier="phone"
            allowRememberDevice
            error={action.error?.message ?? null}
            pending={action.isPending}
            onLogin={(phone, password, rememberDevice) =>
              run({
                path: 'login',
                body: { phone: phone.trim(), password, remember_device: rememberDevice },
              })
            }
            help={
              <>
                Для восстановления доступа обратитесь в партнёрский отдел по телефону{' '}
                <a href="tel:+79214377886">+7 (921) 437-78-86</a>.
              </>
            }
          />
        ) : demo && practice.isError ? (
          <div role="alert">
            Не удалось загрузить примеры.{' '}
            <button onClick={() => void practice.refetch()}>Повторить</button>
          </div>
        ) : me.isError ? (
          <div role="alert">
            {me.error.message} <button onClick={() => void me.refetch()}>Повторить</button>
          </div>
        ) : (
          <div role="status">Загружаем кабинет…</div>
        )}
      </LoginScreen>
    )
  const unresolved = demo ? undefined : pendingOrder(partner.id)
  const data = demo ? practice.data?.scope : scope.isError ? undefined : scope.data
  const funds = demo ? practice.data?.wallet : wallet.isError ? undefined : wallet.data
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
  return (
    <div className={s.app}>
      <Header partner={partner} logout={() => run({ path: 'logout', body: {} })} />
      <div key={partner.id} className={s.layout} data-compact={compact} inert={action.isPending}>
        <aside className={s.side}>
          <MenuToggle
            controls="partner-sections"
            expanded={!compact}
            onToggle={() => setCompact(!compact)}
          />
          <nav id="partner-sections" aria-label="Кабинет партнёра">
            {(Object.keys(sections) as Section[]).map((key) => {
              const [title, hint] = sections[key]
              return (
                <Link key={key} to={key} title={title}>
                  <SectionIcon section={key} />
                  <span className={s.menuTitle}>{title}</span>
                  {counters[key] != null && <em>{counters[key]}</em>}
                  <small>{hint}</small>
                </Link>
              )
            })}
          </nav>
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
        </aside>
        <main className={s.main}>
          {demo && (
            <section className={s.practice}>
              <div>
                <b>Тестовый кабинет</b>
                <span>
                  Клиенты и оплаты вымышлены. Изменения действуют до перезагрузки страницы.
                </span>
              </div>
              <button onClick={() => window.location.reload()}>Сбросить примеры</button>
            </section>
          )}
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
              <span className={s.badge}>
                {demo
                  ? 'ТЕСТОВЫЙ'
                  : partner.cabinet_type === 'trial_pro'
                    ? 'ТЕСТОВЫЙ PRO'
                    : partner.pro
                      ? 'PRO-КАБИНЕТ'
                      : 'ПРОСТОЙ КАБИНЕТ'}
              </span>
              {partner.pro
                ? 'PRO действует до ' + date(partner.pro_until)
                : partner.pro_until
                  ? 'PRO закончился ' + date(partner.pro_until) + ' — промокоды сейчас не работают'
                  : 'PRO не подключён — промокоды сейчас не работают'}
              <div className={s.push} />
              {proOrder ? (
                <Link to="operations">Заказ PRO в обработке</Link>
              ) : (
                <ProOffer partner={partner} wallet={funds} run={run} buy={buy} />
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
          {!demo && ((scopeNeeded && scope.isPending) || (walletNeeded && wallet.isPending)) && (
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
          {section === 'notifications' && (
            <Notifications partner={partner} run={run} pending={action.isPending} />
          )}
          {section === 'operations' && funds && (
            <Operations wallet={funds} partner={partner} run={run} />
          )}
          {!demo && scopeNeeded && data && (
            <small>Данные платформы на {new Date(data.observed_at).toLocaleString('ru-RU')}</small>
          )}
          {item?.owner === partner.id && funds && (item.episode || !proOrder) && (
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
    </div>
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
      <Portal />
    </QueryClientProvider>
  )
}
