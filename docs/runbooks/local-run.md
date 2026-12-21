# Локальный запуск

Инструкция для разработчика/агента. Стек Admin API, frontend и
fixture-адаптер для e2e работают. Все команды выполняются из корня
соответствующего репозитория.

## Требования

- Docker с Docker Compose v2 и `make`. На macOS проверено с Colima.
- Свободное место в Docker VM: не менее 10 ГБ. Полный диск ломает
  PostgreSQL пилота (`PANIC: could not write … No space left on device`,
  бесконечный recovery). Проверка: `docker system df`; в Colima —
  `colima ssh -- df -h /var/lib/docker`.
- Node и Go на хосте не обязательны: канонические проверки идут в Docker.

## Core: пилотный стек amocrm-pro

```sh
cd ../amocrm-pro
make activity-up                     # api, worker, activity, crm-events, postgres
docker compose -f docker-compose.activity.yml ps
curl --fail http://127.0.0.1:18082/ready
```

Порты хоста: публичный API `127.0.0.1:18080`, management `127.0.0.1:18082`,
admin listener `127.0.0.1:18083`. Все — loopback.

Admin listener включается переменными `ADMIN_HTTP_ADDRESS=:8083` и
`ADMIN_API_TOKEN` в `docker-compose.activity.yml`; без обеих listener не
стартует. Проверка:

```sh
curl --fail -H "Authorization: Bearer $ADMIN_API_TOKEN" \
     -H 'X-Admin-Actor: employee:local-check' \
     http://127.0.0.1:18083/admin/v1/backend
```

### Интеграции для пилота

Пилотная Core DB после `activity-up` пуста. Интеграции создаются только
через audited CLI (реальный путь кода, секрет через stdin):

```sh
printf '%s' 'fixture-secret-a' > /tmp/fixture-a.secret
docker compose -f docker-compose.activity.yml run --rm -T integrations create \
  --actor fixture@example.invalid --code fixture-widget-a \
  --client-id 0f1a0001-0000-4000-8000-000000000001 \
  --redirect-uri https://backend.example.invalid/oauth/amocrm/callback \
  --webhook-events add_lead,status_lead --services lead-status,activity \
  --secret-stdin < /tmp/fixture-a.secret
rm /tmp/fixture-a.secret
```

Повторить для `fixture-widget-b` (`--client-id …0002`, `--services
lead-status`). Реальная установка требует OAuth с настоящим amoCRM: для неё
нужна настоящая интеграция и `PUBLIC_BASE_URL`, доступный из интернета.

### Fixture-установки

Когда реальных установок нет, применяется помеченный fixture из этого
репозитория (`deploy/fixtures/core-installations.sql`): 6 аккаунтов, два
виджета на аккаунт в двух случаях, все состояния подключений/webhook/jobs,
`settings.origin = "fixture"`, `audit_log.actor_type = 'fixture'`, домены
`*.amocrm.test` / `*.kommo.test`, без `oauth_credentials`.

```sh
cd ../amocrm-pro-admin
make fixtures-core-dry-run                     # BEGIN … ROLLBACK, только проверка
make fixtures-core FIXTURES_CONFIRM=core-pilot # применить к пилотному стеку
```

Fixture идемпотентен (фиксированные UUID, `ON CONFLICT DO NOTHING`) и падает с
понятной ошибкой, если интеграции не созданы. SQL передаётся в `psql` через
stdin (`-f -`), поэтому путь к файлу не нужен внутри контейнера. Проверено на
пилотном стеке 2026-09-12: `fixtures-core-dry-run` и `fixtures-core` применили
8 установок, 6 задач, попытки и аудит; Admin API показал 6 аккаунтов с
`origin=fixture` и `sources: core: available`.

Удаление fixture (при необходимости, только dev-стек):

```sql
DELETE FROM installations WHERE settings->>'origin' = 'fixture';
-- jobs/audit_log ссылаются ON DELETE SET NULL; при желании очистить:
DELETE FROM jobs WHERE id::text LIKE 'f1b00000-%';
DELETE FROM audit_log WHERE actor_type = 'fixture';
```

## Admin: стек админки

Необязательные `GRAFANA_BASE_URL` и `LOKI_BASE_URL` (абсолютные URL).
Пустые значения допустимы: ссылок в UI не будет. Идентификаторы
аккаунта/установки попадают только в query ссылки, не в labels
Prometheus.

`make up` поднимает PostgreSQL, мигратор, Admin API и frontend
(nginx на `http://127.0.0.1:5173`, прокси `/api` на Admin API). Compose
выставляет `TRUST_PROXY_HEADERS=true`, потому что перед API всегда стоит
nginx и перезаписывает `X-Real-IP`/`X-Forwarded-For`; при прямом доступе
к `:8090` без прокси переменная должна быть `false`
([ADR-0006](../adr/0006-trusted-proxy-headers.md),
[ADR-0022](../adr/0022-rightmost-forwarded-address.md)).

```sh
cp .env.example .env            # CORE_ADMIN_API_TOKEN нужен для core-http
make config
make up                          # admin-postgres, migrate, admin-api, frontend
make migrate                     # при необходимости повторно
```

Первый администратор (пароль только через stdin):

```sh
printf '%s' 'choose-a-strong-password' | \
  docker compose -f deploy/docker-compose.yml run --rm -T admin-cli \
  employee create --email admin@example.invalid --name "Admin" --role admin --password-stdin
```

Вход в интерфейс: открыть `http://127.0.0.1:5173`, email
`admin@example.invalid`, пароль тот, что передан в CLI.

Проверка входа прямым запросом к API (мутации требуют CSRF-заголовки):

```sh
curl -sS -D - -o /tmp/admin-login.json \
  -H 'Content-Type: application/json' \
  -H 'X-Requested-With: admin-ui' \
  -H 'Origin: http://127.0.0.1:5173' \
  -d '{"email":"admin@example.invalid","password":"choose-a-strong-password"}' \
  http://127.0.0.1:8090/api/v1/auth/login
curl --fail http://127.0.0.1:8092/live
```

Admin API: `http://127.0.0.1:8090/api/v1`, management `127.0.0.1:8092`,
интерфейс `http://127.0.0.1:5173`. Для локальной разработки UI без
сборки образа: `cd frontend && npm run dev` (Vite проксирует `/api` на
`:8090`).

Сквозные сценарии против fixture-адаптера (входят в `make check`):

```sh
make e2e
```

Стек e2e изолирован портами (`E2E_POSTGRES_PORT=5434`,
`E2E_FRONTEND_PORT=5174`, `E2E_HTTP_PORT=8094`, `E2E_MANAGEMENT_PORT=8095`)
и может работать одновременно с dev-стеком.

Playwright запускается с одним worker: файлы сценариев меняют один общий
fixture адаптер и Admin DB, в том числе guard одной установки. Отдельный
browser context не изолирует это состояние. Все сценарии сохраняются;
параллельные команды и блокировки проверяются Go/PostgreSQL race-тестами.

Демонстрационный сценарий экранов:
[сквозная демонстрация](demo-stage-4.md).

## Второй бекенд, метрики, эксплуатация

Второй бекенд уже в dev-стеке: `deploy/backends.yaml`, код `fixture`
(`kind: fixture`, `profile: module`) — тестовые данные с
`origin=fixture`, свои аккаунты и подключение на `91000002`. Отключить:
удалить блок `fixture` из `deploy/backends.yaml` и перезапустить
admin-api (`docker compose -f deploy/docker-compose.yml restart
admin-api`) — `core` при этом не затрагивается. Подключение своего
модуля — [new-module.md](new-module.md).

Метрики на management listener (только внутренняя сеть):

```sh
curl -s http://127.0.0.1:8092/metrics | grep '^admin_'
```

Семейства и labels — [operator.md](operator.md), раздел 11.

Эксплуатационные команды; детали и prod-процедуры — в
[operator.md](operator.md):

```sh
make backup-db                                    # дамп в backups/
make restore-check RESTORE_CONFIRM=restore-check  # новая БД
docker compose -f deploy/docker-compose.yml --profile tools run --rm \
  -T admin-cli prune --audit-before 2025-09-13    # dry-run
make bench-admin                                  # 10^4/10^5
```

Нагрузочные данные — `deploy/fixtures/load-core-installations.sql`
(scratch-БД пилота), результаты и EXPLAIN —
[нагрузочный отчёт](../reviews/stage-4-load-2026-09-13.md).
Демонстрация этапа 4 — [demo-stage-4.md](demo-stage-4.md).

## Проверки

```sh
make docs-check        # относительные Markdown-ссылки
make check             # docs-check + lint + test + integration-test + e2e
cd ../amocrm-pro && make fmt-check vet test openapi-check integration-test
```

## Типовые проблемы

| Симптом | Причина | Действие |
| --- | --- | --- |
| `FATAL: the database system is in recovery mode` у пилота, в логах `No space left on device` | Диск Docker VM заполнен | Освободить место (`docker system df`, `docker image prune`, удалить неиспользуемые volumes — с подтверждением владельца), затем `docker compose -f docker-compose.activity.yml restart postgres` |
| Контейнеры пилота `unhealthy` | Зависят от postgres | Дождаться `pg_isready`, при необходимости `restart` |
| Admin API отвечает `backend_unavailable` для `core` | Listener не включён или токен не совпадает | Проверить `ADMIN_HTTP_ADDRESS`/`ADMIN_API_TOKEN` в compose пилота и `CORE_ADMIN_API_TOKEN` в `.env` |
| Fixture: `fixture integrations are missing` | Интеграции не созданы через CLI | Выполнить раздел «Интеграции для пилота» |

## Актуальность данных

Frontend использует build-time env:
`VITE_BACKEND_DETAIL_INTERVAL_MS=15000`,
`VITE_BACKEND_LIST_INTERVAL_MS=90000`, `VITE_OPERATION_INTERVAL_MS=1500`.
Допустимый диапазон 1000–300000 мс; неверное значение останавливает сборку
клиента при инициализации. Скрытые вкладки и окна без фокуса не опрашивают backend; при возврате
снимок запрашивается сразу. Чтобы проверить polling, открыть аккаунты,
изменить fixture-ответ и ждать до 90 секунд без reload. Автоматизированный
сценарий находится в `frontend/e2e/accounts.spec.ts`.

Docker Compose передаёт эти переменные как build args в frontend. После
изменения выполнить `docker-compose -f deploy/docker-compose.yml build frontend`
и пересоздать frontend средствами обычного deployment. Перезапуск готового
образа без сборки не меняет build-time настройки.

## Локальная демонстрация менеджеров

В `frontend` выполните `npm run dev:demo` и откройте `/login` на его origin.
Выберите демо менеджера или партнёра. Это синтетическая сессия без вызовов
Admin API и платежей. Форма core-admin в демо не принимает рабочий вход.
Перезагрузка сбрасывает демо.

Для статических артефактов используйте `npm run build:core`,
`npm run build:managers` или `npm run build:demo`. Docker targets имеют
те же имена. Default Docker target и `npm run build` собирают технический
Core Admin frontend. Рабочие сборки не содержат demo entry и fixtures.
Core nginx возвращает 404 на legacy `/managers`, manager nginx сохраняет
этот рабочий URL. Demo nginx не проксирует `/api/`.

Собранный demo проверяется `npm run test:e2e:demo` с
`E2E_DEMO_BASE_URL`. Канонический `make e2e` поднимает отдельный demo
service и проверяет его отдельно от технического frontend.

Проверочный путь: клиент → «Счета и компании» → выставить демо-счёт
с бонусами → общий раздел «Счета» → открыть и подтвердить демо-оплату →
квитанция → история клиента. Отмена неоплаченного счёта возвращает резерв.
Переключатель сотрудника проверяет блоки доступа. В карточке партнёра
можно открыть его кабинет; выбранный partner ID сохраняется в URL.

## Вход менеджеров V1

1. Укажите `MANAGERS_PUBLIC_ORIGIN=http://localhost:5176` для Admin API.
   Для технического Origin оставьте `http://127.0.0.1:5173`. Оба кабинета
   должны иметь разные имена хоста.
2. Примените миграции Admin. Создайте сотрудника через обычную команду
   `admin-cli employee create`, если подходящего сотрудника ещё нет.
3. Выдайте этому сотруднику первый менеджерский доступ через
   `admin-cli employee bootstrap-manager --email manager@example.invalid`.
   Для привязки записи аудита к оператору передайте его email в `--actor`.
4. Запустите `npm run dev:managers -- --port 5176 --strictPort` в
   `frontend`. Откройте `http://localhost:5176/managers` и войдите.
5. Для статической сборки выполните `npm run build:managers`.
   Результат появится в `frontend/dist-managers`.

### Подключение Platform V1

Вход в кабинет работает без подключения Platform. Чтобы включить
закрытый клиент, дополнительно задайте:

- `MANAGERS_PLATFORM_URL`: HTTPS origin с DNS-именем Platform и
  при необходимости портом. Имя должно совпасть с DNS SAN сервера.
- `MANAGERS_PLATFORM_CA_FILE`: путь к доверенному CA Platform.
- `MANAGERS_PLATFORM_CERT_FILE` и `MANAGERS_PLATFORM_KEY_FILE`: пути к
  сертификату и ключу Manager BFF. URI SAN нужен ровно один:
  `spiffe://amocrm-pro/manager-bff`.
- `MANAGERS_PLATFORM_TIMEOUT`: от 1 до 30 секунд, по умолчанию 10 секунд.

При запуске в Compose смонтируйте эти три файла только для чтения
через локальный override для сервиса `admin-api`. Передайте пути внутри
контейнера. Закрытый listener Platform должен быть доступен контейнеру
по настроенному DNS. Частичная конфигурация останавливает запуск.
Публичный вход и техническое API не используют эти файлы.

`make platform-contract-check` сверяет сгенерированный клиент. Контракт
и сценарий потери ответа проверяются в `make integration-test` на
PostgreSQL и тестовом mTLS peer.

## Локальная проверка release topology

Dev compose и demo не являются release-контуром. Для двух рабочих HTTPS
origins используйте самостоятельный
[release compose](../../deploy/docker-compose.release.yml) и
[инструкцию оператора](operator.md). Значения origin, image IDs, Platform
и mTLS mounts обязательны. Единственный опубликованный порт принадлежит
TLS ingress и слушает loopback. Никаких production изменений это не требует.

`make release-config-check` проверяет resolved topology, обязательные
параметры и настоящий `nginx -t` в собранном ingress image. Нужны Docker,
Compose, Python 3 и openssl для временного тестового certificate.
`make scripts-test` включает отрицательные проверки release manifest.
Полная HTTPS browser acceptance из
[плана A08](../plan/manager-release-v1.md) остаётся следующим шагом.

## Компании и workflow P12.2

Используйте Platform из принятой ревизии
`6e62a610b8c5935cd188c738e9afdd0cdccd9b45` и фиксированный manager BFF mTLS.
Админка не получает credentials источника CRM. Источник настраивает и
активирует владелец Platform по своему runbook.

В менеджерском frontend откройте Клиенты → Компании, затем карточку по
UUID проекции. Компания без runtime account остаётся доступной сама по
себе. В Виджетах откройте существующий UUID и форму воронки/этапа.
Для сотрудника только с catalog.manage используйте прямую ссылку
`/managers?section=widgets&product=<UUID>`. Новый пункт меню не нужен.
Проверяйте происхождение, полноту и время наблюдения. Сохранение не
создаёт сделку; создание сделок пока не включено.

После потерянного ответа сохраните вкладку: проверьте результат команды
или повторите ту же команду. После конфликта обновите данные и явно
примените черновик к текущему состоянию. Production этой частью не
разрешён; реальные CRM данные для локальной демонстрации не используются.

### Сбор событий Telegram

Для локальной проверки применить миграцию 000036, обновить Platform
с поддержкой notice_snapshot и настроить тестовую привязку. В Admin
включить PARTNER_TELEGRAM_COLLECT=true. Период сбора — одна минута.
По умолчанию сбор выключен. Для первого прогона оставить отправку
выключенной. Сверять статус и число строк в partner_notices.
