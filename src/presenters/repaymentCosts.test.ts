import { describe, expect, it } from 'vitest'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import {
  buildRepaymentBreakdown,
  formatBreakdownSavingsSummary,
  toPlanFutureInterestCents,
} from './repaymentCosts'

const sampleLoans: LoanRecord[] = [
  {
    id: 'loan-1',
    fromExample: false,
    name: 'Loan 1',
    type: 'unsubsidized',
    principalCents: 1_483_000,
    accruedInterestCents: 9_500,
    annualRatePercent: 5.5,
    monthlyPaymentCents: 14_000,
    balanceDate: '2026-01-01',
    nextPaymentDate: '2026-02-01',
  },
  {
    id: 'loan-2',
    fromExample: false,
    name: 'Loan 2',
    type: 'subsidized',
    principalCents: 1_000_000,
    accruedInterestCents: 0,
    annualRatePercent: 4.5,
    monthlyPaymentCents: 10_000,
    balanceDate: '2026-01-01',
    nextPaymentDate: '2026-02-01',
  },
]

describe('repaymentCosts', () => {
  it('reconciles principal + unpaid accrued interest + future interest = total to repay exactly', () => {
    const portfolio = projectPortfolio(sampleLoans)!
    if (portfolio.projection.status !== 'paid-off') throw new Error('Expected paid-off portfolio')

    const breakdown = buildRepaymentBreakdown({
      portfolio,
      projection: portfolio.projection,
    })

    expect(breakdown.principalCents).toBe(2_483_000)
    expect(breakdown.accruedInterestCents).toBe(9_500)
    expect(breakdown.amountOwedCents).toBe(2_492_500)
    expect(breakdown.futureInterestCents).toBe(portfolio.projection.futureInterestCents)
    expect(breakdown.amountOwedCents + breakdown.futureInterestCents).toBe(breakdown.totalToRepayCents)
    expect(breakdown.totalToRepayCents).toBe(portfolio.projection.totalPaymentsCents)
    expect(breakdown.savingsSummary).toBeUndefined()
  })

  it('converts nullable accrued-inclusive option totals to future interest once and preserves null', () => {
    expect(toPlanFutureInterestCents(1_653_458, 9_500)).toBe(1_643_958)
    expect(toPlanFutureInterestCents(9_500, 9_500)).toBe(0)
    expect(toPlanFutureInterestCents(null, 9_500)).toBeNull()
  })

  it('formats plain-English savings summaries for monthly, partial, one-time, combined, and rollover plans', () => {
    expect(formatBreakdownSavingsSummary({
      savingsCents: 612_040,
      appliedMonthlyCount: 12,
      appliedMonthlyCents: 10_000,
    })).toBe('Paying an extra $100 a month saves you $6,120.40.')

    expect(formatBreakdownSavingsSummary({
      savingsCents: 31_240,
      appliedOneTimeCents: 15_050,
    })).toBe('Paying an extra $150.50 today saves you $312.40.')

    expect(formatBreakdownSavingsSummary({
      savingsCents: 641_020,
      appliedOneTimeCents: 15_000,
      appliedMonthlyCount: 12,
      appliedMonthlyCents: 10_000,
    })).toBe('Paying an extra $150 today and $100 a month saves you $6,410.20.')

    expect(formatBreakdownSavingsSummary({
      savingsCents: 191_009,
      appliedOneTimeCents: 500,
      hasRollover: true,
    })).toBe('Paying an extra $5 today and rolling freed minimums forward saves you $1,910.09.')

    expect(formatBreakdownSavingsSummary({
      savingsCents: 184_000,
      hasRollover: true,
    })).toBe('Rolling freed minimums forward saves you $1,840.00.')

    expect(formatBreakdownSavingsSummary({
      savingsCents: 0,
      appliedOneTimeCents: 1,
    })).toBeUndefined()
  })
})
