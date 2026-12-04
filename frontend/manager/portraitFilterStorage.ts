import { createRequestKey } from '../src/features/operations/intents'
import { isUUID } from './installationsApi'

const prefix = 'manager-portrait-filter:'
const ownerKey = prefix + 'owner'

export function setPortraitFilterOwner(owner: string | null) {
  try {
    if (owner !== null && sessionStorage.getItem(ownerKey) === owner) return
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key)
    }
    if (owner !== null) sessionStorage.setItem(ownerKey, owner)
  } catch {
    // Browsers can disable session storage.
  }
}

export function storePortraitFilter(owner: string | undefined, filter: string) {
  const reference = createRequestKey()
  if (!owner) return reference
  setPortraitFilterOwner(owner)
  try {
    if (sessionStorage.getItem(ownerKey) === owner)
      sessionStorage.setItem(prefix + reference, filter)
  } catch {
    // The reference remains unresolved and shows the recoverable filter error.
  }
  return reference
}

export function readPortraitFilter(owner: string | undefined, reference: string) {
  if (!owner || !isUUID(reference)) return null
  try {
    return sessionStorage.getItem(ownerKey) === owner
      ? sessionStorage.getItem(prefix + reference)
      : null
  } catch {
    return null
  }
}
