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
  readonly appliedOneTimeCents?: number
  readonly appliedMonthlyCount?: number
  readonly appliedMonthlyCents?: number
  readonly hasRollover?: boolean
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
  appliedOneTimeCents?: number
  appliedMonthlyCount?: number
  appliedMonthlyCents?: number
  hasRollover?: boolean
  includedLoanCount?: number
}): string | undefined {
  if (params.savingsCents <= 0) return undefined

  const appliedOneTimeCents = params.appliedOneTimeCents ?? 0
  const appliedMonthlyCount = params.appliedMonthlyCount ?? 0
  const appliedMonthlyCents = params.appliedMonthlyCents ?? 0
  const minimumWord = params.includedLoanCount === 1 ? 'minimum' : 'minimums'
  const savedText = money(params.savingsCents)

  const paymentParts: string[] = []
  if (appliedOneTimeCents > 0) {
    paymentParts.push(`an extra ${formatExtraAmount(appliedOneTimeCents)} today`)
  }
  if (appliedMonthlyCount === 1 && appliedMonthlyCents > 0) {
    paymentParts.push(paymentParts.length === 0
      ? `an extra ${formatExtraAmount(appliedMonthlyCents)}`
      : `a ${formatExtraAmount(appliedMonthlyCents)} extra payment`)
  } else if (appliedMonthlyCount > 1 && appliedMonthlyCents > 0) {
    paymentParts.push(paymentParts.length === 0
      ? `an extra ${formatExtraAmount(appliedMonthlyCents)} a month`
      : `${formatExtraAmount(appliedMonthlyCents)} a month`)
  }

  if (paymentParts.length === 0) {
    if (params.hasRollover) {
      return `Rolling freed minimums forward saves ${savedText} versus only paying the ${minimumWord}.`
    }
    return `This plan saves ${savedText} versus only paying the ${minimumWord}.`
  }

  const actionText = params.hasRollover
    ? (paymentParts.length === 1
        ? `Paying ${paymentParts[0]} and rolling freed minimums forward`
        : `Paying ${paymentParts[0]}, ${paymentParts[1]}, and rolling freed minimums forward`)
    : (paymentParts.length === 1
        ? `Paying ${paymentParts[0]}`
        : `Paying ${paymentParts[0]} and ${paymentParts[1]}`)

  return `${actionText} saves ${savedText} versus only paying the ${minimumWord}.`
}

export function buildRepaymentBreakdown(input: BuildRepaymentBreakdownInput): RepaymentBreakdownModel {
  const { portfolio, projection } = input
  const amountOwedCents = portfolio.principalCents + portfolio.accruedInterestCents
  const savingsSummary = input.savingsCents != null
    ? formatBreakdownSavingsSummary({
        savingsCents: input.savingsCents,
        appliedOneTimeCents: input.appliedOneTimeCents,
        appliedMonthlyCount: input.appliedMonthlyCount,
        appliedMonthlyCents: input.appliedMonthlyCents,
        hasRollover: input.hasRollover,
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
