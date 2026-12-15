export const moscowDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' })
const dayCount = new Intl.NumberFormat('ru-RU', {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'short',
})
const elapsedDayCount = new Intl.NumberFormat('ru-RU', {
  style: 'unit',
  unit: 'day',
  unitDisplay: 'long',
})

export function formatLicenseDayDistance(day: string, now = new Date()) {
  const days = (Date.parse(day) - Date.parse(moscowDay.format(now))) / 86_400_000
  if (days > 0) return `осталось ${dayCount.format(days).replace(' ', '\u00a0')}`
  if (days < 0) return `истёк ${elapsedDayCount.format(-days).replace(' ', '\u00a0')} назад`
  return 'срок сегодня'
}
