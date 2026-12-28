import { describe, expect, it } from 'vitest'
import { recommendPayments } from './paymentRecommendations'
import type { LoanRecord } from './portfolio'
import { explainRecommendationChoice } from './recommendationExplanation'

function makeLoan(overrides: Partial<LoanRecord> & Pick<LoanRecord, 'id' | 'name'>): LoanRecord {
  return {
    type: 'unsubsidized',
    fromExample: false,
    principalCents: 350_000,
    accruedInterestCents: 0,
    annualRatePercent: 6.1,
    monthlyPaymentCents: 8_500,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
    dueDay: 1,
    ...overrides,
  }
}

describe('recommendation explanation engine', () => {
  it('explains the flagship $300/mo vs $85/mo Loan X over Loan Y surprise and flips cleanly at $95/mo', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanY300 = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 })

    const rec = recommendPayments([loanX, loanY300], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!

    expect(rec.option.loanId).toBe('loan-x')
    const explanation = explainRecommendationChoice(rec, 'one-time')
    expect(explanation).not.toBeNull()
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.rankingOutcome).toBe('lower-interest')
      expect(explanation.cueKind).toBe('faster-baseline-payoff')
      expect(explanation.winner.loanId).toBe('loan-x')
      expect(explanation.comparator.loanId).toBe('loan-y')
      expect(explanation.comparator.monthlyPaymentCents).toBe(30_000)
      expect(explanation.comparator.baselinePayoffDate?.slice(0, 7)).toBe('2026-03')
      expect(explanation.winner.baselinePayoffDate?.slice(0, 7)).toBe('2028-12')
      expect(explanation.interestDeltaCents).toBe(2_689)
      expect(explanation.winner.oneTimeEffect?.principalPaidCents).toBe(15_000)
      expect(explanation.comparator.oneTimeEffect?.principalPaidCents).toBe(15_000)
    }

    // Correcting Loan Y to $95/mo flips the recommendation to Loan Y — no lower-rate surprise!
    const loanY95 = { ...loanY300, monthlyPaymentCents: 9_500 }
    const flipped = recommendPayments([loanX, loanY95], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!
    expect(flipped.option.loanId).toBe('loan-y')
    expect(explainRecommendationChoice(flipped, 'one-time')).toBeNull()
  })

  it('holds monthly strategy constant in combined mode so Today delta is not confounded', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanY = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 15_000, extraMonthlyCents: 5_000, date: '2025-01-01', rollFreedMinimums: false,
    }).plans.combined!

    const explanation = explainRecommendationChoice(rec, 'combined')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.mode).toBe('combined')
      expect(explanation.monthlyStrategy).toBe(rec.option.strategy)
      // Isolated Today delta ($20.12) holding strategy constant, not confounded ($25.69).
      expect(explanation.interestDeltaCents).toBe(2_012)
    }
  })

  it('does not promote unpaid-interest-first when BOTH winner and comparator hit $0 principal', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 15_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanY = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 15_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!

    const explanation = explainRecommendationChoice(rec, 'one-time')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.winner.oneTimeEffect?.principalPaidCents).toBe(0)
      expect(explanation.comparator.oneTimeEffect?.principalPaidCents).toBe(0)
      expect(explanation.cueKind).toBe('faster-baseline-payoff')
    }
  })

  it('promotes unpaid-interest-first when comparator hits $0 principal while winner reduces principal', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 0, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanY = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 0, accruedInterestCents: 100_000, annualRatePercent: 100, monthlyPaymentCents: 8_500 })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!

    const explanation = explainRecommendationChoice(rec, 'one-time')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.cueKind).toBe('unpaid-interest-first')
      expect(explanation.comparator.oneTimeEffect?.principalPaidCents).toBe(0)
      expect(explanation.winner.oneTimeEffect?.principalPaidCents).toBe(15_000)
    }
  })

  it('promotes same-interest-earlier-payoff ahead of unused cash when both options cost $0 interest', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 50_000, annualRatePercent: 0, monthlyPaymentCents: 5_000 })
    const loanY = makeLoan({
      id: 'loan-y',
      name: 'Loan Y',
      principalCents: 10_000,
      annualRatePercent: 6.8,
      monthlyPaymentCents: 30_000,
      nextPaymentDate: '2025-01-01',
    })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!

    const explanation = explainRecommendationChoice(rec, 'one-time')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.rankingOutcome).toBe('same-interest-earlier-payoff')
      expect(explanation.cueKind).toBe('same-interest-earlier-payoff')
      expect(explanation.interestDeltaCents).toBe(0)
      expect(explanation.payoffDaysDelta).toBeGreaterThan(0)
      expect(explanation.comparator.oneTimeEffect?.unusedCents).toBe(5_000)
    }
  })

  it('promotes more-unused-cash when one-time payment exceeds a higher-APR loan balance', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 500_000, annualRatePercent: 6.0, monthlyPaymentCents: 10_000 })
    const loanY = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 20_000, annualRatePercent: 7.5, monthlyPaymentCents: 10_000 })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 100_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!

    const explanation = explainRecommendationChoice(rec, 'one-time')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.cueKind).toBe('more-unused-cash')
      expect(explanation.comparator.oneTimeEffect?.unusedCents).toBe(80_000)
      expect(explanation.winner.oneTimeEffect?.unusedCents).toBe(0)
    }
  })

  it('identifies strategy-dependent goal feasibility in combined mode', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 300_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanY = makeLoan({ id: 'loan-y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 15_000 })

    const rec = recommendPayments([loanX, loanY], {
      oneTimeCents: 15_000, extraMonthlyCents: 10_000, date: '2025-01-01', payoffBy: '2027-03-31', rollFreedMinimums: false,
    }).plans.combined!

    const explanation = explainRecommendationChoice(rec, 'combined')
    expect(explanation?.kind).toBe('lower-rate-beats-higher-rate')
    if (explanation?.kind === 'lower-rate-beats-higher-rate') {
      expect(explanation.rankingOutcome).toBe('meets-goal-date')
      expect(explanation.cueKind).toBe('meets-goal-date')
      expect(explanation.monthlyStrategy).toBe('highest-rate')
    }
  })

  it('compares strategies in monthly mode without relying on placeholder option.loanId or attaching oneTimeEffect', () => {
    const loanA = makeLoan({ id: 'a-low', name: 'Loan A', principalCents: 500_000, annualRatePercent: 4.0, monthlyPaymentCents: 10_000 })
    const loanZ = makeLoan({ id: 'z-high', name: 'Loan Z', principalCents: 500_000, annualRatePercent: 7.0, monthlyPaymentCents: 10_000 })

    const rec = recommendPayments([loanA, loanZ], {
      oneTimeCents: 10_000, extraMonthlyCents: 10_000, date: '2025-01-01', rollFreedMinimums: false,
    }).plans.monthly!

    // Monthly alternatives must never carry oneTimeEffect even when request had nonzero oneTimeCents.
    expect(rec.alternatives.every((option) => option.oneTimeEffect === undefined)).toBe(true)
    const explanation = explainRecommendationChoice(rec, 'monthly')
    expect(explanation?.kind).toBe('monthly-strategy')
    if (explanation?.kind === 'monthly-strategy') {
      expect(explanation.winningStrategy).toBe('highest-rate')
      expect(explanation.alternativeStrategy).toBe('smallest-balance')
      expect(explanation.firstMonthlyPayments[0]?.loanId).toBe('z-high')
    }
  })

  it('returns null for incomplete portfolios and single-loan portfolios', () => {
    const loanX = makeLoan({ id: 'loan-x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 })
    const loanZ = makeLoan({ id: 'loan-z', name: 'Loan Z', principalCents: 420_000, annualRatePercent: 6.5, monthlyPaymentCents: 2_000 })

    const incomplete = recommendPayments([loanX, loanZ], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!
    expect(explainRecommendationChoice(incomplete, 'one-time')).toBeNull()

    const single = recommendPayments([loanX], {
      oneTimeCents: 15_000, extraMonthlyCents: 0, date: '2025-01-01', rollFreedMinimums: false,
    }).plans['one-time']!
    expect(explainRecommendationChoice(single, 'one-time')).toBeNull()
  })
})
