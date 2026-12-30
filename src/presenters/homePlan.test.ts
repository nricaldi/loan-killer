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

  it('builds active $300 A2-1 hero with exact savings, earlier payoff date, and updated Why comparison', () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: 30_000,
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
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 750_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.kind).toBe('active')
    expect(plan.hero.headline).toBe('Send $300 to Loan X')
    expect(plan.hero.subline).toBe('Saves $156.20 in interest')
    expect(plan.hero.sublineTone).toBe('savings')
    expect(plan.hero.metrics?.debtFree.value).toBe('Jul 2031')
    expect(plan.hero.metrics?.debtFree.caption).toContain('sooner')
    expect(plan.hero.metrics?.debtFree.captionTone).toBe('savings')
    expect(plan.hero.metrics?.totalToRepay.caption).toBe('View breakdown')
    expect(plan.hero.breakdown?.savingsSummary).toContain('$156.20')
    expect(plan.why?.comparison?.heading).toBe('With $300 extra today')
    expect(plan.why?.comparison?.winnerSavingsCents).toBe(15_620)
    expect(plan.why?.comparison?.comparatorSavingsCents).toBe(2_427)
  })

  it('flips from Loan X at $100 to Loan Y at $300 in the unpaid-interest crossover with plain English copy', () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 10_000, annualRatePercent: 6.8, monthlyPaymentCents: 11_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec300 = recommendPayments(loans, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec300,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 760_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.headline).toBe('Send $300 to Loan Y')
    expect(plan.hero.subline).toBe('Saves $76.80 in interest')
    expect(plan.why?.body).toContain('unpaid interest')
    expect(plan.why?.body.toLowerCase()).not.toContain('accrued')
    expect(plan.why?.comparison?.winnerName).toBe('Loan Y')
    expect(plan.why?.comparison?.winnerSavingsCents).toBe(7_680)
    expect(plan.why?.comparison?.comparatorSavingsCents).toBe(7_616)
  })

  it('builds ordered 2-loan spillover instructions and split sheet when $300 pays off Loan A and spills into Loan B', () => {
    const loans = [
      makeLoan({ id: 'a', name: 'Loan A', principalCents: 7_842, annualRatePercent: 18.0, monthlyPaymentCents: 300 }),
      makeLoan({ id: 'b', name: 'Loan B', principalCents: 540_000, annualRatePercent: 5.0, monthlyPaymentCents: 10_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: 30_000,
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
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 547_842,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(plan.hero.kind).toBe('active')
    expect(plan.hero.headline).toBe('Split $300 across 2 loans')
    expect(plan.hero.subline).toContain('Saves')
    expect(plan.hero.subline).toContain('Pays off Loan A')
    expect(plan.hero.sublineTone).toBe('savings')
    expect(plan.hero.footer).toEqual({ kind: 'why', label: 'How to split $300' })
    expect(plan.why?.split?.items).toEqual([
      { loanId: 'a', loanName: 'Loan A', amountCents: 7_842, paidOff: true },
      { loanId: 'b', loanName: 'Loan B', amountCents: 22_158, paidOff: false },
    ])
    expect(plan.why?.split?.summary).toContain('Saves')
  })

  it('compares active lump-sum savings against the rollover-only plan when rollover is enabled', () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }),
    ]
    const rolloverPrefs = { ...DEFAULT_PLAN_PREFERENCES, rollFreedMinimums: true }
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: 100,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: rolloverPrefs,
    }).plans['one-time']!

    const plan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      activeAmountCents: 100,
      payoffTodayTotalCents: 750_000,
      preferences: rolloverPrefs,
    })

    // Must not credit the $1 lump sum with ~$528 of rollover savings
    expect(plan.hero.subline).toBe('Saves $0.11 in interest')
    expect(plan.hero.breakdown?.savingsSummary).toContain('$0.11')
    expect(plan.why?.comparison?.heading).toContain('vs. rollover plan')
    expect(plan.why?.comparison?.winnerSavingsCents).toBe(11)
  })

  it('uses payment-date unpaid interest in crossover copy and lists all same-day scheduled payments in the Why sheet', () => {
    const crossoverLoans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 10_000, annualRatePercent: 6.8, monthlyPaymentCents: 11_000 }),
    ]
    const laterDate = '2025-01-15'
    const rec300Later = recommendPayments(crossoverLoans, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: laterDate,
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const laterPlan = buildHomePlan({
      allSortedLoans: crossoverLoans,
      includedLoans: crossoverLoans,
      baselinePortfolio: projectPortfolio(crossoverLoans),
      warningLoanCount: 0,
      recommendation: rec300Later,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 760_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    // Two weeks of interest on $4,000 @ 6.8% is $10.43 -> $110.43 unpaid interest due today
    expect(laterPlan.why?.body).toContain('$110.43')
    expect(laterPlan.why?.body).toContain('$189.57')

    const dueTodayLoans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000, nextPaymentDate: '2025-01-01' }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000, nextPaymentDate: '2025-01-01' }),
    ]
    const recDueToday = recommendPayments(dueTodayLoans, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!
    const duePlan = buildHomePlan({
      allSortedLoans: dueTodayLoans,
      includedLoans: dueTodayLoans,
      baselinePortfolio: projectPortfolio(dueTodayLoans),
      warningLoanCount: 0,
      recommendation: recDueToday,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 750_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(duePlan.why?.sameDayNotes).toHaveLength(2)
    expect(duePlan.why?.sameDayNotes?.join(' ')).toContain('Loan X')
    expect(duePlan.why?.sameDayNotes?.join(' ')).toContain('Loan Y')
  })

  it('handles active full payoff today with leftover cash (both multi-loan and single-loan sheet) and single-loan active cash', () => {
    const loans = [
      makeLoan({ id: 'a', name: 'Loan A', principalCents: 10_000, annualRatePercent: 6.0, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'b', name: 'Loan B', principalCents: 15_000, annualRatePercent: 5.0, monthlyPaymentCents: 5_000 }),
    ]
    const baseline = projectPortfolio(loans)!
    const rec = recommendPayments(loans, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!

    const fullPayoffPlan = buildHomePlan({
      allSortedLoans: loans,
      includedLoans: loans,
      baselinePortfolio: baseline,
      warningLoanCount: 0,
      recommendation: rec,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 25_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })

    expect(fullPayoffPlan.hero.kind).toBe('payoff-today')
    expect(fullPayoffPlan.hero.headline).toBe('Pay $250.00 to pay off both loans today')
    expect(fullPayoffPlan.hero.subline).toContain('Saves')
    expect(fullPayoffPlan.hero.subline).toContain('$50.00 left over')
    expect(fullPayoffPlan.hero.metrics?.debtFree.value).toBe('Today')
    expect(fullPayoffPlan.why?.split?.leftoverCents).toBe(5_000)

    // Single-loan full payoff also provides payoff sheet with leftover cash and servicer reminder
    const soloFull = [makeLoan({ id: 'solo', name: 'Solo Loan', principalCents: 20_000, annualRatePercent: 6.0, monthlyPaymentCents: 5_000 })]
    const soloFullRec = recommendPayments(soloFull, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!
    const soloFullPlan = buildHomePlan({
      allSortedLoans: soloFull,
      includedLoans: soloFull,
      baselinePortfolio: projectPortfolio(soloFull),
      warningLoanCount: 0,
      recommendation: soloFullRec,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 20_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(soloFullPlan.hero.kind).toBe('payoff-today')
    expect(soloFullPlan.hero.footer).toEqual({ kind: 'why', label: 'Payoff details today' })
    expect(soloFullPlan.why?.split?.leftoverCents).toBe(10_000)
    expect(soloFullPlan.why?.body).toContain('servicer')

    const solo = [makeLoan({ id: 'solo', name: 'Solo Loan', principalCents: 200_000, annualRatePercent: 6.0, monthlyPaymentCents: 5_000 })]
    const soloRec = recommendPayments(solo, {
      oneTimeCents: 30_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: DEFAULT_PLAN_PREFERENCES,
    }).plans['one-time']!
    const soloPlan = buildHomePlan({
      allSortedLoans: solo,
      includedLoans: solo,
      baselinePortfolio: projectPortfolio(solo),
      warningLoanCount: 0,
      recommendation: soloRec,
      activeAmountCents: 30_000,
      payoffTodayTotalCents: 200_000,
      preferences: DEFAULT_PLAN_PREFERENCES,
    })
    expect(soloPlan.hero.kind).toBe('active')
    expect(soloPlan.hero.headline).toBe('Send $300 to Solo Loan')
    expect(soloPlan.hero.subline).toContain('Saves')
    expect(soloPlan.hero.footer).toEqual({ kind: 'why', label: 'Payment details today' })
    expect(soloPlan.why?.body).toContain('Send $300 extra toward Solo Loan today')
  })
})
