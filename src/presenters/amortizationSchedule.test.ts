import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { computeDuplicateOrdinals } from './actionPlan'
import { buildAmortizationSchedule } from './amortizationSchedule'

const loanA: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Federal Loan',
  type: 'subsidized',
  principalCents: 100_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.0,
  monthlyPaymentCents: 25_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-01-01',
}

const loanB: LoanRecord = {
  id: 'loan-b',
  fromExample: false,
  name: 'Federal Loan',
  type: 'unsubsidized',
  principalCents: 200_000,
  accruedInterestCents: 0,
  annualRatePercent: 4.5,
  monthlyPaymentCents: 20_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-01-15',
}

describe('buildAmortizationSchedule', () => {
  it('filters out 1,200 zero-dollar pseudo-payments on zero-minimum loans', () => {
    const zeroLoan: LoanRecord = { ...loanA, monthlyPaymentCents: 0, nextPaymentDate: '2026-02-01' }
    const portfolio = projectPortfolio([zeroLoan])!
    expect(portfolio.loans[0]!.projection.schedule.length).toBe(1200)

    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      ordinals: {},
    })
    expect(view.totalTransactions).toBe(0)
    expect(view.years).toHaveLength(0)
  })

  it('preserves execution order (one-time -> minimum -> extra) and never double-counts rollover', () => {
    const loans = [loanA, loanB]
    const rec = recommendPayments(loans, {
      oneTimeCents: 20_000,
      extraMonthlyCents: 10_000,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans.combined!

    const portfolio = rec.result.scenarios.find((s) => s.id === 'combined')!.portfolio
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: rec.recurringExtraEvents,
      ordinals: computeDuplicateOrdinals(loans),
    })

    const jan2026 = view.years[0]!.months[0]!
    expect(jan2026.key).toBe('2026-01')
    expect(jan2026.isSingleEvent).toBe(false)
    // On Jan 1: one-time (phase 0) -> scheduled minimum (phase 1) -> monthly extra (phase 2)
    const jan1Events = jan2026.events.filter((ev) => ev.date === '2026-01-01')
    expect(jan1Events.map((ev) => ev.phase)).toEqual([0, 1, 2])

    // Total payments across schedule equals portfolio totalPaymentsCents (rollover not double-counted)
    if (portfolio.projection.status !== 'paid-off') throw new Error('Expected paid off')
    expect(view.totalPaidCents).toBe(portfolio.projection.totalPaymentsCents)
    expect(view.totalPrincipalCents + view.totalInterestCents).toBe(view.totalPaidCents)
  })

  it('flattens single-payment months and keeps multi-payment months expandable', () => {
    const singleLoan: LoanRecord = { ...loanA, nextPaymentDate: '2026-02-01' }
    const portfolio = projectPortfolio([singleLoan])!
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      ordinals: {},
    })
    expect(view.years[0]!.months[0]!.isSingleEvent).toBe(true)
    expect(view.years[0]!.months[0]!.events).toHaveLength(1)
  })

  it('opens final payment month with a paid-off notice when inspecting a date after payoff', () => {
    const singleLoan: LoanRecord = { ...loanA, nextPaymentDate: '2026-02-01' }
    const portfolio = projectPortfolio([singleLoan])!
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      ordinals: {},
      pinnedDate: '2030-05-31',
    })
    const lastYear = view.years.at(-1)!
    const lastMonth = lastYear.months.at(-1)!
    expect(view.openTarget.year).toBe(lastYear.year)
    expect(view.openTarget.monthKey).toBe(lastMonth.key)
    expect(view.openTarget.postPayoffNotice).toContain('Your plan was paid off on')
  })

  it('supports filtering by individual loan while preserving pinned date', () => {
    const loans = [loanA, loanB]
    const portfolio = projectPortfolio(loans)!
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      ordinals: computeDuplicateOrdinals(loans),
      scopeLoanId: 'loan-b',
      pinnedDate: '2026-03-31',
    })
    expect(view.scopeLoanId).toBe('loan-b')
    expect(view.scopeLabel).toBe('Federal Loan #2')
    expect(view.years.every((y) => y.months.every((m) => m.events.every((e) => e.loanId === 'loan-b')))).toBe(true)
    expect(view.summaryHeading).toBe('Through Mar 31, 2026')

    // A loan literally named with id "all" does not collide with the null all-loans scope
    const allIdPortfolio = projectPortfolio([{ ...loanA, id: 'all', name: 'Special Loan' }, loanB])!
    const allIdView = buildAmortizationSchedule({
      portfolio: allIdPortfolio,
      recurringExtraEvents: [],
      ordinals: {},
      scopeLoanId: 'all',
    })
    expect(allIdView.scopeLoanId).toBe('all')
    expect(allIdView.years.every((y) => y.months.every((m) => m.events.every((e) => e.loanId === 'all')))).toBe(true)
  })

  it('orders same-day recurring spillover allocations by engine allocation order rather than loan ID', () => {
    const lowerRateFirstId: LoanRecord = {
      ...loanA,
      id: 'a-low',
      name: 'Lower Rate',
      principalCents: 200_000,
      annualRatePercent: 4.0,
      monthlyPaymentCents: 20_000,
      nextPaymentDate: '2026-02-01',
    }
    const higherRateSecondId: LoanRecord = {
      ...loanA,
      id: 'z-high',
      name: 'Higher Rate',
      principalCents: 30_000,
      annualRatePercent: 9.0,
      monthlyPaymentCents: 20_000,
      nextPaymentDate: '2026-02-01',
    }
    const rec = recommendPayments([lowerRateFirstId, higherRateSecondId], {
      oneTimeCents: 0,
      extraMonthlyCents: 25_000,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans.monthly!
    const portfolio = rec.result.scenarios.find((s) => s.id === 'monthly')!.portfolio
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: rec.recurringExtraEvents,
      ordinals: {},
    })
    const febExtras = view.years[0]!.months[0]!.events.filter((ev) => ev.phase === 2)
    expect(febExtras.map((ev) => ev.loanId)).toEqual(['z-high', 'a-low'])
  })

  it('preserves one-time spillover order and portfolio loan order for same-day minimums', () => {
    const firstInPortfolio: LoanRecord = {
      ...loanA,
      id: 'z-first',
      name: 'First Loan',
      principalCents: 30_000,
      annualRatePercent: 9.0,
      monthlyPaymentCents: 10_000,
      nextPaymentDate: '2026-01-01',
    }
    const secondInPortfolio: LoanRecord = {
      ...loanA,
      id: 'a-second',
      name: 'Second Loan',
      principalCents: 100_000,
      annualRatePercent: 4.0,
      monthlyPaymentCents: 10_000,
      nextPaymentDate: '2026-01-01',
    }
    const rec = recommendPayments([firstInPortfolio, secondInPortfolio], {
      oneTimeCents: 50_000,
      extraMonthlyCents: 0,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans['one-time']!
    const portfolio = rec.result.scenarios.find((s) => s.id === 'one-time')!.portfolio
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      oneTimeLoanOrder: rec.oneTimePlan.allocations.map((a) => a.loanId),
      ordinals: {},
    })
    const janOneTimes = view.years[0]!.months[0]!.events.filter((ev) => ev.phase === 0)
    expect(janOneTimes.map((ev) => ev.loanId)).toEqual(['z-first', 'a-second'])

    const baseline = projectPortfolio([firstInPortfolio, secondInPortfolio])!
    const baseView = buildAmortizationSchedule({
      portfolio: baseline,
      recurringExtraEvents: [],
      ordinals: {},
    })
    const janMins = baseView.years[0]!.months[0]!.events.filter((ev) => ev.date === '2026-01-01')
    expect(janMins.map((ev) => ev.loanId)).toEqual(['z-first', 'a-second'])
  })

  it('uses targetDate over an existing pinnedDate for both summary totals and open target', () => {
    const portfolio = projectPortfolio([loanA, loanB])!
    const view = buildAmortizationSchedule({
      portfolio,
      recurringExtraEvents: [],
      ordinals: {},
      pinnedDate: '2026-01-31',
      targetDate: '2026-05-15',
    })
    expect(view.summaryHeading).toBe('Through May 15, 2026')
    expect(view.openTarget.monthKey).toBe('2026-05')
  })
})
