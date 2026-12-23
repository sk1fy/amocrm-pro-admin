export const tones = ['ok', 'attention', 'action', 'error', 'off', 'unknown'] as const

export type Tone = (typeof tones)[number]

export type StateEntry = {
  tone: Tone
  label: string
}

export type StateDomain =
  | 'distribution'
  | 'distribution_effect'
  | 'freshness'
  | 'source'
  | 'integration'
  | 'grant'
  | 'subscription'
  | 'crm_users'
  | 'crm_user'
  | 'connection'
  | 'authorization'
  | 'verification'
  | 'webhook'
  | 'pilot'
  | 'delivery'
  | 'sync'
  | 'job'
  | 'job_outcome'
  | 'operation'
  | 'account'
  | 'origin'
  | 'problem'
  | 'employee_status'
  | 'manager_staff'
  | 'connection_health'
  | 'audit_outcome'
  | 'notice'
  | 'installation_kind'
  | 'partner_license'
  | 'account_widget_installation'
  | 'installation_disconnect'
  | 'installation_lifecycle'
  | 'installation_event'
  | 'installation_authorization'
  | 'installation_activation'
  | 'external_stage'
  | 'external_link'
  | 'external_collection'
  | 'external_receiver'
  | 'external_failure'
  | 'installation_review'
  | 'installation_contact'
  | 'installation_deal'
  | 'product_line'
  | 'client_classification'
  | 'amo_license'
  | 'amo_license_summary'
  | 'market_presence'
  | 'market_mark'
  | 'client_classification_change'
  | 'client_data'
  | 'client_renewal'
  | 'partner_widget'
  | 'license_renewal'
  | 'product_access'
  | 'subscription_status'
  | 'product_access_source'
  | 'product_availability'
  | 'product_attention'
  | 'product_trial'
  | 'company_source'
  | 'company_runtime'
  | 'company_claims'

const unknownEntry: StateEntry = { tone: 'unknown', label: 'Неизвестно' }

const amoLicense: Record<string, StateEntry> = {
  unknown: { tone: 'unknown', label: 'Статус лицензии неизвестен' },
  trial: { tone: 'attention', label: 'Пробный период' },
  expired_pending: {
    tone: 'attention',
    label: 'Пробный период закончился · статус лицензии уточняется',
  },
  unpaid: { tone: 'error', label: 'Лицензия не оплачена' },
  paid: { tone: 'ok', label: 'Оплата подтверждена' },
}

const unconfirmedRemoval: StateEntry = { tone: 'action', label: 'Удаление не подтверждено' }

const dictionaries: Record<StateDomain, Record<string, StateEntry>> = {
  market_presence: {
    current: { tone: 'ok', label: 'Стоит сейчас' },
    removed: { tone: 'off', label: 'Стоял — удалили' },
    stale: { tone: 'attention', label: 'Данные устарели' },
    unknown: { tone: 'unknown', label: 'Не подтверждено' },
  },
  market_mark: {
    unknown: { tone: 'unknown', label: 'Неизвестно' },
    partner: { tone: 'action', label: 'Партнёрский' },
    ours: { tone: 'ok', label: 'Наш' },
  },
  amo_license: amoLicense,
  amo_license_summary: {
    ...amoLicense,
    expired: { tone: 'error', label: 'лицензия истекла' },
    trial: { ...amoLicense.trial, label: 'пробный период' },
    paid: { ...amoLicense.paid, label: 'оплачен' },
  },
  company_source: {
    fresh: { tone: 'ok', label: 'Актуально' },
    stale: { tone: 'attention', label: 'Данные устарели' },
    error: { tone: 'error', label: 'Ошибка источника' },
    disabled: { tone: 'off', label: 'Источник выключен' },
    unknown: { tone: 'unknown', label: 'Нет данных' },
  },
  company_runtime: {
    resolved: { tone: 'ok', label: 'Аккаунты найдены' },
    partial: { tone: 'attention', label: 'Найдена часть аккаунтов' },
    ambiguous: { tone: 'attention', label: 'Неоднозначные аккаунты' },
    unresolved: { tone: 'unknown', label: 'Аккаунты не найдены' },
  },
  company_claims: {
    unknown: { tone: 'unknown', label: 'Неизвестно' },
    zero: { tone: 'unknown', label: 'Нет ID аккаунта' },
    one: { tone: 'ok', label: 'Один ID аккаунта' },
    multiple: { tone: 'attention', label: 'Несколько ID аккаунтов' },
  },
  manager_staff: {
    active: { tone: 'ok', label: 'Доступ открыт' },
    invited: { tone: 'attention', label: 'Ожидает приглашения' },
    revoked: { tone: 'off', label: 'Доступ выключен' },
    disabled: { tone: 'off', label: 'Учётная запись отключена' },
  },
  distribution: {
    pending: { tone: 'attention', label: 'Ожидает' },
    processed: { tone: 'ok', label: 'Обработано' },
    ignored: { tone: 'off', label: 'Пропущено' },
    blocked: { tone: 'error', label: 'Заблокировано' },
    delivering: { tone: 'attention', label: 'Доставляется' },
    acknowledged: { tone: 'ok', label: 'Доставка подтверждена' },
    queued: { tone: 'attention', label: 'В очереди' },
    prechecking: { tone: 'attention', label: 'Проверка условий' },
    applying: { tone: 'attention', label: 'Назначение отправляется' },
    confirming: { tone: 'attention', label: 'Результат проверяется' },
    outcome_unknown: { tone: 'unknown', label: 'Исход назначения неизвестен' },
    succeeded: { tone: 'ok', label: 'Назначение подтверждено' },
    no_change: { tone: 'ok', label: 'Изменение не требуется' },
    rejected: { tone: 'error', label: 'Отклонено' },
    conflict: { tone: 'action', label: 'Конфликт текущего состояния' },
    cancelled: { tone: 'off', label: 'Отменено' },
    scanning: { tone: 'attention', label: 'Сверка событий' },
    completed: { tone: 'ok', label: 'Завершено' },
    active: { tone: 'ok', label: 'Связь активна' },
    disabled: { tone: 'off', label: 'Связь отключена' },
    revoked: { tone: 'off', label: 'Связь отозвана' },
    unknown: { tone: 'unknown', label: 'Неизвестно' },
  },
  distribution_effect: {
    no_attempt: { tone: 'off', label: 'Не отправлялся' },
    in_flight: { tone: 'attention', label: 'Отправляется' },
    unknown: { tone: 'unknown', label: 'Неизвестен' },
    settled: { tone: 'ok', label: 'Выяснен' },
  },
  freshness: {
    fresh: { tone: 'ok', label: 'Актуально' },
    stale: { tone: 'attention', label: 'Данные устарели' },
    unsupported: { tone: 'off', label: 'Источник не поддерживается' },
    unavailable: { tone: 'error', label: 'Источник недоступен' },
    unknown: { tone: 'unknown', label: 'Нет данных' },
  },
  source: {
    available: { tone: 'ok', label: 'Доступен' },
    degraded: { tone: 'attention', label: 'Частично доступен' },
    unavailable: { tone: 'error', label: 'Недоступен' },
    unknown: { tone: 'unknown', label: 'Ещё не опрашивался' },
  },
  integration: {
    active: { tone: 'ok', label: 'Активна' },
    disabled: { tone: 'off', label: 'Отключена оператором' },
  },
  grant: {
    granted: { tone: 'ok', label: 'Выдан' },
    not_granted: { tone: 'off', label: 'Не выдан' },
  },
  subscription: {
    active: { tone: 'ok', label: 'Активна' },
    trial: { tone: 'attention', label: 'Пробный период' },
    expired: { tone: 'error', label: 'Истекла' },
    cancelled: { tone: 'off', label: 'Отменена' },
  },
  crm_users: {
    ok: { tone: 'ok', label: 'Список получен' },
    no_authorized_connection: { tone: 'action', label: 'Нет авторизованного подключения' },
    auth_error: { tone: 'action', label: 'amoCRM отклонила доступ' },
    rate_limited: { tone: 'attention', label: 'Лимит запросов amoCRM' },
    incomplete: { tone: 'attention', label: 'Список не получен целиком' },
    network_error: { tone: 'error', label: 'amoCRM не ответила' },
    internal_error: { tone: 'error', label: 'Ошибка чтения' },
  },
  crm_user: {
    active: { tone: 'ok', label: 'Активен' },
    inactive: { tone: 'off', label: 'Неактивен' },
  },
  connection: {
    pending: { tone: 'attention', label: 'Ожидает авторизации' },
    authorizing: { tone: 'attention', label: 'Авторизация выполняется' },
    active: { tone: 'ok', label: 'Активно' },
    reauth_required: { tone: 'action', label: 'Нужна повторная авторизация' },
    disabled: { tone: 'off', label: 'Отключено оператором' },
    uninstalled: { tone: 'off', label: 'Удалено' },
    error: { tone: 'error', label: 'Ошибка установки' },
  },
  authorization: {
    missing: { tone: 'action', label: 'Нет учётных данных' },
    reauth_required: { tone: 'action', label: 'Требуется повторная авторизация' },
    refreshing: { tone: 'attention', label: 'Обновление токена выполняется' },
    expired_refreshable: {
      tone: 'attention',
      label: 'Access token истёк, обновится при следующем вызове',
    },
    valid: { tone: 'ok', label: 'Действует' },
  },
  verification: {
    unknown: { tone: 'unknown', label: 'Доступ не проверен' },
    stale: { tone: 'attention', label: 'Проверка устарела' },
    unavailable: { tone: 'error', label: 'Источник недоступен' },
    verified_ok: { tone: 'ok', label: 'Проверка amoCRM успешна' },
    auth_error: { tone: 'action', label: 'Ошибка авторизации amoCRM' },
    network_error: { tone: 'unknown', label: 'Ошибка сети при проверке' },
    rate_limited: { tone: 'attention', label: 'amoCRM ограничила частоту запросов' },
    internal_error: { tone: 'error', label: 'Внутренняя ошибка проверки' },
  },
  webhook: {
    pending: { tone: 'attention', label: 'Ожидает регистрации' },
    active: { tone: 'ok', label: 'Зарегистрирована' },
    disabled: { tone: 'off', label: 'Отключена' },
    unregistered: { tone: 'off', label: 'Снята при удалении' },
    error: { tone: 'error', label: 'Ошибка регистрации' },
  },
  pilot: {
    enabled: { tone: 'ok', label: 'Пилот включён' },
    disabled: { tone: 'off', label: 'Пилот выключен' },
    not_configured: { tone: 'unknown', label: 'Пилот не настроен' },
  },
  delivery: {
    pending_delivery: { tone: 'attention', label: 'Ожидает' },
    delivering: { tone: 'attention', label: 'Выполняется' },
    accepted: { tone: 'ok', label: 'Доставлена' },
    failed: { tone: 'error', label: 'Отклонена' },
    expired: { tone: 'error', label: 'Исчерпаны попытки' },
  },
  sync: {
    pending: { tone: 'attention', label: 'Ожидает синхронизации' },
    idle: { tone: 'ok', label: 'Синхронизация простаивает' },
    running: { tone: 'attention', label: 'Синхронизация выполняется' },
    disabled: { tone: 'off', label: 'Синхронизация отключена' },
    paused: { tone: 'attention', label: 'Синхронизация приостановлена' },
    failed: { tone: 'error', label: 'Ошибка синхронизации' },
    reauth_required: { tone: 'action', label: 'Нужна повторная авторизация для синка' },
    not_enabled: { tone: 'off', label: 'Синхронизация не включена' },
    unknown: { tone: 'unknown', label: 'Нет данных' },
  },
  job: {
    queued: { tone: 'attention', label: 'В очереди' },
    processing: { tone: 'attention', label: 'Выполняется' },
    retry: { tone: 'attention', label: 'Повтор' },
    completed: { tone: 'ok', label: 'Завершена' },
    failed: { tone: 'error', label: 'Ошибка' },
    dead: { tone: 'error', label: 'Исчерпаны попытки' },
    cancelled: { tone: 'off', label: 'Отменена' },
  },
  job_outcome: {
    completed: { tone: 'ok', label: 'Успех' },
    retry: { tone: 'attention', label: 'Повтор' },
    failed: { tone: 'error', label: 'Ошибка' },
    dead: { tone: 'error', label: 'Исчерпаны попытки' },
    cancelled: { tone: 'off', label: 'Отменена' },
    lease_expired: { tone: 'error', label: 'Истекла аренда' },
  },
  operation: {
    accepted: { tone: 'attention', label: 'Принята' },
    pending: { tone: 'attention', label: 'Ожидает' },
    running: { tone: 'attention', label: 'Выполняется' },
    succeeded: { tone: 'ok', label: 'Успех' },
    failed: { tone: 'error', label: 'Ошибка' },
    partial: { tone: 'attention', label: 'Частично' },
    unknown_outcome: { tone: 'unknown', label: 'Исход неизвестен' },
  },
  account: {
    partial: { tone: 'attention', label: 'Частичные данные' },
    needs_action: { tone: 'action', label: 'Нужно действие' },
    error: { tone: 'error', label: 'Ошибка' },
    attention: { tone: 'attention', label: 'Требует внимания' },
    inactive: { tone: 'off', label: 'Неактивен' },
    ok: { tone: 'ok', label: 'В порядке' },
  },
  origin: {
    real: { tone: 'ok', label: 'реальные данные' },
    fixture: { tone: 'attention', label: 'тестовые данные' },
  },
  problem: {
    reauth_required: { tone: 'action', label: 'Нужна повторная авторизация' },
    webhook_error: { tone: 'error', label: 'Ошибка webhook' },
    job_failures: { tone: 'error', label: 'Ошибки задач' },
    missing_credentials: { tone: 'action', label: 'Нет учётных данных' },
    disabled: { tone: 'off', label: 'Отключено' },
    source_unavailable: { tone: 'error', label: 'Источник недоступен' },
  },
  employee_status: {
    active: { tone: 'ok', label: 'Активен' },
    disabled: { tone: 'off', label: 'Отключён' },
  },
  connection_health: {
    working: { tone: 'ok', label: 'Работает' },
    working_with_warnings: { tone: 'attention', label: 'Работает с предупреждениями' },
    needs_action: { tone: 'action', label: 'Требует действия' },
    unavailable: { tone: 'error', label: 'Недоступно' },
  },
  notice: {
    pending: { tone: 'attention', label: 'В очереди' },
    sending: { tone: 'attention', label: 'Отправляется' },
    sent: { tone: 'ok', label: 'Отправлено' },
    cancelled: { tone: 'off', label: 'Отменено' },
    failed: { tone: 'error', label: 'Ошибка' },
    unknown: { tone: 'unknown', label: 'Без подтверждения' },
  },
  audit_outcome: {
    review: { tone: 'attention', label: 'Нужна проверка' },
    ok: { tone: 'ok', label: 'Успех' },
    denied: { tone: 'action', label: 'Отклонено' },
    failed: { tone: 'error', label: 'Ошибка' },
  },
  installation_kind: {
    observed: { tone: 'unknown', label: 'Импорт из Core' },
    install: { tone: 'ok', label: 'Первая установка' },
    reinstall: { tone: 'ok', label: 'Переустановка' },
  },
  partner_license: {
    Активен: { tone: 'ok', label: 'Активен' },
    Тест: { tone: 'action', label: 'Тест' },
    'Нет доступа': { tone: 'error', label: 'Нет доступа' },
    Бесплатный: { tone: 'off', label: 'Бесплатный' },
    Подписка: { tone: 'ok', label: 'Подписка' },
    'Требуется авторизация': { tone: 'attention', label: 'Требуется авторизация' },
  },
  account_widget_installation: {
    active: { tone: 'ok', label: 'Работает' },
    paused: { tone: 'attention', label: 'Пауза' },
    removed: { tone: 'off', label: 'Удалён' },
    error: { tone: 'error', label: 'Ошибка' },
  },
  installation_disconnect: {
    not_reported: { tone: 'off', label: 'Сигналов не было' },
    received: unconfirmedRemoval,
    review: unconfirmedRemoval,
    access_retained: { tone: 'ok', label: 'Доступ сохранён' },
    oauth_revoked: { tone: 'action', label: 'Доступ amoCRM отозван' },
    superseded: { tone: 'off', label: 'Сигнал устарел' },
    confirmed: { tone: 'off', label: 'Удаление подтверждено' },
    unknown: unconfirmedRemoval,
  },
  installation_lifecycle: {
    current: { tone: 'ok', label: 'Текущая' },
    removed: { tone: 'off', label: 'Удалена' },
  },
  installation_event: {
    unknown: { tone: 'unknown', label: 'История не подтверждена' },
    installed: { tone: 'ok', label: 'Установка' },
    reinstalled: { tone: 'ok', label: 'Повторная установка' },
    reauthorized: { tone: 'ok', label: 'Повторная авторизация' },
    uninstalled: { tone: 'off', label: 'Удаление' },
  },
  installation_authorization: {
    authorized: { tone: 'ok', label: 'Авторизована' },
    reauth_required: { tone: 'action', label: 'Нужна повторная авторизация' },
    disabled: { tone: 'off', label: 'Отключена' },
    unknown: { tone: 'unknown', label: 'Нет сведений об авторизации' },
  },
  installation_activation: {
    activated: { tone: 'ok', label: 'Активирована' },
    pending: { tone: 'attention', label: 'Ожидает активации' },
    unavailable: { tone: 'unknown', label: 'Нет сведений об активации' },
  },
  external_stage: {
    started: { tone: 'attention', label: 'Активация начата' },
    installed_reported: { tone: 'ok', label: 'Активирована по данным виджета' },
  },
  external_link: {
    unlinked: { tone: 'unknown', label: 'Связь не проверена' },
    matched: { tone: 'attention', label: 'Совпадает ID аккаунта' },
    verified: { tone: 'ok', label: 'Связь с аккаунтом проверена' },
    conflict: { tone: 'action', label: 'Нужно сверить аккаунт' },
  },
  external_collection: {
    fresh: { tone: 'ok', label: 'Актуально' },
    partial: { tone: 'attention', label: 'Частично' },
    stale: { tone: 'attention', label: 'Устарело' },
    unavailable: { tone: 'error', label: 'Источник недоступен' },
    unknown: { tone: 'unknown', label: 'Нет данных' },
  },
  external_receiver: {
    enabled: { tone: 'ok', label: 'Приём включён' },
    disabled: { tone: 'off', label: 'Приём отключён' },
  },
  external_failure: {
    forbidden: { tone: 'attention', label: 'Недостаточно прав в amoCRM' },
    timeout: { tone: 'attention', label: 'Истекло время ожидания' },
    unavailable: { tone: 'error', label: 'Сбой источника' },
    incomplete: { tone: 'attention', label: 'Получены неполные данные' },
  },
  installation_contact: {
    not_entered: { tone: 'off', label: 'не введён' },
    unavailable: { tone: 'unknown', label: 'Нет данных' },
  },
  installation_deal: {
    unavailable: { tone: 'unknown', label: 'Нет данных' },
    pending: { tone: 'attention', label: 'Ожидает создания' },
    deal_tariff_unknown: { tone: 'attention', label: 'Тариф не определён' },
    reconciling: { tone: 'attention', label: 'Уточняем наличие сделки' },
    failed: { tone: 'error', label: 'Ошибка создания сделки' },
    skipped: { tone: 'off', label: 'Без сделки' },
  },
  product_attention: {
    no_known_issues: { tone: 'ok', label: 'Нет известных проблем' },
    connection: { tone: 'error', label: 'Нет связи' },
    activation: { tone: 'attention', label: 'Мало записанных активаций' },
    installation_link: { tone: 'action', label: 'Нет ссылки на установку' },
    instruction_link: { tone: 'action', label: 'Нет инструкции' },
  },
  product_line: {
    FREE: { tone: 'ok', label: 'FREE' },
    TOP: { tone: 'attention', label: 'TOP' },
    PRO: { tone: 'action', label: 'PRO' },
    uncategorized: { tone: 'off', label: 'Без категории' },
  },
  client_classification: {
    'Свободный клиент': { tone: 'off', label: 'Свободный клиент' },
    'Клиент партнёра': { tone: 'attention', label: 'Клиент партнёра' },
    'Наш клиент': { tone: 'ok', label: 'Наш клиент' },
    'Запрет работы': { tone: 'off', label: 'Запрет работы' },
    unknown: { tone: 'unknown', label: 'Не указано' },
  },
  client_classification_change: {
    manual: { tone: 'off', label: 'Вручную' },
    subscription: { tone: 'off', label: 'По подписке' },
    widget_tariff: { tone: 'off', label: 'По тарифу amoCRM' },
    technical_tariff_detected: { tone: 'off', label: 'Обнаружен технический тариф amoCRM' },
    ordinary_tariff_detected: { tone: 'off', label: 'Обнаружен обычный тариф amoCRM' },
  },
  client_data: {
    receiving: { tone: 'ok', label: 'Получаем данные' },
    no_data: { tone: 'error', label: 'Нет актуальных данных' },
    blocked: { tone: 'off', label: 'Запрет работы' },
    unknown: { tone: 'unknown', label: 'Нет данных' },
  },
  client_renewal: {
    direct: { tone: 'attention', label: 'Продлевает напрямую' },
    partner: { tone: 'ok', label: 'Продлевает через партнёра' },
  },
  partner_widget: {
    current: { tone: 'ok', label: 'Стоит' },
    removed: { tone: 'off', label: 'Был раньше' },
    unknown: { tone: 'unknown', label: 'Неизвестно' },
  },
  license_renewal: {
    direct: { tone: 'ok', label: 'напрямую' },
    partner: { tone: 'attention', label: 'через партнёра' },
    unknown: { tone: 'unknown', label: 'неизвестно' },
  },
  installation_review: {
    reviewed: { tone: 'ok', label: 'Проверена' },
    unreviewed: { tone: 'attention', label: 'Не проверена' },
  },
  product_availability: {
    draft: { tone: 'off', label: 'Черновик' },
    pilot: { tone: 'attention', label: 'Пилот' },
    active: { tone: 'ok', label: 'Доступен' },
    archived: { tone: 'off', label: 'Архив' },
  },
  product_trial: {
    none: { tone: 'off', label: 'Отключён' },
    free: { tone: 'ok', label: 'Бесплатный' },
    once: { tone: 'attention', label: 'Однократный пробный период' },
  },
  product_access: {
    trial: { tone: 'attention', label: 'Trial' },
    active: { tone: 'ok', label: 'Действует' },
    inactive: { tone: 'off', label: 'Не действует' },
  },
  subscription_status: {
    active: { tone: 'ok', label: 'Действует' },
    suspended: { tone: 'error', label: 'Приостановлена' },
    expired: { tone: 'off', label: 'Срок истёк' },
    revoked: { tone: 'off', label: 'Снята' },
    awaiting_users: { tone: 'attention', label: 'Ожидает данных о пользователях' },
  },
  product_access_source: {
    subscription: { tone: 'ok', label: 'Подписка аккаунта' },
    own_trial: { tone: 'attention', label: 'Пробный период' },
    free: { tone: 'ok', label: 'Бесплатный доступ' },
    own_paid: { tone: 'ok', label: 'Оплата продукта' },
    manual: { tone: 'ok', label: 'Ручное назначение' },
    none: { tone: 'off', label: 'Нет источника' },
  },
}

export const employeeRoleLabels: Record<string, string> = {
  admin: 'Администратор',
  operator: 'Оператор',
  viewer: 'Наблюдатель',
}

export const problemCodes = [
  'reauth_required',
  'webhook_error',
  'job_failures',
  'missing_credentials',
  'disabled',
  'source_unavailable',
] as const

export function lookupState(domain: StateDomain, canonical: string | null | undefined): StateEntry {
  if (!canonical) {
    return unknownEntry
  }
  return dictionaries[domain][canonical] ?? { tone: 'unknown', label: unknownEntry.label }
}

export function isKnownState(domain: StateDomain, canonical: string): boolean {
  return Object.prototype.hasOwnProperty.call(dictionaries[domain], canonical)
}
