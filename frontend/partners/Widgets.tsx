import type { Partner, Scope, Wallet, Product, Account, Checkout, Run, Installation } from './api'
import {
  Heading,
  Metric,
  Table,
  Search,
  Dates,
  Lock,
  Link,
  date,
  day,
  money,
  safeUrl,
  useLocation,
} from './ui'
import s from './Portal.module.css'

function formatPhone(phone: string) {
  return phone.replace(/^\+?7(\d{3})(\d{3})(\d{2})(\d{2})$/, '+7 ($1) $2-$3-$4')
}
function Name({ product }: { product?: Product }) {
  return product ? (
    <>
      <span className={s.tier} data-tier={product.tier}>
        {product.tier}
      </span>{' '}
      {product.name}
    </>
  ) : (
    '—'
  )
}
function AccountName({ account, id }: { account?: Account; id: string }) {
  return (
    <>
      <b>{account?.domain ?? '—'}</b>
      <small>
        ID {id}
        {account?.name && ' · ' + account.name}
      </small>
    </>
  )
}
function useFilter() {
  const { get } = useLocation()
  return (account: Account | undefined, id: string, value?: string | null, locked = false) => {
    const query = get('q').trim().toLowerCase()
    const from = get('from'),
      to = get('to')
    return (
      [id, account?.domain, account?.name].some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(query),
      ) &&
      (locked || ((!from || day(value) >= from) && (!to || Boolean(value && day(value) <= to))))
    )
  }
}
type Props = { scope: Scope; partner: Partner; wallet?: Wallet }
type Actions = { run: Run; buy: (item: Checkout) => void }
function Controls({
  item,
  product,
  wallet,
  run,
  buy,
}: { item: Installation; product?: Product; wallet?: Wallet } & Actions) {
  const episode_id = item.episode_id
  const request = wallet?.requests.find((r) => r.episode_id === episode_id)
  const order = wallet?.orders.find(
    (o) => o.episode_id === episode_id && (o.status === 'pending' || o.status === 'processing'),
  )
  if (!product || product.tier === 'FREE') return null
  return (
    <div className={s.actions}>
      <button
        disabled={!item.trial_available}
        onClick={() => {
          if (
            window.confirm(
              'Продлить тест «' +
                product.name +
                '» на 7 дней для аккаунта ' +
                item.account_id +
                '? Это можно сделать один раз за оплаченный период.',
            )
          )
            run({ path: 'trial', body: { episode_id } }, 'Тест продлён на 7 дней.')
        }}
      >
        Тест +7 дн.
      </button>
      {order ? (
        <Link to="operations">Ожидает оплаты</Link>
      ) : item.approval_required && request?.status !== 'approved' ? (
        request?.status === 'pending' ? (
          <span className={s.pill}>запрос отправлен {date(request.created_at)}</span>
        ) : request?.status === 'rejected' ? (
          <span className={s.pill} data-tone="error">
            отказано
          </span>
        ) : (
          <button
            disabled={!wallet}
            onClick={() =>
              run({ path: 'request', body: { episode_id } }, 'Запрос на оплату отправлен.')
            }
          >
            Запросить оплату через меня
          </button>
        )
      ) : (
        <button
          className={s.primary}
          disabled={!wallet || !item.price_rub}
          onClick={() => {
            if (item.price_rub)
              buy({
                title: product.name + ' · ID ' + item.account_id,
                episode: episode_id,
                price: item.price_rub,
              })
          }}
        >
          Оплатить
        </button>
      )}
    </div>
  )
}
export function Widgets({ scope, partner, wallet, run, buy }: Props & Actions) {
  const filter = useFilter()
  const accounts = new Map(scope.accounts.map((a) => [a.id, a]))
  const products = new Map(scope.products.map((p) => [p.id, p]))
  const rows = scope.installations.filter((i) =>
    filter(accounts.get(i.account_id), i.account_id, i.paid_until),
  )
  return (
    <>
      <Heading title="Кабинет партнёра">
        {partner.name} · установки по вашим промокодам и номерам:{' '}
        {partner.phones.map(formatPhone).join(', ')}. Номера меняет администратор Ракурса.
      </Heading>
      <div className={s.cards}>
        <section className={s.card}>
          <Metric title="Бонусный баланс" icon="balance">
            {money(wallet?.balance)}
          </Metric>
          <small>
            Бонусы начисляет Ракурс — за акции и активность. Используйте их как скидку при оплате
            виджетов и PRO, вплоть до 100%.
          </small>
          <Link className={s.button} to="operations">
            Операции
          </Link>
        </section>
        <section className={s.card}>
          <Metric title="Ваши условия" icon="timer">
            {null}
          </Metric>
          <div>
            Первая оплата виджета — вы платите <b>50%</b> цены. Продление — <b>60%</b>, ваша выгода
            40%. Платите счётом на юрлицо или картой, бонусы — скидка до 100%. «Первая» — если за
            виджет в этом аккаунте ещё никто не платил. Тест можно продлить на 7 дней{' '}
            <b>один раз за оплаченный период</b> — после каждой оплаты право возвращается. Условия
            партнёрской подписки — в разделе <Link to="accounts">«Аккаунты»</Link>.
          </div>
        </section>
      </div>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Мои виджеты</h2>Установок: {rows.length}
          <div className={s.tools}>
            <Dates label="Оплачен до:" />
            <Search />
          </div>
        </div>
        <Table
          labels={['Аккаунт', 'Виджет', 'Установлен', 'Оплачен до', 'Ваша цена за год', 'Действия']}
          empty={
            !rows.length &&
            (scope.installations.length
              ? 'Ничего не найдено.'
              : 'Пока нет виджетов, установленных с вашими номерами.')
          }
        >
          {rows.map((item) => {
            const product = products.get(item.product_id)
            return (
              <tr key={item.episode_id}>
                <td>
                  <AccountName id={item.account_id} account={accounts.get(item.account_id)} />
                </td>
                <td>
                  <Name product={product} />
                </td>
                <td>{date(item.installed_at)}</td>
                <td>
                  {date(item.paid_until)}
                  {item.status && (
                    <small>
                      <span className={s.pill}>{item.status}</span>
                    </small>
                  )}
                </td>
                <td>
                  {product?.tier === 'FREE' ? (
                    <small>бесплатный</small>
                  ) : (
                    <>
                      <b>{money(item.price_rub)}</b>
                      {item.price_rub != null && (
                        <small>
                          <s>{money(product?.price_rub)}</s> ·{' '}
                          {item.renewal ? 'продление · −40%' : 'первая оплата · −50%'}
                        </small>
                      )}
                    </>
                  )}
                </td>
                <td>
                  <Controls {...{ item, product, wallet, run, buy }} />
                </td>
              </tr>
            )
          })}
        </Table>
      </section>
    </>
  )
}
export function Accounts({ scope, partner, wallet, run }: Props & { run: Run }) {
  const available = scope.accounts.filter((a) => a.subscription_available).length
  const episode = new Map(scope.installations.map((i) => [i.account_id, i.episode_id]))
  function subscribe(a: Account) {
    const episode_id = episode.get(a.id)
    if (
      !episode_id ||
      !window.confirm(
        'Выдать партнёрскую подписку для ' +
          a.domain +
          ' (ID ' +
          a.id +
          ') до ' +
          date(a.amo_until) +
          '? Все TOP-виджеты будут доступны с лимитом пользователей ' +
          a.users +
          '.',
      )
    )
      return
    run({ path: 'subscription', body: { episode_id } }, 'Партнёрская подписка выдана.')
  }
  const filter = useFilter()
  const rows = scope.accounts.filter((a) => filter(a, a.id, a.amo_until, !partner.pro))
  const counts = new Map<string, number>()
  for (const item of scope.installations)
    counts.set(item.account_id, (counts.get(item.account_id) ?? 0) + 1)
  const promoAccounts = new Set(wallet?.clients.map((c) => c.account_id))
  return (
    <>
      <Heading title="Аккаунты">
        {partner.name} · аккаунты, где стоят ваши виджеты. Если все ваши виджеты удалены, аккаунт
        пропадает из списка. Партнёрская подписка продлевает все TOP-виджеты новой платформы до даты
        лицензии amoCRM.
      </Heading>
      <div className={s.cards}>
        <div className={s.card}>
          <Metric title="Партнёрская подписка" icon="timer">
            {partner.pro ? 'Доступно аккаунтов: ' + available : 'Доступна в PRO'}
          </Metric>
          {partner.pro ? (
            <small>
              Лимит пользователей фиксируется при выдаче. При превышении лимита подписка
              приостанавливается через 2 дня.
            </small>
          ) : (
            <span className={s.pill} data-tone="error">
              Нужен PRO-кабинет
            </span>
          )}
        </div>
        <div className={s.card}>
          <Metric title="Условия подписки" icon="balance">
            {null}
          </Metric>
          <div>
            1) За последние 2 месяца вы хотя бы раз оплатили виджет деньгами. 2) Лицензию amoCRM
            клиенту продлили через партнёра не больше 7 дней назад на 7, 10, 13 или 25 месяцев. 3) У
            клиента установлен хотя бы один ваш виджет.
          </div>
        </div>
      </div>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Мои аккаунты</h2>Аккаунтов: {rows.length}
          <div className={s.tools}>
            <Dates label="amoCRM до:" locked={!partner.pro} />
            <Search />
          </div>
        </div>
        <Table
          labels={[
            'Аккаунт',
            'Ваших виджетов',
            'Данные из аккаунта',
            'amoCRM',
            'Администраторы',
            'Виджеты в аккаунте',
            'Партнёрская подписка',
          ]}
          empty={
            !rows.length &&
            (scope.accounts.length ? 'Ничего не найдено.' : 'Нет аккаунтов с вашими виджетами.')
          }
        >
          {rows.map((a) => (
            <tr key={a.id}>
              <td>
                <AccountName id={a.id} account={a} />
                {promoAccounts.has(a.id) && (
                  <small>
                    <span className={s.badge}>по промокоду</span>
                  </small>
                )}
              </td>
              <td className={s.amount}>{counts.get(a.id) ?? 0}</td>
              {partner.pro ? (
                <>
                  <td>
                    {a.tariff ?? '—'}
                    <small>Пользователей: {a.users ?? '—'}</small>
                  </td>
                  <td>{date(a.amo_until)}</td>
                  <td>
                    {a.admins?.length
                      ? a.admins.map((admin) => (
                          <div key={[admin.name, admin.phone, admin.email].join(':')}>
                            {admin.name}
                            <small>{[admin.phone, admin.email].filter(Boolean).join(' · ')}</small>
                          </div>
                        ))
                      : '—'}
                  </td>
                  <td>{a.widgets?.join(', ') || '—'}</td>
                </>
              ) : (
                <>
                  <td>
                    <Lock />
                  </td>
                  <td>
                    <Lock />
                  </td>
                  <td>
                    <Lock />
                  </td>
                  <td>
                    <Lock />
                  </td>
                </>
              )}
              <td>
                {partner.pro &&
                a.subscription_available &&
                episode.has(a.id) &&
                a.amo_until &&
                a.users ? (
                  <button className={s.primary} onClick={() => subscribe(a)}>
                    Выдать подписку
                  </button>
                ) : (
                  <small>
                    {partner.pro
                      ? (a.subscription_reason ?? 'Нет подтверждения условий')
                      : 'Нужен PRO'}
                  </small>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
export function Catalog({ scope }: { scope: Scope }) {
  const { get, set } = useLocation()
  const products = scope.products
  const query = get('q').trim().toLowerCase()
  const rows = products.filter(
    (p) =>
      (!get('tier') || get('tier') === p.tier) &&
      (!get('category') || get('category') === p.category) &&
      [p.name, p.description].some((value) => value?.toLowerCase().includes(query)),
  )
  return (
    <>
      <Heading title="Наши виджеты">
        Все виджеты Ракурса: что делают и сколько стоят. Ставьте клиентам с вашим номером телефона в
        форме активации — виджет закрепится за вами.
      </Heading>
      <div className={s.choices}>
        {['', 'TOP', 'FREE', 'PRO'].map((tier) => (
          <button key={tier} aria-pressed={tier === get('tier')} onClick={() => set('tier', tier)}>
            {tier || 'Все'} {products.filter((p) => !tier || p.tier === tier).length}
          </button>
        ))}
        <label className={s.sub}>
          Категория{' '}
          <select value={get('category')} onChange={(e) => set('category', e.target.value)}>
            <option value="">все</option>
            {[...new Set(products.map((p) => p.category))]
              .sort()
              .map((c) => c && <option key={c}>{c}</option>)}
          </select>
        </label>
        <div className={s.tools}>
          {rows.length} из {products.length}
          <Search placeholder="Название или что делает" />
        </div>
      </div>
      <section className={s.panel}>
        <Table
          labels={['Виджет', 'Категория', 'Цена для клиента', 'Ваша цена', 'Тест', 'Действия']}
          empty={
            !rows.length &&
            (products.length ? 'Ничего не найдено.' : 'В каталоге пока нет виджетов.')
          }
        >
          {rows.map((p) => {
            const install = safeUrl(p.install_url),
              instructions = safeUrl(p.instruction_url)
            return (
              <tr key={p.id}>
                <td>
                  <b>
                    <Name product={p} />
                  </b>
                  <small>{p.description}</small>
                </td>
                <td>{p.category ?? '—'}</td>
                <td className={s.amount}>
                  <b>{money(p.tier === 'FREE' ? 0 : p.price_rub)}</b>
                  <small>
                    {p.tier === 'FREE'
                      ? 'без оплаты виджета'
                      : p.price_rub != null
                        ? 'за 12 мес.'
                        : ''}
                  </small>
                </td>
                <td className={s.amount}>
                  {p.price_rub && p.tier !== 'FREE' && p.price_rub % 10 === 0 ? (
                    <>
                      {money(p.price_rub / 2)}
                      <small>продление {money(p.price_rub * 0.6)}</small>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td>{p.trial_days ? p.trial_days + ' дн.' : '—'}</td>
                <td>
                  <div className={s.actions}>
                    {install ? (
                      <a
                        className={s.button + ' ' + s.primary}
                        href={install}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Установить
                      </a>
                    ) : (
                      <button className={s.primary} disabled>
                        Установка недоступна
                      </button>
                    )}
                    {instructions && (
                      <a
                        className={s.button}
                        href={instructions}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Инструкция ↗
                      </a>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </Table>
      </section>
    </>
  )
}
