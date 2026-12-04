import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { useRouteSearch } from '../../app/hooks'
import { useQueryClient } from '@tanstack/react-query'
import { loginErrorMessage } from '../../states/login'
import { keys, login } from '../../api/queries'
import { safeNextPath } from '../../lib/format'
import { clearSession } from '../../app/session'
import { LoginForm, LoginScreen } from '../../components/LoginScreen'

export function LoginPage() {
  const { next } = useRouteSearch<{ next?: string }>()
  const router = useRouter()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(email: string, password: string) {
    setError(null)
    setPending(true)
    try {
      const me = await login(email, password)
      clearSession(queryClient)
      queryClient.setQueryData(keys.me, me)
      router.history.push(safeNextPath(next))
    } catch (caught) {
      setError(loginErrorMessage(caught))
    } finally {
      setPending(false)
    }
  }

  return (
    <LoginScreen product="Панель управления" heading="С возвращением">
      <LoginForm error={error} pending={pending} onLogin={submit} />
    </LoginScreen>
  )
}
