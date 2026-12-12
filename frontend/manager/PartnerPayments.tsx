import { formatTime } from '../src/lib/format'
import { orderLabels, reviewLabels, type Wallet, type Command } from './partnersApi'
import common from './StaffPage.module.css'
import styles from './PartnersPage.module.css'

type Submit = (command: Command, done?: () => void) => void

function money(amount: number) {
  return amount.toLocaleString('ru-RU') + ' ₽'
}

export function PartnerPayments({
  wallet,
  name,
  submit,
}: {
  wallet: Wallet
  name: string
  submit: Submit
}) {
  return (
    <>
      <section className={common.surface}>
        <h2>Доступно бонусов · {wallet.balance.toLocaleString('ru-RU')}</h2>
        <form
          className={common.staffActions}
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
          <label>
            Бонусы <input type="number" min={1} max={1000000} required name="amount" />
          </label>
          <label>
            Причина <input required maxLength={300} name="detail" pattern=".*\S.*" />
          </label>
          <button>Начислить бонусы</button>
        </form>
      </section>
      <section className={common.surface}>
        <h2>Запросы на оплату через партнёра</h2>
        {!wallet.requests.length && <p>Запросов пока нет.</p>}
        {wallet.requests.map((r) => (
          <article key={r.episode_id} className={styles.row}>
            <h3>{r.title}</h3>
            <span>
              {formatTime(r.created_at)} · {reviewLabels[r.status]}
            </span>
            <span className={common.employeeContact}>Установка {r.episode_id}</span>
            {r.status === 'pending' && (
              <div className={common.staffActions}>
                {[true, false].map((approved) => {
                  const label = approved ? 'Разрешить' : 'Отклонить'
                  return (
                    <button
                      key={label}
                      onClick={() => {
                        if (
                          window.confirm(
                            label + ' запрос «' + r.title + '» от партнёра «' + name + '»?',
                          )
                        )
                          submit({ action: 'review', data: { episode_id: r.episode_id, approved } })
                      }}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            )}
          </article>
        ))}
      </section>
      <section className={common.surface}>
        <h2>Заказы</h2>
        {!wallet.orders.length && <p>Заказов пока нет.</p>}
        {wallet.orders.map((o) => {
          const pending = o.status === 'pending'
          const processing = o.status === 'processing'
          const lateInvoice = o.status === 'expired' && o.method === 'invoice'
          const canConfirm = processing || lateInvoice || (pending && !!o.url)
          const payment = (action: 'confirm' | 'cancel') => {
            const question =
              action === 'cancel'
                ? o.url && o.bonus > 0
                  ? 'Отменить заказ и снять резерв бонусов?'
                  : 'Отменить заказ?'
                : processing
                  ? 'Повторить проведение заказа?'
                  : 'Поступление ' +
                    money(o.amount) +
                    ' проверено по выписке или у платёжного провайдера? Подтверждение проведёт заказ.' +
                    (o.bonus > 0 ? ' Будет списано бонусов на ' + money(o.bonus) + '.' : '')
            if (window.confirm(name + ' · ' + o.title + ' · ' + o.id + '\n' + question))
              submit({ action: 'payment', data: { id: o.id, action } })
          }
          return (
            <article className={styles.row} key={o.id}>
              <h3>
                {o.title} · {orderLabels[o.status]}
              </h3>
              <span>
                {formatTime(o.created_at)} ·{' '}
                {o.amount === 0 ? 'Полностью бонусами' : o.method === 'invoice' ? 'Счёт' : 'Карта'}{' '}
                · {money(o.amount)} деньгами · Скидка {money(o.bonus)}
              </span>
              <span className={common.employeeContact}>Заказ {o.id}</span>
              {(pending || o.status === 'paid') && (
                <form
                  key={o.status}
                  className={common.staffActions}
                  onSubmit={(e) => {
                    e.preventDefault()
                    const url = String(new FormData(e.currentTarget).get('url')).trim()
                    submit({
                      action: 'payment',
                      data: { id: o.id, action: pending ? 'link' : 'document', url },
                    })
                  }}
                >
                  <label>
                    {pending ? 'Ссылка для оплаты' : 'Ссылка на документ'}{' '}
                    <input
                      name="url"
                      type="url"
                      placeholder="https://"
                      maxLength={2048}
                      pattern="https://.+"
                      required
                      defaultValue={pending ? o.url : o.document_url}
                    />
                  </label>
                  <button>{pending ? 'Передать ссылку' : 'Прикрепить документ'}</button>
                </form>
              )}
              {o.status === 'rejected' && (
                <p>
                  Резерв бонусов снят.{' '}
                  {o.amount > 0 &&
                    'Сверьте поступление и согласуйте с партнёром возврат или новый заказ.'}
                </p>
              )}
              {pending && o.expires_at && <p>Срок оплаты до {formatTime(o.expires_at)}</p>}
              {lateInvoice && (
                <p>
                  Срок счёта истёк. При подтверждении система заново проверит доступность бонусов.
                </p>
              )}
              {(pending || canConfirm) && (
                <div className={common.staffActions}>
                  {canConfirm && (
                    <button data-variant="primary" onClick={() => payment('confirm')}>
                      {processing
                        ? 'Повторить проведение'
                        : lateInvoice
                          ? 'Подтвердить позднюю оплату'
                          : 'Подтвердить оплату'}
                    </button>
                  )}
                  {pending && <button onClick={() => payment('cancel')}>Отменить заказ</button>}
                </div>
              )}
            </article>
          )
        })}
      </section>
    </>
  )
}
