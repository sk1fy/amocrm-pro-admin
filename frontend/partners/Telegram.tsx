import { TelegramGroup } from './TelegramGroup'
import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { QRCodeSVG } from 'qrcode.react'
import { DetailDrawer } from '../src/components/DetailDrawer'
import { telegram, type TelegramAction, type TelegramState, type Partner } from './api'
import { Metric } from './ui'
import s from './Portal.module.css'

const labels = {
  disabled: 'Подключение недоступно',
  disconnected: 'Не подключён',
  pending: 'Ожидает запуска',
  confirm: 'Ожидает подтверждения',
  expired: 'Ссылка недействительна',
  connected: 'Подключён',
  reconnect: 'Нужно переподключить',
}
type CardState = TelegramState & { previous?: TelegramState }
function example(action?: TelegramAction | 'start' | 'simulate', current?: CardState): CardState {
  const observed_at = new Date().toISOString()
  if (current && action === 'simulate')
    return {
      ...current,
      proposal_id: 'demo',
      proposed_group: current.group_name === 'Отдел внедрения' ? 'Поддержка' : 'Отдел внедрения',
    }
  if (current && (action === 'group' || action === 'private' || action === 'dismiss'))
    return {
      ...current,
      proposed_group: undefined,
      proposal_id: undefined,
      group_name:
        action === 'group'
          ? current.proposed_group
          : action === 'private'
            ? undefined
            : current.group_name,
      destination:
        action === 'group' ? 'group' : action === 'private' ? 'private' : current.destination,
    }
  const active = current?.state === 'connected' ? current : current?.previous
  if (action === 'cancel' && active) return active
  if (!action || action === 'disconnect' || action === 'cancel')
    return { state: 'disconnected', observed_at }
  if (action === 'issue')
    return { state: 'pending', observed_at, previous: active, replacing: !!active }
  return {
    state: action === 'start' ? 'confirm' : 'connected',
    observed_at,
    previous: action === 'start' ? active : undefined,
    replacing: action === 'start' && !!active,
    name: active?.username === 'example' ? 'Иван · учебный профиль' : 'Анна · учебный профиль',
    username: active?.username === 'example' ? 'example_two' : 'example',
  }
}
export function TelegramCard({ partner }: { partner: Partner }) {
  const demo = partner.cabinet_type === 'test'
  const client = useQueryClient()
  const key = ['partner-telegram', partner.id, demo]
  const [open, setOpen] = useState(false)
  const [groups, setGroups] = useState(false)
  const [remove, setRemove] = useState(false)
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => (demo ? example() : telegram(signal)),
    staleTime: demo ? Infinity : 0,
    gcTime: demo ? Infinity : 0,
    refetchInterval: (q) =>
      !demo &&
      !q.state.error &&
      (groups || ['pending', 'confirm'].includes(q.state.data?.state ?? ''))
        ? 3000
        : !demo && q.state.data?.group_name
          ? 30000
          : false,
  })
  const data = query.isError ? undefined : query.data
  const state = data?.state
  const close = () => {
    setOpen(false)
    setRemove(false)
    setGroups(false)
  }
  const mutation = useMutation({
    mutationFn: async (action: TelegramAction | 'start' | 'simulate') => {
      await client.cancelQueries({ queryKey: key })
      if (demo) return example(action, data)
      if (action === 'start' || action === 'simulate') throw new Error('Недоступно')
      const id =
        action === 'group' || action === 'dismiss'
          ? data?.proposal_id
          : action === 'private'
            ? data?.destination_id
            : data?.id
      return telegram(undefined, action, id)
    },
    onSuccess: async (next, action) => {
      await client.cancelQueries({ queryKey: key })
      client.setQueryData(key, next)
      if (action === 'simulate') return
      if (action !== 'issue' && action !== 'start') close()
      else setOpen(true)
    },
    onError: () => {
      void query.refetch()
    },
  })
  const busy = mutation.isPending
  const problem = mutation.isError && (
    <div role="alert">
      Действие не подтверждено. Проверьте состояние подключения и повторите попытку.
    </div>
  )
  const profile = (
    <bdi className={s.tgName}>
      {data?.name}
      {data?.username ? ' · @' + data.username : ''}
    </bdi>
  )
  const retry = <button onClick={() => void query.refetch()}>Проверить ещё раз</button>
  const bound = state === 'connected' || state === 'reconnect'
  return (
    <section className={s.card}>
      <Metric title={data?.group_name ? 'Telegram · группа' : 'Telegram · личный чат'} icon="user">
        <span aria-live="polite">
          {state ? labels[state] : query.isPending ? 'Проверяем подключение…' : 'Статус недоступен'}
        </span>
      </Metric>
      {state === 'connected' ? profile : <span>Бот «Ракурс | Партнёры»</span>}
      {state === 'connected' && data && (
        <TelegramGroup
          data={data}
          demo={demo}
          pro={partner.pro}
          open={groups}
          busy={busy}
          setOpen={(value) => {
            mutation.reset()
            setGroups(value)
          }}
          run={(action) => mutation.mutate(action)}
          error={mutation.error?.message}
        />
      )}
      {!demo && data?.delivery_enabled === false && (
        <span>Автоматическая отправка выключена. Выбранные настройки сохраняются.</span>
      )}
      {!open && !groups && problem}
      {query.isError ? (
        retry
      ) : bound ? (
        <div className={s.tgButtons}>
          {(state === 'connected' || data?.can_reconnect) && (
            <button disabled={busy} onClick={() => mutation.mutate('issue')}>
              {state === 'connected' ? 'Сменить профиль' : 'Переподключить'}
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              mutation.reset()
              setRemove(true)
              setOpen(true)
            }}
          >
            Отключить Telegram
          </button>
        </div>
      ) : (
        <button
          className={s.primary}
          disabled={!state || busy || state === 'disabled'}
          onClick={() => {
            mutation.reset()
            if (state === 'disconnected') mutation.mutate('issue')
            else setOpen(true)
          }}
        >
          {busy
            ? 'Подождите…'
            : state === 'pending' || state === 'confirm'
              ? 'Продолжить подключение'
              : state === 'expired'
                ? 'Обновить ссылку'
                : 'Подключить Telegram'}
        </button>
      )}
      {open && (
        <DetailDrawer
          open
          title={
            remove
              ? 'Отключить Telegram?'
              : data?.replacing
                ? 'Смена профиля Telegram'
                : 'Подключение Telegram'
          }
          subtitle={
            demo ? 'Учебный режим · без отправки сообщений' : 'Ракурс | Партнёры · личный чат'
          }
          onClose={close}
        >
          <div className={s.tgPanel}>
            {problem}
            {data?.replacing && (
              <p>Текущий профиль останется подключённым, пока вы не подтвердите новый.</p>
            )}
            {query.isError ? (
              retry
            ) : remove && bound ? (
              <>
                <strong>{profile}</strong>
                <p>
                  Доступ через бота и ожидающие уведомления будут отменены. Для повторного
                  подключения понадобится новая ссылка.
                </p>
                <div className={s.actions}>
                  <button disabled={busy} onClick={() => mutation.mutate('disconnect')}>
                    Отключить
                  </button>
                  <button onClick={close}>Оставить</button>
                </div>
              </>
            ) : state === 'pending' ? (
              <>
                <h3>1. Запустите бота</h3>
                {demo ? (
                  <button
                    disabled={busy}
                    className={s.primary}
                    onClick={() => mutation.mutate('start')}
                  >
                    Имитировать запуск бота
                  </button>
                ) : (
                  data?.link && (
                    <>
                      <p>
                        Откройте Telegram
                        <span className={s.tgDesktop}> или наведите камеру телефона на QR-код</span>
                        . В личном чате нажмите «Запустить».
                      </p>
                      <div className={s.tgLink}>
                        <QRCodeSVG
                          value={data.link}
                          size={176}
                          marginSize={4}
                          title="QR-код для подключения Telegram"
                        />
                        <div>
                          <a
                            className={s.button + ' ' + s.primary}
                            href={data.link}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Открыть Telegram
                          </a>
                          <p>
                            Ссылка действует 15 минут, до{' '}
                            {new Date(data.expires_at!).toLocaleTimeString('ru-RU', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            . Не пересылайте её.
                          </p>
                        </div>
                      </div>
                    </>
                  )
                )}
                <h3>2. Подтвердите профиль</h3>
                <p role="status">
                  После запуска вернитесь сюда. Имя получателя появится автоматически.
                </p>
                <div className={s.actions}>
                  {!demo && (
                    <button disabled={busy} onClick={() => mutation.mutate('issue')}>
                      Новая ссылка
                    </button>
                  )}
                  <button disabled={busy} onClick={() => mutation.mutate('cancel')}>
                    Отменить подключение
                  </button>
                </div>
              </>
            ) : state === 'confirm' ? (
              <>
                <h3>Подтвердите свой профиль</h3>
                <strong>{profile}</strong>
                <p>
                  Если вы не узнаёте этот профиль, отмените подключение. Подтверждение откроет
                  доступ к данным кабинета через бота.
                </p>
                <div className={s.actions}>
                  <button
                    disabled={busy}
                    className={s.primary}
                    onClick={() => mutation.mutate('confirm')}
                  >
                    Подтвердить подключение
                  </button>
                  <button disabled={busy} onClick={() => mutation.mutate('cancel')}>
                    Отменить подключение
                  </button>
                </div>
              </>
            ) : bound ? (
              <>
                <h3>Запрос на смену профиля больше не действует</h3>
                <p role="status">
                  Срок ссылки мог истечь или запрос завершили в другой вкладке. Текущий статус —{' '}
                  {labels[state]}. {profile}
                </p>
                {(state === 'connected' || data?.can_reconnect) && (
                  <button
                    disabled={busy}
                    className={s.primary}
                    onClick={() => mutation.mutate('issue')}
                  >
                    Получить новую ссылку
                  </button>
                )}
              </>
            ) : state === 'expired' ? (
              <>
                <h3>Ссылка больше не действует в этой сессии</h3>
                <p>
                  Срок истёк или подключение начали в другом браузере. Новая ссылка отменит
                  предыдущий запрос.
                </p>
                <button
                  disabled={busy}
                  className={s.primary}
                  onClick={() => mutation.mutate('issue')}
                >
                  Получить новую ссылку
                </button>
              </>
            ) : (
              <p role="status">{state && labels[state]}</p>
            )}
          </div>
        </DetailDrawer>
      )}
    </section>
  )
}
