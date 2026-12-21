import { useEffect, useState, type MouseEvent } from 'react'
import { DetailDrawer } from '../src/components/DetailDrawer'
import type { Checkout, Partner, Run, Wallet } from './api'
import { proDay, proPlaces, basePlaces } from './PlanStatus'
import { date, money, MetricIcon } from './ui'
import s from './Portal.module.css'
import styles from './ProOffer.module.css'

const price = 20_000
const features = [
  [
    'До ' + proPlaces + ' аккаунтов',
    'В обычном кабинете ' + basePlaces + ' места. Расширение PRO — пакетами по 3 и 5 аккаунтов.',
  ],
  [
    'Партнёрская подписка на все TOP',
    'Откройте клиенту всю линейку TOP до конца лицензии amoCRM. Нужны ваша установка и оплата виджета деньгами за последние два месяца.',
  ],
  [
    'Условия выдачи',
    'Продление через партнёра на 7, 10, 13 или 25 месяцев должно быть подтверждено за последние 7 дней. Лимит фиксируется по актуальному числу пользователей. Через 48 часов превышения подписка приостанавливается.',
  ],
  ['Аккаунты клиентов', 'Список и история обнаруженных виджетов.'],
  [
    'Промокоды',
    'До 10 кодов для TOP и PRO. Клиент получает дополнительный месяц, новый аккаунт закрепляется за вами.',
  ],
]

function paymentEnd(now: number, partner: Partner) {
  const start = partner.pro ? Date.parse(partner.pro_until ?? '') : now
  if (!Number.isFinite(start)) return '—'
  // PostgreSQL adds a calendar year and clips 29 February to 28 February.
  const end = new Date(Math.max(start, now))
  const month = end.getUTCMonth()
  end.setUTCFullYear(end.getUTCFullYear() + 1)
  if (end.getUTCMonth() !== month) end.setUTCDate(0)
  return date(proDay(end.toISOString()))
}

type Props = {
  partner: Partner
  wallet?: Wallet
  run: Run
  buy: (item: Checkout) => void
}

export function ProOffer({ partner, wallet, run, buy }: Props) {
  const [offer, setOffer] = useState<{ trigger: HTMLButtonElement; now: number }>()
  function open(event: MouseEvent<HTMLButtonElement>) {
    setOffer({ trigger: event.currentTarget, now: Date.now() })
  }
  const close = () => setOffer(undefined)
  useEffect(() => {
    if (offer) return () => offer.trigger.focus()
  }, [offer])
  const action = partner.pro ? 'Продлить' : 'Подключить'
  const canTry = !partner.pro && partner.trial_available
  const bonus = wallet && Math.min(price, Math.max(0, wallet.balance))
  return (
    <>
      <button
        className={s.help}
        disabled={!wallet}
        aria-label="Условия PRO"
        aria-haspopup="dialog"
        onClick={open}
      >
        ?
      </button>
      <button className={s.primary} disabled={!wallet} aria-haspopup="dialog" onClick={open}>
        {action} PRO — {money(price)}/год
      </button>
      {offer && bonus != null && (
        <div className={styles.offer}>
          <DetailDrawer
            open
            title="PRO-кабинет"
            subtitle={money(price) + ' в год · счёт или карта, бонусы — скидка'}
            onClose={close}
            footer={
              <>
                <button type="button" onClick={close}>
                  Закрыть
                </button>
                {canTry && (
                  <button
                    type="button"
                    onClick={() => {
                      close()
                      run({ path: 'pro-trial', body: {} }, 'Пробный PRO подключён.')
                    }}
                  >
                    Попробовать 14 дней
                  </button>
                )}
                <button
                  type="button"
                  className={s.primary}
                  onClick={() => {
                    close()
                    buy({ title: 'PRO-кабинет на год', price })
                  }}
                >
                  {action} за {money(price)} →
                </button>
              </>
            }
          >
            {canTry && (
              <div className={styles.trial} role="note">
                <b>Попробуйте PRO 14 дней без оплаты.</b> Если включить сегодня, пробный период
                продлится до {date(proDay(new Date(offer.now + 14 * 86_400_000).toISOString()))}.
                Попробовать можно один раз. При оплате во время пробного периода год начнётся после
                его окончания.
              </div>
            )}
            <section className={s.panel}>
              <div className={styles.heading}>
                <MetricIcon icon="balance" />
                <div>
                  <h3>Что даёт PRO</h3>
                  <small>Количество аккаунтов и условия работы с клиентами</small>
                </div>
              </div>
              <dl className={styles.features}>
                {features.map(([title, detail]) => (
                  <div key={title}>
                    <dt>{title}</dt>
                    <dd>{detail}</dd>
                  </div>
                ))}
              </dl>
            </section>
            <section className={styles.summary}>
              <div>
                {partner.pro ? 'PRO сейчас до' : 'После оплаты — до'}
                <strong>
                  {partner.pro ? date(proDay(partner.pro_until)) : paymentEnd(offer.now, partner)}
                </strong>
                {partner.pro && <small>после оплаты — до {paymentEnd(offer.now, partner)}</small>}
              </div>
              <div>
                К оплате деньгами
                <strong>{money(price - bonus)}</strong>
                <small>
                  {bonus
                    ? 'бонусами — ' + money(bonus) + ' из ' + money(price)
                    : 'бонусов на балансе нет'}
                </small>
              </div>
              <small>
                Оплата по счёту на юрлицо или картой. Бонусами можно оплатить до 100% стоимости.
              </small>
            </section>
          </DetailDrawer>
        </div>
      )}
    </>
  )
}
