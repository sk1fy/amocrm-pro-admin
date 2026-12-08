import { useEffect, useId, useRef, type ReactNode } from 'react'
import styles from './DetailDrawer.module.css'

type Props = {
  title: string
  subtitle?: string
  open: boolean
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

export function DetailDrawer({ title, subtitle, open, onClose, children, footer }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const node = dialog.current
    if (!node) {
      return
    }
    if (open && !node.open) {
      node.showModal()
    }
    if (!open && node.open) {
      node.close()
    }
  }, [open])

  return (
    <dialog
      ref={dialog}
      className={styles.drawer}
      aria-labelledby={titleId}
      onClose={(event) => {
        // React bubbles `close` from a nested dialog (command confirmation):
        // only the drawer's own close dismisses it.
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <header className={styles.head}>
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle ? <p className={styles.subtitle}>{subtitle}</p> : null}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={footer ? 'Закрыть панель' : undefined}
          className={footer ? styles.iconClose : undefined}
        >
          {footer ? '×' : 'Закрыть'}
        </button>
      </header>
      <div className={styles.body}>{children}</div>
      {footer ? <footer className={styles.footer}>{footer}</footer> : null}
    </dialog>
  )
}
