import { notices } from './notices'
import { moscowDay } from '../src/lib/licenseDay'
import type { Action, Partner, Scope, Wallet } from './api'

export type Practice = { trial?: boolean; partner: Partner; scope: Scope; wallet: Wallet }
const day = 86400000
const iso = (days: number, base = Date.now()) => new Date(base + days * day).toISOString()

// Local examples only. No real account IDs, installation links or payment URLs.
export function examples(identity: Partner, count = 10): Practice {
  const now = Date.now()
  const at = (days: number) => iso(days, now)
  const products: Scope['products'] = [
    {
      id: 'deals',
      name: 'Сделки клиента',
      tier: 'TOP',
      price_rub: 10000,
      trial_days: 90,
      category: 'Аналитика',
      description: 'Показывает сделки контакта и компании в одном окне.',
    },
    {
      id: 'tasks',
      name: 'Закрытие задачи с результатом',
      tier: 'TOP',
      price_rub: 10000,
      trial_days: 90,
      category: 'Задачи',
      description: 'Запрашивает результат при закрытии задачи.',
    },
    {
      id: 'age',
      name: 'Возраст сделки',
      tier: 'FREE',
      price_rub: 0,
      category: 'Аналитика',
      description: 'Показывает, сколько дней сделка в работе.',
    },
    {
      id: 'activity',
      name: 'Контроль активности',
      tier: 'PRO',
      price_rub: 25000,
      trial_days: 14,
      category: 'Аналитика',
      description: 'Помогает оценить загрузку сотрудников.',
    },
    {
      id: 'copy',
      name: 'Копирование в один клик',
      tier: 'FREE',
      price_rub: 0,
      category: 'Интерфейс',
      description: 'Копирует значение поля из карточки.',
    },
    {
      id: 'calls',
      name: 'Статистика звонков',
      tier: 'TOP',
      price_rub: 10000,
      trial_days: 90,
      category: 'Телефония',
      description: 'Сводка по звонкам в разрезе сотрудников.',
    },
  ]
  const names = [
    'СтройКомплект',
    'РемТехника',
    'Логистик-Сервис',
    'Мебель-Град',
    'ВентПроект',
    'Вектор',
    'Горизонт',
    'Север',
    'Маяк',
    'Спектр',
    ...Array.from({ length: count - 10 }, (_, i) => 'Компания ' + (11 + i)),
  ]
  const people = [
    'Алексей',
    'Мария',
    'Никита',
    'Роман',
    'Елена',
    'Павел',
    'Ольга',
    'Вера',
    'Игорь',
    'Анна',
    ...Array.from({ length: 10 }, (_, i) => 'Клиент ' + (11 + i)),
  ]
  function license(i: number) {
    const end = new Date(at(210 + i * 14))
    const changes = [i % 2 ? 10 : 12, 7, 12].map((months, index) => {
      const until = end.toISOString()
      const lastDay = new Date(
        Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - months + 1, 0),
      ).getUTCDate()
      end.setUTCMonth(end.getUTCMonth() - months, Math.min(end.getUTCDate(), lastDay))
      return {
        id: 'license-' + i + '-' + index,
        license_until: until,
        previous_until: end.toISOString(),
        observed_at: new Date(
          index === 0 && i === 1
            ? now - 2 * day
            : Math.min(end.getTime() - day, now - (i + 1) * day),
        ).toISOString(),
        duration_months: months,
        renewal_channel: months === 12 ? 'direct' : 'partner',
      }
    })
    return {
      amo_until: moscowDay.format(new Date(changes[0].license_until)),
      license_history: changes,
      renewal_channel: changes[0].renewal_channel,
      renewal_months: changes[0].duration_months,
    }
  }
  const accounts: Scope['accounts'] = names.map((name, i) => ({
    id: String(90000001 + i),
    name,
    domain:
      'demo-' +
      [
        'stroy',
        'remont',
        'logistic',
        'mebel',
        'vent',
        'vector',
        'tour',
        'sever',
        'mayak',
        'spektr',
        ...Array.from({ length: 10 }, (_, j) => 'client' + (11 + j)),
      ][i],
    tariff: i % 2 ? 'Расширенный' : 'Профессиональный',
    users: 4 + i,
    data_at: i === 5 ? undefined : at(-i),
    roster_state: i === 5 ? 'unknown' : i === 2 ? 'stale' : 'fresh',
    roster_observed_at: i === 5 ? undefined : at(i === 2 ? -3 : 0),
    history_complete: i !== 2,
    own_history:
      i === 0
        ? [
            {
              product_id: 'deals',
              name: 'Сделки клиента',
              installed_at: at(-450),
              removed_at: at(-400),
            },
            {
              product_id: 'old',
              name: 'Сделки по телефону',
              installed_at: at(-120),
              removed_at: at(-12),
            },
          ]
        : [],

    market_at: at(i === 1 || i === 3 ? -1 : 0),
    has_widget_source: i !== 1,
    inventory_stale: i === 1 || i === 3,
    inventory: [
      {
        owner: 'ours',
        name: products[[0, 1, 0, 3, 2, 4, 5][i] ?? 0].name,
        first_seen_at: at(-365 - i),
        active: true,
      },
      {
        owner: 'external',
        name: 'Почта',
        first_seen_at: at(-184 - i),
        active: true,
        status_unknown: i === 2,
      },
      {
        owner: 'ssd',
        name: 'Аналитика',
        first_seen_at: at(-120 - i),
        removal_observed_at: at(-28 - i),
        active: false,
      },
    ],
    ...license(i),
    admins:
      i === 2 || i === 5
        ? undefined
        : [
            {
              name: people[i],
              phone: '+7 (000) 000-10-0' + i,
              email: 'admin' + i + '@example.invalid',
            },
          ],
    widgets: [products[[0, 1, 0, 3, 2, 4, 5][i] ?? 0].name, 'Почта'],
    subscription_available: i === 1,
    subscription_until: [3, 7, 8].includes(i) ? at(60) : undefined,
    subscription_seats: [3, 7, 8].includes(i) ? 7 : undefined,
    suspension_at: i === 7 ? at(1) : i === 8 ? at(-1) : undefined,
    subscription_reason:
      i === 1
        ? undefined
        : [3, 7, 8].includes(i)
          ? 'Подписка уже выдана'
          : i === 2 || i === 5
            ? 'Нет актуального числа пользователей'
            : i % 2
              ? 'Продлили больше 7 дней назад'
              : 'Нет продления через партнёра',
  }))
  const installations = accounts.map((a, i) => {
    const product = products[[0, 1, 0, 3, 2, 4, 5][i] ?? 0]
    const renewal = i === 0 || i === 6
    const free = product.tier === 'FREE'
    const until = [109, 25, 6, -2, 3600, 3570, 120][i] ?? 20
    return {
      episode_id: 'example-' + i,

      access_source: free ? 'free' : renewal ? 'own_paid' : 'own_trial',
      account_id: a.id,
      product_id: product.id,
      installed_at: at(until - (free ? 3650 : renewal ? 365 : (product.trial_days ?? 0))),
      paid_until: at(until),
      status: free ? 'Бесплатный' : until < 0 ? 'Нет доступа' : renewal ? 'Активен' : 'Тест',
      renewal,
      trial_available: !free,
      approval_required: i === 6,
      price_rub: free ? null : (product.price_rub ?? 0) * (renewal ? 0.6 : 0.5),
    }
  })
  const wallet: Wallet = {
    balance: 3500,
    promos: ['START', 'CRM-DEMO', 'VIDEO'].map((code, i) => ({
      code,
      created_at: at(-360 + i * 60),
      accounts: [count - 1, 1, 0][i],
      clients: [count - 1, 1, 0][i],
      enabled: i !== 2,
    })),
    clients: accounts.map((a, i) => ({
      name: people[i],
      phone: '+7 (000) 000-20-0' + i,

      source: i === 0 ? 'both' : 'promo',
      code: i === 1 ? 'CRM-DEMO' : 'START',
      account_id: a.id,
      domain: a.domain,
      tier: products.find((product) => product.id === installations[i].product_id)?.tier,
      widget: a.widgets?.[0] ?? '',
      created_at: installations[i].installed_at,
    })),
    requests: [],
    orders: [
      {
        id: 'invoice',
        episode_id: 'example-3',
        created_at: at(-2),
        issued_at: at(-1),
        expires_at: at(4),
        title: 'Счёт · Мебель-Град',
        amount: 4000,
        bonus: 1000,
        method: 'invoice',
        status: 'pending',
      },
      {
        id: 'card',
        episode_id: 'example-6',
        created_at: at(-1),
        issued_at: at(-0.5),
        expires_at: at(0.5),
        title: 'Ссылка · Горизонт',
        amount: 5500,
        bonus: 500,
        method: 'card',
        status: 'pending',
      },
      {
        id: 'expired',
        episode_id: 'example-2',
        created_at: at(-8),
        issued_at: at(-8),
        expires_at: at(-7),
        title: 'Ссылка · Логистик-Сервис',
        amount: 4000,
        bonus: 1000,
        method: 'card',
        status: 'expired',
      },
      {
        id: 'previous',
        episode_id: 'example-0',
        created_at: at(-25),
        paid_at: at(-24),
        title: 'Сделки клиента · СтройКомплект',
        amount: 6000,
        bonus: 0,
        method: 'invoice',
        status: 'paid',
        expires_at: null,
      },
    ],
    operations: [
      {
        created_at: at(-4),
        title: 'Начисление бонусов',
        detail: 'Акция для партнёров',
        actor: 'Менеджер',
        amount: 3000,
      },
      {
        created_at: at(-19),
        title: 'Скидка бонусами',
        detail: 'Статистика звонков',
        actor: 'Партнёр',
        amount: -6000,
      },
      {
        created_at: at(-32),
        title: 'Начисление бонусов',
        detail: 'Привлечение клиентов',
        actor: 'Менеджер',
        amount: 8000,
      },
    ],
  }
  return {
    partner: {
      ...identity,
      legal_name: 'ООО «Демо Проект»',
      inn: '0000000000',
      pro_until: null,
      pro: false,
      trial_available: true,
      accounting_email: 'office@example.invalid',
    },
    scope: {
      products,
      accounts,
      installations,
      observed_at: at(0),
      payment_active: true,
      last_payment_at: at(-24),
    },
    wallet,
  }
}

export function resize(old: Practice): Practice {
  const count = old.scope.accounts.length === 10 ? 20 : 10
  const sample = examples(old.partner, count)
  const next = structuredClone(old)
  next.scope.accounts = sample.scope.accounts.map((a, i) => old.scope.accounts[i] ?? a)
  next.scope.installations = sample.scope.installations.map(
    (a, i) => old.scope.installations[i] ?? a,
  )
  next.wallet.clients = sample.wallet.clients
  next.wallet.promos[0].clients = next.wallet.promos[0].accounts = count - 1
  return next
}

// This module has no API client. Simulations operate on a fresh copy of the
// current tab's state, and cannot enqueue real orders or activation requests.
export function simulate(
  current: Practice,
  action: Exclude<Action, { path: 'login' | 'logout' }>,
): Practice {
  const next = structuredClone(current)
  const { partner, scope, wallet } = next
  const now = new Date().toISOString()
  const find = (id: string) => {
    const i = scope.installations.find((x) => x.episode_id === id)
    if (!i) throw new Error('Тестовая установка не найдена.')
    return i
  }
  const extend = (until: string | null | undefined, days: number) =>
    iso(days, Math.max(Date.now(), Date.parse(until || now)))
  switch (action.path) {
    case 'trial': {
      const i = find(action.body.episode_id)
      if (!i.trial_available) throw new Error('Тест уже продлён.')
      i.paid_until = extend(i.paid_until, 7)
      i.trial_available = false
      i.status = 'Тест'
      break
    }
    case 'pro-trial':
      next.trial = true
      partner.pro = true
      partner.pro_until = iso(14)
      partner.trial_available = false
      break
    case 'subscription': {
      const i = find(action.body.episode_id)
      const account = scope.accounts.find((a) => a.id === i.account_id)
      if (!partner.pro || !account?.subscription_available || !account.amo_until || !account.users)
        throw new Error('Подписка недоступна для этого аккаунта.')
      account.subscription_available = false
      account.subscription_until = new Date(
        Date.parse(account.amo_until + 'T00:00:00+03:00') + day,
      ).toISOString()
      account.subscription_seats = account.users
      account.subscription_reason =
        'Все TOP-виджеты доступны до ' + account.amo_until.split('-').reverse().join('.')
      const top = new Set(scope.products.filter((p) => p.tier === 'TOP').map((p) => p.id))
      for (const item of scope.installations) {
        if (item.account_id !== account.id || !top.has(item.product_id)) continue
        item.trial_available = false
        item.price_rub = null
        if (item.paid_until && moscowDay.format(new Date(item.paid_until)) > account.amo_until)
          continue
        item.paid_until = account.amo_until
        item.access_source = 'subscription'
        if (item.status !== 'Требуется авторизация') item.status = 'Подписка'
      }
      break
    }
    case 'notifications': {
      const rule = notices.find((item) => item.topic === action.body.topic)
      if (!rule || rule.topic === 'pro_expiry' || (rule.pro && !partner.pro))
        throw new Error('Эту настройку нельзя изменить.')
      partner.notifications = { ...partner.notifications, [action.body.topic]: action.body.enabled }
      break
    }
    case 'accounting':
      partner.accounting_email = action.body.email
      break
    case 'request':
      wallet.requests.push({ ...action.body, created_at: now, status: 'pending' })
      break
    case 'promo': {
      const { code, enabled } = action.body
      if (!partner.pro || (enabled === undefined && wallet.promos.length >= 10))
        throw new Error('Проверьте доступ PRO и лимит промокодов.')
      const p = wallet.promos.find((p) => p.code === code)
      if (p && enabled === undefined) throw new Error('Такой промокод уже есть в примере.')
      if (p) p.enabled = !!enabled
      else wallet.promos.push({ code, enabled: true, accounts: 0, clients: 0, created_at: now })
      break
    }
    case 'order': {
      const { bonus, price_rub, method, episode_id } = action.body
      if (bonus < 0 || bonus > Math.min(wallet.balance, price_rub))
        throw new Error('Проверьте сумму бонусов.')
      const i = episode_id ? find(episode_id) : undefined
      const product = scope.products.find((p) => p.id === i?.product_id)
      const { places, places_until } = action.body
      if (
        places &&
        (!partner.pro ||
          i ||
          !wallet.place_offers?.some(
            (o) =>
              o.places === places && o.price_rub === price_rub && o.places_until === places_until,
          ))
      )
        throw new Error('Пакет недоступен.')
      const title = places
        ? 'Дополнительные места · +' + places
        : i
          ? (product?.name ?? 'Виджет')
          : 'PRO-кабинет на год'
      wallet.orders.unshift({
        id: crypto.randomUUID(),
        title,
        created_at: now,
        paid_at: now,
        episode_id,
        places,
        places_until,
        method,
        amount: price_rub - bonus,
        bonus,
        status: 'paid',
        expires_at: null,
      })
      wallet.balance -= bonus
      if (bonus)
        wallet.operations.unshift({
          created_at: now,
          title: 'Скидка бонусами',
          detail: title,
          amount: -bonus,
          actor: 'Партнёр',
        })
      if (places) break
      if (i) {
        if (price_rub > bonus) scope.last_payment_at = now
        i.renewal = true
        i.trial_available = true
        i.access_source = 'own_paid'
        i.status = 'Активен'
        i.paid_until = extend(i.paid_until, 365)
        i.price_rub = (product?.price_rub ?? price_rub) * 0.6
      } else {
        next.trial = false
        partner.pro = true
        partner.trial_available = false
        partner.pro_until = extend(partner.pro_until, 365)
      }
      break
    }
    case 'cancel':
      {
        const order = wallet.orders.find((o) => o.id === action.body.id && o.status === 'pending')
        if (!order) throw new Error('Заказ недоступен.')
        wallet.balance += order.bonus
        order.status = 'cancelled'
      }
      break
  }
  if (partner.pro && partner.pro_until)
    wallet.place_offers = [3, 5].map((places) => ({
      places,
      places_until: partner.pro_until!,
      price_rub: places * 1000,
    }))
  return next
}
