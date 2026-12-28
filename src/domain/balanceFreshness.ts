import { daysBetween } from './dates'
import type { LoanRecord } from './portfolio'

export const STALE_BALANCE_DAYS = 14

export interface LoanFreshness {
  loanId: string
  balanceDate: string
  nextPaymentDate: string
  ageDays: number
  dueDatePassed: boolean
  needsReview: boolean
  ageLabel: string | null
  shortAgeLabel: string | null
}

export interface PortfolioFreshnessSummary {
  referenceDate: string
  byLoanId: Record<string, LoanFreshness>
  includedCount: number
  staleIncludedLoanIds: string[]
  firstStaleIncludedLoanId: string | null
  staleAllLoanIds: string[]
  uniformStaleAgeLabel: string | null
}

export function formatRelativeAge(ageDays: number, compact = false): string | null {
  if (ageDays < STALE_BALANCE_DAYS) return null
  if (ageDays < 56) {
    const weeks = Math.floor(ageDays / 7)
    if (compact) return `${weeks} ${weeks === 1 ? 'wk' : 'wks'} ago`
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`
  }
  if (ageDays < 365) {
    const months = Math.max(2, Math.round(ageDays / 30))
    if (compact) return `${months} mo ago`
    return `${months} months ago`
  }
  const years = Math.floor(ageDays / 365)
  if (compact) return `${years} ${years === 1 ? 'yr' : 'yrs'} ago`
  return `${years} ${years === 1 ? 'year' : 'years'} ago`
}

export function evaluateLoanFreshness(
  savedLoan: Pick<LoanRecord, 'id' | 'balanceDate' | 'nextPaymentDate'>,
  referenceDate: string,
): LoanFreshness {
  const ageDays = Math.max(0, daysBetween(savedLoan.balanceDate, referenceDate))
  const dueDatePassed = savedLoan.nextPaymentDate < referenceDate
  const needsReview = ageDays >= STALE_BALANCE_DAYS || dueDatePassed
  return {
    loanId: savedLoan.id,
    balanceDate: savedLoan.balanceDate,
    nextPaymentDate: savedLoan.nextPaymentDate,
    ageDays,
    dueDatePassed,
    needsReview,
    ageLabel: formatRelativeAge(ageDays, false),
    shortAgeLabel: formatRelativeAge(ageDays, true),
  }
}

export function summarizePortfolioFreshness(
  savedLoans: readonly Pick<LoanRecord, 'id' | 'balanceDate' | 'nextPaymentDate'>[],
  includedLoanIds: readonly string[],
  referenceDate: string,
): PortfolioFreshnessSummary {
  const byLoanId: Record<string, LoanFreshness> = {}
  const staleAllLoanIds: string[] = []
  for (const loan of savedLoans) {
    const freshness = evaluateLoanFreshness(loan, referenceDate)
    byLoanId[loan.id] = freshness
    if (freshness.needsReview) staleAllLoanIds.push(loan.id)
  }

  const staleIncludedLoanIds = includedLoanIds.filter((id) => byLoanId[id]?.needsReview)
  const includedFreshness = includedLoanIds.map((id) => byLoanId[id]).filter((item): item is LoanFreshness => item !== undefined)

  let uniformStaleAgeLabel: string | null = null
  if (includedFreshness.length > 0 && staleIncludedLoanIds.length === includedFreshness.length) {
    const firstDate = includedFreshness[0]!.balanceDate
    const firstLabel = includedFreshness[0]!.ageLabel
    if (firstLabel && includedFreshness.every((item) => item.balanceDate === firstDate)) {
      uniformStaleAgeLabel = firstLabel
    }
  }

  return {
    referenceDate,
    byLoanId,
    includedCount: includedFreshness.length,
    staleIncludedLoanIds,
    firstStaleIncludedLoanId: staleIncludedLoanIds[0] ?? null,
    staleAllLoanIds,
    uniformStaleAgeLabel,
  }
}
