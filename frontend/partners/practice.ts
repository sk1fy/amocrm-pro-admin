import { moscowDay } from '../src/lib/licenseDay'
import type { Action, Partner, Scope, Wallet } from './api'

export type Practice = { partner: Partner; scope: Scope; wallet: Wallet }
const day = 86400000
const iso = (days: number, base = Date.now()) => new Date(base + days * day).toISOString()

// Local examples only. No real account IDs, installation links or payment URLs.
export function examples(identity: Partner): Practice {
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
  ]
  const people = ['Алексей', 'Мария', 'Никита', 'Роман', 'Елена', 'Павел', 'Ольга']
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
    domain: 'demo-' + ['stroy', 'remont', 'logistic', 'mebel', 'vent', 'vector', 'tour'][i],
    tariff: i % 2 ? 'Расширенный' : 'Профессиональный',
    users: 4 + i,
    data_at: at(-i),
    market_at: at(i === 1 || i === 3 ? -1 : 0),
    has_widget_source: i !== 1,
    inventory_stale: i === 1 || i === 3,
    inventory: [
      { name: products[[0, 1, 0, 3, 2, 4, 5][i]].name, first_seen_at: at(-365 - i), active: true },
      { name: 'Почта', first_seen_at: at(-184 - i), active: true, status_unknown: i === 2 },
      {
        name: 'Аналитика',
        first_seen_at: at(-120 - i),
        removal_observed_at: at(-28 - i),
        active: false,
      },
    ],
    ...license(i),
    admins: [
      { name: people[i], phone: '+7 (000) 000-10-0' + i, email: 'admin' + i + '@example.invalid' },
    ],
    widgets: [products[[0, 1, 0, 3, 2, 4, 5][i]].name, 'Почта'],
    subscription_available: i === 1,
    subscription_reason: i === 1 ? undefined : 'Нет подходящего продления amoCRM',
  }))
  const installations = accounts.map((a, i) => {
    const product = products[[0, 1, 0, 3, 2, 4, 5][i]]
    const renewal = i === 0 || i === 6
    const free = product.tier === 'FREE'
    const until = [109, 25, 6, -2, 3600, 3570, 120][i]
    return {
      episode_id: 'example-' + i,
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
    balance: 5000,
    promos: ['START', 'CRM-DEMO', 'VIDEO'].map((code, i) => ({
      code,
      created_at: at(-360 + i * 60),
      accounts: [3, 1, 0][i],
      clients: [3, 1, 0][i],
      enabled: i !== 2,
    })),
    clients: accounts.slice(0, 4).map((a, i) => ({
      name: people[i],
      phone: '+7 (000) 000-20-0' + i,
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
        id: 'previous',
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
      pro: false,
      trial_available: true,
      accounting_email: 'office@example.invalid',
    },
    scope: { products, accounts, installations, observed_at: at(0) },
    wallet,
  }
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
        if (item.status !== 'Требуется авторизация') item.status = 'Подписка'
      }
      break
    }
    case 'notifications':
      partner.notifications = { ...partner.notifications, [action.body.topic]: action.body.enabled }
      break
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
      const title = i ? (product?.name ?? 'Виджет') : 'PRO-кабинет на год'
      wallet.orders.unshift({
        id: crypto.randomUUID(),
        title,
        created_at: now,
        paid_at: now,
        episode_id,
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
      if (i) {
        i.renewal = true
        i.trial_available = true
        i.status = 'Активен'
        i.paid_until = extend(i.paid_until, 365)
        i.price_rub = (product?.price_rub ?? price_rub) * 0.6
      } else {
        partner.pro = true
        partner.trial_available = false
        partner.pro_until = extend(partner.pro_until, 365)
      }
      break
    }
    case 'cancel':
      wallet.orders = wallet.orders.filter((o) => o.id !== action.body.id)
      break
  }
  return next
}
