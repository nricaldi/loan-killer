const DAY_IN_MS = 86_400_000

export function parseDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date
    : null
}

export function today(): string {
  const date = new Date()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function dayNumber(value: string): number {
  const date = parseDate(value)
  if (!date) throw new Error('Use valid dates in YYYY-MM-DD format.')
  return date.getTime() / DAY_IN_MS
}

export function daysBetween(start: string, end: string): number {
  return dayNumber(end) - dayNumber(start)
}

export function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate()
}

export function effectiveDueDay(loan: { nextPaymentDate: string; dueDay?: number }): number {
  if (loan.dueDay !== undefined) return loan.dueDay
  const date = parseDate(loan.nextPaymentDate)
  if (!date) throw new Error('Use a valid date in YYYY-MM-DD format.')
  return date.getUTCDate()
}

export function addMonths(value: string, months: number, anchorDay?: number): string {
  const date = parseDate(value)
  if (!date) throw new Error('Use a valid date in YYYY-MM-DD format.')
  if (anchorDay !== undefined && (!Number.isSafeInteger(anchorDay) || anchorDay < 1 || anchorDay > 31)) {
    throw new Error('Use a due day between 1 and 31.')
  }
  const target = new Date(date)
  target.setUTCDate(1)
  target.setUTCMonth(target.getUTCMonth() + months)
  const lastDay = daysInMonth(target.getUTCFullYear(), target.getUTCMonth())
  target.setUTCDate(Math.min(anchorDay ?? date.getUTCDate(), lastDay))
  return target.toISOString().slice(0, 10)
}
