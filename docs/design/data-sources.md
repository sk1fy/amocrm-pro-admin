# Поле интерфейса → источник данных → API

Обязательная таблица. Любое новое поле интерфейса добавляется сюда до реализации.
Столбец «Core admin read» — endpoint нового listener в `amocrm-pro`
(см. [admin-api.md](admin-api.md)); «Admin API» — endpoint этого репозитория.
Все таблицы — Core PostgreSQL, если не указано иное. Секретные колонки
(`client_secret_ciphertext`, `access_token_ciphertext`,
`refresh_token_ciphertext`, `webhook_key_hash`, `webhook_key_ciphertext`,
ключи шифрования, `ENCRYPTION_KEYS`) не читаются ни одним endpoint.

## Вход сотрудника

Сотрудник вводит email и пароль. Core Admin отправляет их в
`POST /api/v1/auth/login`, кабинет менеджеров — в
`POST /api/v1/managers/auth/login`. Видимость пароля и индикатор отправки
управляются в браузере. Переключатель «Запомнить устройство» выключен
по умолчанию. Под подписью показана подсказка «Сохранить вход с этого
устройства».
Форма кабинета менеджеров отправляет его значение как `remember_device`.
Admin хранит выбранный режим в записи сессии и сообщает в профиле
`tracks_activity`. Сигнал к API возникает после действия в видимой
вкладке.

## Выбор кабинета и демонстрация для менеджеров

Выбор `core-admin`, `managers` или `partners` хранится в форме входа.
Состояние подготовки кабинета партнёров задано в интерфейсе.

| Поля демо | Источник |
| --- | --- |
| Установки | `frontend/src/features/managers/fixtures.ts` |
| Клиенты, активность, часовой пояс, продление amoCRM | `clientDirectory.ts` и состояние аккаунта |
| Установки, активации, ссылки и тарифы каталога | `widgetCatalog.ts`, очередь установок и черновики |
| amoМаркет, текущие и удалённые виджеты по аккаунтам | `marketFixtures.ts` и черновики справочника |
| Время установки, контакт, отметки и сделка | Вымышленные записи установок |
| Статус, лицензия, пользователи, бонусы и подписка | Вымышленные записи аккаунтов и установок |
| Примечание и действия в карточке | Локальное состояние демо |
| Портрет, звонки, дубли, этапы воронок, события | Вымышленные данные карточки |
| Ниша, сайт, бюджет, оценка amoCRM и роли людей | Справочники демо и локальные изменения в карточке |
| Шкалы FREE и TOP | Демо-установки, срок TOP и размер каталога |
| Шкала PRO | Отметки «пользуется» по демо-предложениям PRO |
| Оценка телефонии | Вымышленные данные аудита |
| Вопросы, лидеры, категории и порядок тем | Начальный шаблон демо и общие правки кабинета |
| Ответы, заметки и этапы работы по теме | Локальные данные конкретной карточки |
| Пользователи, компании и виджеты сторонних поставщиков | Вымышленные данные карточки |
| Контакты установки, черновики и реквизиты | Локальное состояние карточки |
| Партнёры, счета, оплаты, события и сотрудники | Тот же набор вымышленных записей |
| Показатели и график статистики | Вымышленные значения в компоненте статистики и файле тестовых данных |
| Раздел и ID карточки клиента | Параметры URL `section` и `client` |
| Поиск, фильтры и отметки проверки установок | Локальное состояние браузера |

## Аккаунт

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| `account_id` | `installations.account_id` (GROUP BY) | `GET /admin/v1/accounts` | `GET /api/v1/accounts`, `GET /api/v1/accounts/{id}` | новый |
| Домены | `array_agg(DISTINCT installations.account_domain)` | там же | там же | новый |
| Число подключений и разбивка по состояниям | `count(*)`, `count(*) FILTER (WHERE status=…)` | там же | там же | новый |
| Последняя активность | `max(installations.updated_at)` | там же | там же | новый |
| Агрегированное состояние | вычисляется в Admin API по [states.md](states.md) | — | там же | новый |
| Происхождение (`real`/`fixture`) | `installations.settings->>'origin'` = `fixture` | там же | там же | новый |
| Проблемы аккаунта, фильтр `problem` и счётчики «Требуют внимания» | вычисляются в Admin API из подключений (статус, webhook, авторизация, failed/dead jobs за 24 ч) | `GET /admin/v1/accounts` отдаёт `webhook_status`, `authorization_state`, `recent_failed_jobs` и `total` | `GET /api/v1/accounts?problem=`, Обзор | новый |
| Рекомендуемое действие по типу проблемы | вычисление UI по коду `problem` | — | ссылка `/accounts?problem=` на Обзоре | UI 2026-09-14 |
| Подписка: `plan`, `state`, `expires_at`, `capabilities` | адаптер `SubscriptionBackend.GetSubscription`; fixture — `Subscriptions` для 91000001/91000002/91000003/91000005 (у 91000004/91000006 факта нет) | Core capability `subscriptions` не объявляет | `GET /api/v1/accounts/{account_id}/subscription` | есть; ADR-0012 |
| Подписка: правило unknown и границы | опрашиваются только бекенды с capability `subscriptions`; пустой `items` — «данные подписки недоступны», не «нет подписки»; `Subscription` не `Grant` | — | там же | есть; ADR-0012 |
| Пользователи amoCRM: `id`, `name`, `is_active`, `is_admin` | amoCRM `GET /api/v4/users` через worker Core (`amocrm.Client.CRMUsers`), снимок в памяти worker 5 минут; не PostgreSQL; fixture — `CRMUsers` для 91000001 (`ok`) и 91000002 (`rate_limited`), остальные аккаунты — `no_authorized_connection` | `GET /admin/v1/accounts/{account_id}/crm-users` (listener worker `ADMIN_CRM_HTTP_ADDRESS`) | `GET /api/v1/accounts/{account_id}/crm-users` | новый; ADR-0020 |
| Пользователи amoCRM: состояние чтения, подключение, `fresh_until`, `retry_after_seconds`, `total` | `internal/admincrm` Core: выбор активной установки с OAuth credentials, классификация отказа amoCRM | там же | там же | новый; ADR-0020 |
| Email, телефоны, группы и права пользователей amoCRM | не читаются: персональные и избыточные данные без решения о доступе | — | — | вне объёма ADR-0020 |
| Кто установил и телефон из формы | В кабинете менеджеров Platform хранит ID и email установщика и контакт активации у эпизода | — | Список установок менеджеров | ADR-0052 |

## Подключение (installation)

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| Итог подключения `connection_health` и причины | вычисление UI из Observation карточки ([ADR-0015](../adr/0015-connection-diagnostics-ux.md)) | — | карточка подключения | UI 2026-09-14 |
| Вкладки `section` включая «Технические данные» (`tech`) | те же Observation карточки: UUID, версии, source, Grafana/Loki | — | карточка подключения `?section=tech` | UI 2026-09-14 |
| Webhook: последняя успешная сверка регистрации | `webhook_checked_at`, только при `status=active` и отсутствии `webhook_last_error`; иначе время сверки без слова «успешная». Это не проверка доставки. Ожидаемые vs зарегистрированные события не показываются: в API карточки нет пары expected/registered | там же | карточка, вкладка Webhook | уточнено 2026-09-20 |
| Длительность последнего синка | вычисление UI: `last_success_at − last_event_at`, только если интервал > 0 и ≤ 24 ч; иначе поле скрыто | `activity/status` | карточка Activity и настройки | UI 2026-09-14 |
| `installation_id`, `integration_id`, `account_id`, `account_domain` | `installations` | `GET /admin/v1/installations`, `GET /admin/v1/installations/{id}` | `GET /api/v1/connections/core/{id}` | новый |
| Состояние подключения | `installations.status` | там же | там же | новый |
| `installed_by` | `installations.installed_by` | там же | там же | новый |
| Даты создания/обновления | `installations.created_at/updated_at` | там же | там же | новый |
| Webhook: состояние, события, `checked_at`, `last_error` | `installations.webhook_status`, `webhook_settings`, `webhook_checked_at`, `webhook_last_error` | там же | там же | новый |
| Webhook: адреса локального реестра владения (число, без URL) | `installation_webhook_destinations` (миграция 000015), `count(*)`; реестр может содержать намерение до внешней регистрации и не заполняет старые регистрации автоматически. Ноль не доказывает отсутствие webhook в amoCRM; неизвестное значение остаётся `null` | там же | там же, совместимое поле `confirmed_destinations` | уточнено 2026-09-20 |
| Авторизация: наличие, `expires_at`, `credential_version` (колонка `token_version`), `refreshed_at`, `key_version`, lease активна | `oauth_credentials` (без `*_ciphertext`) | там же | там же | новый; JSON-ключ `credential_version`, чтобы не содержать подстроку `token` |
| Авторизация: результат проверки к amoCRM | внешний вызов через `amocrm.Client` в worker/Gateway | `POST /admin/v1/installations/{id}/commands/check` | операция | есть |
| Гранты сервисов интеграции | `integration_services` | вложено в installation/integration | там же | новый |
| Activity pilot | `activity_pilots.enabled` | вложено в `GET /admin/v1/installations/{id}` | там же | новый |
| Activity доставка команд | `activity_command_receipts` ⋈ `activity_command_outbox` (`action`, `target`, `status`, `attempts`, `error_code`, `created_at`) — то же, что `activitybridge.ListDeliveries` | `GET /admin/v1/installations/{id}/activity/deliveries` | там же | новый (переиспользовать `ListDeliveries`/`InspectDelivery`) |
| Activity синхронизация (`SyncStatus`) | CRM Events `Status`; unix 0 → `null`; неизвестный state → `unknown`+`raw`. `not_enabled` — отдельное состояние, не «нулевая активность» | `GET /admin/v1/installations/{id}/activity/status` | `GET …/activity/status`, карточка `activity_sync` | есть |
| Activity настройки | Activity `Settings` + `updated_at` unix (0 = defaults never saved) | `GET /admin/v1/installations/{id}/activity/settings` | `GET …/activity/settings`; команда `activity-configure` | есть |
| Activity панели и сотрудники | Activity `ManagedPanel` / users; без `view_key`/`share_url` | `GET …/activity/panels`, `…/panels/{id}`, `…/employees` | те же пути Admin API | есть |
| Lead-status правила | `lead_status_workflow_rules`, CAS revision | `GET …/lead-status/rules` | `GET …/lead-status/rules`; команда `lead-status-configure` | есть |
| Lead-status запуски | `workflow_runs`, skip/error reason, effect | `GET …/lead-status/runs` | `GET …/lead-status/runs` (`operations:read`) | есть |
| Настройки установки `settings` | `installations.settings` | не выводить целиком; только `origin` | — | решение о редакции отдельно |

## Интеграция

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| `id`, `code`, `client_id`, `status`, `redirect_uri`, `webhook_events`, даты | `integrations` (без `client_secret_ciphertext`) | `GET /admin/v1/integrations`, `GET /admin/v1/integrations/{id}` | `GET /api/v1/integrations`, `GET /api/v1/integrations/core/{id}` | новый |
| Каталог: хост редиректа и число событий webhook | `redirect_uri` (host, полный URL в `title`); `webhook_events` — счётчик с раскрытием по сущностям | там же | каталог `/widgets`, карточка интеграции | UI 2026-09-14 |
| Версия ключа секрета и дата ротации | `integrations.client_secret_key_version`, `updated_at` | там же | там же | новый; сам секрет не читается |
| Сервисы и гранты | `integration_services` | там же | там же | новый |
| Счётчики подключений по состояниям | `installations` GROUP BY `integration_id, status` | там же | там же | новый |
| `settings` интеграции | `integrations.settings` | не выводить до отдельного решения | — | отложено |

## Задачи и попытки

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| Job: `id`, `installation_id`, `account_id`, `type`, `status`, `priority`, `attempts`, `max_attempts`, `run_after`, `last_error_code`, `last_error_message`, даты | `jobs` (без `payload`, `result`, `locked_by`) | `GET /admin/v1/jobs`, `GET /admin/v1/installations/{id}/jobs` | `GET /api/v1/operations/jobs`, таблица задач, ссылка на подключение | новый |
| Длительность задачи в таблице | `finished_at - created_at`; без `finished_at` — «—» | те же поля job | таблица задач, карточка задачи | UI 2026-09-14 |
| Карточка задачи: безопасные поля, попытки, ссылка на подключение | job + `GET …/jobs/{backend}/{id}` (`attempts`); `payload`/`result` не показываются | `GET /admin/v1/jobs/{id}` | `GET /api/v1/operations/jobs/{backend}/{id}` | UI 2026-09-14 |
| Job: инициатор и ресурс (`actor_type`, `actor_id` — ID пользователя amoCRM, `resource_type`, `resource_id`) | `jobs` (миграция 000002) | там же | там же | новый |
| Попытки: `attempt`, `worker_id`, `started_at`, `finished_at`, `outcome`, `error_code`, `error_message`, `duration_ms` | `job_attempts` | `GET /admin/v1/jobs/{id}` | `GET /api/v1/operations/jobs/core/{id}` | новый |
| Размер очередей по состояниям | `jobs` GROUP BY `status` (или метрики backlog) | `GET /admin/v1/jobs/summary` | Обзор | новый; согласовать с `jobs.BacklogMetrics` |
| Workflow/эффекты lead-status | `workflow_runs`, `outbound_effects` | `GET …/lead-status/runs` | история на экране настроек | есть |

## История

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| Аудит Core по установке/интеграции | `audit_log` (`installation_id`, `object_type`, `object_id`, `actor_type`, `actor_id`, `action`, `metadata`, `correlation_job_id`, `created_at`) | `GET /admin/v1/audit?installation_id=&object_type=&object_id=` | вкладка История, карточка интеграции | новый; `metadata` уже без секретов (runbook integrations); `correlation_job_id` — ссылка на job |
| Аудит действий сотрудников | admin DB `admin_audit_log` | — | `GET /api/v1/system/audit` | новый |
| Фильтр аудита по сотруднику | admin DB `employees` (id, name, email) | — | `GET /api/v1/system/employees` → query `employee_id` аудита | UI 2026-09-14 |
| Подпись действия аудита | словарь UI `auditLabel`; фильтр `action` как точное значение API | — | query `action` | UI 2026-09-14 |

## Система

| Поле | Источник | Core admin read | Admin API | Статус |
| --- | --- | --- | --- | --- |
| Реестр: `backend`, `kind`, `display_name`, `products` | конфигурация `deploy/backends.yaml` + `Descriptor`/продукты адаптера | `GET /admin/v1/backend` даёт `backend` | `GET /api/v1/system/backends`, `items[]` | есть |
| Реестр: `status` (`available`/`unavailable`/`unknown`) | `catalog.Registry.Probe`: кеш 10 с, персональный таймаут `Descriptor().Timeout` (запас 5 с) | — | там же | есть; `degraded` зарезервирован, [states.md](states.md) |
| Реестр: `contract_version`, `revision` | `Descriptor().ContractVersion`; после успешного `Health` — `health.revision` | `GET /admin/v1/backend` (`contract_version`, `revision`) | там же | есть; ADR-0011 |
| Реестр: `adapter_capabilities[]`, `backend_capabilities[]` | `Capabilities().Names()`; `health.capabilities` последнего успешного ответа | `GET /admin/v1/backend` (`capabilities`) | там же | есть; ADR-0011 |
| Реестр: `observed_at`, `checked_at`, `error{code,message}` | `observed_at` — последний успешный ответ (переживает отказ, может быть `null`), `checked_at` — последняя проба, `error` — безопасная ошибка | — | там же | есть |
| Реестр: таблица vs карточка | таблица: имя, тип, статус, контракт, последняя проверка, ошибки; ревизия SHA, возможности, продукты, компоненты JSON — карточка | — | там же | UI 2026-09-14 |
| Компоненты Activity/CRM Events (режим, readiness) | management `GET /components`, `GET /components/activity/ready` — другой listener | `health.components` из `GET /admin/v1/backend` | там же | новый; management порт наружу не открывать |
| Сотрудники, роли, статусы | admin DB `employees` | — | `GET/POST/PATCH /api/v1/system/employees` | новый |
| Сессии | admin DB `sessions` | — | `GET /api/v1/me/sessions`, `DELETE …/{id}` | новый |
| Каталог продуктов | конфигурация `deploy/backends.yaml` + `services.Components()` Core | `GET /admin/v1/backend` | `GET /api/v1/catalog` | новый |

## Правила заполнения

- «Статус» — `есть`, `новый` или `UI YYYY-MM-DD` (реализовано;
  `новый` — поле админки, которого не было в публичном API Core),
  `отложено` (с причиной), `не в этапах` (нет источника).
- Поле без строки в таблице не реализуется.
- Если источник — вычисление, указать формулу словами или SQL-агрегат.
- Для каждого показателя статистики добавляются столбцы «формула»,
  «период», «свежесть».

### Исправления после проверки этапа 1

- Продукт аккаунта: `AccountInstallation.grants` Core, только `enabled=true`;
  код сервиса каталога, а не код OAuth-интеграции.
- Ошибки задач в карточке: `InstallationSummary.recent_failed_jobs` Core;
  одинаковое окно 24 часа для списка и карточки.
- Факты OAuth карточки: исходный `Authorization` Core, включая `unverified`,
  наличие credentials, сроки и версии; не конструируются из одного state.
- Задачи аккаунта: Admin `/accounts/{account_id}/jobs`, слияние списков
  задач подключений; `backend` у каждой строки берётся из адаптера.
- Подключения интеграции: список аккаунтов с `integration_id` и `backend`.

## Управление

| Поле | Источник |
| --- | --- |
| Операции, инициатор, команда, state/result | admin DB operations, через /operations/admin |
| Результат Core-команды | Core command receipt, без повторной отправки |
| authorization_check.classification/observed_at | Подтверждённый результат последней check-квитанции; внешний вызов worker |
| authorization_check.freshness | Core: stale после 90 минут; Admin fallback 15 минут для старого Core |
| job.retry_allowed | Core policy: allowlist + состояние job/установки/интеграции |
| delivery.retry_allowed | failed и возраст менее 7 суток; Core дополнительно сверяет owner |
| oauth_start_url после revoke | Ответ Core, публичная OAuth start ссылка |
| webhook_error при partial uninstall | Редактированный результат worker Core |
| request_key lookup | Индекс идемпотентности Admin; тело команды не требуется |

Секрет интеграции передаётся только при create/rotate-secret. Его текущее
значение не читается, не показывается и не сохраняется в истории операций.

Состояние задачи после команды с `outcome=queued` — отдельный Observation
из `GET /api/v1/operations/jobs/{backend}/{job_id}`. `job_id` берётся из
безопасного результата операции; подтверждение постановки не означает
успешного выполнения.

## Activity, статистика, представления

Все агрегаты статистики — один snapshot с общим `observed_at`. Окно
выбранного `period` (`24h`/`7d`/`30d`; по умолчанию `7d`, как в Core)
применяется к показателям периода; `queues` и `sync_problems` считаются
по фиксированным 7 суткам независимо от `period` (см. таблицу). `null`
и `0` различны. Интерфейс (Обзор, «Аккаунты показателя») по умолчанию
использует `24h` и всегда передаёт `period` явно; `7d` — умолчание
Admin API при отсутствии параметра, совпадающее с Core.
История подключений до включения сбора не реконструируется:
`connected`/`disconnected` только по `audit_log` с момента появления
Core admin.

| Поле | Формула | Период | Свежесть | Источник | Admin API |
| --- | --- | --- | --- | --- | --- |
| Подключения по коду интеграции и состоянию | `COUNT(*)` snapshot `installations` GROUP BY `integrations.code`, `installations.status`; продукт — код интеграции, без гранта сервиса | текущий снимок | `observed_at` запроса | `GET /admin/v1/stats` | `GET /api/v1/stats` |
| Новые подключения | `COUNT(DISTINCT installation_id)` audit `installation.authorized` в окне | 24h/7d/30d | там же | там же `connected` | там же |
| Отключения | `COUNT(DISTINCT installation_id)` disable/uninstall/revoke в окне | 24h/7d/30d | там же | `disconnected` | там же |
| Активные аккаунты | distinct `account_id` с job или updated_at в окне | 24h/7d/30d | там же | `active_accounts` | там же |
| Последнее использование | `max(installations.updated_at, jobs.updated_at)` в окне; не `used_widget_tokens` | 24h/7d/30d | там же | `last_use_at` | там же |
| Ошибки задач | `COUNT` jobs failed/dead в окне | 24h/7d/30d | там же | `job_errors` | там же |
| Задержка p50 | percentile `job_attempts.duration_ms`; нет попыток → `null` | 24h/7d/30d | там же | `latency_p50_ms` | там же |
| Очереди | `COUNT(*)` jobs за `updated_at > now() - interval '7 days'` GROUP BY type, status | фиксированные 7 суток | там же | `queues[]` | там же |
| Проблемы авторизации | `COUNT(*)` installations `status='reauth_required'` только; `missing_credentials` не входит | текущий снимок | там же | `auth_problems` | список `/stats/accounts?metric=` |
| Проблемы синхронизации | `COUNT(DISTINCT installation_id)` по `activity_command_outbox.status='failed'` × receipts; Core-видимый сбой доставки (не полный CRM Events Status) | фиксированные 7 суток, выбранный `period` не влияет | там же | `sync_problems` | там же |
| Сохранённые представления | admin DB `saved_views` | — | запись | — | `GET/POST/PATCH/DELETE /api/v1/views` |
| Grafana/Loki | env `GRAFANA_BASE_URL`/`LOKI_BASE_URL`; id только в query URL | интервал UI | конфиг процесса | — | поле `observability` в `/system/backends` |

## Реестр, подписки, наблюдаемость, retention

Реестр бекендов и подписки описаны в таблицах выше; эксплуатационные
артефакты:

| Поле / артефакт | Источник | Admin API / команда | Статус |
| --- | --- | --- | --- |
| Метрики HTTP | `platform/metrics`: `route` (шаблон chi), `method`, `status` | `/metrics` на management listener (только внутренняя сеть) | ADR-0013 |
| Метрики бекендов | `ObserveBackendProbe`: `outcome`, `up`, время последнего ответа | там же | ADR-0013 |
| Retention/prune | аудит 365 суток, терминальные операции 180, истёкшие/отозванные сессии 30 | `admin-cli prune` (dry-run по умолчанию, `--confirm`); миграция `000006_retention_indexes` | ADR-0014 |
| Backup/restore | `pg_dump --format=custom`; проверка в черновую БД | `make backup-db`, `make restore-check RESTORE_CONFIRM=restore-check` | [operator.md](../runbooks/operator.md) |
| Нагрузка больших списков | fixture 10⁴/10⁵ аккаунтов, EXPLAIN Core admin read | `make bench-admin` | [stage-4-load-2026-09-13.md](../reviews/stage-4-load-2026-09-13.md) |

Политика labels: только конечные значения; ID аккаунтов, установок,
сотрудников, job и сессий, email, домены и request id запрещены
([ADR-0013](../adr/0013-admin-metrics.md)).

### Код обращения при отказе входа

Источник: `error.request_id` или `X-Request-ID` ответа Admin API.
Показывается только с сообщением временной недоступности на экране входа.
При сетевом отказе без ответа код обращения отсутствует.

## Актуальность установок (2026-09-19)

| Поле | Источник | Правило |
| --- | --- | --- |
| summary.authorization_check | Core installation_checks + receipt | Только текущая версия credentials и состояние |
| classification | Завершённый Core check | Не выводится из active |
| observed_at проверки | Время фактической попытки | Отдельно от HTTP снимка |
| freshness проверки | Core на чтении | 90 минут, включительно на границе |
| fresh_for_seconds | Core connectioncheck.FreshFor | 5400, UI только показывает |
| stats.verification.unverified | Core aggregate | active, unknown или stale |
| stats.verification.temporary_errors | Core aggregate | active, network/429/internal |
| Обновлено | Query dataUpdatedAt | Время получения backend-снимка браузером |

Новое поле optional. Старый Core без него совместим; в списке это unknown,
в карточке доступна прежняя ручная квитанция. Unknown нового Core не включает
fallback, поэтому старая ошибка после новой OAuth-сессии не возвращается.
Недоступный Core помечает его факты unavailable. См.
[ADR-0017](../adr/0017-connection-state-freshness.md).

## Распределение (РС-09)

Все факты читает владелец Core; админка не подключается к чужим БД.

| Поле | Источник | Core admin API | Admin API |
| --- | --- | --- | --- |
| module_enabled, paused | Capability и scoped admission Core | GET installations/{id}/distribution | GET connections/{backend}/{id}/distribution |
| authorization_state, webhook_state, checked_at | Текущая установка Core | там же | там же |
| binding id/company/state/revisions/mapped_employees/service_authorized | Связь и grant Core; не runtime readiness | там же | там же |
| events/results states и oldest_pending_at | Durable outboxes Core | там же | там же |
| operations counts, historical_gaps | Операции/сверка Core | там же | там же |
| team_queue_state | В Core не наблюдается; unknown | там же | там же |
| kind/id/state/created_at/error_code | Safe trace Core | GET distribution/trace | GET distribution/trace |
| message/event/operation/correlation/causation/lead IDs | Связи safe trace Core | там же | там же |
| result_version/effect/evidence/attempts | Редактированные факты Core | там же | там же |
| Результат проверки: assignment_state, external_effect_state, evidence | Квитанция Core команды distribution-reconcile; только известные коды, остальные unknown | GET commands/{id} | result операции admin |
| raw | Неизвестное состояние источника | wire state | адаптер |
| observed_at/freshness | Core snapshot/Admin threshold 15 минут | envelope | Observation |
| origin | Тип адаптера; fixture явно помечен | adapter descriptor | summary |

Поиск и курсор живут в URL. Reference — UUID события/операции/запроса,
не произвольный production payload. Counts не сообщают состояние TeamOS.

Состояние команды проверки и состояние назначения показываются отдельно
в квитанции, включая компактный вид. Отсутствующий факт старой квитанции
остаётся unknown; успешный GET не превращает unknown назначения в успех.

## Digital Pipeline (06.10.2026)

`digital_pipeline.inbox` и `digital_pipeline.triggers` — безопасные
счётчики Core admin distribution: вход DP и доставка событий TeamOS.
Каждый содержит states и oldest_pending_at. Admin API передаёт данные
в том же summary с общим observed_at. Отсутствующий блок старого Core
отдаётся как null; он не подтверждает отсутствие событий.

## MVP «Контроля активности 2.0»

Название продукта в списках грантов определяется capability `activity`,
а не кодом интеграции. Источник — `grants[].service` существующих
Core admin → Admin API ответов аккаунта, установки и интеграции.
`grants[].state` показывает выданный доступ; подтверждённый пустой массив
означает «Нет грантов». Core admin v1 требует массив `grants`; неизвестное
поле старого/неполного frontend-ответа показывается как unknown.
Статус OAuth и pilot не выводятся из гранта.

Ссылка интеграции в идентификации установки берёт `integration_id`
из `GET /api/v1/connections/{backend}/{id}`. Карточка интеграции
показывает отдельно Core `id` и OAuth UUID `client_id` существующего
`GET /api/v1/integrations/{backend}/{id}`. Это публичные идентификаторы;
OAuth credentials и secret остаются на сервере.

## Спокойный интерфейс (2026-11-06)

Новых полей API нет; изменилась подача существующих
([ADR-0021](../adr/0021-calm-interface.md)).

| Поле интерфейса | Источник | Экран |
| --- | --- | --- |
| «Фоновые задачи» по статусам | сумма `queues[].count` по `status` из `GET /api/v1/stats` (UI) | Обзор |
| Очереди по типам, задержка p50, непроверенные и временные ошибки проверок | те же поля `GET /api/v1/stats` | Обзор, «Технические показатели» |
| Число подключений и доменов аккаунта в шапке | `connections[]`, `domains[]` из `GET /api/v1/accounts/{id}` | карточка аккаунта |
| Точка подключения в списке аккаунтов | `connections[].state`, `connections[].authorization_check` | Аккаунты |
| Время обновления страницы и источники в подсказке | время ответа запроса и `sources[].observed_at` | шапки экранов |
| Виджет задачи и объекта истории | `connections[].integration_code` карточки аккаунта по `installation_id`/`connection_id` (UI) | вкладки Операции и История аккаунта |
| Домен аккаунта в подключениях интеграции | `domains[0]` из `GET /api/v1/accounts?integration_id=&backend=` (тот же запрос, что и раньше) | карточка интеграции |
| Названия типов задач | словарь `lib/labels.ts` по `jobs.type` Core; без названия — код | задачи, Обзор |
| Команда в событии операции истории | `metadata.command` и `object_type` события `operation.*` из `GET /api/v1/accounts/{id}/history`; название — подпись кнопки команды, без неё — код | вкладка История аккаунта |

## Менеджерское демо: сессия браузера

Источник всех новых полей — синтетические fixtures и память React;
Admin API, Core и платёжные системы не вызываются (ADR-0023).

| Поля | Источник |
| --- | --- |
| Статус, примечание, подписка TOP, срок, бонусы и их срок, компании | DemoSession.accounts |
| Контакты, роль, отзыв, проверивший, оплаченный срок | DemoSession.rows |
| Основание, сделка, партнёр, пользователи, комментарий продления | форма и событие сессии |
| Сумма счёта, резерв бонусов, состояние, квитанция | DemoSession.invoices |
| Продавец, способ оплаты, плательщик и скачивания | `invoiceFixtures.ts` и демо-счета |
| Поступления, НДС, комиссия, оплаты виджетов | `paymentFixtures.ts` и расчёт журнала |
| Проверка и разбор поступлений | черновики проверки и DemoSession |
| История клиента и автор правки | DemoSession.events |
| Последние 80 событий по аккаунтам | `feedFixtures.ts` и DemoSession.events |
| Рейтинги, недельные графики, тесты и промокоды | `statisticsFixtures.ts` и журналы оплат |
| Имя, демо-телефон, дата добавления, блоки доступа | DemoSession.staff |
| Категория, отметка и тема виджета amoМаркета | общий справочник черновиков |
| Присутствие виджета в аккаунте | `marketFixtures.ts` |
| Линейка, тест, цена и архив виджета | настройки демо-каталога |
| Очередь авторизации | явный needsAuthorization синтетической установки |
| PRO, бонусы, промокоды, заявки, реквизиты партнёра | локальная партнёрская сессия |
| Контакты, последний платёж, установки и вход партнёра | `partnerDirectory.ts` и демо-справочник |
| Запросы на оплату партнёром и решения | `partnerDirectory.ts` и общие черновики |
| Установки в кабинете, срок теста и цена партнёра | `partnerCabinetState.ts`, каталог и данные демо-установок |
| Резерв бонусов, оплата и срок после продления | локальный журнал заказов партнёра |

Фильтр amoМаркета и карточка клиента используют одну таблицу присутствия.
Изменённое сопоставление видно в портрете соответствующего аккаунта.

Ссылки на справочники сохраняют открытые фильтры и сортировку в URL.
Изменения самих данных остаются в памяти вкладки.

Черновики кабинета, решения по запросам и остатки бонусов доступны в обеих
ролях в пределах вкладки. Оплата из кабинета списывает бонусы партнёра и
попадает в журнал его операций. Клиентские счета используют бонусы
аккаунта и свою историю оплат.

## Рабочий вход менеджеров

| Поле | Источник |
| --- | --- |
| Email для входа | Ввод сотрудника. Admin сопоставляет нормализованный email с `employees.email`. |
| Пароль для входа | Ввод сотрудника. Admin проверяет хеш в `employees.password_hash`. |
| Имя сотрудника | `ManagerMe.name` из `employees.name` в Admin. |
| Права | `ManagerMe.grants` из `manager_grants` в Admin. |

## Состояние менеджерской команды

`GET /api/v1/managers/operations/{id}` проверяет владельца по intent,
сохранённому в PostgreSQL Admin. Исход и метаданные операции загружаются
из Platform по тому же ID. Если receipt ещё нет, исход неизвестен.

## Рабочая очередь установок

| Поле | Источник |
| --- | --- |
| Дата и вид эпизода, продукт и линейка, ID amoCRM | Platform `/installations`: `installed_at`, `kind`, `product_name`, `product_line`, `amo_account_id` |
| Поддомен, имя, классификация, часовой пояс | `account_domain`, `account_name`, `account_classification`, `account_time_zone` из профиля и наблюдения аккаунта Platform. Смещение рассчитывается на время снимка. |
| Обе ссылки на карточку клиента | `account_id` строки и параметры очереди из текущего URL |
| Счётчики и курсор | `summary` и `next_cursor` относятся к выбранной выборке. Счётчики вкладок описаны в разделе [«Состояние в очереди установок»](#состояние-в-очереди-установок). |
| Контакт активации | Platform `contact` хранится у эпизода. Для трёх виджетов Ракурса имя и телефон берутся из формы, email — из профиля активировавшего пользователя. |
| Email установщика | Platform `installer_email` хранится у эпизода. Core получает его по ID установщика из OAuth. |
| Клиенты по телефону активации | Platform считает уникальные доступные аккаунты по точному номеру подтверждённого контакта. Поиск получает ID видимого эпизода и возвращает телефон для подписи фильтра. |
| Сделка в rakurscrm | Platform `deal`: состояние серверной задачи, подтверждённая ссылка, срок и возможность повторить. |
| Тариф и причина ожидания сделки | Platform `deal.reason`. Через 24 часа ожидания Platform возвращает `deal_tariff_unknown`, при пропуске из-за технического тарифа — `deal_technical_account`. Оба значения используются в очереди и карточке клиента. |
| Кто проверил и когда | `review.reviewed_by` и `review.reviewed_at` эпизода. Admin добавляет имя сотрудника, если оно доступно. |
| Статус установки и технические сведения | Поля строки Platform, включая `access`, в раскрываемых подробностях. |

Поиск на Platform охватывает ID amoCRM, текущий домен, отображаемое название
аккаунта, код или название виджета, имя, email и телефон из активации.
Наблюдения `observed` доступны в списках без фильтра проверки.
Дата такого наблюдения обозначает регистрацию в Core.

## Рабочий список клиентов и карточка

| Поле | Источник |
| --- | --- |
| Список, итог, курсор, снимок | Platform `/accounts` и `/accounts/search` |
| Сводка и разбивка | Platform `summary.overview` по всем доступным аккаунтам на дату снимка |
| Часовой пояс списка | То же наблюдение идентичности Core, что в «Установках» |
| Категории виджетов | Категории текущих виджетов из каталога Platform. В списке клиентов значение `widget_tariffs=trial` обозначает «Без категории». |
| Статус виджета аккаунта | `access.active` и `access.source` из Platform. Trial показывается при активном доступе с источником `own_trial`. |
| Принадлежность и партнёр | Версионный профиль Platform. Название партнёра задаёт менеджер. |
| Способ продления в списке клиентов | `renewal_channel` из Platform. Берётся из последнего увеличения оплаченного срока в истории amoSTART. |
| «Данные обновлены» | `active_users.observed_at`, время последнего полученного списка пользователей |
| Название, домены, классификация, заметка, версия профиля | Platform `/accounts/{id}` |
| Последнее изменение статуса и его причина | `classification_change` из Platform `/accounts/{id}`. Причина предоставляется для изменений по тарифу виджета. |
| Прогноз смены статуса при выдаче TOP | `classification` и `technical_tariff` из Platform `/accounts/{id}`. `technical_tariff` появляется после первого наблюдения тарифа виджетом. |
| Дата обновления данных аккаунта в шапке | Последняя дата наблюдения идентичности, пользователей или лицензии либо последней успешной проверки этих данных из `/accounts/{id}` |
| Смещение от Москвы в шапке | `time_zone` из `/accounts/{id}`. Смещение рассчитывается на момент показа. При совпадении с Москвой метки нет |
| Точка рядом с названием и подпись amoSTART | Точка отмечает наличие `identity_observed_at`. Время amoSTART берётся из `amostart.observed_at` или наблюдения `license` с тем же источником |
| Выбор статуса и имя партнёра | `PATCH /accounts/{id}/profile` с `clients.write`, версией, причиной и ключом идемпотентности; четыре значения, имя партнёра требуется для «Клиент партнёра» |
| Лицензия amoCRM, amoSTART, число активных пользователей | Наблюдения Platform со статусом, источником и датой |
| Статус лицензии amoCRM и дата пробного периода | `amo_license_status` из `/accounts/{id}`. Platform сопоставляет наблюдения виджета, OAuth-проверку идентичности amoCRM и подтверждение оплаты amoSTART |
| Число изменений и способ продления лицензии | `license_history_count` и `license_renewal_channel` из `/accounts/{id}`. Способ относится к последнему увеличению оплаченного срока, зафиксированному после наблюдения виджета |
| История срока лицензии | Platform `/accounts/{id}/license-history`. Виджет сообщает пробный срок и даёт сигнал для проверки оплаченного срока в amoSTART. Строка появляется при изменении календарной даты по Москве |
| Виджеты, права доступа, контакт активации, сделка и проверка того же эпизода | Platform `/accounts/{id}/widgets` |
| Версия ручного срока | `access.entitlement_version` выбранного виджета |
| Компания, ручные отметки и темы | Platform `/accounts/{id}/portrait` |
| Поиск ниш, шаблон и заполненность заметок | Platform `/portrait-niches?q=…` и `/portrait-template`; UI считает непустые сохранённые заметки среди тем шаблона |
| Люди в портрете (имя, телефон, ссылка CRM и роли) | `people` из `/accounts/{id}/portrait`; запись через версионный PATCH, ссылка указывает на существующий контакт в rakurscrm |
| Шкалы FREE, TOP и PRO в портрете | `widget_tiers` из того же портрета. FREE — текущие установки. TOP/PRO — рабочие установки с действующим доступом среди продуктов каталога в статусе «Доступен» или «Пилот» |
| Лидер, категории и подписи этапов по теме | Общее описание темы Platform `/portrait-template` с правом `configuration.manage` для изменения |
| Пользователи amoCRM, счётчики и фильтры пользователей | `value` свежего или устаревшего наблюдения Platform `/accounts/{id}/crm-users`; имя, ID и флаги `is_active`, `is_admin` |
| Бейджи пользователей и установленных виджетов | `crm_users_summary` в детали Platform содержит активных и всех из одного реестра. На открытой вкладке источником служит полный реестр до фильтров. Число сторонних виджетов берётся из `summary.current` того же снимка Admin, что и список с `exclude_ours=true`. |
| Количество и длительность звонков по месяцам | Platform `/accounts/{id}/call-report` из агрегатов аналитики amoCRM через Core worker |
| Количество и сумма сделок по воронкам | Platform `/accounts/{id}/pipeline-report?from=…&to=…`. Core суммирует текущий бюджет сделок по стадиям. Созданные и закрытые выбираются по разным датам |
| Сохранённые периоды и время сбора | Platform `/accounts/{id}/pipeline-reports`. Первый элемент — последний успешно сохранённый отчёт аккаунта |
| Активные воронки и этапы | Platform `/accounts/{id}/pipeline-catalog` получает справочник amoCRM через Core и исключает воронки с `is_archive`. «Аудит» показывает показатели сохранённого периода только для активных воронок |
| «Сона подходит» | Визуальный блок без расчёта или перехода |
| Последний успешный сбор отчёта | `value.observed_at` для звонков и `observed_at` для воронок. При сбое сохраняется предыдущая полная сводка за запрошенный период |
| Обновление наблюдений | Операция Admin с результатом Platform |
| История событий аккаунта | Platform `/accounts/{id}/history`, право `clients.read` |
| Глобальная лента | Platform `/feed`, право `feed.read` |
| UUID, вид, время действия и записи, описание, исполнитель | `Event` владельца; `actor_display` опционален |
| Поддомен и название виджета в ленте | Опциональные `account_subdomain` и `product_display_name` из текущих записей Platform при `clients.read` |
| Переходы события | `Event.related_refs`, разрешённые владельцем UUID аккаунта, продукта и эпизода |
| Снимок событий | `EventList.snapshot_at`, `query_hash`, `next_cursor` владельца |

Браузер получает данные через `/api/v1/managers`. Одна карточка
открывается по UUID аккаунта из очереди установок и из списка клиентов.
Platform хранит прежние записи в `audit_dates` портрета. Профиль не получает
подписку, начисления, счета или аналитику воронок amoCRM клиента из этих
маршрутов. Каталог компаний rakurscrm и воронки workflow используют
другие данные и не заполняют блоки карточки клиента.

## Сотрудники и безопасность менеджеров

| Поле | Источник |
| --- | --- |
| ID, email, имя сотрудника | Admin `employees` |
| Производный статус | Активность identity, пароль и manager grants |
| Права и версия | Admin `manager_grants`, сохранённые права `employees.manager_suspended_grants`, `manager_grants_version` |
| Переключатели прав | `Staff.grants`, каталог прав и версия `Staff.version` |
| «Это вы» | Сравнение `Staff.id` с `ManagerMe.id` |
| Дата и автор изменения | `manager_changed_at`, nullable `manager_changed_by` |
| Каталог прав | Канонический `auth.ManagerAdminGrants()` |
| Однократная ссылка | Первый ответ Admin; токен только в URL-фрагменте |
| Доступность ссылки при повторе | Безопасная квитанция `link_unavailable` |
| Журнал безопасности | Разрешённые manager-события Admin audit |
| Исполнитель события | Nullable UUID `employee_id` Admin audit |

Чтение и команды работают при недоступной Platform. Подписанный cursor
связан с текущей сессией и её версией прав. Ошибка БД не означает пустой
список. Технические роли и флаг доступа не входят в Staff DTO.

## Конфигурация выпуска

Рабочие интерфейсы не получают новых полей. Immutable image identities,
revision и origin берутся из операторского manifest и resolved release
Compose. Это не бизнес-данные и не источник grants. Production registry
не принимает `kind: fixture`. Development fixtures сохраняют прежние
пометки происхождения. Решение находится в
[ADR-0029](../adr/0029-release-ingress-and-identities.md).

## Настройка сделок по установкам

| Поле | Источник |
| --- | --- |
| Поколение, полнота, время, ошибка, повтор | `source` владельца; `observation` и `sources` BFF |
| Воронки и этапы | Platform `company-workflow-metadata` |
| Общая воронка и начальный этап | Platform `installation-deal-settings` |

CRM ID передаются десятичными строками. `pipelines:null` означает отсутствие
полного снимка; `[]` означает полный пустой снимок. Ошибка последней
попытки сохраняет происхождение последнего полного поколения.
Источник фиксирован владельцем. `source_account_id` в PUT — проверка
текущей привязки. Версия общей настройки относится к активной привязке компании.

## Фильтры лицензии и портрета клиента

| Поле | Источник |
| --- | --- |
| «amoCRM до» и диапазон дат | `license_ends_on` из Platform. День берётся из срока пробного периода или наблюдения amoSTART и вычисляется по Москве. |
| Тариф и свежесть | `license.value.tariff`, состояние и время того же наблюдения amoSTART в списке и карточке. Пробный период показывает статус и дату наблюдения виджета. |
| Пробный период и истёкшие лицензии | Группы Platform, оценённые в момент снимка списка. |
| Принадлежность не указана | `classification` отсутствует в профиле Platform. |
| Дата отметки или аудита | Дни изменений ручных отметок из маскированной истории Platform и даты сохранённых аудитов. |
| Текст портрета | Примечание аккаунта, сайт, ниша, типы работы и клиентов, заметки действующих тем портрета и аудитов. |

## Статистика каталога «Виджеты»

| Поле в кабинете | Источник |
| --- | --- |
| Линейка, метка доступности, ссылки | Каталог продуктов Platform. Статусы кроме «Доступен» показаны справа от названия. |
| Ссылка на установку и инструкция | Первые ссылки каждого назначения из каталога Platform. Дополнительные ссылки и их названия доступны в «Других ссылках». |
| Тест и версия тарифа в каталоге и настройках | `Product.trial_policy` и `Product.tariff_version`. Platform проверяет пробное правило и подтверждённость версии для виджета. |
| График, итог за 12 месяцев и 30 суток | Подтверждённые эпизоды Platform с датой установки. |
| Стоят сейчас | Текущие пары «аккаунт и продукт» из справочника установок Platform. |
| Доля оставшихся | Открытые подтверждённые эпизоды среди эпизодов графика. |
| Активации | Записи формы активации Platform по эпизодам. Для интеграции берётся период с первого записанного сигнала. |
| Требуют внимания | Проекция Platform по авторизации, записанным активациям и ссылкам активных продуктов. |
| Нет связи | Текущие установки с действующим статусом `reauth_required` и событие смены авторизации Platform. |

Список клиентов и карточка получают массив checks от Platform. Компоненты installations, identity и users сообщают время попытки, последнего успеха, следующей проверки и причину сбоя. Ранее полученное число пользователей сохраняется вместе со временем наблюдения.

В «Установки → Настройка сделок» список ответственных приходит из активного корпоративного подключения amoCRM в company-workflow-metadata.employees. Снимок содержит ID и имя. Сохранённые назначения по группам клиентов возвращает installation-deal-settings. Для неуказанного типа предусмотрена отдельная группа.

### Подписка клиента
Тип, включительная дата по Москве, лимит, ID сделки, состояние и время
изменения поступают в subscription из карточки Platform. Последнее
снятие доступно в previous_subscription. Признак subscription.seats_warning
вычисляет Platform по двум последним успешным обновлениям пользователей.
Наблюдение для подготовки сделки может обновить active_users.value.
Оно не участвует в проверке лимита. В шапке показывается время последнего
успешного обновления данных аккаунта.

В «Наших виджетах» переключатель «Отзыв» показывает, входит ли UUID
продукта в feedback_product_ids карточки аккаунта. Изменение сохраняет
Platform через команду профиля с правом clients.write и версией аккаунта.
Отметка общая для эпизодов установки одного продукта в этом аккаунте.

Статус в колонке «Установка» вычисляется по `lifecycle` и
`authorization` из Platform. Дата удаления берётся из `removed_at`,
которое заполняется в том числе после подтверждённого отключения в amoCRM.
Для «Паузы» используются состояние доступа и собственный срок эпизода,
а также статус, план и дата окончания подписки клиента. «Установил»
отображает `installed_by` и `installer_email` из Platform. Имя берётся из
реестра пользователей того же аккаунта по совпадающему ID.

В таблице «Наши виджеты» поле widget_version приходит из Platform для
конкретного эпизода. Источник — version активного виджета в API amoCRM.
При отсутствии наблюдения кабинет показывает «Версия не получена».

Кнопка «Технический режим» использует `ManagerMe.widget_technical_controls`.
Admin API вычисляет признак по UUID сотрудника из сессии. Он управляет видимостью
секций формы, а доступ к командам и данным Platform определяется существующими grants.

Виджет хранит именованные варианты цены в Platform. Поле `tariff_options`
возвращает срок в месяцах, цену за срок в копейках и признак расчёта за пользователя.
`trial_extension_days` хранит шаг продления теста от 1 до 365 дней (по умолчанию 7).
Карточка клиента получает шаг вместе с установкой. Команда продления с `trial_days`
проверяет актуальный шаг и версию доступа. Источник доступа остаётся `own_trial`.

## amoМаркет в рабочем кабинете

| Поле | Источник |
| --- | --- |
| Код и название виджета | Подтверждённые метаданные Platform после подключения сбора |
| Категория виджета и фильтр «Категория» | Исходный код Platform или ручной выбор Admin. Название из справочника Admin |
| «Справочник · N» | Число действующих категорий Admin, включая категории без виджетов |
| «Виджетов» в справочнике | Число замеченных виджетов в каждой категории по всему каталогу, независимо от страницы и фильтров |
| Отметка и «В портрет» | Подтверждённая карта своих публичных кодов и ручные настройки Admin |
| UUID, ID amoCRM, имя, домен | Проверенное соответствие от владельца Platform |
| Первое наблюдение и последнее подтверждение | Проекция Admin по аккаунту и коду |
| «Стоит сейчас» | Число аккаунтов с подтверждённым присутствием в окне 72 часа |
| «Стоял — удалили» | Число аккаунтов с последним подтверждением исчезновения при полном чтении |
| «Нет свежего подтверждения» | Устаревшие положительные и неизвестные наблюдения |
| Охват, источник и дата снимка | Аккаунты в проекции и время последнего снимка Platform |
| Выборка клиентов и установленные виджеты | Те же пары и момент оценки свежести, что в каталоге |
| «У N» в каталоге | Тот же итог подтверждённых свежих установок, что «Стоит сейчас» |
| Блок в портрете клиента | Свежие текущие наблюдения Admin с включённым показом |
| Итоги виджетов аккаунта | Текущие, снятые и неопределённые наблюдения на тот же момент. Свежесть из даты снимка конкретного аккаунта |

[Порядок выпуска и подключения](../runbooks/manager-amo-market.md).

Переключатель плановой проверки и его версия читаются из Platform.
Коды, названия, категории, исходные отметки и подтверждения установок
поступают из версионированного публичного справочника и наблюдений Core.
Admin хранит отдельные настройки каталога и курсор доставки Platform.
Обновление снимка сохраняет настройки.

Ссылка на переавторизацию в карточке поступает из Platform
`GET /v1/managers/accounts/{id}`, поле `market_reauthorization`.
Platform рассчитывает список по текущим установкам и их авторизации.

## Диапазон страниц

«Клиенты» и «Установки» используют `summary.total` выбранного
снимка. «Лента» и история аккаунта используют `total` событий.
Таблицы полных выборок вычисляют итог по уже загруженным строкам.
В каталоге «Всего» по виджету складывает `current`, `removed` и
`uncertain` из одного среза Admin.

Три списка amoМаркета используют `total` отфильтрованных строк текущей
ревизии. Поле `account_count` описывает охват проекции и в расчёт страниц
не входит.
Курсорные выборки без адресации по номеру сохраняют переходы,
для которых источники вернули позиции.

## Кабинет партнёра

| Поля | Источник |
| --- | --- |
| Контакт, ИНН, почта, номера, вход, доступ, PRO | Admin partners и partner_phones |
| Данные аккаунта | Последнее наблюдение профиля, лицензии или состава |
| Тариф, срок, длительность и канал продления | Platform partner/scope |
| Администраторы | Platform partner/scope для обоих тарифов |
| Число активных пользователей | Platform partner/scope для доступных аккаунтов на обоих тарифах |
| Виджеты и подписка | Platform partner/scope для PRO |
| История виджетов | installation_directory и amo_market_facts по коду |
| Настройки тем | partners.notification_settings через профиль |
| Каталог, цена за год, ссылки, установка, тест и дата доступа | Platform partner/scope |
| Коды, статистика и клиенты | Platform partner/promos |
| Источник клиента | Промокод либо совпадение номера партнёра |
| Линейка виджета | products.line |
| Бонусы, заказы, решения и ссылки менеджера | Admin partner_bonuses, partner_orders и partner_approvals |
| Telegram и Max | Статическая вёрстка |

Имена, email и телефоны доступны обоим тарифам только для активных
администраторов из свежего списка amoCRM. Контакты отсутствуют, если
источник их не передал или нет совпадения по ID наблюдения и пользователя.
Platform записывает выдачу в `partner_admin_reads`.
Категории и описания опубликованы в Platform `partner_catalog_copy`
по коду виджета. При отсутствии описания показывается только название.
Номер партнёрского отдела и ссылки взяты из макета и handoff.

Панель PRO использует поля pro, pro_until и trial_available из
`GET /api/v1/partners/me`, баланс и заказы из `GET /api/v1/partners/wallet`.
Предварительная дата окончания оплаченного года считается от более
поздней из двух дат — сегодняшней и окончания действующего PRO.
Фактический срок задаёт Admin при подтверждении оплаты. Предложенная
скидка ограничена доступным балансом и годовой ценой 20 000 ₽.

### Справочник менеджера

`GET /api/v1/managers/partners/overview` объединяет записи справочника,
решения partner_approvals и поступления из partner_orders. Учитывается
только денежная часть оплаченных заказов. Доступность бонуса TOP требует
включённого входа, PRO и денежной оплаты виджета за последние два месяца.
Срок ограничен окончанием PRO. Сумма и дата прежней прямой оплаты
клиента в контракте Platform отсутствуют.

Снимок partner_widget_snapshots содержит текущие установки партнёра
из scope, без данных администраторов. Число клиентов в справочнике —
число разных аккаунтов с такими установками. Привязка по промокоду
может отличаться от номера активации. Счётчиков по отдельным номерам
контракт scope не содержит. Отметки partner_reminders относятся к
партнёру, эпизоду и конкретной дате окончания.

Карточка получает промокоды и операции через wallet без списка клиентов.
Почта, входы, автор выдачи пароля и версия профиля хранятся в Admin.
Реквизиты загружаются по текущему ИНН по команде менеджера.

### Тестовый кабинет

Профиль, логин и время входа возвращает Admin. Поле `cabinet_type`
определяет подпись типа в кабинете, карточке и фильтре Managers.
Для `test` модуль `frontend/partners/practice.ts` создаёт вымышленные
аккаунты, установки, каталог, клиентов, промокоды, заказы и баланс.
Даты зависят от времени открытия страницы. Модуль не запрашивает Platform.

### Запоминание устройства партнёра

Переключатель на форме задаёт `remember_device` в теле запроса входа.
Поле `tracks_activity` в ответе `GET /api/v1/partners/me` определяет,
обрабатывает ли интерфейс действия для продления сессии.
Параметры сессии хранит Admin, токен передаётся в HttpOnly cookie.

История срока amoCRM в кабинете партнёра приходит из
`scope.accounts[].license_history`. Platform выбирает записи
`platform_manager.account_license_history` по внутреннему ID аккаунта
из доступных установок. Остаток дней считается по московской дате.

Для списка виджетов аккаунта первое наблюдение — минимальный opened_at
по коду в installation_directory или first_seen_at из amo_market_facts.
Для удалённого виджета берём closed_at последнего эпизода либо observed_at
при переходе в неактивное состояние в amoМаркете. Время проверки может
отличаться от фактического времени удаления.

История отключения берёт время, действие и подключение из аудита Core.
Действия `disconnect.received`, `disconnect.already_closed`, `disconnect.superseded`,
`disconnect.access_retained` и `disconnect.review` описывают получение и проверку
сигнала. Дата удаления в кабинете менеджеров по-прежнему поступает из Platform.

## История и профиль виджетов

Для поля «Кто» при продлении Platform сообщает BFF идентификатор автора
события `access_renewed` при `clients.read`. Admin получает имя из
`employees.name` и возвращает его как `actor_display`. Если имя недоступно,
событие и срок остаются в истории.

Platform передаёт время первого подключения, последней авторизации,
дату подтверждённой версии, число переустановок и техническую причину
отключения в выдаче установок. Профиль использования FREE и снимок тарифа
виджета доступны через API карточки.

### Подробнее об установке

Заголовок берёт число возвратов из `reinstall_count`. Даты первой установки,
текущей установки и последнего подключения приходят в `first_installed_at`,
`installed_at` и `last_connected_at`. Статус отключения даёт `disconnect`,
получение сигнала и удаление имеют собственные даты. Отметка сотрудника
и её автор поступают в `review`, коммерческий срок — в `access`.

Только при раскрытии переустановки интерфейс запрашивает прежние установки
через `/accounts/{id}/widgets` с правом чтения клиента. Используется тот же
идентификатор установки Core, код продукта и предыдущее поколение.
Перерыв отсчитывается от подтверждённого удаления до повторной установки.
Поиск по страницам останавливается при смене снимка, повторении курсора,
закрытии строки, истечении 30 секунд или достижении 100 страниц.
Ссылка на историю сохраняет фильтры исходной очереди.

### Состояние в очереди установок

`state=current` или `installed` выбирает текущие записи. `removed` выбирает
закрытые, `all` снимает ограничение, `reinstalled` выбирает записи
с `kind=reinstall` независимо от последующего удаления. Поиск, вкладка
проверки и период применяются на сервере. При смене фильтра курсор
и номер страницы сбрасываются. Дата строки берётся из `installed_at`,
дата удаления из `removed_at`. Последнее подключение вычисляется по
событиям только выбранного эпизода. Дата первой установки остаётся общей
для всех поколений. Общее число возвратов аккаунта по продукту
берётся из `reinstall_count` и выводится только в подробностях по «…».

Вкладка «Все» использует `summary.total`, включая наблюдения Core.
При выбранной рабочей очереди `queue_counts` даёт только счётчики двух
рабочих очередей. Во вкладке «Все» количество непроверенных показывается
лишь при наличии всей выборки, с исключением наблюдений. Неизвестные
значения скрыты.

Для статуса отключения используется `disconnect.status` этого эпизода
и действующей ревизии. Время сигнала выбирается вместе с результатом
одной проверки. При закрытии используется `received_at` события
`uninstalled` из истории. Если исходная отметка отсутствует, она остаётся
неизвестной. Устаревшее подтверждение без закрытия не выводится.

### Панель тарифа партнёра

Профиль me задаёт pro, cabinet_type и pro_until. Счётчик показывает число
уникальных account_id текущих scope.installations. Архив состава, дубли
и количество сотрудников не влияют на результат. Для сравнения используем
базовые 3 и 15 мест. При PRO добавляем оплаченные места до places_until.
Статус виджета берём из installation.status, бесплатность из product.tier.
Источник лицензии по датам и цене не определяем.

### Аккаунты партнёра, этап 2

Базовый лимит применяет Platform. В scope установки и аккаунты получают
over_limit, в wallet тот же признак есть у клиентов. Число своих виджетов
считается по уникальным product_id текущих установок аккаунта. Счётчик
удалённых исключает повторно установленные продукты. В own_history
сохраняются все подтверждённые удаления, включая прошлые поколения.
history_complete отражает доступность исторических подтверждений.

data_at — последнее наблюдение профиля, лицензии или состава. Состояние
списка администраторов и дата именно этого списка приходят отдельно
в roster_state и roster_observed_at. Источник лицензии — access_source.
В панели состава разработчика задаёт inventory.owner. Для SSD и сторонних
разработчиков нужны подтверждённые коды. Источник клиента — source
со значениями phone, promo или both.

### Подписки и операции партнёра

Последняя денежная оплата виджета и признак активности получены из
partner_orders. Platform сообщает результат проверки и лимит подписки
текущего владельца. Реквизиты берутся из partners.legal.name и inn,
документ из оплаченного заказа владельца. В журнале показывается роль
инициатора. Учебные данные создаются в practice.ts.

### Telegram партнёра

Admin хранит состояние в partner_telegram. Имя и username поступают
из личного запуска через отдельный сервис. Срок по часам PostgreSQL.
Ссылка доступна до запуска только исходной сессии. QR строится в браузере.
В учебном кабинете данные вымышлены, запросы к Telegram не выполняются.

### Получатель и личное меню Telegram

Имя группы приходит из chat_shared в личном чате. Бот сверяет название,
тип чата, право владельца управлять группой и своё право писать через
Bot API. Admin хранит одну действующую запись получателя и одну отдельную
заявку на 15 минут. Повторная проверка выполняется каждые пять минут
и перед выбором группового адресата для отправки.

Баланс берётся из balanceSQL, срок и тип PRO из partners. Счётчик
учитывает уникальные account_id текущих установок и признак over_limit.
Лимит — 3 или 15 плюс оплаченные места с неистёкшим сроком.
В Telegram передаются только агрегаты. Контакты администраторов
для подсчёта не запрашиваются.

### Настройки уведомлений Telegram

Admin вычисляет доступность из partners.notification_settings и текущего
PRO. Значение pro_expiry всегда включено, включая старые записи с false.
Сроки и московское время в подсказках заданы правилами сервиса.

Для шаблонов нужен подтверждённый домен аккаунта и публичное название
виджета из каталога. Имена установок и контактные данные из произвольных
строк не использовать. Пакеты берутся из текущих предложений кошелька.
Кнопка смешанной сводки открывает раздел с наибольшим числом событий.
При равенстве выбирается первый раздел, набравший это число.

Признак delivery_enabled берётся из конфигурации обработчика Admin.
Он отражает включение фонового процесса. Успех отправки и доступность
конкретного адресата этим флагом не подтверждаются.

## Система → Telegram

Admin читает partner_notices в одном снимке PostgreSQL. Тип чата
фиксируется при постановке, финальное напоминание всегда личное.
Идентификаторы события и привязки внутренние. Содержимое reference,
event_key и идентификаторы Telegram остаются в базе. attempts считает
циклы обработки, включая проверки до отправки. Возраст считается от
created_at старейшего pending или sending. Итоги за сутки считаются
по updated_at. Флаги процесса показывают конфигурацию, а не здоровье бота.

## Внешние виджеты · Сона

При `external_widgets=true` в сессии кабинет менеджеров читает общие
списки из Platform через Admin. Без этого флага используются прежние
списки и карточки. Ниже пути относительно `/api/v1/managers`.

| Поле | Источник |
| --- | --- |
| Установки, сортировка и вкладки проверки | `GET /widget-directory/installations`, единый снимок, `summary` и `queue_counts` |
| Клиенты и фильтры портрета | `GET /widget-directory/accounts` и `POST /widget-directory/accounts/search` |
| Состав выборки | `external_count` включает попытки. Из него вычитают `attempt_count` для числа внешних установок. При `external_available=false` показывается предупреждение |
| Код продукта, категория, версия и контакт | Строка `widget_browser`, поля `product_code`, `product_line`, `widget_version`, `contact`. Строка `core` сохраняет исходные сведения во вложенном `core` |
| Даты подключения | `started_at`, `installed_observed_at`, `last_installed_at` и `last_received_at` по времени приёма. Время браузера отдельно в `started_observed_at` и `first_installed_observed_at` |
| Подробности в очереди | `GET /external-installations/{id}`, последние попытки и события, `components` и `usage_days` в окне FREE |
| Отметка | `PUT /external-installations/{id}/review`, версия строки, ключ повтора, имя сотрудника из Admin. При неизвестном исходе проверяется квитанция операции |
| Отдельный профиль | `GET /external-accounts/{id}`, где id взят из `external_account_id`. Название, домен, часовой пояс и версия из `installation` |
| Профиль в обычной карточке | Только проверенные связи из `GET /accounts/{id}/external-installations`. Данные двух источников показаны отдельно |
| Тариф и состав | `license`, `users_active`, `users_total`, `widgets_active`, признак полноты и время в `components`. Даты тарифа передаются в секундах Unix |
| Пользователи и установленные виджеты | `GET /external-accounts/{id}/users` с `filter` и `/widgets?exclude_ours=true`. Только активные сторонние публичные коды. Отдельная пагинация по `page` и `limit` |
| История | `GET /external-accounts/{id}/history`. События и время приёма без исходных тел сообщений |
| Статистика Соны | `GET /products/{id}/external-metrics`, график новых установок за 12 месяцев, ранее установленные отдельно. Период отбора задают `from` и `to` |

В техническом кабинете `GET /api/v1/external-widgets` показывает приём,
код, число отказов, дату и версию последнего сообщения. Вариант
`GET /api/v1/accounts/{id}/external-widgets` использует ID amoCRM и
только проверенную связь. Контакт, описание профиля и команды OAuth
в технической диагностике отсутствуют.
