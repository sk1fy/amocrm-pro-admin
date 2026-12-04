import { isCalendarDate, type AccountSummary } from './accountsApi'

const moscowDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' })

export function accountLicense(account: AccountSummary) {
  const source = account.license
  const status = account.amo_license_status
  const evidence = source.state === 'fresh' || source.state === 'stale' ? source.value : undefined
  const trial = status?.state === 'trial' || status?.state === 'expired_pending'
  const observedTrialEnd = trial ? status.trial_end : undefined
  const observedEnd =
    status?.state === 'unpaid' ? undefined : trial ? observedTrialEnd : evidence?.license_until
  const observedDay = observedEnd ? moscowDay.format(new Date(observedEnd)) : null
  const day = account.license_ends_on ?? (isCalendarDate(observedDay) ? observedDay : null)
  return {
    evidence,
    status,
    day,
    dateLabel: day?.split('-').reverse().join('.'),
    trialEnd: isCalendarDate(observedDay) ? observedTrialEnd : undefined,
  }
}
