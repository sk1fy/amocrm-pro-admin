import { isCalendarDate, type AccountSummary } from './accountsApi'
import { moscowDay } from '../src/lib/licenseDay'
export { formatLicenseDayDistance } from '../src/lib/licenseDay'

export function formatLicenseDate(day: string | null) {
  return day?.split('-').reverse().join('.')
}

export function accountLicense(account: AccountSummary, now = new Date()) {
  const source = account.license
  const status = account.amo_license_status
  const evidence = source.state === 'fresh' || source.state === 'stale' ? source.value : undefined
  const trial = status?.state === 'trial' || status?.state === 'expired_pending'
  const observedTrialEnd = trial ? status.trial_end : undefined
  const paidDay = evidence?.license_until
    ? moscowDay.format(new Date(evidence.license_until))
    : null
  const trialDay = observedTrialEnd ? moscowDay.format(new Date(observedTrialEnd)) : null
  const observedDay = status?.state === 'unpaid' ? null : trial ? trialDay : paidDay
  const day = account.license_ends_on ?? (isCalendarDate(observedDay) ? observedDay : null)
  const expiryCandidate = status?.state === 'unpaid' ? paidDay : day
  const expiredDay =
    !trial &&
    status?.state !== 'paid' &&
    source.source === 'amoSTART' &&
    source.state === 'fresh' &&
    !!source.observed_at &&
    Date.parse(source.observed_at) <= now.getTime() &&
    isCalendarDate(expiryCandidate) &&
    expiryCandidate < moscowDay.format(now)
      ? expiryCandidate
      : null
  return {
    evidence,
    status,
    day,
    expiredDay,
    dateLabel: formatLicenseDate(day),
    trialEnd: isCalendarDate(trialDay) ? observedTrialEnd : undefined,
  }
}
