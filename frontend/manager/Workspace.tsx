import { useQuery } from '@tanstack/react-query'
import { pendingPartners } from './partnersApi'
import { useRef, useState, type ReactNode } from 'react'
import { BrandLogo } from '../src/components/BrandLogo'
import shell from '../src/components/ManagerWorkspace.module.css'
import { listSearch, ManagerLink } from './accountsLocation'
import styles from './ManagerApp.module.css'

const sections = [
  {
    key: 'installations',
    title: 'Установки',
    hint: 'Новые и проверенные, карточки аккаунтов',
    icon: 'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
  },
  {
    key: 'clients',
    title: 'Клиенты',
    hint: 'Аккаунты: amoCRM до, тариф, чей клиент',
    icon: 'M16 20v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-4M14 4a4 4 0 0 1 0 8M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  },
  {
    key: 'widgets',
    title: 'Виджеты',
    hint: 'Список, установки, проблемы',
    icon: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  },
  {
    key: 'market',
    title: 'amoМаркет',
    hint: 'Виджеты из Маркета у наших клиентов',
    icon: 'M4 9h16l-2-5H6l-2 5Zm1 0v11h14V9M9 20v-6h6v6',
  },
  {
    key: 'partners',
    title: 'Партнёры',
    hint: 'Справочник, запросы на оплату',
    icon: 'M3 20V7l9-4 9 4v13H3Zm6 0v-6h6v6M7 9h1m4 0h1m4 0h1',
  },
  {
    key: 'feed',
    title: 'Лента событий',
    hint: 'События по всем доступным аккаунтам',
    icon: 'M4 6h16M4 12h16M4 18h10',
  },
  {
    key: 'staff',
    title: 'Сотрудники',
    hint: 'Люди и доступ по блокам',
    icon: 'M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m-3-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  },
] as const

export function workspaceSection(search: string) {
  const value = new URLSearchParams(search).get('section')
  return sections.find(({ key }) => key === value)?.key ?? 'installations'
}

function sectionSearch(search: string, section: (typeof sections)[number]['key']) {
  return listSearch(search, section)
}

export function Workspace({
  search,
  navigate,
  name,
  canReadMarket,
  canManagePartners,
  scope,
  onLogout,
  logoutPending,
  logoutFailed,
  children,
}: {
  search: string
  navigate: (search: string) => void
  name: string
  canReadMarket: boolean
  canManagePartners: boolean
  scope: string
  onLogout: () => void
  logoutPending: boolean
  logoutFailed: boolean
  children: ReactNode
}) {
  const pending = useQuery({
    queryKey: ['partners', scope, 'pending'],
    enabled: canManagePartners,
    queryFn: ({ signal }) => pendingPartners(signal),
    refetchInterval: 60000,
  })
  const section = workspaceSection(search)
  const [menuOpen, setMenuOpen] = useState(() => window.innerWidth >= 1100)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)

  function select(search: string) {
    navigate(search)
    if (mobileMenuOpen) {
      setMobileMenuOpen(false)
      menuButton.current?.focus()
    }
  }

  return (
    <div
      className={shell.shell}
      data-overview="true"
      data-menu-open={menuOpen}
      data-mobile-open={mobileMenuOpen}
    >
      <header className={shell.topbar}>
        <button
          type="button"
          ref={menuButton}
          className={shell.mobileMenuButton}
          aria-controls="manager-nav"
          aria-expanded={mobileMenuOpen}
          aria-label="Меню"
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          ☰
        </button>
        <span className={shell.brand}>
          <BrandLogo /> Ракурс
        </span>
        <span className={shell.product}>Сервер виджетов</span>
        <div className={shell.profile + ' ' + styles.employee}>
          <span>{name}</span>
          {import.meta.env.BASE_URL === '/managers/' ? <a href="/login">Сменить кабинет</a> : null}
          <button type="button" onClick={onLogout} disabled={logoutPending}>
            Выйти
          </button>
        </div>
      </header>
      <aside id="manager-nav" className={shell.sidebar}>
        <button
          type="button"
          className={shell.menuButton}
          aria-controls="manager-sections"
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Свернуть меню' : 'Развернуть меню'}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span aria-hidden="true">{menuOpen ? '‹' : '›'}</span>
          {menuOpen ? 'Свернуть меню' : null}
        </button>
        <nav id="manager-sections" className={shell.menu} aria-label="Кабинет менеджеров">
          {sections
            .filter(({ key }) => key !== 'market' || canReadMarket)
            .filter(({ key }) => key !== 'partners' || canManagePartners)
            .map(({ key, title, hint, icon }) => (
              <ManagerLink
                key={key}
                search={sectionSearch(search, key)}
                navigate={select}
                current={section === key}
                label={title}
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  aria-hidden="true"
                >
                  <path d={icon} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className={shell.menuLabel}>
                  {key === 'partners' && pending.isSuccess && pending.data > 0 && (
                    <span className={styles.partnerBadge}>{pending.data} запр.</span>
                  )}
                  {title}
                  <small>{hint}</small>
                </span>
              </ManagerLink>
            ))}
        </nav>
      </aside>
      <main className={shell.main}>
        {logoutFailed ? <p role="alert">Не удалось выйти. Повторите попытку.</p> : null}
        {logoutPending ? <p role="status">Завершаем сеанс…</p> : null}
        <div className={styles.content} hidden={logoutPending}>
          {children}
        </div>
      </main>
    </div>
  )
}
