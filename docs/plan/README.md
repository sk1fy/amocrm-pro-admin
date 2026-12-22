# Текущие задачи и внешняя приёмка

Текущее устройство приложения описано в [design](../design/architecture.md),
эксплуатация — в [runbooks](../runbooks/operator.md).
Архивный указатель сохраняет прежние пути к отчётам.
Локальные тесты не подтверждают состояние целевой среды.

## Открытые проверки перед выпуском

- [Сона · A5X в каталоге FREE](sona-receiver.md).

- [Проверка Admin на стенде](admin-stand-smoke.md).

- [Приёмка Telegram](partner-telegram-59-511.md).

- [Журнал и проверка Telegram](partner-telegram-57-58.md).

- [События и доставка Telegram](partner-telegram-55-56.md).

- [Настройки и шаблоны Telegram](partner-telegram-54.md).

- [Получатель и меню Telegram](partner-telegram-53.md).

- [Личный Telegram](partner-telegram-52.md).

- [Кабинет партнёра. Этапы 3 и 4](partner-cabinet-stage-3-4.md).

- [Кабинет партнёра. Этап 2](partner-cabinet-stage-2.md).

- [Кабинет партнёра. Этап 1](partner-cabinet-stage-1.md).

- [ ] Подтвердить соответствие работающих образов исходникам и версиям
  Core/Admin, выполнить smoke-проверки на целевой среде по
  [инструкции оператора](../runbooks/operator.md).
- [ ] Пройти живые OAuth/SDK и установленный виджет, проверить диагностику,
  восстановление, остановку прежнего writer и production cutover по
  [инструкции пилота распределения](../runbooks/lead-distribution-pilot.md).
- [ ] Для scheduler проверок подключений подтвердить пилот на одном аккаунте,
  наблюдение не менее 24 часов, затем охват 5% → 25% → 100%.
  Контролировать rate limit, latency и ложные auth errors; при проблемах
  отключить scheduler, сохранив UI polling и ручную проверку.
  Настройки и rollout — [проверки подключений](../runbooks/operator.md#проверки-подключений).
- [ ] Сверить на текущем Core восстановление внешних Activity-команд при
  потере ответа между эффектом и commit: durable intent до dispatch,
  единый command ID владельца, чтение исхода и командная идемпотентность.
  Выполнить fault-injection на актуальном коде Core.
- [ ] Подтвердить реальный restore согласованного backup, production TLS,
  reverse proxy, credentials, PostgreSQL-роли и эксплуатационный доступ.
  Процедуры — [инструкция оператора](../runbooks/operator.md).
- [ ] Выполнить нагрузочную приёмку на целевых объёмах 10⁴–10⁵ установок,
  EXPLAIN тяжёлых Core-запросов и пилот сотрудников.
- [ ] Перед выпуском получить review и зелёные проверки точных версий PR.
  Фиксировать версии, окружение и результаты внешней приёмки.

## Планы с открытыми проверками или без итогового отчёта

- [История установок и профиль FREE](widget-lifecycle.md).
- [Регистрация MVP «Контроля активности 2.0»](activity-mvp-registration.md).
- [P12.2. Компании и настройки workflow в кабинете менеджеров V1](company-workflows-v1.md).
- [amoМаркет в рабочем кабинете менеджеров](manager-amomarket.md).
- [Рабочий выпуск кабинета менеджеров V1, A08](manager-release-v1.md).
- [Кабинет менеджеров V2. Отчёт по звонкам](manager-release-v2.md).
- [Кабинет партнёра](partner-portal.md).
- [Кабинет партнёра и активация](partner-pro-activation.md).
- [Сохранённые отчёты по воронкам amoCRM](saved-pipeline-reports.md).

Перед выпуском истории установок и профиля FREE требуется повторить
`make check` на итоговой версии. Ограничения автоматического закрытия
установок и сравнение со стендом описаны в
[отчёте о статусе удаления](installation-removal.md#сопоставление-с-тестовым-стендом-pi).

## Архив отчётов

Здесь собраны отчёты об отдельных изменениях. Статус внешней приёмки
сверяйте с разделом выше и журналом конкретного выпуска.

- [Документация и проверки выпуска](project-maintenance.md).

- [Пользователи amoCRM в карточке аккаунта](account-crm-users.md).
- [Тариф и пробный период amoCRM](account-license.md).
- [Проверка лимита пользователей подписки](account-subscription-seat-checks.md).
- [Подписка клиента](account-subscription.md).
- [Отзывы и продление в карточке аккаунта](account-widget-feedback.md).
- [Исправления по аудиту 2026-11-07](audit-fixes.md).
- [Спокойный интерфейс админки](calm-interface.md).
- [Переавторизация виджета из карточки клиента](client-widget-reauthorization.md).
- [Скрыть аудит в карточке клиента](hide-manager-audit.md).
- [Контакт активации и сделки по установкам](installation-activation-company-deals.md).
- [Подсказка о статусе клиента в установках](installation-client-status-tooltip.md).
- [Ответственные за сделки по установкам](installation-deal-owners.md).
- [Общая настройка сделок по установкам](installation-deal-settings.md).
- [Метки установок и сделок](installation-lifecycle-tags.md).
- [Проверка первой установки виджета](installation-review-continuity.md).
- [Аудит в карточке клиента](manager-account-audit.md).
- [Шапка карточки клиента](manager-account-header.md).
- [Подробности истории клиента](manager-account-history-details.md).
- [Счётчики вкладок карточки клиента](manager-account-tab-counts.md).
- [Контакт в очереди установок](manager-activation-contact-fields.md).
- [Клиенты по телефону активации](manager-activation-phone-filter.md).
- [Отметки и портрет в рабочем amoМаркете](manager-amo-market-preferences.md).
- [Автообновление amoМаркета](manager-amomarket-autorefresh.md).
- [Исправления видимости amoМаркета](manager-amomarket-visibility-fixes.md).
- [Вход в кабинет менеджеров V1](manager-auth-v1.md).
- [Правила отчёта по звонкам, V2](manager-call-report-rules.md).
- [Карточка клиента по макету](manager-client-card.md).
- [Тариф amoCRM в списке клиентов](manager-client-license-tariff-column.md).
- [Ручная смена статуса клиента во время подписки TOP](manager-client-status-during-top.md).
- [Клиенты по макету и отдельный раздел «Компании»](manager-clients-layout.md).
- [A04. Рабочий раздел «Клиенты» в кабинете менеджеров](manager-clients-v1.md).
- [A06. Лента событий и история аккаунта](manager-events-v1.md).
- [Лента событий и сотрудники по макету](manager-feed-staff-layout.md).
- [Очередь установок по макету](manager-installation-queue-layout.md).
- [Рабочая очередь установок и карточка клиента](manager-installations-redesign.md).
- [История срока лицензии amoCRM](manager-license-history.md).
- [A02. Admin BFF и Platform V1](manager-platform-v1.md).
- [Окно приглашения сотрудника](manager-staff-invite-dialog.md).
- [A07. Сотрудники и менеджерский доступ](manager-staff-v1.md).
- [Каталог и модальные формы виджетов](manager-widget-dialog.md).
- [Панель настроек виджета](manager-widget-settings-panel.md).
- [Тарифы в карточке виджета](manager-widget-tariffs.md).
- [Каталог «Виджеты» по макету](manager-widgets-layout.md).
- [A05. Рабочий раздел «Виджеты»](manager-widgets-v1.md).
- [Общая пагинация таблиц и списков](shared-numbered-pagination.md).

- [История лицензии у партнёра](partner-license-history.md).
- [Выдача TOP-подписки](partner-top-dialog.md).
- [Администраторы в обычном кабинете](partner-admin-access.md).
- [Даты виджетов аккаунта](partner-widget-dates.md).
- [Свежесть состава виджетов](partner-widget-freshness.md).
- [Меню партнёра](partner-menu-icons.md).

- [История отключения виджета](disconnect-history.md).
- [Раскрытие установки для менеджера](installation-details.md).
- [Состояние установок в очереди](installation-list.md).
- [Статус удаления в очереди](installation-removal.md).

## Новая работа

Перед реализацией создать patch-план с разделами «Объём», «Приёмка»
и «Отчёт», сверить его с текущим Core и следовать
[STYLE_GUIDE.md](../STYLE_GUIDE.md). После завершения перенести действующие
инструкции в design/runbooks, результаты — в PR/CI, затем перенести ссылку
в архив. Открытые проверки оставлять в разделе приёмки.
