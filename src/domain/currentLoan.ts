import { addMonths, effectiveDueDay } from './dates'
import type { Loan } from './loan'

// Saved amounts are the user's working balances. Rebase the forecast, without
// inventing payments or interest transactions since their last visit.
export function currentLoan<T extends Pick<Loan, 'nextPaymentDate' | 'dueDay'>>(loan: T, date: string): T & { balanceDate: string; dueDay: number } {
  const dueDay = effectiveDueDay(loan)
  let months = 0
  let nextPaymentDate = loan.nextPaymentDate
  while (nextPaymentDate < date) {
    nextPaymentDate = addMonths(loan.nextPaymentDate, ++months, dueDay)
  }
  return { ...loan, balanceDate: date, nextPaymentDate, dueDay }
}
