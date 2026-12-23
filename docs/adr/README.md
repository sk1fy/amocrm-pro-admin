# Architecture Decision Records

Нумерация сквозная. ADR не редактируются задним числом: новое решение —
новый ADR со ссылкой на отменяемый.

| № | Решение | Статус |
| --- | --- | --- |
| [0001](0001-admin-api-placement.md) | Отдельный Admin API и admin read listener в Core | принято |
| [0002](0002-frontend-stack.md) | Стек frontend | принято |
| [0003](0003-employee-sessions.md) | Вход сотрудников, сессии и роли | принято |
| [0004](0004-observations-and-states.md) | Наблюдения, свежесть и словарь состояний | принято |
| [0005](0005-admin-db-migrations.md) | Миграции admin DB | принято |
| [0006](0006-trusted-proxy-headers.md) | Доверие заголовкам прокси | принято; выбор адреса заменён ADR-0022 |
| [0007](0007-account-filter-scans.md) | Ограниченный скан для фильтров списка аккаунтов | принято |
| [0008](0008-account-stream-pagination.md) | Курсоры истории и операций аккаунта | принято |
| [0009](0009-durable-admin-operations.md) | Устойчивые операции и диагностика | принято |
| [0010](0010-stage-3-activity-stats.md) | Activity, lead-status и статистика | принято |
| [0011](0011-adapter-contract-v1.md) | Контракт адаптера бекенда v1 | принято |
| [0012](0012-subscriptions-source.md) | Источник подписок | принято |
| [0013](0013-admin-metrics.md) | Метрики Prometheus Admin API | принято |
| [0014](0014-admin-db-retention.md) | Retention и объём admin DB | принято |
| [0015](0015-connection-diagnostics-ux.md) | Диагностика подключения в UI | принято |
| [0016](0016-atomic-employee-access.md) | Атомарное изменение доступа сотрудников | принято |
| [0017](0017-connection-state-freshness.md) | Актуальность состояния установок | принято |
| [0018](0018-distribution-diagnostics.md) | Диагностика распределения | принято |
| [0019](0019-digital-pipeline-diagnostics.md) | Совместимость DP диагностики | решение зафиксировано |
| [0020](0020-account-crm-users.md) | Пользователи amoCRM в карточке аккаунта | принято |
| [0021](0021-calm-interface.md) | Спокойный интерфейс: норма без выделения | принято |
| [0022](0022-rightmost-forwarded-address.md) | Правое значение X-Forwarded-For | принято |

- [0023: локальная сессия менеджерского демо](0023-manager-demo-session.md).
- [0024: отдельная сессия кабинета менеджеров](0024-manager-auth-audience.md).
- [0025: менеджерский BFF и операции Platform V1](0025-manager-platform-bff.md).
- [0026. Версии карточки клиента и повтор команды](0026-manager-account-revisions.md).
- [0027. Менеджерские identities и атомарный доступ](0027-manager-staff-identity.md).

- [0028. Назначение frontend задаётся при сборке](0028-frontend-build-purpose.md).

- [0029. Единственный TLS ingress и точные образы выпуска](0029-release-ingress-and-identities.md).

- [0030. Компании и workflow через manager BFF](0030-company-workflow-manager-bff.md).
- [0031. Общая настройка сделок в разделе «Установки»](0031-shared-installation-deal-settings.md).

- [0032. Подписи аккаунта и виджета в ленте](0032-manager-feed-presentation.md).

- [0033. Выключение менеджерского доступа из списка сотрудников](0033-manager-access-switch.md).

- [0034. Право на чтение каталога виджетов](0034-manager-catalog-read.md).

- [0035. Настройка ответственных за установки](0035-installation-deal-owners.md).
- [0036. Управление подпиской в карточке клиента](0036-account-subscription.md).
- [0037. Отзыв об отдельном виджете](0037-widget-feedback.md).
- [0040. Предупреждение о лимите подписки](0040-subscription-seat-warning.md).
- [0041. Тариф amoCRM в кабинете менеджеров](0041-amocrm-account-license.md).
- [0042. Отчёт по звонкам через Platform](0042-manager-call-report.md).

- [ADR-0043. Проекция amoМаркета для кабинета менеджеров](0043-manager-amo-market-projection.md).
- [ADR-0044. Доставка снимков amoМаркета](0044-manager-amo-market-delivery.md).

- [0045. Переавторизация виджета клиента](0045-manager-client-widget-reauthorization.md).
- [0046. Отметки и показ виджетов в портрете](0046-manager-market-widget-preferences.md).
- [0047. Справочник категорий amoМаркета в Admin](0047-manager-market-categories.md).
- [0048. Пагинация по номерам страниц](0048-numbered-pagination.md).
- [0049. Номера страниц в amoМаркете](0049-market-numbered-pagination.md).
- [0050. Продление сессий менеджеров по действиям](0050-manager-session-modes.md).
- [0051. Отчёты во вкладке «Аудит»](0051-manager-account-audit.md).
- [0052. Email установщика в колонке «Контакт»](0052-installation-installer-email.md).
- [0053. Отдельный кабинет партнёра](0053-partner-portal.md).
- [0054. Заказы и закрепление установки](0054-partner-order-outcomes.md).
- [0055. Сводка по партнёрам для менеджеров](0055-manager-partner-directory.md).
- [0056. Тестовый кабинет партнёра](0056-partner-demo.md).
- [0057. Продление сессий партнёров по действиям](0057-partner-session-activity.md).
- [0058. Выбор уведомлений партнёра](0058-partner-notifications.md).
- [0059. Совместимость с историей установок](0059-widget-lifecycle.md).
- [0060. Доступ к аккаунтам партнёра](0060-partner-places.md).

- [0061. Пакеты мест в кабинете партнёра](0061-partner-packages.md).
- [0062. Личный Telegram](0062-partner-telegram.md).
- [0063. Группы и личное меню Telegram](0063-partner-telegram-group.md).
- [0064. Настройки и текст Telegram](0064-partner-notice-templates.md).
- [0065. События Telegram](0065-partner-notices.md).
- [0066. Доставка Telegram](0066-partner-dispatch.md).
- [0067. Окружения Telegram](0067-telegram-environments.md).

- [0068. Внешние виджеты в кабинете менеджеров](0068-external-widget-observations.md).
