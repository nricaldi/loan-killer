import { daysBetween, parseDate } from './dates'
import { balanceAtDate, calculatePayment, validateLoan } from './loan'
import {
  projectPortfolio,
  validatePortfolio,
  type LoanRecord,
  type PortfolioProjection,
  type ProjectedLoan,
  type TargetedOneTimePayment,
} from './portfolio'

export type StrategyPreference =
  | { readonly kind: 'auto' }
  | { readonly kind: 'highest-rate' }
  | { readonly kind: 'smallest-balance' }
  | { readonly kind: 'target-loan'; readonly loanId: string }

export interface PlanPreferences {
  readonly strategy: StrategyPreference
  readonly rollFreedMinimums: boolean
}

export const DEFAULT_PLAN_PREFERENCES: PlanPreferences = {
  strategy: { kind: 'auto' },
  rollFreedMinimums: false,
}

export type OneTimeSpilloverOrder =
  | { readonly kind: 'highest-rate' }
  | { readonly kind: 'smallest-balance' }
  | { readonly kind: 'target-loan'; readonly loanId: string }

export interface OneTimeLoanAllocation {
  readonly loanId: string
  readonly loanName: string
  readonly appliedCents: number
  readonly principalPaidCents: number
  readonly interestPaidCents: number
  readonly balanceAfterExtraCents: number
  readonly paidOff: boolean
}

export interface OneTimePaymentPlan {
  readonly date: string
  readonly requestedCents: number
  readonly allocations: readonly OneTimeLoanAllocation[]
  readonly totalAppliedCents: number
  readonly unusedCents: number
  readonly allPaidOffToday: boolean
}

export interface PayoffSavings {
  interestCents: number
  days: number
}

export interface OneTimePaymentComparison {
  baseline: PortfolioProjection
  scenario: PortfolioProjection
  targetBaseline: ProjectedLoan
  targetScenario: ProjectedLoan
  payment: TargetedOneTimePayment
  appliedCents: number
  unusedCents: number
  interestPaidCents: number
  principalPaidCents: number
  balanceAfterExtraCents: number
  savings: PayoffSavings | null
}

export interface OneTimePaymentPlanComparison {
  baseline: PortfolioProjection
  scenario: PortfolioProjection
  plan: OneTimePaymentPlan
  savings: PayoffSavings | null
}

export function oneTimePaymentAvailability(loans: readonly LoanRecord[], date: string): string | null {
  const parsedDate = parseDate(date)
  if (!parsedDate || parsedDate.getUTCFullYear() < 1900 || parsedDate.getUTCFullYear() > 2100) {
    return 'Use a valid payment date between 1900 and 2100.'
  }
  if (!loans.length) return 'Add a loan before comparing an extra payment.'
  if (loans.some((loan) => loan.balanceDate > date)) {
    return 'Your balance date is in the future. Use balances dated today or earlier to model a payment today.'
  }
  if (loans.some((loan) => loan.nextPaymentDate < date)) {
    return 'A next payment date is in the past. Update your balances and next payment dates first; we won’t assume earlier payments happened.'
  }
  return null
}

export function allocateOneTimeSpillover(
  loans: readonly LoanRecord[],
  amountCents: number,
  date: string,
  order: OneTimeSpilloverOrder,
): OneTimePaymentPlan {
  const unavailable = oneTimePaymentAvailability(loans, date)
  if (unavailable) throw new Error(unavailable)
  validatePortfolio(loans)
  loans.forEach(validateLoan)
  if (!Number.isSafeInteger(amountCents) || amountCents < 0 || amountCents > 1_000_000_000) {
    throw new Error('The extra payment must be in whole cents between $0 and $10,000,000.')
  }
  if (order.kind === 'target-loan' && !loans.some((loan) => loan.id === order.loanId)) {
    throw new Error('Choose an existing loan for the extra payment.')
  }
  if (amountCents === 0) {
    return {
      date,
      requestedCents: 0,
      allocations: [],
      totalAppliedCents: 0,
      unusedCents: 0,
      allPaidOffToday: false,
    }
  }

  const candidates = loans.map((loan) => {
    const balance = {
      date: loan.balanceDate,
      principalCents: loan.principalCents,
      accruedInterestCents: loan.accruedInterestCents,
    }
    return {
      loan,
      balance,
      balanceOnDate: balanceAtDate(loan, balance, date),
    }
  })

  candidates.sort((left, right) => {
    if (order.kind === 'target-loan') {
      if (left.loan.id === order.loanId && right.loan.id !== order.loanId) return -1
      if (right.loan.id === order.loanId && left.loan.id !== order.loanId) return 1
      return right.loan.annualRatePercent - left.loan.annualRatePercent
        || left.loan.id.localeCompare(right.loan.id)
    }
    if (order.kind === 'smallest-balance') {
      return left.balanceOnDate - right.balanceOnDate
        || left.loan.id.localeCompare(right.loan.id)
    }
    return right.loan.annualRatePercent - left.loan.annualRatePercent
      || left.loan.id.localeCompare(right.loan.id)
  })

  let remaining = amountCents
  const allocations: OneTimeLoanAllocation[] = []
  let paidOffCount = 0

  for (const { loan, balance } of candidates) {
    if (remaining <= 0) break
    const payment = calculatePayment(loan, balance, date, remaining, 'extra')
    if (payment.paymentCents <= 0) continue
    remaining -= payment.paymentCents
    const paidOff = payment.balanceCents === 0
    if (paidOff) paidOffCount++
    allocations.push({
      loanId: loan.id,
      loanName: loan.name,
      appliedCents: payment.paymentCents,
      principalPaidCents: payment.principalPaidCents,
      interestPaidCents: payment.interestPaidCents,
      balanceAfterExtraCents: payment.balanceCents,
      paidOff,
    })
  }

  const totalAppliedCents = amountCents - remaining
  return {
    date,
    requestedCents: amountCents,
    allocations,
    totalAppliedCents,
    unusedCents: remaining,
    allPaidOffToday: paidOffCount === loans.length,
  }
}

export function planToTargetedPayments(plan: OneTimePaymentPlan): TargetedOneTimePayment[] {
  return plan.allocations
    .filter((item) => item.appliedCents > 0)
    .map((item) => ({
      loanId: item.loanId,
      date: plan.date,
      amountCents: item.appliedCents,
    }))
}

export function oneTimeAllocationSignature(plan: OneTimePaymentPlan): string {
  if (!plan.allocations.length) return ''
  return [...plan.allocations]
    .sort((left, right) => left.loanId.localeCompare(right.loanId))
    .map((item) => `${item.loanId}:${item.appliedCents}`)
    .join('|')
}

export function compareOneTimePaymentPlan(
  loans: readonly LoanRecord[],
  plan: OneTimePaymentPlan,
  sharedBaseline?: PortfolioProjection,
): OneTimePaymentPlanComparison {
  const unavailable = oneTimePaymentAvailability(loans, plan.date)
  if (unavailable) throw new Error(unavailable)
  const baseline = sharedBaseline ?? projectPortfolio(loans)
  const targeted = planToTargetedPayments(plan)
  const scenario = targeted.length ? projectPortfolio(loans, targeted) : baseline
  if (!baseline || !scenario) throw new Error('Add a loan before comparing an extra payment.')

  return {
    baseline,
    scenario,
    plan,
    savings: baseline.projection.status === 'paid-off' && scenario.projection.status === 'paid-off'
      ? {
          interestCents: baseline.projection.remainingInterestCents - scenario.projection.remainingInterestCents,
          days: daysBetween(scenario.projection.payoffDate, baseline.projection.payoffDate),
        }
      : null,
  }
}

export function buildOneTimeComparisonFromPlan(
  baseline: PortfolioProjection,
  scenario: PortfolioProjection,
  plan: OneTimePaymentPlan,
  fallbackLoanId: string,
): OneTimePaymentComparison {
  const primaryAlloc = plan.allocations[0]
  const loanId = primaryAlloc?.loanId ?? fallbackLoanId
  const targetBaseline = baseline.loans.find(({ loan }) => loan.id === loanId) ?? baseline.loans[0]!
  const targetScenario = scenario.loans.find(({ loan }) => loan.id === loanId) ?? scenario.loans[0]!
  const { loan } = targetBaseline
  const balanceToday = balanceAtDate(loan, {
    date: loan.balanceDate,
    principalCents: loan.principalCents,
    accruedInterestCents: loan.accruedInterestCents,
  }, plan.date)

  const totalInterestPaid = plan.allocations.reduce((sum, item) => sum + item.interestPaidCents, 0)
  const totalPrincipalPaid = plan.allocations.reduce((sum, item) => sum + item.principalPaidCents, 0)

  return {
    baseline,
    scenario,
    targetBaseline,
    targetScenario,
    payment: { loanId: targetBaseline.loan.id, date: plan.date, amountCents: plan.requestedCents },
    appliedCents: plan.totalAppliedCents,
    unusedCents: plan.unusedCents,
    interestPaidCents: totalInterestPaid,
    principalPaidCents: totalPrincipalPaid,
    balanceAfterExtraCents: primaryAlloc ? primaryAlloc.balanceAfterExtraCents : balanceToday,
    savings: baseline.projection.status === 'paid-off' && scenario.projection.status === 'paid-off'
      ? {
          interestCents: baseline.projection.remainingInterestCents - scenario.projection.remainingInterestCents,
          days: daysBetween(scenario.projection.payoffDate, baseline.projection.payoffDate),
        }
      : null,
  }
}

export function compareOneTimePayment(
  loans: readonly LoanRecord[],
  payment: TargetedOneTimePayment,
): OneTimePaymentComparison {
  const unavailable = oneTimePaymentAvailability(loans, payment.date)
  if (unavailable) throw new Error(unavailable)
  const baseline = projectPortfolio(loans)
  const scenario = projectPortfolio(loans, payment)
  if (!baseline || !scenario) throw new Error('Add a loan before comparing an extra payment.')
  const targetBaseline = baseline.loans.find(({ loan }) => loan.id === payment.loanId)
  const targetScenario = scenario.loans.find(({ loan }) => loan.id === payment.loanId)
  if (!targetBaseline || !targetScenario) throw new Error('Choose an existing loan for the extra payment.')
  const applied = targetScenario.projection.schedule.find((row) => row.kind === 'extra')
  const { loan } = targetBaseline
  const balanceToday = loan.principalCents + loan.accruedInterestCents
    + Math.round(loan.principalCents * loan.annualRatePercent / 100 * daysBetween(loan.balanceDate, payment.date) / 365)

  return {
    baseline,
    scenario,
    targetBaseline,
    targetScenario,
    payment: { ...payment },
    appliedCents: applied?.paymentCents ?? 0,
    unusedCents: payment.amountCents - (applied?.paymentCents ?? 0),
    interestPaidCents: applied?.interestPaidCents ?? 0,
    principalPaidCents: applied?.principalPaidCents ?? 0,
    balanceAfterExtraCents: applied?.balanceCents ?? balanceToday,
    savings: baseline.projection.status === 'paid-off' && scenario.projection.status === 'paid-off'
      ? {
          interestCents: baseline.projection.remainingInterestCents - scenario.projection.remainingInterestCents,
          days: daysBetween(scenario.projection.payoffDate, baseline.projection.payoffDate),
        }
      : null,
  }
}
