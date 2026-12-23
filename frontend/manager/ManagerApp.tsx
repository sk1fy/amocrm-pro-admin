import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { clearSession } from '../src/app/session'
import { LoginForm, LoginScreen } from '../src/components/LoginScreen'
import { loginErrorMessage } from '../src/states/login'
import { ManagerAccountCard } from './AccountCard'
import { AccountCommands } from './accountCommands'
import { AccountsPage } from './AccountsPage'
import { getAccountLocation, getExternalLocation } from './accountsLocation'
import { ExternalAccountCard } from './ExternalAccountCard'
import { Timeline } from './Timeline'
import { MarketPage } from './MarketPage'
import { WidgetsPage } from './WidgetsPage'
import { InstallationsHeading, InstallationsPage } from './InstallationsPage'
import { useManagerLocation } from './installationsLocation'
import { fetchManager, loginManager, logoutManager, recordManagerActivity } from './session'
import { isUnauthorized } from '../src/api/client'
import { useSessionActivity } from '../src/app/useSessionActivity'
import { setPortraitFilterOwner } from './portraitFilterStorage'
import { PartnersPage } from './PartnersPage'
import { StaffPage } from './StaffPage'
import { AcceptInvitationPage } from './AcceptInvitationPage'
import { Workspace, workspaceSection } from './Workspace'

const sessionKey = ['managers', 'me']

type LoginState = { kind: 'idle' } | { kind: 'pending' } | { kind: 'failed'; message: string }

export function ManagerApp({ initialInvitation = null }: { initialInvitation?: string | null }) {
  const [invitation, setInvitation] = useState(initialInvitation)
  return invitation !== null ? (
    <AcceptInvitationPage token={invitation} onAccepted={() => setInvitation(null)} />
  ) : (
    <AuthenticatedManagerApp />
  )
}

function AuthenticatedManagerApp() {
  const client = useQueryClient()
  const location = useManagerLocation()
  const session = useQuery({
    queryKey: sessionKey,
    queryFn: ({ signal }) => fetchManager(signal),
  })
  const [login, setLogin] = useState<LoginState>({ kind: 'idle' })
  const managerId = session.isSuccess ? (session.data?.id ?? null) : undefined
  useEffect(() => {
    if (managerId !== undefined) setPortraitFilterOwner(managerId)
  }, [managerId])
  const expire = useCallback(() => {
    setPortraitFilterOwner(null)
    clearSession(client)
    client.setQueryData(sessionKey, null)
    setLogin({ kind: 'idle' })
  }, [client])
  const checkGrants = useCallback(() => {
    void client.invalidateQueries({ queryKey: sessionKey })
  }, [client])
  const logout = useMutation({
    mutationFn: logoutManager,
    onSuccess: expire,
  })

  useSessionActivity(
    session.data?.tracksActivity === true && !logout.isPending,
    recordManagerActivity,
    isUnauthorized,
    expire,
  )

  async function submit(email: string, password: string, rememberDevice: boolean) {
    setLogin({ kind: 'pending' })
    try {
      const manager = await loginManager({ email, password, remember_device: rememberDevice })
      setPortraitFilterOwner(null)
      clearSession(client)
      client.setQueryData(sessionKey, manager)
      setLogin({ kind: 'idle' })
    } catch (error) {
      setLogin({ kind: 'failed', message: loginErrorMessage(error) })
    }
  }

  if (session.isSuccess && session.data) {
    const manager = session.data
    const scope = JSON.stringify([
      manager.id,
      manager.grants.slice().sort(),
      manager.widgetTechnicalControls,
      manager.externalWidgets,
    ])
    const section = workspaceSection(location.search)
    const clients = section === 'clients'
    const widgets = section === 'widgets'
    const feed = section === 'feed'
    const selected = getAccountLocation(location.search)
    const external = manager.externalWidgets ? getExternalLocation(location.search) : null
    const canRead = manager.grants.includes('clients.read')
    const canManagePartners =
      manager.grants.includes('identity.manage') && manager.grants.includes('clients.renew')
    const canConfigureDeals = manager.grants.includes('catalog.manage')
    return (
      <Workspace
        {...location}
        name={manager.name}
        canReadMarket={canRead}
        scope={scope}
        canManagePartners={canManagePartners}
        onLogout={() => logout.mutate()}
        logoutPending={logout.isPending}
        logoutFailed={logout.isError}
      >
        <AccountCommands key={scope}>
          {section === 'partners' ? (
            canManagePartners ? (
              <PartnersPage
                key={scope}
                {...location}
                scope={scope}
                onExpired={expire}
                onForbidden={checkGrants}
              />
            ) : (
              <p role="alert">Нет доступа к партнёрам.</p>
            )
          ) : section === 'staff' ? (
            <StaffPage
              key={scope}
              {...location}
              scope={scope}
              grants={manager.grants}
              managerId={manager.id}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : feed && !selected && !external ? (
            <Timeline
              key={scope}
              {...location}
              context={{ kind: 'feed' }}
              scope={scope}
              grants={manager.grants}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : widgets ? (
            <WidgetsPage
              directory={manager.externalWidgets}
              technicalControls={manager.widgetTechnicalControls}
              key={scope}
              {...location}
              scope={scope}
              grants={manager.grants}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : !canRead ? (
            <>
              {section === 'installations' && !selected ? (
                <InstallationsHeading
                  canConfigureDeals={canConfigureDeals}
                  scope={scope}
                  onExpired={expire}
                  onForbidden={checkGrants}
                />
              ) : (
                <h1>{clients ? 'Клиенты' : section === 'market' ? 'amoМаркет' : 'Установки'}</h1>
              )}
              <p role="alert">
                {clients || selected || section === 'market'
                  ? 'Нет доступа к клиентам.'
                  : 'Нет доступа к установкам.'}
              </p>
            </>
          ) : external ? (
            <ExternalAccountCard
              key={external.id}
              {...location}
              selected={external}
              scope={scope}
              canWrite={manager.grants.includes('clients.write')}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : selected ? (
            <ManagerAccountCard
              directory={manager.externalWidgets}
              key={selected.id}
              {...location}
              selected={selected}
              scope={scope}
              grants={manager.grants}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : section === 'market' ? (
            <MarketPage
              {...location}
              scope={scope}
              canConfigure={manager.grants.includes('configuration.manage')}
              canManage={manager.grants.includes('catalog.manage')}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : clients ? (
            <AccountsPage
              directory={manager.externalWidgets}
              {...location}
              scope={scope}
              managerId={manager.id}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          ) : (
            <InstallationsPage
              directory={manager.externalWidgets}
              {...location}
              scope={scope}
              canWrite={manager.grants.includes('clients.write')}
              canConfigureDeals={canConfigureDeals}
              onExpired={expire}
              onForbidden={checkGrants}
            />
          )}
        </AccountCommands>
      </Workspace>
    )
  }

  return (
    <LoginScreen product="Рабочее пространство" heading="Кабинет менеджеров">
      {session.isPending ? (
        <p role="status">Проверяем вход…</p>
      ) : session.isError ? (
        <>
          <p role="alert">Не удалось проверить вход.</p>
          <button type="button" onClick={() => void session.refetch()}>
            Повторить
          </button>
        </>
      ) : (
        <LoginForm
          error={login.kind === 'failed' ? login.message : null}
          pending={login.kind === 'pending'}
          clearPasswordOnSubmit
          allowRememberDevice
          onLogin={submit}
        />
      )}
    </LoginScreen>
  )
}
