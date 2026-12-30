import { addMonths, daysBetween, daysInMonth, effectiveDueDay, parseDate, today } from './dates'
import type { Loan, LoanType } from './loan'
import { suggestMonthlyPayment, type PaymentSuggestion } from './paymentSuggestion'

export interface LoanFormValues {
  name: string
  type: LoanType
  principal: string
  accruedInterest: string
  annualRate: string
  monthlyPayment: string
  balanceDate: string
  nextPaymentDate: string
}

export type FormErrors = Partial<Record<keyof LoanFormValues, string>>

export interface ValidateLoanFormOptions {
  minNextPaymentDate?: string
  dueDay?: number
}

export interface LoanPaymentGuidance {
  firstPeriodInterestCents: number
  monthlyInterestCents: number
  isMonthlyEstimate: boolean
  zeroInterest: boolean
  suggestion: PaymentSuggestion | null
}

export function parseMoney(value: string): number | null {
  const normalized = value.trim().replace(/^\$\s*/, '')
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(normalized)) return null
  const [whole = '0', fraction = ''] = normalized.replaceAll(',', '').split('.')
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents <= 1_000_000_000 ? cents : null
}

const EXAMPLE_LOAN_SPECS: readonly Omit<Loan, 'balanceDate' | 'nextPaymentDate' | 'dueDay'>[] = [
  {
    name: 'Direct Loan 01',
    type: 'unsubsidized',
    principalCents: 1_240_000,
    accruedInterestCents: 6_500,
    annualRatePercent: 6.8,
    monthlyPaymentCents: 14_500,
  },
  {
    name: 'Direct Loan 02',
    type: 'unsubsidized',
    principalCents: 680_000,
    accruedInterestCents: 3_000,
    annualRatePercent: 5.5,
    monthlyPaymentCents: 8_000,
  },
  {
    name: 'Direct Loan 03',
    type: 'subsidized',
    principalCents: 420_000,
    accruedInterestCents: 0,
    annualRatePercent: 4.5,
    monthlyPaymentCents: 5_000,
  },
  {
    name: 'Direct Loan 04',
    type: 'subsidized',
    principalCents: 210_000,
    accruedInterestCents: 0,
    annualRatePercent: 3.75,
    monthlyPaymentCents: 4_000,
  },
]

export function createExampleLoans(date = today()): Loan[] {
  const nextPaymentDate = addMonths(date, 1)
  const dueDay = effectiveDueDay({ nextPaymentDate })
  return EXAMPLE_LOAN_SPECS.map((spec) => ({
    ...spec,
    balanceDate: date,
    nextPaymentDate,
    dueDay,
  }))
}

export function createExampleLoan(date = today()): Loan {
  const nextPaymentDate = addMonths(date, 1)
  return {
    name: 'My federal student loan',
    type: 'unsubsidized',
    principalCents: 1_800_000,
    accruedInterestCents: 7_500,
    annualRatePercent: 5.5,
    monthlyPaymentCents: 20_000,
    balanceDate: date,
    nextPaymentDate,
    dueDay: effectiveDueDay({ nextPaymentDate }),
  }
}

export function estimateLoanPaymentGuidance(
  values: Pick<LoanFormValues, 'principal' | 'accruedInterest' | 'annualRate' | 'balanceDate' | 'nextPaymentDate'>,
  dueDay?: number,
): LoanPaymentGuidance | null {
  const principalCents = parseMoney(values.principal)
  const accruedInterestCents = parseMoney(values.accruedInterest)
  const rateText = values.annualRate.trim().replace(/\s*%$/, '')
  const annualRatePercent = Number(rateText)
  const balanceDate = parseDate(values.balanceDate)
  const nextPaymentDate = parseDate(values.nextPaymentDate)
  if (
    principalCents === null
    || accruedInterestCents === null
    || principalCents + accruedInterestCents === 0
    || !/^\d+(?:\.\d{1,4})?$/.test(rateText)
    || !Number.isFinite(annualRatePercent)
    || annualRatePercent < 0
    || annualRatePercent > 100
    || !balanceDate
    || !nextPaymentDate
    || balanceDate.getUTCFullYear() < 1900 || balanceDate.getUTCFullYear() > 2100
    || nextPaymentDate.getUTCFullYear() < 1900 || nextPaymentDate.getUTCFullYear() > 2100
    || daysBetween(values.balanceDate, values.nextPaymentDate) < 0
  ) {
    return null
  }
  const resolvedDueDay = dueDay !== undefined
    && Number.isSafeInteger(dueDay)
    && dueDay >= 1
    && dueDay <= 31
    && nextPaymentDate.getUTCDate() === Math.min(dueDay, daysInMonth(nextPaymentDate.getUTCFullYear(), nextPaymentDate.getUTCMonth()))
    ? dueDay
    : nextPaymentDate.getUTCDate()

  const periodDays = daysBetween(values.balanceDate, values.nextPaymentDate)
  const isMonthlyEstimate = periodDays === 0
  const sampleDays = isMonthlyEstimate ? 30 : periodDays
  const firstPeriodInterestCents = Math.round(principalCents * annualRatePercent / 100 * sampleDays / 365)
  const monthlyInterestCents = Math.round(principalCents * annualRatePercent / 1200)
  const zeroInterest = principalCents === 0 || annualRatePercent === 0
  const suggestion = suggestMonthlyPayment({
    name: 'Loan',
    type: 'unsubsidized',
    principalCents,
    accruedInterestCents,
    annualRatePercent,
    monthlyPaymentCents: 0,
    balanceDate: values.balanceDate,
    nextPaymentDate: values.nextPaymentDate,
    dueDay: resolvedDueDay,
  })
  return {
    firstPeriodInterestCents,
    monthlyInterestCents,
    isMonthlyEstimate,
    zeroInterest,
    suggestion,
  }
}

export function validateLoanForm(values: LoanFormValues, options: ValidateLoanFormOptions = {}): { errors: FormErrors; loan: Loan | null } {
  const errors: FormErrors = {}
  const principalCents = parseMoney(values.principal)
  const accruedInterestCents = parseMoney(values.accruedInterest)
  const monthlyPaymentCents = parseMoney(values.monthlyPayment)
  const rateText = values.annualRate.trim().replace(/\s*%$/, '')
  const annualRatePercent = Number(rateText)

  if (!values.name.trim()) errors.name = 'Give this loan a name.'
  if (values.name.trim().length > 80) errors.name = 'Keep the name to 80 characters or fewer.'
  if (values.type !== 'subsidized' && values.type !== 'unsubsidized') errors.type = 'Choose a loan type.'
  if (principalCents === null) errors.principal = 'Enter $0–$10,000,000 with up to two decimal places.'
  if (accruedInterestCents === null) errors.accruedInterest = 'Enter $0–$10,000,000 with up to two decimal places.'
  if (principalCents === 0 && accruedInterestCents === 0) errors.principal = 'Enter a remaining loan balance.'
  if (monthlyPaymentCents === null) errors.monthlyPayment = 'Enter $0–$10,000,000 with up to two decimal places.'
  if (!/^\d+(?:\.\d{1,4})?$/.test(rateText) || !Number.isFinite(annualRatePercent) || annualRatePercent > 100) {
    errors.annualRate = 'Enter a rate from 0% to 100%, with up to four decimal places.'
  }
  for (const field of ['balanceDate', 'nextPaymentDate'] as const) {
    const date = parseDate(values[field])
    if (!date || date.getUTCFullYear() < 1900 || date.getUTCFullYear() > 2100) {
      errors[field] = 'Enter a valid date between 1900 and 2100.'
    }
  }
  if (!errors.balanceDate && !errors.nextPaymentDate && daysBetween(values.balanceDate, values.nextPaymentDate) < 0) {
    errors.nextPaymentDate = 'Use a date on or after the balance date.'
  }
  if (!errors.nextPaymentDate && options.minNextPaymentDate && daysBetween(options.minNextPaymentDate, values.nextPaymentDate) < 0) {
    errors.nextPaymentDate = 'Use today or a future payment date.'
  }
  if (Object.keys(errors).length || principalCents === null || accruedInterestCents === null || monthlyPaymentCents === null) {
    return { errors, loan: null }
  }
  const parsedNext = parseDate(values.nextPaymentDate)!
  const resolvedDueDay = options.dueDay !== undefined
    && Number.isSafeInteger(options.dueDay)
    && options.dueDay >= 1
    && options.dueDay <= 31
    && parsedNext.getUTCDate() === Math.min(options.dueDay, daysInMonth(parsedNext.getUTCFullYear(), parsedNext.getUTCMonth()))
    ? options.dueDay
    : parsedNext.getUTCDate()
  return {
    errors,
    loan: {
      name: values.name.trim(),
      type: values.type,
      principalCents,
      accruedInterestCents,
      annualRatePercent,
      monthlyPaymentCents,
      balanceDate: values.balanceDate,
      nextPaymentDate: values.nextPaymentDate,
      dueDay: resolvedDueDay,
    },
  }
}
