import { useQuery } from '@tanstack/react-query'
import { useId, useRef, useState, type FormEvent } from 'react'
import { createRequestKey } from '../src/features/operations/intents'
import { CommandFeedback, useAccountCommand, VersionConflict } from './accountCommands'
import { getAmoMarketSettings } from './accountsApi'
import { ReadFailure, useAccountAccessError, type AccountAccess } from './AccountsPage'
import dialogStyles from './InstallationsPage.module.css'
import styles from './MarketPage.module.css'

export function MarketSettings(access: AccountAccess) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal()
          setOpen(true)
        }}
      >
        Настройки
      </button>
      <dialog
        ref={dialog}
        className={dialogStyles.settingsDialog}
        aria-labelledby={title}
        onClose={() => setOpen(false)}
      >
        <div className={dialogStyles.heading}>
          <h2 id={title}>Настройки amoМаркета</h2>
          <button type="button" onClick={() => dialog.current?.close()}>
            Закрыть
          </button>
        </div>
        {open ? <MarketSettingsForm {...access} /> : null}
      </dialog>
    </>
  )
}

function MarketSettingsForm(access: AccountAccess) {
  const current = useQuery({
    queryKey: ['managers', 'amo-market-settings', access.scope],
    queryFn: ({ signal }) => getAmoMarketSettings(signal),
    refetchOnMount: true,
    retry: false,
  })
  useAccountAccessError(current.error, access.onExpired, access.onForbidden)
  const command = useAccountCommand('amo-market-settings', {
    ...access,
    onSaved: () => void current.refetch(),
  })
  if (current.isError) {
    return <ReadFailure error={current.error} retry={() => void current.refetch()} />
  }
  if (current.isPending) return <p role="status">Загружаем настройки…</p>
  const { enabled, version } = current.data
  const latest = { enabled: String(enabled) }
  const { draft, state } = command.entry
  const checked = (draft?.values.enabled ?? latest.enabled) === 'true'

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    command.start({
      kind: 'market-settings',
      key: createRequestKey(),
      version: draft?.base ?? version,
      body: JSON.stringify({ enabled: checked }),
    })
  }

  return (
    <form className={styles.settingsForm} onSubmit={save}>
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={command.locked || state.kind === 'conflict'}
          onChange={(event) =>
            command.edit('enabled', String(event.currentTarget.checked), latest, version)
          }
        />{' '}
        Проверять виджеты при автообновлении аккаунтов
      </label>
      <p className={styles.meta}>
        Настройка действует на аккаунты, допущенные к плановой проверке.
      </p>
      <button
        type="submit"
        disabled={command.locked || state.kind === 'conflict' || checked === enabled}
      >
        Сохранить
      </button>
      <VersionConflict command={command} version={version} latest={latest} />
      <CommandFeedback command={command} />
    </form>
  )
}
