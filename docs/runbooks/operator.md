# Инструкция оператора

Эксплуатация админки на целевом хосте: роли и доступ, развёртывание
самостоятельного выпуска, ротация credentials, наблюдаемость, retention, backup и
аварийные сценарии. Локальный стек и e2e — [local-run.md](local-run.md).
Сквозной сценарий экранов — [demo-stage-4.md](demo-stage-4.md).
Подключение нового модуля — [new-module.md](new-module.md).

Команды выполняются из checkout репозитория на хосте, например
`/opt/amocrm-pro-admin`. Все секреты — в env-файле хоста
`/etc/amocrm-admin/admin.env` (права `0600`), не в git и не в командах.

## 1. Роли, доступ и аудит

Роли и права — [roles.md](../design/roles.md):

- `viewer` — наблюдение: аккаунты, подключения, операции, статистика;
- `operator` — плюс диагностика и восстановительные команды;
- `admin` — плюс сотрудники, роли, интеграции, удаление установок.

Права проверяются на сервере при каждом запросе; интерфейс лишь скрывает
недоступное. Смена роли, блокировка и отзыв сессий выполняются в разделе
«Сотрудники» (роль `admin`) или через `admin-cli`, оба пути аудируются.

```sh
dc --profile tools run --rm admin-cli employee disable \
  --email user@example.com
dc --profile tools run --rm admin-cli employee set-role \
  --email user@example.com --role operator
dc --profile tools run --rm admin-cli employee revoke-sessions \
  --email user@example.com
```

`disable` и `set-role` отзывают все сессии сотрудника; `revoke-sessions`
только инвалидирует их. Каждое действие пишется в `admin_audit_log`
(admin DB, 365 суток) и видно в интерфейсе; команды в Core уходят с
`X-Admin-Actor: employee:<uuid>`. Аудит не удаляется вместе с
сотрудником.

## 2. Подготовка хоста

Сначала выберите состав выпуска. Базовый сценарий ниже охватывает
Core Admin и Managers. Для [кабинета партнёра](partner-portal.md)
добавьте третий домен в DNS и сертификат, соберите `partners-frontend`.
После определения FILES ниже и до первого вызова dc выполните
`FILES="$FILES -f deploy/docker-compose.partners.yml"`. Используйте
этот набор файлов также для проверки манифеста и обновления.

Для базового сценария подготовьте два DNS имени и TLS certificate с обоими SAN. Единственный
TLS ingress из выпуска принимает оба origin. Перед ним нет другого
proxy или балансировщика. Он публикуется только на loopback. Для доступа
снаружи требуется отдельно разрешённая сетевая конфигурация хоста.
Прямые API, management, frontend и БД не публикуются.

Подготовьте Docker Engine, Compose, Python 3 для verifier, постоянный
volume `admin-postgres-data`, каталог backups и внешние Docker networks
Core admin и Platform. API имеет обычную egress bridge для исходящих
запросов. Это не firewall по адресатам.

```sh
cd /opt/amocrm-pro-admin
ENV_FILE=/etc/amocrm-admin/admin.env
FILES="-f deploy/docker-compose.release.yml"
DC=${DC:-docker-compose}
dc() { $DC -p amocrm-admin --env-file "$ENV_FILE" $FILES "$@"; }
```

Не накладывайте release compose на dev compose. Проект `amocrm-admin`
фиксирует volume и сети. При переходе со старого проекта сначала
остановите все старые Admin API, сохранив volume и схему. Проверьте,
что не осталось старых реплик, systemd units и API на другом хосте.
До этого не открывайте приглашения. Pre-A07 binary игнорирует
`technical_access=false` и может разрешить технический вход приглашённому.

## 3. Соберите и зафиксируйте образы

Соберите backend targets `admin-api`, `migrate`, `admin-cli`, frontend
`core`, `managers` и `deploy/ingress.Dockerfile`. Для всех передайте
одинаковый `BUILD_REVISION` с полной Git revision чистого checkout.
`make build` остаётся dev-командой. Demo image в release не входит.

```sh
REV=$(git rev-parse HEAD)
docker build --target admin-api --build-arg BUILD_REVISION="$REV" \
  -t admin-api:release backend
docker build --target migrate --build-arg BUILD_REVISION="$REV" \
  -t admin-migrate:release backend
docker build --target admin-cli --build-arg BUILD_REVISION="$REV" \
  -t admin-cli:release backend
docker build --target core --build-arg BUILD_REVISION="$REV" \
  -t admin-core:release frontend
docker build --target managers --build-arg BUILD_REVISION="$REV" \
  -t admin-managers:release frontend
docker build -f deploy/ingress.Dockerfile \
  --build-arg BUILD_REVISION="$REV" -t admin-ingress:release deploy
```

Для локального запуска получите `docker image inspect --format
'{{.Id}}' IMAGE`. В env используйте этот `sha256` ID. Для уже
опубликованного образа используйте reference с registry digest.
Публикация образов является отдельным действием оператора.
PostgreSQL также закрепляется immutable reference.

## 4. Подготовьте registry и файлы mTLS

Скопируйте `deploy/backends.yaml` в операторский файл. Удалите fixture
entries и задайте доступные из контейнера Core admin и CRM listener.
Production API отвергает весь registry, содержащий `kind: fixture`.
Секреты задаются через имена `token_env`, без значений в YAML.

Подготовьте CA Platform и отдельный BFF client certificate и key с URI
`spiffe://amocrm-pro/manager-bff`. Файлы монтируются read-only. API
работает как UID 10001. Дайте ему чтение файлов, сохранив ограниченные
права на приватный ключ. Не кладите ключи в image, Git или логи.

Отсутствующий файл, невалидный PEM, несовпадающая key pair и неверный
локальный BFF URI останавливают API. Корректный чужой CA или неверный
удалённый SAN обнаруживаются во время handshake запроса. Они дают
недоступность Platform. Core и Staff продолжают работать. Сетевой
startup probe отсутствует.

## 5. Заполните release environment и manifest

В `/etc/amocrm-admin/admin.env` с правами 0600 задайте все переменные.
Локальных fallback для release images, origins и секретов нет.

| Переменные | Значение |
| --- | --- |
| `ADMIN_API_IMAGE`, `MIGRATE_IMAGE`, `ADMIN_CLI_IMAGE` | Immutable references трёх backend targets |
| `ADMIN_CORE_IMAGE`, `ADMIN_MANAGERS_IMAGE` | Immutable references двух frontend targets |
| `ADMIN_INGRESS_IMAGE`, `ADMIN_POSTGRES_IMAGE` | Immutable references ingress и PostgreSQL |
| `POSTGRES_DB`, `POSTGRES_USER`, `ADMIN_DB_PASSWORD` | Параметры отдельной Admin DB |
| `DATABASE_URL` | DSN этой БД на `admin-postgres:5432`, согласованный с credentials |
| `MIGRATION_TIMEOUT` | Положительная длительность миграции |
| `ADMIN_PUBLIC_ORIGIN`, `MANAGERS_PUBLIC_ORIGIN` | Разные точные HTTPS DNS origins |
| `ADMIN_TLS_PORT` | Loopback порт хоста, по умолчанию 443 |
| `ADMIN_TLS_CERT_PATH`, `ADMIN_TLS_KEY_PATH` | Абсолютные пути TLS certificate и key |
| `BACKENDS_FILE_PATH`, `CORE_ADMIN_API_TOKEN` | Registry и токен Core listener |
| `CORE_ADMIN_NETWORK`, `MANAGERS_PLATFORM_NETWORK` | Существующие внешние Docker networks |
| `MANAGERS_PLATFORM_URL` | HTTPS адрес Platform с DNS именем из SAN |
| `MANAGERS_PLATFORM_TIMEOUT` | Длительность от 1s до 30s |
| `MANAGERS_PLATFORM_CA_PATH` | Абсолютный путь CA Platform |
| `MANAGERS_PLATFORM_CERT_PATH`, `MANAGERS_PLATFORM_KEY_PATH` | Абсолютные пути BFF certificate и key |

Origin не содержит path, завершающий slash, query или fragment.
Нестандартный порт входит в origin и совпадает с опубликованным портом.
Host без порта и с `:443` допустимы только для стандартного HTTPS.

Сохраните JSON manifest с `schemaVersion=1`, `adminRevision` полной
Git revision и `minimumCompatibleAdminRevision="495cead"`.
В `migrationHead` укажите шестизначный номер последней миграции
из `backend/migrations` в checkout релизной ревизии.
Запускайте verifier из того же checkout.
Объект `origins` содержит точные значения
`ADMIN_PUBLIC_ORIGIN` и `MANAGERS_PUBLIC_ORIGIN`. Объект `images` содержит
ровно ключи `admin-api`, `admin-cli`, `migrate`, `core-frontend`,
`managers-frontend`, `ingress`, `admin-postgres`. Каждое значение содержит
`reference` из env и `imageId` из Docker inspect. Labels фиксируют
назначение и revision всех Admin images.
При подключении партнёров дополните `origins` ключом
`PARTNERS_PUBLIC_ORIGIN` и `images` ключом `partners-frontend`.
Поле `minimumCompatibleAdminRevision` фиксировано форматом манифеста.
Перед откатом проверьте совместимость по разделу 7. PostgreSQL проверяется по ID.

Передайте конфигурацию напрямую проверяющему скрипту. Она содержит
секреты, поэтому не сохраняйте вывод Compose в файл или журнал.

```bash
set -o pipefail
dc --profile tools config --format json |
  python3 deploy/scripts/verify-release.py /etc/amocrm-admin/release.json /dev/stdin
```

Verifier сверяет локальные image metadata и выбор компонентов. Он не
подтверждает происхождение бинаря или поведение. У Admin API нет
`--version`. После проверки нужны сценарии acceptance из плана A08.

## 6. Запустите выпуск и назначьте первого manager admin

```sh
dc config --quiet
dc up --detach --wait
dc ps
```

Registry digest предварительно загрузите через `dc pull`.
Локальные image IDs не требуют registry. Миграции выполняются до API.
Два origin обслуживает ingress, неизвестный Host или SNI отвергается.

Первого manager admin назначьте существующей уполномоченной технической
identity с паролем, без смены её `technical_access`.

```sh
dc --profile tools run --rm admin-cli employee bootstrap-manager \
  --email authorized-admin@example.invalid
```

Затем через manager Staff пригласите отдельную manager-only identity.
Проверьте вход, grants и отказ технического login. Не расширяйте права
приглашённого ради bootstrap. Сохраните исходную техническую identity
для восстановления. Последнего manager admin нельзя удалить или лишить
права администрирования без замены.

Чтобы выдать существующему менеджеру право удалять сохранённые отчёты по
воронкам, проверьте наличие у него `clients.read` и выполните команду.

```sh
dc --profile tools run --rm admin-cli employee grant-pipeline-report-delete \
  --email authorized-manager@example.invalid
```

При первой выдаче действующие менеджерские сессии этого сотрудника
отзываются. Сотрудник получит новое право при следующем входе.

## 7. Примените миграции и выполните безопасный откат

Сделайте backup перед обновлением. API проверяет `EnsureCurrent` и
не запускается при неприменённых миграциях.

```sh
dc run --rm migrate up
```

Для отката интерфейса сохраните текущий API. При наличии тестовых
партнёров запрещено запускать API без изоляции тестовых записей,
даже если третий домен временно отключён. Изоляция появилась в
`061a748` с миграцией `000029`. Её down-миграция запрещена при
наличии тестовых партнёров. См. [условия кабинета](partner-portal.md).

A07 (`495cead`) задаёт историческую границу для manager-only identity.
Более ранние версии игнорируют `technical_access=false`. Не выполняйте
`000011 down`. Проверка манифеста сама по себе не подтверждает
совместимость A07 с текущими данными и схемой.

Перед откатом API проверьте на изолированной копии цикл перехода
на выбранную версию и обратно с сохранением данных, прав, сессий
и незавершённых команд. Без подтверждения совместимости сохраните
текущий API и ограничьте доступ к затронутому кабинету на входе.
Перед сменой версии остановите приём новых команд и дождитесь
завершения текущих сверок.

Не удаляйте identities и историю и не меняйте `technical_access` для
облегчения отката. После возврата текущего API проверьте восстановление
сверок и отказ технического login приглашённому сотруднику.

## 8. Проверки здоровья

Management listener не публикуется, проверки — изнутри контейнера:

```sh
dc exec -T admin-api wget -qO- http://127.0.0.1:8092/live
dc exec -T admin-api wget -qO- http://127.0.0.1:8092/ready
```

`/live` отвечает `{"status":"ok"}`; `/ready` пингует admin DB и при
недоступности отдаёт 503. Снаружи проверяйте proxy:

```sh
curl --fail --silent --show-error --head https://admin.example.com/
```

### Единая проверка тестового стенда после выкладки

На хосте тестового стенда из корня проверенной копии Admin запустите
одну команду. Требуются Python 3.9+ и доступ к локальному Docker.

```sh
python3 deploy/scripts/check-stand.py
```

По умолчанию ожидаются четыре ответа 200. Проверяются готовность БД
через 127.0.0.1:8092/ready и заголовки HTML трёх интерфейсов test-admin.rkrs.ru.
Это проверка выдачи страниц, без входа и выполнения JavaScript.

После изменения авторизации или маршрутов вместо обычного запуска
используйте расширенный вариант. Не повторяйте его в цикле мониторинга.

```sh
python3 deploy/scripts/check-stand.py --check-auth
```

Он включает обычные проверки и шесть запросов без сессии. Ожидаются
ровно шесть ответов 401 с кодом unauthenticated. Пять GET проверяют
три профиля, журнал и привязку Telegram. Единственный POST содержит
новый Idempotency-Key, Origin, X-Requested-With и команду отмены с
нулевым ID. Даже при случайном наличии сессии этот ID недопустим.
Переходов по редиректам, авторизации и повторов запросов нет.

RUN обозначает запуск. Последние две цифры UUID заменяются порядковым
номером запроса в hex. Префикс d1a60001 помогает искать записи.
Скрипт сверяет каждый ответ API и готовности с единственной записью
docker logs rakurs-test-admin-api по request_id, методу, маршруту
и статусу. Для HTML запись Admin API не требуется. При успехе
LOG exact_matches=1/1 или 7/7 и PASS. При ошибке код выхода ненулевой.
Сохраняйте вывод вместе с отчётом о релизе. Не исключайте все 401
или все UUID с этим префиксом из мониторинга. Заголовок может прислать
любой клиент. Сопоставляйте только конкретные записи успешного запуска.
При задержке записи скрипт читает локальные логи до трёх раз без
повторных HTTP-запросов. Если строки всё ещё нет, сверьте UUID вручную.

## 9. Дымовой сценарий

1. Войти под администратором, проверить `/ready` (раздел 8).
2. Найти аккаунт по домену или ID; карточка показывает подключения с
   источником `core` и `observed_at`.
3. Открыть подключение: статусы авторизации, webhook, jobs, аудит.
4. «Система»: бекенд `core` — `available`, ревизия и контракт бекенда.
5. Проверить, что вход и действие попали в аудит.

Сквозной сценарий экранов — [демонстрация](demo-stage-4.md).

## 10. Ротация credentials

### `CORE_ADMIN_API_TOKEN`

1. Сгенерировать новый токен (например, `openssl rand -hex 32`),
   сохранить в хранилище секретов.
2. В репозитории `amocrm-pro` обновить `ADMIN_API_TOKEN` и перезапустить
   `api` (`docker compose -f docker-compose.activity.yml up -d api`).
3. В `/etc/amocrm-admin/admin.env` обновить `CORE_ADMIN_API_TOKEN`.
4. Пересоздать admin-api, чтобы он прочитал env:
   `dc up --detach admin-api` (перезапуск без пересоздания env не
   подхватывает).
5. Проверить: `/ready` отвечает 200, затем войти и открыть «Систему»
   или запросить `GET /api/v1/system/backends` с сессией; бекенд `core`
   должен быть `available` со свежим `observed_at`.

Порядок важен: сначала Core, потом admin. Пока токены не совпали, `core`
показывается как `unavailable` (кратковременное окно), остальные данные
и вход не страдают. Сессии сотрудников не отзываются.

### Пароль admin DB (`ADMIN_DB_PASSWORD`)

Нужно короткое окно обслуживания: пароль в БД и пароль в env меняются
по очереди.

1. Сгенерировать пароль и сохранить в хранилище секретов.
2. Войти в psql внутри контейнера и сменить пароль без эха
   (команда `\password` не печатает и не хранит его в истории):
   `dc exec admin-postgres psql -U admin -d postgres`, далее
   `\password admin`.
3. В `/etc/amocrm-admin/admin.env` обновить `ADMIN_DB_PASSWORD` и
   пароль в `DATABASE_URL`. Это независимые значения: release compose
   не строит DSN из `ADMIN_DB_PASSWORD`. В URL пароль должен быть
   percent-encoded, в `ADMIN_DB_PASSWORD` хранится исходный пароль.
   Не менять hostname `admin-postgres`, порт, имя БД и параметры DSN.
4. Пересоздать postgres и admin-api, чтобы env совпал с БД:
   `dc up --detach --force-recreate admin-postgres admin-api`.
   Пересоздание postgres не трогает volume с данными; это важно и для
   `restore-check`, который читает `POSTGRES_PASSWORD` из контейнера.
5. Проверить `/ready` и вход. API, `migrate` и `admin-cli` используют
   один `DATABASE_URL` из обновлённого env-файла. Отдельно пересоздавать
   одноразовые `migrate`/`admin-cli` не нужно: каждый новый запуск `dc`
   читает этот файл.

### Что означает «cookie secret»

В этом проекте подписи cookie нет и соответствующего секрета не
существует. Проверка по коду:

- `config.LoadAPI`
  ([config.go](../../backend/internal/platform/config/config.go))
  не читает cookie/session secret; из конфигурации берётся только
  `CookieSecure`, производный от `APP_ENV=production`.
- Сессия — 32 случайных байта (`auth.NewToken`), в
  `sessions.token_hash` хранится только SHA-256
  ([token.go](../../backend/internal/auth/token.go)); cookie
  `HttpOnly; Secure; SameSite=Strict` несёт непрозрачный токен
  ([sessions.go](../../backend/internal/auth/sessions.go)).

Поэтому ротация «cookie secret» = инвалидация всех сессий плюс смена
пароля admin DB:

1. Отозвать сессии у каждого активного сотрудника (каждый вызов
   аудируется):

   ```sh
   dc exec -T admin-postgres psql -U admin -d admin -tAc \
     "SELECT email FROM employees WHERE status='active'" |
   while read -r email; do
     dc --profile tools run --rm -T admin-cli \
       employee revoke-sessions --email "$email"
   done
   ```

2. Сменить `ADMIN_DB_PASSWORD` (процедура выше).

Существующие cookie после этого перестают находить сессию, все
сотрудники входят заново. Пароль БД закрывает доступ к хешам сессий.

## 11. Наблюдаемость

Метрики — `/metrics` на management listener `:8092`, без
аутентификации, доступ только из внутренней сети
([ADR-0013](../adr/0013-admin-metrics.md)). Prometheus оператора
подключается к внутренней сети `web` release compose, где доступен API.
Для проекта `amocrm-admin`, указанного в функции `dc` выше:

```sh
docker network connect amocrm-admin_web <prometheus-container>
```

Если изменён `-p`, заменить префикс `amocrm-admin` именем этого проекта.
Management listener остаётся без опубликованного порта.

Задача scrape: target `admin-api:8092` (или IP контейнера), job
`admin-api`. Labels конечны: `route`, `method`, `status`, `backend`,
`outcome`; UUID, email, домены и request id в labels запрещены.
`backend` — код из `backends.yaml`.

На что алертить (словами):

- `admin_backend_up{backend="core"} == 0` дольше 5 минут — бекенд
  недоступен; админка работает частично.
- `up{job="admin-api"} == 0` или `/ready` не 200 — admin-api или его
  БД недоступны.
- Доля 5xx: `rate(admin_http_requests_total{status=~"5.."}[5m])`
  относительно всех запросов (порог, например, 2% за 15 минут).
- `time() - admin_backend_last_response_timestamp_seconds > 900` —
  давно нет успешного ответа бекенда.
- Рост `admin_http_request_duration_seconds` выше привычного p95.

Ссылки Grafana/Loki задаются на admin-api (`GRAFANA_BASE_URL`,
`LOKI_BASE_URL`) и показываются на экране «Система». Логи контейнеров —
json-file с ротацией; для поиска по логам отправляйте их в Loki
оператора (агент на хосте).

## 12. Retention и prune

Политика хранения — [ADR-0014](../adr/0014-admin-db-retention.md):
аудит 365 суток, терминальные операции 180, истёкшие/отозванные сессии
30. Удаляет только `admin-cli prune`, всегда сначала dry-run, затем тот
же вызов с `--confirm`:

```sh
dc --profile tools run --rm -T admin-cli prune \
  --audit-before "$(date -u -d '365 days ago' +%F)" \
  --operations-before "$(date -u -d '180 days ago' +%F)" \
  --sessions-before "$(date -u -d '30 days ago' +%F)"
```

Проверить счетчики dry-run и выполнить удаление:

```sh
dc --profile tools run --rm -T admin-cli prune \
  --audit-before "$(date -u -d '365 days ago' +%F)" \
  --operations-before "$(date -u -d '180 days ago' +%F)" \
  --sessions-before "$(date -u -d '30 days ago' +%F)" --confirm
```

Рекомендуемое расписание — раз в сутки ночью (03:30 UTC) из cron;
оберните обе команды в скрипт `/usr/local/bin/amocrm-admin-prune`
(вне репозитория) и добавьте:

```cron
30 3 * * * /usr/local/bin/amocrm-admin-prune >>/var/log/admin-prune.log 2>&1
```

Ненулевой код возврата cron обязан алертить. Незавершённые операции не
удаляются никогда.

## 13. Резервное копирование

Бэкап — `pg_dump --format=custom`; цели `make backup-db` и
`make restore-check` работают из checkout, им можно передать prod-файлы
(как в разделе 7). Бэкап:

Для приёмочной проверки с точным сравнением числа строк остановите
`admin-api` и другие writers до `backup-db` и не запускайте их до окончания
`restore-check`. Сам `pg_dump` даёт согласованный snapshot и без остановки,
но сравнение восстановленного snapshot с уже изменившейся live-БД не имеет
смысла. Плановый online backup разрешён; точную сверку выполнять в отдельном
окне без записей.

```sh
make backup-db BACKUP_DIR=/var/backups/amocrm-admin \
  COMPOSE="docker-compose -p amocrm-admin \
    --env-file /etc/amocrm-admin/admin.env" \
  COMPOSE_FILE=deploy/docker-compose.release.yml
```

Эквивалент без make (тот же `pg_dump` внутри контейнера):

```sh
dc exec -T admin-postgres pg_dump --format=custom --no-owner \
  --no-privileges --username=admin --dbname=admin \
  > /var/backups/amocrm-admin/admin-$(date -u +%Y%m%d-%H%M%S).dump
```

Проверка restore в черновую БД (живая база только читается, черновая
удаляется на выходе):

```sh
make restore-check RESTORE_CONFIRM=restore-check \
  BACKUP_FILE=/var/backups/amocrm-admin/admin-20260913-033000.dump \
  COMPOSE="docker-compose -p amocrm-admin \
    --env-file /etc/amocrm-admin/admin.env" \
  COMPOSE_FILE=deploy/docker-compose.release.yml
```

После успешной проверки и автоматического удаления scratch DB снова запустите
`admin-api` и проверьте `/ready`.

Расписание: бэкап ежедневно, копия дампов на другой хост/в объектное
хранилище; учебный restore — раз в месяц, после ротации пароля БД и
перед миграциями. Хранить не меньше 30 ежедневных и 12 месячных дампов.

## 14. Аварийные сценарии

**admin-api недоступен.** `dc ps`, затем `dc logs --tail=200 admin-api`
и `dc exec -T admin-api wget -qO- http://127.0.0.1:8092/ready`. Частые
причины: непримененная миграция (`dc run --rm migrate up`), рассинхрон
`ADMIN_DB_PASSWORD` с БД (раздел 10), занятый TLS порт, невалидный env
(ошибка конфигурации в логах). Поднять: `dc up --detach admin-api`.

**Один бекенд недоступен.** Частичная доступность: его данные —
`unavailable`, вход и остальные бекенды работают. Проверить
`admin_backend_up{backend="core"}`, состояние admin listener Core и
совпадение токена (после ротации — раздел 10). Ошибка в интерфейсе
показывает источник, повторять команды не нужно до восстановления.

**Рост диска admin DB.** Проверить размеры таблиц:

```sh
dc exec -T admin-postgres psql -U admin -d admin <<'SQL'
SELECT pg_size_pretty(pg_total_relation_size('admin_audit_log')),
       pg_size_pretty(pg_total_relation_size('operations')),
       pg_size_pretty(pg_total_relation_size('sessions'));
SQL
```

Затем dry-run prune (раздел 12), при необходимости расширить диск,
очистить старые дампы. `DELETE` не уменьшает файл: место
переиспользуется autovacuum; при аномальном росте — `VACUUM (FULL)` в
окно обслуживания.

**Массовый ре-логин.** Технические сессии и сессии менеджеров по
старому контракту истекают по `SESSION_ABSOLUTE_TTL` (12h) и
`SESSION_IDLE_TTL` (2h). Новая форма менеджеров включает скользящий
срок 8 или 30 часов. Явный отзыв доступа завершает сессию. Причину
проверяйте по `admin_audit_log` и `sessions`. Если сотрудники входят
одновременно, ограничитель `LOGIN_RATE_PER_MINUTE` может отклонять
входы — на время поднимите значение и перезапустите admin-api.

Для включения новых сроков сначала выпустите миграцию `000021` и API,
затем менеджерскую сборку. Проверьте вход с галочкой, повторное открытие
браузера и срок после действия в видимой вкладке. Фоновый опрос должен
оставлять срок прежним.

## 15. Ссылки

- [local-run.md](local-run.md) — локальный dev-стек, e2e, фикстуры.
- [demo-stage-4.md](demo-stage-4.md) — реестр, подписки, частичная
  доступность, метрики.
- [new-module.md](new-module.md) — подключение нового модуля/бекенда.
- [../design/architecture.md](../design/architecture.md) — топология.
- [../design/admin-db-schema.md](../design/admin-db-schema.md) — схема,
  retention, backup.
- [../adr/0013-admin-metrics.md](../adr/0013-admin-metrics.md) —
  метрики и labels.
- [../adr/0014-admin-db-retention.md](../adr/0014-admin-db-retention.md)
  — retention.

## Проверки подключений

Время backend-снимка и время проверки amoCRM различаются. Состояние active
означает установку; подтверждённый доступ требует свежего verification.
Новое расписание Core изначально выключено. Порядок pilot rollout и env:
[Core runbook](https://github.com/sk1fy/amocrm-pro/blob/79011d1b28fcc13a6dbe9bdcf5b4bdccd80cd888/docs/runbooks/connection-verification.md).
Не включать весь охват до 24-часового наблюдения pilot. Отключение scheduler
оставляет ручные проверки и polling интерфейса рабочими.

### Личная привязка Telegram

Без PARTNER_TELEGRAM_BOT и PARTNER_TELEGRAM_RELAY_SECRET создание
отключено. Для стенда указать имя без @ и отдельный случайный секрет
минимум 32 символа. Использовать один бот на окружение. Не публиковать
management. Настроить отдельный приёмник Telegram с согласованным списком
тестовых пользователей. До готовности приёмника не включать привязку.
Отключение конфигурации не удаляет подтверждённые записи.

На тестовом стенде добавить deploy/docker-compose.telegram-test.yml
последним файлом Compose. PARTNER_TELEGRAM_TEST_ROUTES перечисляет
разрешённые пары UUID партнёра и числового ID пользователя через знак
равенства, пары разделяются запятой. Для личного чата ID совпадает
с ID владельца. Остальным партнёрам выпуск ссылки недоступен.
В конфигурации приёмника на том же хосте задать ADMIN_MANAGEMENT_ORIGIN
равным http://127.0.0.1:8092 с учётом MANAGEMENT_PORT. TLS-прокси
передаёт только POST /telegram на 127.0.0.1:9087. Не проксировать 8092.

Для проверки смены разрешить вторую пару с тем же UUID партнёра
и другим ID Telegram в обоих сервисах. Параллельно активен один чат.

### Telegram, группы PRO

После миграции 035 настроить PARTNER_TELEGRAM_VERIFY_ORIGIN для Admin.
Это адрес внутреннего сервиса бота по HTTPS или HTTP на 127.0.0.1
в общем сетевом пространстве. В контейнере loopback указывает на сам
контейнер. Для отдельного хоста нужен закрытый TLS-прокси до обработчика
POST /internal/verify-group. Не публиковать путь через внешний ingress.
Проверить, что прокси пропускает Bearer только к этому обработчику.
Без настройки выбор новой группы закрыт.

В сервисе бота задать TELEGRAM_BOT_TOKEN через хранилище секретов.
Разрешить боту HTTPS к api.telegram.org без журналирования URI.
Обновить allowed_updates вебхука до message и my_chat_member.
Проверить /menu владельца, /group, подтверждение в кабинете,
запрет команд участникам группы и возврат в личный чат.
Откат миграции невозможен при выбранных группах, включая паузу.
Использовать резервную копию и совместимые версии приложений.

### Фоновая доставка, только тестовый контур

Порядок включения после приёмки. Platform 000064, Admin 000036 и 000037,
бот с TELEGRAM_SEND_ROUTES, затем приватный мост POST /internal/send без
логов тел и заголовков. Не публиковать через внешний ingress. Проверить
путь без авторизации, ожидается отказ. Личный маршрут владельца разрешить
даже при выборе группы для последнего напоминания.

В тестовом overlay Admin включить PARTNER_TELEGRAM_COLLECT=true.
Для отправки отдельно установить PARTNER_TELEGRAM_DELIVER=true.
Требуются проверенный тестовый бот и адрес моста на 127.0.0.1. До включения
проверить очередь. При выключении отправки сбор продолжается и накапливает
события. Для остановки обоих процессов отключить оба флага. Записи unknown
не переотправлять. При откате остановить обработчики до смены версии схемы.

### Проверка журнала после миграции 038

В технической панели откройте «Система → Telegram» под operator или admin.
Проверьте время снимка, возраст очереди, фильтры ошибок и отмен.
Для паузы оставьте PARTNER_TELEGRAM_COLLECT=true и задайте
PARTNER_TELEGRAM_DELIVER=false. Перезапустите Admin штатно с обновлённым
окружением, перепроверьте флаги и дождитесь полного цикла сбора.
Перед возобновлением проверьте список получателей и доступность источников.
Верните DELIVER=true через тот же механизм. Диспетчер проверяет актуальность
при выдаче. Не сбрасывайте unknown, отправка могла состояться.
Уже переданное боту сообщение остановкой отозвать нельзя.

### Подготовка пилота Telegram

Поверх release и partners подключить docker-compose.telegram.yml.
Нужен отдельный мост из loopback admin-api в loopback процесса бота
для двух POST /internal/verify-group и /internal/send. Снаружи только
POST /telegram. Не использовать учётные данные и БД стенда.

В обоих процессах PARTNER_TELEGRAM_MODE=production, одинаковые
PARTNER_TELEGRAM_BOT (без @), PARTNER_TELEGRAM_PARTNERS (UUID через
запятую либо явно all), отдельный PARTNER_TELEGRAM_RELAY_SECRET.
PARTNERS_PUBLIC_ORIGIN в Admin строго https://part.rkrs.ru.
PARTNER_TELEGRAM_VERIFY_ORIGIN указывает на локальный мост.
Начать с выключенных COLLECT и DELIVER. Для пробного сбора включить
PARTNER_TELEGRAM_COLLECT, PARTNER_TELEGRAM_TOPICS=billing.
Допустимые темы через запятую без пробелов либо none (по умолчанию).
Перед отправкой сверить очередь и разрешения. Включать
PARTNER_TELEGRAM_DELIVER сначала на боте, затем в Admin.
Ставить на паузу в обратном порядке, дождаться окончания попыток.
Снятие темы отменяет события, включая ожидающие, с причиной disabled.
Пауза сохраняет очередь. Не использовать смену тем вместо паузы.

### Приёмка источников

| Тема | Необходимые данные |
| --- | --- |
| phone | Атрибуция установки по номеру |
| referral | Новая атрибуция по коду и доступ к клиенту |
| expiring, removed | Подтверждённый срок или закрытие эпизода |
| discovery | Два полных снимка amoMarket с одним источником и охватом |
| renewal | Свежая лицензия amoSTART |
| subscription | Подтверждённая история продления |
| seats | Изменение состава Account Gateway и свежий снимок |
| billing | Операция бонусов, счёт или оплата в Admin |
| pro_expiry | Действительная дата окончания тарифа |
| limit | Новое подключение сверх лимита |

Проверять на разрешённом пилоте по одной теме. Зафиксировать факт
источника, ровно одну квитанцию, получателя и кнопку. Повторить сбор,
проверить отсутствие дублей. Непроверенные темы не включать.
Отсутствие наблюдения не означает удаление или ноль мест.

При временной несвежести состава пользователей, лицензии или каталога
ожидающее событие остаётся в очереди. Перед отправкой действует лимит
пяти попыток. В смешанной сводке при исчерпании попыток неподтверждённая
тема получает failed/source, подтверждённые доставляются.
Уже созданное финальное напоминание PRO, отложенное на ночь, допускается
до 10:00 МСК следующего дня с повторной проверкой срока и владельца.

Закрытый мост для Linux с systemd находится в deploy/telegram.
При подготовке отдельного хоста проверить путь systemd-socket-proxyd,
установить одноимённые .socket и .service и запустить сокет до Compose.
Для TELEGRAM_RELAY_IMAGE закрепить nginx по digest. Внутри сети Admin
слушает 127.0.0.1:9088. Проверить 403 на POST без Bearer и 404 на
/telegram. Создать отдельную системную группу partner-telegram.
Задать её числовой GID через TELEGRAM_RELAY_GID до запуска. Сокет
доступен этой группе и root, монтируется только в relay.
Пересоздавать relay вместе с admin-api при смене сетевого пространства.
Проверить доступность моста перед запуском отправки.

## Внешний виджет Сона

1. В Core и Platform выполнить подготовку по
   `amocrm-pro/docs/runbooks/sona-receiver.md` и проверить договорённые
   домены, UUID FREE-продукта и список сотрудников пилота.
2. Применить миграцию Admin `000039_external_widget_review`. Развернуть BFF
   и клиент одной версии. Включить `APP_EXTERNAL_WIDGETS_ENABLED=true`
   в окружении Admin API, обновить сессию. При старом BFF флаг отсутствует.
3. В «Установках» найти попытку по телефону, подтвердить сохранение строки
   при переходе к клиенту, проверить вкладки пользователей и виджетов,
   поставить и снять проверку. Проверить штатного клиента без Соны,
   отсутствие доступа у сотрудника вне пилота и раздельную статистику.
4. Для отката интерфейса выключить `APP_EXTERNAL_WIDGETS_ENABLED` и обновить
   сессию. Остановка приёма выполняется отдельно в Core и Platform.
   Сохранить историю команд, профили и фоновую очистку. Не откатывать
   миграцию с существующими квитанциями.
