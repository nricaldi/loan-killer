import { describe, expect, it } from 'vitest'
import { DEFAULT_PLAN_PREFERENCES } from '../domain/oneTimePayment'
import { recommendPayments } from '../domain/paymentRecommendations'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { buildHomePlan, IDLE_HOME_PROBE_CENTS } from './homePlan'

function makeLoan(overrides: Partial<LoanRecord> & Pick<LoanRecord, 'id' | 'name'>): LoanRecord {
  return {
    type: 'unsubsidized',
    principalCents: 350_000,
    accruedInterestCents: 0,
    annualRatePercent: 6.1,
    monthlyPaymentCents: 5_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
    fromExample: false,
    ...overrides,
  }
}

describe('buildHomePlan', () => {
  it('picks Loan X over higher-rate Loan Y when Loan Y already pays off quickly on its $300/mo minimum', () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: IDLE_HOME_PROBE_CENTS,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      payoffTodayTotalCents: 750_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.kind).toBe('ready')
    expect(plan.hero.headline).toBe('Focus on Loan X first')
    expect(plan.hero.subline).toBe('6.1% APR · $3,500.00 balance')
    expect(plan.hero.metrics?.debtFree.label).toBe('Debt-free')
    expect(plan.hero.metrics?.debtFree.value).toBe('Apr 2032')
    expect(plan.hero.metrics?.totalToRepay.caption).toBe('View breakdown')
    expect(plan.hero.footer).toEqual({ kind: 'why', label: 'Why Loan X over Loan Y?' })
    expect(plan.why?.title).toBe('Why Loan X over Loan Y?')
    expect(plan.why?.body).toContain('$300.00 monthly payment')
    expect(plan.why?.comparison?.winnerSavingsCents).toBe(5440)
    expect(plan.why?.comparison?.comparatorSavingsCents).toBe(817)
    expect(plan.why?.comparatorLoanId).toBe('y')
  })

  it('explains unpaid interest in plain English without banking jargon when accrued interest flips the $100 winner', () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 10_000, annualRatePercent: 6.8, monthlyPaymentCents: 11_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: IDLE_HOME_PROBE_CENTS,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      payoffTodayTotalCents: 760_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.headline).toBe('Focus on Loan X first')
    expect(plan.why?.body).toContain('unpaid interest')
    expect(plan.why?.body.toLowerCase()).not.toContain('accrued')
    expect(plan.why?.comparison?.winnerSavingsCents).toBe(2633)
    expect(plan.why?.comparison?.comparatorSavingsCents).toBe(2585)
  })

  it('handles normal highest-rate winner with a runner-up comparison in the Why sheet', () => {
    const loans = [
      makeLoan({ id: 'a', name: 'Direct Sub #1', principalCents: 400_000, annualRatePercent: 4.5, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'b', name: 'Direct Unsub #4', principalCents: 600_000, annualRatePercent: 6.8, monthlyPaymentCents: 5_800 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: IDLE_HOME_PROBE_CENTS,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      payoffTodayTotalCents: 1_000_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.headline).toBe('Focus on Direct Unsub #4 first')
    expect(plan.hero.footer.label).toBe('Why Direct Unsub #4?')
    expect(plan.why?.title).toBe('Why Direct Unsub #4 first?')
    expect(plan.why?.comparison?.winnerName).toBe('Direct Unsub #4')
    expect(plan.why?.comparison?.comparatorName).toBe('Direct Sub #1')
    expect(plan.why?.comparison?.winnerSavingsCents).toBeGreaterThan(plan.why?.comparison?.comparatorSavingsCents ?? 0)
  })

  it('detects exact ties across distinct loans', () => {
    const loans = [
      makeLoan({ id: 'a', name: 'Loan A', principalCents: 300_000, annualRatePercent: 6.0, monthlyPaymentCents: 6_000 }),
      makeLoan({ id: 'b', name: 'Loan B', principalCents: 300_000, annualRatePercent: 6.0, monthlyPaymentCents: 6_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: IDLE_HOME_PROBE_CENTS,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      payoffTodayTotalCents: 600_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.headline).toBe('Either Loan A or Loan B works')
    expect(plan.hero.footer.label).toBe('Why either loan works')
    expect(plan.why?.comparison?.summary).toContain('exact same amount')
  })

  it('handles 1 loan, tiny balance <= $100, all-hidden, and non-amortizing loans cleanly', () => {
    const oneLoan = [makeLoan({ id: 'only', name: 'Solo Loan', principalCents: 150_000 })]
    const singlePlan = buildHomePlan({
      allSortedLoans: oneLoan,
      includedLoans: oneLoan,
      baselinePortfolio: projectPortfolio(oneLoan),
      warningLoanCount: 0,
      recommendation: null,
      payoffTodayTotalCents: 150_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(singlePlan.hero.kind).toBe('single')
    expect(singlePlan.hero.headline).toBe('Focus on Solo Loan')
    expect(singlePlan.why).toBeNull()

    const tinyLoans = [
      makeLoan({ id: 't1', name: 'Tiny 1', principalCents: 3_000, monthlyPaymentCents: 3_000 }),
      makeLoan({ id: 't2', name: 'Tiny 2', principalCents: 3_000, monthlyPaymentCents: 3_000 }),
    ]
    const tinyPlan = buildHomePlan({
      allSortedLoans: tinyLoans,
      includedLoans: tinyLoans,
      baselinePortfolio: projectPortfolio(tinyLoans),
      warningLoanCount: 0,
      recommendation: null,
      payoffTodayTotalCents: 6_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(tinyPlan.hero.kind).toBe('payoff-today')
    expect(tinyPlan.hero.headline).toBe('$60.00 pays off your loans today')

    const hiddenPlan = buildHomePlan({
      allSortedLoans: tinyLoans,
      includedLoans: [],
      baselinePortfolio: null,
      warningLoanCount: 0,
      recommendation: null,
      payoffTodayTotalCents: null,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(hiddenPlan.hero.kind).toBe('all-hidden')
    expect(hiddenPlan.hero.footer.label).toBe('Include all 2 loans')

    const badLoans = [
      makeLoan({ id: 'bad', name: 'Zero Min', principalCents: 300_000, annualRatePercent: 6.5, monthlyPaymentCents: 0 }),
      makeLoan({ id: 'ok', name: 'Good Loan', principalCents: 200_000, annualRatePercent: 5.0, monthlyPaymentCents: 5_000 }),
    ]
    const incompletePlan = buildHomePlan({
      allSortedLoans: badLoans,
      includedLoans: badLoans,
      baselinePortfolio: projectPortfolio(badLoans),
      warningLoanCount: 1,
      recommendation: null,
      payoffTodayTotalCents: 500_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(incompletePlan.hero.kind).toBe('incomplete')
    expect(incompletePlan.hero.footer.kind).toBe('review-minimums')
    expect(incompletePlan.why).toBeNull()
  })
})
