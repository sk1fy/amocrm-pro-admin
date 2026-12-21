import { DetailDrawer } from '../src/components/DetailDrawer'
import type { TelegramState } from './api'
import { Lock } from './ui'
import s from './Portal.module.css'

export type GroupAction = 'private' | 'group' | 'dismiss' | 'simulate'
export function TelegramGroup({
  data,
  pro,
  demo,
  open,
  setOpen,
  busy,
  run,
  error,
}: {
  data: TelegramState
  pro: boolean
  demo: boolean
  open: boolean
  setOpen: (value: boolean) => void
  busy: boolean
  run: (action: GroupAction) => void
  error?: string
}) {
  const group = !!data.group_name
  const paused = data.destination === 'paused' || (group && !pro)
  const available = pro && (demo || !!data.group_link)
  const proposal = available && data.proposal_id && data.proposed_group
  const label = proposal ? 'Проверить группу' : group ? 'Сменить группу' : 'Выбрать группу'
  return (
    <>
      <div className={s.tgRoute}>
        <div>
          <span className={s.label}>Получатель уведомлений</span>
          <b>{group ? <bdi>{data.group_name}</bdi> : 'Личный чат'}</b>
        </div>
        <button
          type="button"
          disabled={busy || (!available && !group)}
          onClick={() => setOpen(true)}
        >
          {group ? 'Настроить' : label} {!pro && !group && <Lock />}
        </button>
      </div>
      {paused && (
        <p role="status">
          Доставка приостановлена.{' '}
          {pro ? 'Проверьте доступ бота и выберите группу заново.' : 'Для группы нужен PRO.'} Можно
          вернуться в личный чат.
        </p>
      )}
      {!available && pro && !group && <small>Выбор группы временно недоступен.</small>}
      <small>В личном чате с ботом команда /menu покажет баланс, тариф и аккаунты.</small>
      {open && (
        <DetailDrawer
          open
          title="Получатель уведомлений"
          subtitle="Telegram · один чат для уведомлений"
          onClose={() => setOpen(false)}
        >
          <div className={s.tgPanel}>
            {error && <p role="alert">{error}</p>}
            <div className={s.tgCurrent}>
              <span className={s.label}>{paused ? 'Приостановлено' : 'Сейчас выбран'}</span>
              <strong>{group ? <bdi>{data.group_name}</bdi> : 'Личный чат'}</strong>
              {group && (
                <button type="button" disabled={busy} onClick={() => run('private')}>
                  Вернуться в личный чат
                </button>
              )}
            </div>
            {proposal ? (
              <>
                <h3>Подтвердите группу</h3>
                <strong className={s.tgSelected}>
                  <bdi>{proposal}</bdi>
                </strong>
                <p>
                  После подтверждения уведомления будут приходить только в эту группу. Все участники
                  увидят названия аккаунтов, виджеты и сроки. Имена и телефоны клиентов, суммы и
                  баланс останутся скрытыми.
                </p>
                <div className={s.tgButtons}>
                  <button
                    type="button"
                    className={s.primary}
                    disabled={busy}
                    onClick={() => run('group')}
                  >
                    {busy ? 'Проверяем права…' : 'Подтвердить группу'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => run('dismiss')}>
                    Отменить выбор
                  </button>
                </div>
              </>
            ) : available ? (
              <>
                <h3>{label}</h3>
                <ol className={s.tgSteps}>
                  <li>
                    Добавьте бота в группу, которой управляете. Разрешите ему отправлять сообщения.
                  </li>
                  <li>
                    В личном чате с ботом нажмите «Выбрать группу» или отправьте /group. Выберите
                    рабочую группу.
                  </li>
                  <li>
                    Вернитесь сюда и подтвердите название. До подтверждения получатель не изменится.
                  </li>
                </ol>
                <p>
                  Если вы анонимный администратор, Telegram может скрыть ваши права от бота. В этом
                  случае можно оставить уведомления в личном чате.
                </p>
                {demo ? (
                  <button
                    type="button"
                    className={s.primary}
                    disabled={busy}
                    onClick={() => run('simulate')}
                  >
                    Имитировать выбор группы
                  </button>
                ) : (
                  <a
                    className={s.button + ' ' + s.primary}
                    href={data.group_link}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Открыть Telegram
                  </a>
                )}
              </>
            ) : (
              <p>Выбор группы доступен при действующем PRO и настроенном подключении групп.</p>
            )}
            <small>
              После окончания PRO доставка в группу остановится. Последнее напоминание придёт
              владельцу лично. Меню бота доступно только в личном чате.
            </small>
          </div>
        </DetailDrawer>
      )}
    </>
  )
}
