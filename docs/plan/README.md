# Текущие задачи и внешняя приёмка

Текущее устройство приложения описано в [design](../design/architecture.md),
эксплуатация — в [runbooks](../runbooks/operator.md).
Завершённые планы удалены; их прежние версии доступны в истории Git.
Локальные тесты не подтверждают состояние целевой среды.

## Открытые проверки перед выпуском

- [Кабинет партнёра](partner-portal.md).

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

## Текущая часть

- [История срока лицензии amoCRM](manager-license-history.md).
- [Общая пагинация таблиц и списков](shared-numbered-pagination.md).
- [Кабинет менеджеров V2. Отчёт по звонкам](manager-release-v2.md).
- [amoМаркет в кабинете менеджеров](manager-amomarket.md).
- [Автообновление amoМаркета](manager-amomarket-autorefresh.md).


- [Тариф и пробный период amoCRM](account-license.md).
- [Проверка при переустановке](installation-review-continuity.md).
- [Статус клиента при подписке «Все TOP»](manager-client-status-during-top.md).
- [Проверка лимита пользователей подписки](account-subscription-seat-checks.md).

- [Окно приглашения сотрудника](manager-staff-invite-dialog.md).

- [Тарифы и продление теста](manager-widget-tariffs.md).

- [Каталог и модальные формы виджетов](manager-widget-dialog.md).

- [Отзывы и продление в карточке аккаунта](account-widget-feedback.md).

- [Подписка клиента](account-subscription.md).

- [Панель настроек виджета](manager-widget-settings-panel.md).

- [Скрыть аудит в карточке клиента](hide-manager-audit.md).

- [Карточка клиента по макету](manager-client-card.md).

- [Лента событий и сотрудники по макету](manager-feed-staff-layout.md).

- [Каталог «Виджеты» по макету](manager-widgets-layout.md).

- [Клиенты по макету и отдельный раздел «Компании»](manager-clients-layout.md).

- [Общая настройка сделок по установкам](installation-deal-settings.md).
- [Контакт активации и сделки по установкам](installation-activation-company-deals.md).

- [Очередь установок по макету](manager-installation-queue-layout.md).

- [Рабочая очередь установок и карточка клиента](manager-installations-redesign.md).

- [Компании и workflow кабинета менеджеров V1, P12.2](company-workflows-v1.md).
- [Рабочий выпуск кабинета менеджеров V1, A08](manager-release-v1.md).

- [Вход в кабинет менеджеров V1](manager-auth-v1.md).
- [Менеджерский BFF и Platform V1](manager-platform-v1.md).
- [Рабочие клиенты в кабинете менеджеров V1](manager-clients-v1.md).
- [Рабочие виджеты в кабинете менеджеров V1](manager-widgets-v1.md).
- [Регистрация MVP контроля активности](activity-mvp-registration.md).
- [Пользователи amoCRM в карточке аккаунта](account-crm-users.md).
- [Спокойный интерфейс админки](calm-interface.md).
- [Исправления по аудиту 2026-11-07](audit-fixes.md).

## Новая работа

Перед реализацией создать patch-план с разделами «Объём», «Приёмка»
и «Отчёт», сверить его с текущим Core и следовать
[STYLE_GUIDE.md](../STYLE_GUIDE.md). После завершения перенести действующие
инструкции в design/runbooks, результаты — в PR/CI, затем удалить план.
