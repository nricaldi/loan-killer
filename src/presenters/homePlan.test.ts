import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { explainRecommendationChoice } from '../domain/recommendationExplanation'
import { buildPlanWhyModel } from './homePlan'

const TODAY = '2025-01-01'

function makeLoan(overrides: Partial<LoanRecord> & { id: string; name: string }): LoanRecord {
  return {
    type: 'unsubsidized',
    fromExample: false,
    principalCents: 350_000,
    accruedInterestCents: 0,
    annualRatePercent: 6.1,
    monthlyPaymentCents: 8_500,
    balanceDate: TODAY,
    nextPaymentDate: '2025-02-01',
    dueDay: 1,
    ...overrides,
  }
}

describe('buildPlanWhyModel', () => {
  it('explains highest-rate Auto winner with runner-up comparison even when lower-rate loan sorts first by ID (S8)', () => {
    const lowFirstById = makeLoan({ id: 'a-low', name: 'Direct Loan 02', principalCents: 680_000, annualRatePercent: 5.5, monthlyPaymentCents: 8_000 })
    const highSecondById = makeLoan({ id: 'b-high', name: 'Direct Loan 01', principalCents: 1_240_000, annualRatePercent: 6.8, monthlyPaymentCents: 14_500 })
    const loans = [lowFirstById, highSecondById]
    const baseline = projectPortfolio(loans)!

    const monthlyRec = recommendPayments(loans, {
      date: TODAY,
      oneTimeCents: 0,
      extraMonthlyCents: 5_000,
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
    }).plans.monthly!

    const why = buildPlanWhyModel({
      includedLoans: loans,
      baselinePortfolio: baseline,
      recommendation: monthlyRec,
      ordinals: {},
      explanation: explainRecommendationChoice(monthlyRec, 'monthly'),
    })

    expect(why?.title).toBe('Why Direct Loan 01?')
    expect(why?.body).toContain('highest interest rate (6.8%)')
    expect(why?.comparison?.winnerName).toBe('Direct Loan 01')
    expect(why?.comparison?.comparatorName).toBe('Smallest balance first')

    const oneTimeRec = recommendPayments(loans, {
      date: TODAY,
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
    }).plans['one-time']!

    const oneTimeWhy = buildPlanWhyModel({
      includedLoans: loans,
      baselinePortfolio: baseline,
      recommendation: oneTimeRec,
      ordinals: {},
      explanation: explainRecommendationChoice(oneTimeRec, 'one-time'),
    })
    expect(oneTimeWhy?.comparison?.winnerName).toBe('Direct Loan 01')
    expect(oneTimeWhy?.comparison?.comparatorName).toBe('Direct Loan 02')
  })

  it('explains counter-intuitive lower-rate winner when higher-rate loan has a large minimum', () => {
    const loanX = makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000 })
    const loanY = makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 })
    const loans = [loanX, loanY]
    const baseline = projectPortfolio(loans)!

    const rec = recommendPayments(loans, {
      date: TODAY,
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
    }).plans['one-time']!

    const why = buildPlanWhyModel({
      includedLoans: loans,
      baselinePortfolio: baseline,
      recommendation: rec,
      ordinals: {},
      explanation: explainRecommendationChoice(rec, 'one-time'),
    })

    expect(why?.title).toBe('Why Loan X over Loan Y?')
    expect(why?.body).toContain('$300.00 monthly payment already pays it off')
    expect(why?.comparison?.winnerName).toBe('Loan X')
  })

  it('builds a payoff breakdown explanation for current-month full-payoff goals without a recommendation', () => {
    const a = makeLoan({ id: 'a', name: 'Loan A', principalCents: 100_000, monthlyPaymentCents: 20_000 })
    const b = makeLoan({ id: 'b', name: 'Loan B', principalCents: 50_000, monthlyPaymentCents: 10_000 })
    const loans = [a, b]
    const baseline = projectPortfolio(loans)!
    const quote = payoffToday(loans, TODAY)

    const why = buildPlanWhyModel({
      includedLoans: loans,
      baselinePortfolio: baseline,
      recommendation: null,
      fullPayoff: { ...quote, requestedOneTimeCents: quote.totalCents, requestedMonthlyCents: 0 },
      ordinals: {},
      explanation: null,
    })

    expect(why?.title).toBe('Pays off all loans today')
    expect(why?.split?.items).toHaveLength(2)
    expect(why?.split?.leftoverCents).toBe(0)
  })
})
