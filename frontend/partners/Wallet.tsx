import { useEffect, useRef, useState } from 'react'
import type { Partner, Wallet, Run, Checkout } from './api'
import { Heading, Metric, Table, Search, Lock, date, money, safeUrl, useLocation } from './ui'
import s from './Portal.module.css'

type Props = { wallet: Wallet; partner: Partner; run: Run }
export function Clients({ wallet }: Pick<Props, 'wallet'>) {
  const { get } = useLocation()
  const q = get('q').toLowerCase().trim()
  const digits = q.replace(/\D/g, '')
  const rows = wallet.clients.filter(
    (c) =>
      [c.account_id, c.name, c.domain, c.phone].some((value) => value?.toLowerCase().includes(q)) ||
      (digits && c.phone?.replace(/\D/g, '').includes(digits)),
  )
  return (
    <>
      <Heading title="Мои клиенты">
        Кто поставил наш виджет по вашему промокоду в новый аккаунт. Эти клиенты закреплены за вами
        — мы с ними не работаем. Они остаются вашими и после окончания PRO.
      </Heading>
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Клиенты по промокодам</h2>
          {rows.length}
          <div className={s.tools}>
            <Search placeholder="Телефон, ID аккаунта или имя" />
          </div>
        </div>
        <Table
          labels={['Дата', 'Имя', 'Телефон', 'ID аккаунта', 'Виджет', 'Промокод']}
          empty={
            !rows.length &&
            (wallet.clients.length ? 'Ничего не найдено.' : 'Клиентов по промокодам пока нет.')
          }
        >
          {rows.map((c) => (
            <tr key={c.account_id}>
              <td>{date(c.created_at)}</td>
              <td>
                <b>{c.name}</b>
              </td>
              <td>{c.phone}</td>
              <td>
                {c.account_id}
                <small>{c.domain}</small>
              </td>
              <td>{c.widget}</td>
              <td>
                <span className={s.badge}>{c.code}</span>
              </td>
            </tr>
          ))}
        </Table>
      </section>
    </>
  )
}
export function Promos({ wallet, partner, run }: Props) {
  const disabled = !partner.pro || wallet.promos.length >= 10
  return (
    <>
      <Heading title="Промокоды">
        Клиент вводит промокод в форме виджета и получает +1 месяц к этому виджету. Если аккаунт
        новый для нас — он закрепляется за вами и попадает в «Мои клиенты». Промокоды работают, пока
        подключён PRO.
      </Heading>
      {!partner.pro && (
        <div className={s.warning}>
          <b>Промокоды сейчас не работают — PRO не подключён.</b>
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
            <tr key={p.code}>
              <td>{p.code}</td>
              <td>
                <span className={s.pill} data-tone={partner.pro && p.enabled ? 'ok' : 'error'}>
                  {!partner.pro ? 'не работает без PRO' : p.enabled ? 'работает' : 'выключен'}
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
          className={s.row}
          key={wallet.promos.length}
          onSubmit={(e) => {
            e.preventDefault()
            run(
              {
                path: 'promo',
                body: { code: String(new FormData(e.currentTarget).get('code')).toUpperCase() },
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
                disabled={disabled}
                required
                minLength={3}
                maxLength={20}
                pattern="[A-Za-z0-9\x2D]{3,20}"
                placeholder="Например, AMO10 или OLEG-CRM"
              />
              <button disabled={disabled} className={s.primary}>
                Создать
              </button>
            </div>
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
  'Новый клиент по промокоду',
  'Установка виджета с вашим номером',
  'У клиента заканчивается срок виджета — за 14, 3 и 1 день',
  'Виджет у клиента истёк или удалён',
  'Найден новый виджет у клиента — в любом аккаунте, где стоит ваш виджет',
  'Скоро продление amoCRM у клиента — за 1 месяц и за 2 недели',
  'Изменилось число пользователей amoCRM у клиента — докупили или убрали',
  'Доступна партнёрская подписка — клиенту продлили amoCRM',
  'Начисления и списания бонусов, счета и оплаты',
  'Заканчивается PRO-кабинет — за 14, 7 и 3 дня и в день отключения; тестовый PRO — за 3 дня и в день отключения. Дублируем на почту',
  'Не беспокоить ночью: с 21:00 до 9:00 копим и присылаем утром одним сообщением',
]
export function Notifications() {
  return (
    <>
      <Heading title="Уведомления">
        Важные события по вашим клиентам будут приходить в мессенджер. Подключение и настройка
        уведомлений пока недоступны.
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
        {notices.map((text, i) => (
          <div key={text} className={s.setting}>
            {text}
            <span aria-hidden="true" className={s.info}>
              i
            </span>
            {(i === 0 || i === 4) && <Lock />}
            <span className={s.push}>
              {i === 9 ? (
                <small>всегда</small>
              ) : (
                <button
                  className={s.toggle}
                  role="switch"
                  disabled
                  aria-checked="true"
                  aria-label={text}
                >
                  вкл
                </button>
              )}
            </span>
          </div>
        ))}
      </section>
    </>
  )
}
export function Operations({ wallet, partner, run }: Props) {
  const waiting = wallet.orders.filter((o) => o.status === 'pending' || o.status === 'processing')
  const rejected = wallet.orders.filter((o) => o.status === 'rejected')
  const paid = wallet.orders.filter((o) => o.status === 'paid' && o.amount > 0).slice(0, 20)
  return (
    <>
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
                Скидка {money(o.bonus)}
                {o.expires_at && <> · до {new Date(o.expires_at).toLocaleString('ru-RU')}</>}
              </small>
              <div className={s.push} />
              {o.status === 'processing' ? (
                <span className={s.pill}>В обработке у менеджера</span>
              ) : (
                <>
                  {safeUrl(o.url) ? (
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
      <section className={s.panel}>
        <div className={s.title}>
          <h2>Оплаты деньгами</h2>последние 20 · счета и карты за виджеты и PRO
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
          <button>Сохранить</button>ИНН {partner.inn}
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
                {safeUrl(o.document_url) ? (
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
              <td>{o.detail}</td>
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
  const [bonus, setBonus] = useState(0)
  const max = Math.min(item.price, wallet.balance)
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
              body: { price_rub: item.price, episode_id: item.episode, method, bonus },
            },
            'Заказ принят. Статус — в разделе «Бонусы и операции».',
          )
          close()
        }}
      >
        <h2 id="purchase-title">{item.title}</h2>
        {!item.episode && (
          <>
            <p>
              PRO открывает промокоды, данные лицензии, сведения об администраторах и виджетах в
              аккаунтах.
            </p>
            {partner.trial_available && !partner.pro && (
              <button
                type="button"
                onClick={() => {
                  run({ path: 'pro-trial', body: {} }, 'Пробный PRO подключён.')
                  close()
                }}
              >
                Попробовать 14 дней
              </button>
            )}
          </>
        )}
        <div>
          Цена за год <b>{money(item.price)}</b>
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
              Менеджер подготовит счёт или ссылку на оплату. Бонусы резервируются при выдаче. Статус
              заказа появится в разделе «Бонусы и операции».
            </small>
          </>
        )}
        <div className={s.actions}>
          <button type="button" onClick={close}>
            Закрыть
          </button>
          <button className={s.primary}>
            {bonus === item.price
              ? 'Оплатить бонусами'
              : 'Запросить оплату · ' + money(item.price - bonus)}
          </button>
        </div>
      </form>
    </dialog>
  )
}
