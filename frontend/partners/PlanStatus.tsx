import { formatLicenseDayDistance, moscowDay } from '../src/lib/licenseDay'
import { useState } from 'react'
import { DetailDrawer } from '../src/components/DetailDrawer'
import type { Partner, Scope, Checkout, Wallet } from './api'
import { date, money } from './ui'
import s from './Portal.module.css'

export const basePlaces = 3
export const proPlaces = 15

export function proDay(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return ''
  return moscowDay.format(new Date(value))
}

export function PlanStatus({
  partner,
  scope,
  trial,
  now,
  limit,
}: {
  partner: Partner
  scope?: Scope
  trial?: boolean
  now: Date
  limit: number
}) {
  const until = proDay(partner.pro_until)
  const count = scope && new Set(scope.installations.map((i) => i.account_id)).size

  return (
    <>
      <div className={s.plan} aria-live="polite">
        <span className={s.badge}>
          {partner.pro ? (trial ? 'Пробный PRO' : 'PRO-кабинет') : 'Базовый'}
        </span>
        {partner.pro ? (
          until ? (
            <span>
              До {date(until)} · {formatLicenseDayDistance(until, now)}
            </span>
          ) : (
            'Дата окончания неизвестна'
          )
        ) : until ? (
          'PRO закончился ' + date(until)
        ) : (
          'PRO не подключён'
        )}
      </div>
      <div className={s.usage}>
        <b>
          Аккаунтов {count ?? '—'} · В тарифе {limit}
        </b>
        {count !== undefined && count > limit && (
          <>
            <span className={s.excess}>Сверх лимита {count - limit}</span>
            {!partner.pro && (
              <span>С PRO откроется ещё {Math.min(count, proPlaces) - basePlaces}</span>
            )}
          </>
        )}
      </div>
    </>
  )
}

export function placeLimit(wallet: Wallet | undefined, now: Date) {
  return (
    proPlaces +
    (wallet?.orders.reduce(
      (sum, o) =>
        sum +
        (o.status === 'paid' &&
        o.places &&
        o.places_until &&
        Date.parse(o.places_until) > now.getTime()
          ? o.places
          : 0),
      0,
    ) ?? 0)
  )
}
export function PlacePackages({
  wallet,
  buy,
  count,
  limit,
  trial,
  demo,
}: {
  wallet: Wallet
  buy: (item: Checkout) => void
  count: number
  limit: number
  trial: boolean
  demo: boolean
}) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const offers = wallet.place_offers ?? []
  if (!offers.length)
    return count >= limit ? (
      <small>
        {trial ? 'Докупить места можно после оплаты PRO' : 'Пакеты +3 и +5 пока недоступны'}
      </small>
    ) : null
  return (
    <>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog">
        Докупить места
      </button>
      {open && (
        <DetailDrawer
          open
          title="Докупить места"
          subtitle={'Аккаунтов ' + count + ' · В тарифе ' + limit}
          onClose={close}
          footer={<button onClick={close}>Закрыть</button>}
        >
          <div className={s.accountDetail}>
            <p>
              Места открываются в порядке подключения аккаунтов. Срок PRO и лимиты пользователей в
              amoCRM не меняются.
            </p>
            {demo && <small>Учебные цены. Деньги не списываются.</small>}
            {offers.map((o) => (
              <div key={o.places} className={s.card}>
                <strong>
                  +{o.places} {o.places === 3 ? 'аккаунта' : 'аккаунтов'} · {money(o.price_rub)}
                </strong>
                <div>
                  Лимит {limit} → {limit + o.places} · Откроется ещё{' '}
                  {Math.min(o.places, Math.max(0, count - limit))} · Останется сверх лимита{' '}
                  {Math.max(0, count - limit - o.places)}
                </div>
                <small>
                  До{' '}
                  {new Date(o.places_until).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}{' '}
                  МСК, без автопродления
                </small>
                <button
                  className={s.primary}
                  onClick={() => {
                    close()
                    buy({
                      title: 'Дополнительные места · +' + o.places,
                      price: o.price_rub,
                      places: o.places,
                      places_until: o.places_until,
                    })
                  }}
                >
                  Выбрать +{o.places}
                </button>
              </div>
            ))}
          </div>
        </DetailDrawer>
      )}
    </>
  )
}
