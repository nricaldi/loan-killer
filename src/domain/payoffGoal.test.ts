import { describe, expect, it } from 'vitest'
import { goalMonthEnd, monthlyExtraForGoal, payoffGoalSearch } from './payoffGoal'
import { recommendPayments } from './paymentRecommendations'
import type { LoanRecord } from './portfolio'

const loan: LoanRecord = {
  id: 'a', name: 'Loan A', type: 'unsubsidized', fromExample: false,
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 6,
  monthlyPaymentCents: 1000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}
const date = loan.balanceDate

describe('linked payoff-month goals', () => {
  it('finds a verified cent-accurate extra while holding a lump sum fixed', () => {
    const saved = structuredClone(loan)
    const result = monthlyExtraForGoal([loan], { date, goalMonth: '2026-01', oneTimeCents: 10000 })
    expect(result.status).toBe('found')
    if (result.status !== 'found') throw new Error('Expected found')
    expect(Number.isSafeInteger(result.extraMonthlyCents)).toBe(true)
    expect(result.extraMonthlyCents).toBeGreaterThan(0)
    expect(result.payoffDate <= '2026-01-31').toBe(true)
    expect(result.requestedGoalMonth).toBe('2026-01')
    expect(result.isCurrentMonthPayoff).toBe(false)
    const smaller = recommendPayments([loan], { date, extraMonthlyCents: result.extraMonthlyCents - 1, oneTimeCents: 10000, payoffBy: '2026-01-31', rollFreedMinimums: false }).plans.combined!
    expect(smaller.option.payoffDate === null || smaller.option.payoffDate > '2026-01-31').toBe(true)
    expect(loan).toEqual(saved)
  })

  it('solves multiple loans including an unpaid baseline and staggered dates', () => {
    const loans = [loan, { ...loan, id: 'b', annualRatePercent: 12, principalCents: 50000, monthlyPaymentCents: 0, nextPaymentDate: '2025-02-20' }]
    const result = monthlyExtraForGoal(loans, { date, goalMonth: '2027-02', oneTimeCents: 5000 })
    expect(result.status).toBe('found')
    if (result.status !== 'found') throw new Error('Expected found')
    const plan = recommendPayments(loans, { date, oneTimeCents: 5000, extraMonthlyCents: result.extraMonthlyCents, payoffBy: '2027-02-28', rollFreedMinimums: false }).plans.combined!
    expect(plan.option.payoffDate! <= '2027-02-28').toBe(true)
    expect(result.payoffDate).toBe(plan.option.payoffDate)
  })

  it('needs no extra if minimums already meet the goal or the lump sum clears the loan', () => {
    const minMet = monthlyExtraForGoal([{ ...loan, annualRatePercent: 0, monthlyPaymentCents: 100000 }], { date, goalMonth: '2026-01', oneTimeCents: 0 })
    expect(minMet).toMatchObject({ status: 'found', extraMonthlyCents: 0, isCurrentMonthPayoff: false })

    const lumpMet = monthlyExtraForGoal([loan], { date, goalMonth: '2025-01', goalKind: 'by-month', oneTimeCents: 102500 })
    expect(lumpMet).toMatchObject({ status: 'found', extraMonthlyCents: 0, isCurrentMonthPayoff: false })

    const explicitToday = monthlyExtraForGoal([loan], { date, goalMonth: '2025-01', goalKind: 'today', oneTimeCents: 0 })
    expect(explicitToday).toMatchObject({ status: 'found', extraMonthlyCents: 0, isCurrentMonthPayoff: true, oneTimeCents: 102500 })
  })

  it('does not fake an early payoff before scheduled payments can begin', () => {
    expect(monthlyExtraForGoal([{ ...loan, nextPaymentDate: '2028-01-01' }], { date, goalMonth: '2025-02', oneTimeCents: 0 })).toEqual({ status: 'impossible' })
    expect(monthlyExtraForGoal([loan], { date, goalMonth: '2024-12', oneTimeCents: 0 })).toEqual({ status: 'impossible' })
    expect(monthlyExtraForGoal([], { date, goalMonth: '2026-01', oneTimeCents: 0 })).toEqual({ status: 'impossible' })
  })

  it('uses actual month ends and rejects unknown payment history', () => {
    expect(goalMonthEnd('2028-02')).toBe('2028-02-29')
    expect(goalMonthEnd('2025-02')).toBe('2025-02-28')
    expect(() => goalMonthEnd('2025-13')).toThrow()
    expect(() => monthlyExtraForGoal([loan], { date: '2025-04-01', goalMonth: '2026-01', oneTimeCents: 0 })).toThrow('Update')
  })

  it('reaches dates between the screenshot baseline and the old full-rollover result', () => {
    const records = [
      { ...loan, principalCents: 754100, accruedInterestCents: 7400, annualRatePercent: 6.3, monthlyPaymentCents: 5000, balanceDate: '2026-11-11', nextPaymentDate: '2026-12-11' },
      { ...loan, id: 'b', principalCents: 259800, accruedInterestCents: 0, annualRatePercent: 4.5, monthlyPaymentCents: 6000, balanceDate: '2026-11-11', nextPaymentDate: '2026-12-11' },
    ]
    for (const goalMonth of ['2051-01', '2045-06', '2040-03', '2030-10']) {
      const request = { date: '2026-11-15', oneTimeCents: 0, goalMonth }
      const result = monthlyExtraForGoal(records, request)
      expect(result.status).toBe('found')
      if (result.status !== 'found') throw new Error('Expected found')
      expect(result.payoffDate.slice(0, 7)).toBe(goalMonth)
      const plan = recommendPayments(records, { date: request.date, oneTimeCents: 0, extraMonthlyCents: result.extraMonthlyCents, rollFreedMinimums: false, payoffBy: goalMonthEnd(goalMonth) }).plans.monthly!
      expect(plan.option.payoffDate).toBe(result.payoffDate)
    }
  })

  it('distinguishes explicit today payoff quotes from current-month calendar deadlines', () => {
    const records = [loan, { ...loan, id: 'b', principalCents: 50000, annualRatePercent: 12, nextPaymentDate: '2025-02-20' }]
    const saved = structuredClone(records)
    const explicitToday = monthlyExtraForGoal(records, { date: '2025-01-15', goalMonth: '2025-01', goalKind: 'today', oneTimeCents: 0 })
    expect(explicitToday).toEqual({
      status: 'found',
      extraMonthlyCents: 0,
      payoffDate: '2025-01-15',
      requestedGoalMonth: '2025-01',
      isCurrentMonthPayoff: true,
      oneTimeCents: 155460,
    })

    // Calendar deadline in the current month with no remaining scheduled payment slots never mutates into a today quote.
    const currentMonthNoSlot = monthlyExtraForGoal(records, { date: '2025-01-15', goalMonth: '2025-01', goalKind: 'by-month', oneTimeCents: 0 })
    expect(currentMonthNoSlot).toEqual({ status: 'impossible' })

    // Calendar deadline in the current month WITH a scheduled payment later this month solves normally.
    const currentMonthWithSlot = monthlyExtraForGoal(
      [{ ...loan, nextPaymentDate: '2025-01-25' }],
      { date: '2025-01-15', goalMonth: '2025-01', goalKind: 'by-month', oneTimeCents: 0 },
    )
    expect(currentMonthWithSlot.status).toBe('found')
    if (currentMonthWithSlot.status !== 'found') throw new Error('Expected found')
    expect(currentMonthWithSlot.isCurrentMonthPayoff).toBe(false)
    expect(currentMonthWithSlot.payoffDate).toBe('2025-01-25')
    expect(currentMonthWithSlot.extraMonthlyCents).toBeGreaterThan(0)

    const laterCovered = monthlyExtraForGoal(records, { date: '2025-01-15', goalMonth: '2027-01', goalKind: 'by-month', oneTimeCents: 155460 })
    expect(laterCovered).toEqual({
      status: 'found',
      extraMonthlyCents: 0,
      payoffDate: '2025-01-15',
      requestedGoalMonth: '2027-01',
      isCurrentMonthPayoff: false,
    })
    expect(records).toEqual(saved)
  })

  it('is strictly deterministic across repeated calls and cooperative generator stepping', () => {
    const records = [
      { ...loan, principalCents: 754100, accruedInterestCents: 7400, annualRatePercent: 6.3, monthlyPaymentCents: 5000, balanceDate: '2026-11-11', nextPaymentDate: '2026-12-11' },
      { ...loan, id: 'b', principalCents: 259800, accruedInterestCents: 0, annualRatePercent: 4.5, monthlyPaymentCents: 6000, balanceDate: '2026-11-11', nextPaymentDate: '2026-12-11' },
    ]
    const request = { date: '2026-11-15', oneTimeCents: 0, goalMonth: '2050-12' }
    const direct = monthlyExtraForGoal(records, request)
    const gen = payoffGoalSearch(records, request)
    let step = gen.next()
    while (!step.done) step = gen.next()
    expect(step.value).toEqual(direct)
  })
})

describe('non-monotonic Snowball counterexamples and strategy/rollover parity', () => {
  it('solves Snowball counterexample #1 ($99.85 feasible, $100.00 infeasible, $100.16 feasible)', () => {
    const loans: LoanRecord[] = [
      { ...loan, id: 'a', name: 'A', principalCents: 31_800, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 1_300, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
      { ...loan, id: 'b', name: 'B', principalCents: 53_292, accruedInterestCents: 0, annualRatePercent: 12, monthlyPaymentCents: 17_230, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
    ]
    const res = monthlyExtraForGoal(loans, {
      date: '2026-01-01',
      goalMonth: '2026-03',
      oneTimeCents: 0,
      preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true },
    })
    expect(res).toMatchObject({
      status: 'found',
      extraMonthlyCents: 9_985,
      payoffDate: '2026-03-01',
      requestedGoalMonth: '2026-03',
    })
  })

  it('solves Snowball counterexample #2 (1¢-wide feasible pocket at $99.99 below $100.30)', () => {
    const loans: LoanRecord[] = [
      { ...loan, id: 'a', name: 'A', principalCents: 31_800, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 1_300, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
      { ...loan, id: 'b', name: 'B', principalCents: 53_209, accruedInterestCents: 0, annualRatePercent: 12, monthlyPaymentCents: 17_188, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
    ]
    const res = monthlyExtraForGoal(loans, {
      date: '2026-01-01',
      goalMonth: '2026-03',
      oneTimeCents: 0,
      preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true },
    })
    expect(res).toMatchObject({
      status: 'found',
      extraMonthlyCents: 9_999,
      payoffDate: '2026-03-01',
    })
  })

  it('solves Snowball counterexample #3 (infeasible $10,000,000 cap hiding feasible $9,999,999.99)', () => {
    const loans: LoanRecord[] = [
      { ...loan, id: 'a', name: 'A', principalCents: 1_000_000_000, accruedInterestCents: 100_000_000, annualRatePercent: 0, monthlyPaymentCents: 0, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
      { ...loan, id: 'b', name: 'B', principalCents: 1_000_000_000, accruedInterestCents: 189_808_219, annualRatePercent: 12, monthlyPaymentCents: 600_000_000, balanceDate: '2026-01-01', nextPaymentDate: '2026-02-01' },
      { ...loan, id: 'c', name: 'C', principalCents: 1_000_000_000, accruedInterestCents: 399_999_997, annualRatePercent: 0, monthlyPaymentCents: 0, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
      { ...loan, id: 'd', name: 'D', principalCents: 500_000_000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 0, balanceDate: '2026-01-01', nextPaymentDate: '2026-01-01' },
    ]
    const res = monthlyExtraForGoal(loans, {
      date: '2026-01-01',
      goalMonth: '2026-03',
      oneTimeCents: 0,
      preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true },
    })
    expect(res).toMatchObject({
      status: 'found',
      extraMonthlyCents: 999_999_999,
      payoffDate: '2026-03-01',
    })
  })

  it('handles $0-extra pure rollover meeting a later goal and preserves requestedGoalMonth', () => {
    const records: LoanRecord[] = [
      { ...loan, id: 'a', name: 'Loan A', principalCents: 100_000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 10_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      { ...loan, id: 'b', name: 'Loan B', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 10_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-15' },
    ]
    // Pure rollover finishes 2025-09-01; requesting 2025-10 needs $0 extra and preserves requestedGoalMonth.
    const res = monthlyExtraForGoal(records, {
      date: '2025-01-01',
      goalMonth: '2025-10',
      oneTimeCents: 0,
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    })
    expect(res).toEqual({
      status: 'found',
      extraMonthlyCents: 0,
      payoffDate: '2025-09-01',
      requestedGoalMonth: '2025-10',
      isCurrentMonthPayoff: false,
    })
  })

  it('respects a pinned target loan and proves impossibility when L_min exceeds $10,000,000', () => {
    const huge: LoanRecord[] = [
      { ...loan, id: 'a', principalCents: 1_000_000_000, accruedInterestCents: 500_000_000, annualRatePercent: 0, monthlyPaymentCents: 0, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
    ]
    expect(monthlyExtraForGoal(huge, { date: '2025-01-01', goalMonth: '2025-02', oneTimeCents: 0 })).toEqual({ status: 'impossible' })

    const pair: LoanRecord[] = [
      { ...loan, id: 'high', name: 'High', principalCents: 200_000, accruedInterestCents: 0, annualRatePercent: 12, monthlyPaymentCents: 5_000 },
      { ...loan, id: 'low', name: 'Low', principalCents: 200_000, accruedInterestCents: 0, annualRatePercent: 2, monthlyPaymentCents: 5_000 },
    ]
    const pinnedRes = monthlyExtraForGoal(pair, {
      date: '2025-01-01',
      goalMonth: '2026-06',
      oneTimeCents: 0,
      preferences: { strategy: { kind: 'target-loan', loanId: 'low' }, rollFreedMinimums: true },
    })
    expect(pinnedRes.status).toBe('found')
    if (pinnedRes.status !== 'found') throw new Error('Expected found')
    const rec = recommendPayments(pair, {
      date: '2025-01-01',
      oneTimeCents: 0,
      extraMonthlyCents: pinnedRes.extraMonthlyCents,
      payoffBy: goalMonthEnd('2026-06'),
      preferences: { strategy: { kind: 'target-loan', loanId: 'low' }, rollFreedMinimums: true },
    }).plans.monthly!
    expect(rec.option.payoffDate! <= '2026-06-30').toBe(true)
    expect(rec.firstMonthlyPayments[0]?.loanId).toBe('low')
  })
})
