import type { AccountAccess } from './AccountsPage'
export type Props = AccountAccess & { search: string; navigate: (search: string) => void }

export function address(search: string, changes: Record<string, string>) {
  const params = new URLSearchParams(search)
  params.set('section', 'partners')
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set('partner_' + key, value)
    else params.delete('partner_' + key)
  }
  return params.toString()
}
