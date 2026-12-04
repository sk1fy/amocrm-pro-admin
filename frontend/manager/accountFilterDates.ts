export function readFilterDates(form: HTMLFormElement) {
  const fields = new FormData(form)
  const from = String(fields.get('from') ?? '')
  const to = String(fields.get('to') ?? '')
  if (from && to && from > to) {
    const end = form.elements.namedItem('to')
    if (end instanceof HTMLInputElement) {
      end.setCustomValidity('Выберите дату окончания не раньше начала периода.')
      end.reportValidity()
    }
    return null
  }
  return { from, to }
}

export function clearFilterDateError(form: HTMLFormElement) {
  const end = form.elements.namedItem('to')
  if (end instanceof HTMLInputElement) end.setCustomValidity('')
}
