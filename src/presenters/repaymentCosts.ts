import type { PaidOffProjection } from '../domain/loan'
import type { PortfolioProjection } from '../domain/portfolio'
import { money } from '../format'

export interface RepaymentBreakdownModel {
  readonly principalCents: number
  readonly accruedInterestCents: number
  readonly amountOwedCents: number
  readonly futureInterestCents: number
  readonly totalToRepayCents: number
  readonly savingsSummary?: string
}

export interface BuildRepaymentBreakdownInput {
  readonly portfolio: PortfolioProjection
  readonly projection: PaidOffProjection
  readonly savingsCents?: number | null
  readonly oneTimeCents?: number
  readonly extraMonthlyCents?: number
  readonly isPureRollover?: boolean
  readonly includedLoanCount?: number
}

function formatExtraAmount(cents: number): string {
  if (cents % 100 === 0) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(cents / 100)
  }
  return money(cents)
}

export function clampInterestSavingsCents(rawSavingsCents: number): number {
  return Math.max(0, rawSavingsCents)
}

export function toPlanFutureInterestCents(
  remainingInterestCents: number | null,
  portfolioAccruedInterestCents: number,
): number | null {
  if (remainingInterestCents === null) return null
  return Math.max(0, remainingInterestCents - portfolioAccruedInterestCents)
}

export function formatBreakdownSavingsSummary(params: {
  savingsCents: number
  oneTimeCents?: number
  extraMonthlyCents?: number
  isPureRollover?: boolean
  includedLoanCount?: number
}): string | undefined {
  const saved = clampInterestSavingsCents(params.savingsCents)
  if (saved <= 0) return undefined

  const oneTimeCents = params.oneTimeCents ?? 0
  const extraMonthlyCents = params.extraMonthlyCents ?? 0
  const minimumWord = params.includedLoanCount === 1 ? 'minimum' : 'minimums'

  if (oneTimeCents > 0 && extraMonthlyCents > 0) {
    return `Paying an extra ${formatExtraAmount(oneTimeCents)} today and ${formatExtraAmount(extraMonthlyCents)} a month saves ${money(saved)} versus only paying the ${minimumWord}.`
  }
  if (extraMonthlyCents > 0) {
    return `Paying an extra ${formatExtraAmount(extraMonthlyCents)} a month saves ${money(saved)} versus only paying the ${minimumWord}.`
  }
  if (oneTimeCents > 0) {
    return `Paying an extra ${formatExtraAmount(oneTimeCents)} today saves ${money(saved)} versus only paying the ${minimumWord}.`
  }
  if (params.isPureRollover) {
    return `Rolling freed minimums forward saves ${money(saved)} versus only paying the ${minimumWord}.`
  }
  return `This plan saves ${money(saved)} versus only paying the ${minimumWord}.`
}

export function buildRepaymentBreakdown(input: BuildRepaymentBreakdownInput): RepaymentBreakdownModel {
  const { portfolio, projection } = input
  const amountOwedCents = portfolio.principalCents + portfolio.accruedInterestCents
  const savingsSummary = input.savingsCents != null
    ? formatBreakdownSavingsSummary({
        savingsCents: input.savingsCents,
        oneTimeCents: input.oneTimeCents,
        extraMonthlyCents: input.extraMonthlyCents,
        isPureRollover: input.isPureRollover,
        includedLoanCount: input.includedLoanCount ?? portfolio.loans.length,
      })
    : undefined

  return {
    principalCents: portfolio.principalCents,
    accruedInterestCents: portfolio.accruedInterestCents,
    amountOwedCents,
    futureInterestCents: projection.futureInterestCents,
    totalToRepayCents: projection.totalPaymentsCents,
    savingsSummary,
  }
}
