import { DetailDrawer } from '../src/components/DetailDrawer'
import { useEffect, useRef, useState } from 'react'
import type { Partner, Wallet, Run, Checkout } from './api'
import {
  Heading,
  Metric,
  Table,
  Search,
  Lock,
  LockIcon,
  PlaceLock,
  relative,
  date,
  money,
  safeUrl,
  useLocation,
} from './ui'
import s from './Portal.module.css'

type Props = { wallet: Wallet; partner: Partner; run: Run }
export function Clients({ wallet }: Pick<Props, 'wallet'>) {
  const { get } = useLocation()
  const q = get('q').toLowerCase().trim()
  const digits = q.replace(/\D/g, '')
  const rows = wallet.clients.filter(
    (c) =>
      (c.over_limit
        ? [c.account_id, c.domain, c.widget]
        : [c.account_id, c.name, c.domain, c.phone, c.code]
      ).some((value) => value?.toLowerCase().includes(q)) ||
      (!c.over_limit && digits && c.phone?.replace(/\D/g, '').includes(digits)),
  )
  return (
    <>
      <Heading title="Мои клиенты">
        Здесь собраны новые клиенты по промокодам и аккаунты, где при активации указан ваш номер.
        Клиенты по промокодам остаются за вами после окончания PRO.
      </Heading>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Клиенты партнёра</h2>
          {rows.length}
          <div className={s.tools}>
            <Search placeholder="Телефон, ID аккаунта или имя" />
          </div>
        </div>
        <Table
          labels={['Дата', 'Имя', 'Телефон', 'ID аккаунта', 'Виджет', 'Источник']}
          empty={
            !rows.length && (wallet.clients.length ? 'Ничего не найдено.' : 'Клиентов пока нет.')
          }
        >
          {rows.map((c) => (
            <tr
              key={c.account_id}
              className={c.over_limit ? s.lockedRow : undefined}
              aria-disabled={c.over_limit || undefined}
            >
              <td>
                {date(c.created_at)}
                <small>{relative(c.created_at)}</small>
              </td>
              {c.over_limit ? (
                <td colSpan={2}>
                  <PlaceLock />
                </td>
              ) : (
                <>
                  <td>
                    <b>{c.name}</b>
                  </td>
                  <td>{c.phone}</td>
                </>
              )}
              <td>
                {c.account_id}
                <small>{c.domain}</small>
              </td>
              <td>
                {c.tier && (
                  <span className={s.tier} data-tier={c.tier}>
                    {c.tier}
                  </span>
                )}{' '}
                {c.widget}
              </td>
              <td>
                {c.over_limit ? (
                  '—'
                ) : (
                  <>
                    <span className={s.badge}>
                      {c.source === 'both'
                        ? 'Промокод и телефон'
                        : c.source === 'phone'
                          ? 'По телефону'
                          : c.code || c.source === 'promo'
                            ? 'Промокод'
                            : 'Неизвестно'}
                    </span>
                    {c.code && <small>{c.code}</small>}
                  </>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
export function Promos({ wallet, partner, run }: Props) {
  const [code, setCode] = useState('')
  const duplicate = wallet.promos.some((p) => p.code.toUpperCase() === code.trim().toUpperCase())
  const disabled = !partner.pro || wallet.promos.length >= 10
  return (
    <>
      <Heading title="Промокоды">
        Клиент вводит код в виджете TOP или PRO и получает дополнительный месяц. Если аккаунт новый
        для нас — он закрепляется за вами и попадает в «Мои клиенты». Промокоды работают, пока
        подключён PRO.
      </Heading>
      {!partner.pro && (
        <div className={s.warning}>
          <b>
            <LockIcon /> Промокоды сейчас не работают — PRO не подключён.
          </b>
          <br />
          Клиенты, которые введут ваш код, получат ошибку «промокод не найден». Подключите PRO, и
          коды заработают снова.
        </div>
      )}
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Мои промокоды</h2>
          {wallet.promos.length} из 10
        </div>
        <Table
          labels={['Промокод', 'Состояние', 'Создан', 'Аккаунтов', 'Новых клиентов', 'Действия']}
          empty={!wallet.promos.length && 'Вы ещё не создали промокоды.'}
        >
          {wallet.promos.map((p) => (
            <tr key={p.code} data-muted={!p.enabled}>
              <td>{p.code}</td>
              <td>
                <span
                  className={s.pill}
                  data-tone={!p.enabled ? 'off' : partner.pro ? 'ok' : 'error'}
                >
                  {!p.enabled ? 'выключен' : partner.pro ? 'работает' : 'не работает без PRO'}
                </span>
              </td>
              <td>{date(p.created_at)}</td>
              <td>{p.accounts}</td>
              <td>{p.clients}</td>
              <td>
                <button
                  className={s.toggle}
                  role="switch"
                  aria-checked={p.enabled}
                  aria-label={'Промокод ' + p.code}
                  disabled={!partner.pro}
                  onClick={() =>
                    run(
                      { path: 'promo', body: { code: p.code, enabled: !p.enabled } },
                      'Состояние промокода изменено.',
                    )
                  }
                >
                  {p.enabled ? 'включён' : 'выключен'}
                </button>
              </td>
            </tr>
          ))}
        </Table>
        <form
          className={s.promoForm}
          key={wallet.promos.length}
          onSubmit={(e) => {
            e.preventDefault()
            if (disabled || duplicate) return
            setCode('')
            run(
              {
                path: 'promo',
                body: { code: code.trim().toUpperCase() },
              },
              'Промокод создан.',
            )
          }}
        >
          <div>
            <label htmlFor="promo">Новый промокод</label>
            <div className={s.choices}>
              <input
                id="promo"
                name="code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={disabled}
                required
                minLength={3}
                maxLength={20}
                pattern="[A-Za-z0-9\x2D]{3,20}"
                placeholder="Например, AMO10 или OLEG-CRM"
              />
              <button disabled={disabled || duplicate} className={s.primary}>
                Создать
              </button>
            </div>
            {duplicate && <small role="alert">Такой промокод уже есть в вашем списке.</small>}
            {wallet.promos.length >= 10 && <small>Достигнут лимит в 10 промокодов.</small>}
          </div>
        </form>
        <div className={s.row}>
          3–20 символов: латинские буквы, цифры и дефис. Код должен быть уникальным среди всех
          партнёров. Созданный код нельзя переименовать — только выключить. Создавать коды можно в
          PRO.
        </div>
      </section>
    </>
  )
}
const notices = [
  { topic: 'referral', pro: true, text: 'Новый клиент по промокоду' },
  { topic: 'phone', pro: false, text: 'Установка виджета с вашим номером' },
  {
    topic: 'expiring',
    pro: false,
    text: 'У клиента заканчивается срок виджета — за 14, 3 и 1 день',
  },
  { topic: 'removed', pro: false, text: 'Виджет у клиента истёк или удалён' },
  {
    topic: 'discovery',
    pro: true,
    text: 'Найден новый виджет у клиента — в любом аккаунте, где стоит ваш виджет',
  },
  {
    topic: 'renewal',
    pro: false,
    text: 'Скоро продление amoCRM у клиента — за 1 месяц и за 2 недели',
  },
  {
    topic: 'seats',
    pro: true,
    text: 'Изменилось число пользователей amoCRM у клиента — докупили или убрали',
  },
  {
    topic: 'subscription',
    pro: false,
    text: 'Доступна партнёрская подписка — клиенту продлили amoCRM',
  },
  { topic: 'billing', pro: true, text: 'Начисления и списания бонусов, счета и оплаты' },
  {
    topic: 'pro_expiry',
    pro: true,
    text: 'Заканчивается PRO-кабинет — за 14, 7 и 3 дня и в день отключения; тестовый PRO — за 3 дня и в день отключения. Дублируем на почту',
  },
  {
    topic: 'quiet',
    pro: false,
    text: 'Не беспокоить ночью: с 21:00 до 9:00 копим и присылаем утром одним сообщением',
  },
]
export function Notifications({
  partner,
  run,
  pending,
}: Pick<Props, 'partner' | 'run'> & { pending: boolean }) {
  return (
    <>
      <Heading title="Уведомления">
        Выберите события для уведомлений. Настройки сохраняются в кабинете. Отправка в мессенджеры и
        на почту пока недоступна.
      </Heading>
      <div className={s.cards}>
        {['Telegram', 'Max'].map((channel) => (
          <section className={s.card} key={channel}>
            <Metric title={channel + ' · с именами и телефонами клиентов'} icon="user">
              Не подключён
            </Metric>
            <button disabled className={s.primary}>
              Подключить {channel}
            </button>
          </section>
        ))}
      </div>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>О чём сообщать</h2>в каждом сообщении — кнопка «Открыть в кабинете»
        </div>
        {notices.map(({ topic, text, pro }) => {
          const locked = pro && !partner.pro
          const checked = !locked && (partner.notifications?.[topic] ?? true)
          return (
            <div key={topic} className={s.setting}>
              <span>
                {text} {pro && <Lock />}
              </span>
              <span className={s.push}>
                <button
                  className={s.toggle}
                  role="switch"
                  disabled={locked || pending}
                  aria-checked={checked}
                  aria-label={text}
                  onClick={() =>
                    run(
                      { path: 'notifications', body: { topic, enabled: !checked } },
                      'Настройки уведомлений сохранены.',
                    )
                  }
                >
                  {checked ? 'вкл' : 'выкл'}
                </button>
              </span>
            </div>
          )
        })}
      </section>
    </>
  )
}
export function Operations({
  wallet,
  partner,
  run,
  expire,
}: Props & { expire?: (id: string) => void }) {
  const demo = partner.cabinet_type === 'test'
  const [sample, setSample] = useState<Wallet['orders'][number]>()
  const closed = wallet.orders.filter((o) => o.status === 'expired' || o.status === 'cancelled')
  const waiting = wallet.orders.filter((o) => o.status === 'pending' || o.status === 'processing')
  const rejected = wallet.orders.filter((o) => o.status === 'rejected')
  const paid = wallet.orders.filter((o) => o.status === 'paid' && o.amount > 0).slice(0, 20)
  return (
    <>
      {demo && sample && (
        <DetailDrawer
          open
          title={
            sample.status === 'paid'
              ? 'Пример УПД'
              : sample.method === 'card'
                ? 'Учебная ссылка'
                : 'Учебный счёт'
          }
          subtitle={sample.title}
          onClose={() => setSample(undefined)}
          footer={<button onClick={() => setSample(undefined)}>Закрыть</button>}
        >
          <div className={s.accountDetail}>
            <b>
              {partner.legal_name} · ИНН {partner.inn}
            </b>
            <div>
              {date(sample.paid_at ?? sample.issued_at)} · {money(sample.amount)} · Скидка{' '}
              {money(sample.bonus)}
            </div>
            <p>Учебный пример. Документ не имеет юридической силы. Платёж не проводится.</p>
          </div>
        </DetailDrawer>
      )}
      <Heading title="Бонусы и операции">
        {partner.name} · доступно бонусов: <b>{money(wallet.balance)}</b> · бонусы начисляет Ракурс,
        это скидка при оплате — деньгами баланс не пополняется
      </Heading>
      {rejected.length > 0 && (
        <section className={s.panel}>
          <div className={s.title}>
            <h2>Отклонённые заказы</h2>
          </div>
          {rejected.map((o) => (
            <div className={s.setting} key={o.id}>
              <b>{o.title}</b> · {date(o.rejected_at)}
              <small>
                Доступ не продлён. Резерв бонусов снят.{' '}
                {o.amount > 0 && 'Для сверки поступления обратитесь к менеджеру.'}
              </small>
            </div>
          ))}
        </section>
      )}
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Ждут оплаты</h2>
          <span className={s.badge}>{waiting.length}</span>счёт действует 5 рабочих дней, ссылка на
          карту — 24 часа с момента выдачи. При отмене резерв бонусов снимается.
        </div>
        {!waiting.length ? (
          <div className={s.empty}>Неоплаченных счетов и ссылок нет.</div>
        ) : (
          waiting.map((o) => (
            <div className={s.setting} key={o.id}>
              <b>{o.title}</b> · {money(o.amount)}{' '}
              <small>
                {o.issued_at && o.bonus > 0 ? 'В резерве' : 'Скидка'} {money(o.bonus)}
                {o.expires_at && <> · до {new Date(o.expires_at).toLocaleString('ru-RU')}</>}
              </small>
              <div className={s.push} />
              {o.status === 'processing' ? (
                <span className={s.pill}>В обработке у менеджера</span>
              ) : (
                <>
                  {demo ? (
                    <>
                      <button onClick={() => setSample(o)}>
                        {o.method === 'card' ? 'Открыть ссылку' : 'Открыть счёт'}
                      </button>
                      <button onClick={() => expire?.(o.id)}>Имитировать истечение</button>
                    </>
                  ) : safeUrl(o.url) ? (
                    <a href={safeUrl(o.url)} target="_blank" rel="noopener noreferrer">
                      {o.method === 'card' ? 'Оплатить картой' : 'Открыть счёт'} ↗
                    </a>
                  ) : (
                    <small>
                      {o.method === 'card' ? 'Запрошена ссылка на оплату' : 'Запрошен счёт'}
                    </small>
                  )}
                  <button
                    onClick={() => {
                      if (
                        window.confirm(
                          'Отменить заказ «' +
                            o.title +
                            '»?' +
                            (o.issued_at && o.bonus > 0 ? ' Резерв бонусов будет снят.' : ''),
                        )
                      )
                        run({ path: 'cancel', body: { id: o.id } }, 'Заказ отменён.')
                    }}
                  >
                    Отменить
                  </button>
                </>
              )}
            </div>
          ))
        )}
      </section>
      {!!closed.length && (
        <details className={s.panel}>
          <summary className={s.title}>Истекли и отменены · {closed.length}</summary>
          {closed.map((o) => (
            <div key={o.id} className={s.setting}>
              {o.title} · {o.status === 'expired' ? 'Срок истёк' : 'Отменён'}
              {o.bonus > 0 && o.issued_at ? ' · Резерв снят' : ''}
            </div>
          ))}
        </details>
      )}
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Оплаты деньгами</h2>последние 20 · счета и карты за виджеты, PRO и места
        </div>
        <form
          className={s.row}
          onSubmit={(e) => {
            e.preventDefault()
            run(
              {
                path: 'accounting',
                body: { email: String(new FormData(e.currentTarget).get('email')).trim() },
              },
              'Почта для документов сохранена.',
            )
          }}
        >
          <label htmlFor="email">Почта для документов:</label>
          <input
            id="email"
            name="email"
            type="email"
            defaultValue={partner.accounting_email ?? ''}
            placeholder="почта бухгалтера для документов"
          />
          <button>Сохранить</button>
          <span>
            {partner.legal_name && <b>УПД на {partner.legal_name} · </b>}ИНН {partner.inn}
          </span>
        </form>
        <Table
          labels={['Дата', 'Что оплачено', 'Документы', 'Деньгами']}
          empty={!paid.length && 'Оплат деньгами пока нет.'}
        >
          {paid.map((o) => (
            <tr key={o.id}>
              <td>{date(o.paid_at)}</td>
              <td>{o.title}</td>
              <td>
                {demo && o.id === 'previous' ? (
                  <button className={s.link} onClick={() => setSample(o)}>
                    Пример УПД
                  </button>
                ) : !demo && safeUrl(o.document_url) ? (
                  <a href={safeUrl(o.document_url)} target="_blank" rel="noopener noreferrer">
                    УПД ↓
                  </a>
                ) : (
                  '—'
                )}
              </td>
              <td>
                {money(o.amount)}
                <small>{o.method === 'card' ? 'картой' : 'по счёту'}</small>
              </td>
            </tr>
          ))}
        </Table>
      </section>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Бонусный баланс</h2>начисления Ракурса и скидки бонусами
        </div>
        <Table
          labels={['Дата', 'Операция', 'Подробности', 'Кто', 'Сумма']}
          empty={!wallet.operations.length && 'Операций с бонусами пока нет.'}
        >
          {wallet.operations.map((o, i) => (
            <tr key={o.created_at + i}>
              <td>{date(o.created_at)}</td>
              <td>
                <b>{o.title}</b>
              </td>
              <td>{o.detail || '—'}</td>
              <td>{o.actor}</td>
              <td className={o.amount > 0 ? s.positive : s.negative}>
                {o.amount > 0 ? '+' : ''}
                {money(o.amount)}
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
export function Purchase({
  item,
  wallet,
  partner,
  close,
  run,
}: { item: Checkout; close: () => void } & Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const max = Math.min(item.price, Math.max(0, wallet.balance))
  const [bonus, setBonus] = useState(item.episode || item.places ? 0 : max)
  useEffect(() => {
    const el = dialog.current
    el?.showModal()
    return () => el?.close()
  }, [])
  return (
    <dialog className={s.dialog} ref={dialog} onCancel={close} aria-labelledby="purchase-title">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const method = new FormData(e.currentTarget).get('method') === 'card' ? 'card' : 'invoice'
          run(
            {
              path: 'order',
              body: {
                places: item.places,
                places_until: item.places_until,
                price_rub: item.price,
                episode_id: item.episode,
                method,
                bonus,
              },
            },
            'Заказ принят. Статус — в разделе «Бонусы и операции».',
          )
          close()
        }}
      >
        <h2 id="purchase-title">{item.title}</h2>
        <div>
          {item.places_until
            ? 'До ' +
              new Date(item.places_until).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' }) +
              ' МСК · '
            : 'Цена за год '}
          <b>{money(item.price)}</b>
        </div>
        <label>
          Скидка бонусами · доступно {money(max)}
          <input
            type="number"
            min={0}
            max={max}
            step={1}
            required
            value={bonus}
            onChange={(e) => setBonus(Number(e.target.value))}
          />
        </label>
        {bonus < item.price && (
          <>
            <label>
              Способ оплаты
              <select name="method">
                <option value="invoice">Счёт · ИНН {partner.inn}</option>
                <option value="card">Карта</option>
              </select>
            </label>
            <small>
              {partner.cabinet_type === 'test'
                ? 'Учебный заказ. Счёт и ссылка на оплату не создаются, деньги не списываются.'
                : 'Менеджер подготовит счёт или ссылку на оплату. Бонусы резервируются при выдаче. Статус заказа появится в разделе «Бонусы и операции».'}
            </small>
          </>
        )}
        <div className={s.actions}>
          <button type="button" onClick={close}>
            Закрыть
          </button>
          <button className={s.primary}>
            {partner.cabinet_type === 'test'
              ? 'Имитировать оплату'
              : bonus === item.price
                ? 'Оплатить бонусами'
                : 'Запросить оплату · ' + money(item.price - bonus)}
          </button>
        </div>
      </form>
    </dialog>
  )
}
