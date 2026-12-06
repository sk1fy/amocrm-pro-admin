import { skipToken, useQuery, type QueryClient } from '@tanstack/react-query'

const invalidCursorsKey = (scope: string) => ['managers', 'invalid-account-list-cursors', scope]

export function invalidateAccountListCursor(client: QueryClient, scope: string, cursor: string) {
  client.setQueryData<readonly string[]>(invalidCursorsKey(scope), (previous = []) => [
    ...previous.filter((item) => item !== cursor).slice(-31),
    cursor,
  ])
}

export function useInvalidAccountListCursor(scope: string, cursor: string | null) {
  const { data } = useQuery<readonly string[]>({
    queryKey: invalidCursorsKey(scope),
    queryFn: skipToken,
  })
  return cursor !== null && data?.includes(cursor) === true
}
