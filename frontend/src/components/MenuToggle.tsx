import styles from './MenuToggle.module.css'

type Props = { expanded: boolean; controls: string; onToggle: () => void }

export function MenuToggle({ expanded, controls, onToggle }: Props) {
  const label = expanded ? 'Свернуть меню' : 'Развернуть меню'
  return (
    <button
      type="button"
      className={styles.toggle}
      aria-controls={controls}
      aria-expanded={expanded}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <span aria-hidden="true">{expanded ? '‹' : '›'}</span>
      {expanded && label}
    </button>
  )
}
