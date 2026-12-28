import { describe, expect, it } from 'vitest'
import { projectPortfolio, type LoanRecord } from './portfolio'
import { projectLoan } from './loan'
import { comparePaymentScenarios } from './paymentScenarios'
import {
  createPreparedCalendar,
  createRecurringPaymentCalendar,
  createRecurringPaymentProjector,
  materializeRecurringProjection,
  projectRecurringPayments,
  projectRecurringSummary,
  recurringStartDate,
} from './recurringPayments'

const loan: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Loan A',
  type: 'unsubsidized',
  principalCents: 100_000,
  accruedInterestCents: 0,
  annualRatePercent: 0,
  monthlyPaymentCents: 10_000,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-02-01',
}
const other: LoanRecord = {
  ...loan,
  id: 'loan-b',
  name: 'Loan B',
  principalCents: 50_000,
  nextPaymentDate: '2025-02-15',
}

describe('extra monthly budget', () => {
  it('keeps balances and event maps isolated when goal candidates share one calendar', () => {
    const records = [{ ...loan, annualRatePercent: 6 }, { ...other, annualRatePercent: 9 }]
    const saved = structuredClone(records)
    const calendar = createRecurringPaymentCalendar(records)
    const payment = { loanId: other.id, amountCents: 5000, date: '2025-01-15' }
    for (const extra of [1000, 10000, 1000]) {
      for (const strategy of ['highest-rate', 'smallest-balance'] as const) {
        const shared = createRecurringPaymentProjector(records, extra, false, calendar)(payment, strategy)
        expect(shared).toEqual(projectRecurringPayments(records, extra, payment, strategy, false))
      }
    }
    expect(records).toEqual(saved)
  })

  it('pays off a zero-minimum loan using monthly extras and still accounts for daily interest', () => {
    const input = { ...loan, monthlyPaymentCents: 0, annualRatePercent: 12 }
    const result = projectRecurringPayments([input], 10_000)?.projection
    const fixed = projectLoan({ ...input, monthlyPaymentCents: 10_000 })
    expect(result?.status).toBe('paid-off')
    if (!result || result.status !== 'paid-off' || fixed.status !== 'paid-off') throw new Error('Expected payoff')
    expect(result.payoffDate).toBe(fixed.payoffDate)
    expect(result.totalPaymentsCents).toBe(fixed.totalPaymentsCents)
    expect(result.schedule.every(({ kind }) => kind === 'monthly-extra')).toBe(true)
    expect(input.monthlyPaymentCents).toBe(0)
  })

  it('rolls freed minimums toward a zero-minimum loan without adding phantom required payments', () => {
    const result = projectRecurringPayments([
      { ...loan, principalCents: 10_000 },
      { ...other, monthlyPaymentCents: 0 },
    ], 1_000)
    expect(result?.projection).toMatchObject({ status: 'paid-off', totalPaymentsCents: 60_000 })
    expect(result?.monthlyPaymentCents).toBe(10_000)
    expect(result?.loans[1]?.projection.schedule[0]).toMatchObject({ date: '2025-02-01', kind: 'monthly-extra', paymentCents: 1_000 })
    expect(result?.loans[1]?.projection.schedule[1]).toMatchObject({ date: '2025-03-01', kind: 'monthly-extra', paymentCents: 11_000 })
  })

  it('starts at the earliest next due date, not the snapshot or today', () => {
    expect(recurringStartDate([other, loan])).toBe('2025-02-01')
    const result = projectRecurringPayments([loan], 10_000)
    expect(result?.loans[0]?.projection.schedule.slice(0, 2)).toMatchObject([
      { date: '2025-02-01', kind: 'scheduled', paymentCents: 10_000 },
      { date: '2025-02-01', kind: 'monthly-extra', paymentCents: 10_000 },
    ])
    expect(result?.projection).toMatchObject({ payoffDate: '2025-06-01', totalPaymentsCents: 100_000 })
  })

  it('applies one extra budget per month across the plan, not per loan', () => {
    const result = projectRecurringPayments([loan, other], 10_000)
    expect(result?.projection).toMatchObject({ payoffDate: '2025-06-15', totalPaymentsCents: 150_000 })
    const firstMonth = result?.projection.schedule.filter(({ date }) => date.startsWith('2025-02')) ?? []
    expect(firstMonth.reduce((sum, payment) => sum + payment.paymentCents, 0)).toBe(30_000)
    expect(result?.loans[0]?.projection.schedule.some(({ kind, date }) => kind === 'monthly-extra' && date === '2025-02-15')).toBe(false)
  })

  it('pays every minimum on its own due date and targets the highest rate for the extra', () => {
    const result = projectRecurringPayments([loan, { ...other, annualRatePercent: 12 }], 10_000)
    expect(result?.loans[0]?.projection.schedule[0]).toMatchObject({ kind: 'scheduled', date: '2025-02-01', paymentCents: 10_000 })
    expect(result?.loans[1]?.projection.schedule.slice(0, 2)).toMatchObject([
      { kind: 'monthly-extra', date: '2025-02-01', paymentCents: 10_000, newInterestCents: 510 },
      { kind: 'scheduled', date: '2025-02-15', paymentCents: 10_000, newInterestCents: 186 },
    ])
  })

  it('matches a single loan’s larger fixed payment without changing its entered minimum', () => {
    const input = { ...loan, annualRatePercent: 5.5, accruedInterestCents: 750 }
    const recurring = projectRecurringPayments([input], 5_000)?.projection
    const largerFixed = projectLoan({ ...input, monthlyPaymentCents: 15_000 })
    if (!recurring || recurring.status !== 'paid-off' || largerFixed.status !== 'paid-off') throw new Error('Expected payoff')
    expect(recurring.payoffDate).toBe(largerFixed.payoffDate)
    expect(recurring.futureInterestCents).toBe(largerFixed.futureInterestCents)
    expect(recurring.totalPaymentsCents).toBe(largerFixed.totalPaymentsCents)
    expect(input.monthlyPaymentCents).toBe(10_000)
  })

  it('rolls the unused part of a final minimum into the next active loan on the same day', () => {
    const result = projectRecurringPayments([{ ...loan, principalCents: 5_000, annualRatePercent: 12 }, { ...other, principalCents: 100_000 }], 1_000)
    expect(result?.loans[0]?.projection.schedule[0]?.paymentCents).toBe(5_051)
    expect(result?.loans[1]?.projection.schedule[0]).toMatchObject({ kind: 'monthly-extra', date: '2025-02-01', paymentCents: 5_949 })
    expect(result?.loans[1]?.projection.schedule.find(({ date }) => date === '2025-03-01')?.paymentCents).toBe(11_000)
  })

  it('does not spill unused one-time money, but rolls the paid-off loan’s minimum on its due date', () => {
    const result = projectRecurringPayments([{ ...loan, principalCents: 5_000 }, { ...other, principalCents: 100_000 }], 1_000, {
      loanId: loan.id, date: loan.balanceDate, amountCents: 100_000,
    })
    expect(result?.loans[0]?.projection.schedule).toHaveLength(1)
    expect(result?.loans[0]?.projection.schedule[0]).toMatchObject({ kind: 'extra', paymentCents: 5_000 })
    expect(result?.loans[1]?.projection.schedule[0]).toMatchObject({ date: '2025-02-01', kind: 'monthly-extra', paymentCents: 11_000 })
    expect(result?.projection).toMatchObject({ totalPaymentsCents: 105_000 })
  })

  it('preserves strict baseline at $0 extra when rollover is off, and cascades freed minimums when rollover is on', () => {
    expect(projectRecurringPayments([loan, other], 0, undefined, 'highest-rate', false)).toEqual(projectPortfolio([loan, other]))
    const extra = { loanId: loan.id, date: loan.balanceDate, amountCents: 100_000 }
    expect(projectRecurringPayments([loan, other], 0, extra, 'highest-rate', false)).toEqual(projectPortfolio([loan, other], extra))

    // With rollover ON and $0 extra monthly, Loan B's freed minimum rolls into Loan A.
    const pureRollover = projectRecurringPayments([loan, other], 0, undefined, 'highest-rate', true)
    expect(pureRollover?.projection).toMatchObject({ status: 'paid-off', payoffDate: '2025-09-01', totalPaymentsCents: 150_000 })
  })

  it('keeps the original monthly day through short months', () => {
    const result = projectRecurringPayments([{ ...loan, principalCents: 1_000_000, nextPaymentDate: '2025-01-31' }], 1_000)
    expect(result?.loans[0]?.projection.schedule.filter(({ kind }) => kind === 'monthly-extra').slice(0, 3).map(({ date }) => date)).toEqual([
      '2025-01-31', '2025-02-28', '2025-03-31',
    ])
  })

  it('caps the last payment at the amount owed and spends no unused final budget', () => {
    const result = projectRecurringPayments([{ ...loan, principalCents: 12_345 }], 100_000)
    expect(result?.projection).toMatchObject({ status: 'paid-off', totalPaymentsCents: 12_345 })
    expect(result?.loans[0]?.projection.schedule.map(({ paymentCents }) => paymentCents)).toEqual([10_000, 2_345])
    expect(result?.projection.schedule.at(-1)?.balanceCents).toBe(0)
  })

  it('applies a same-day lump sum first, then minimums, then monthly extra', () => {
    const result = projectRecurringPayments([loan], 1_000, { loanId: loan.id, date: loan.nextPaymentDate, amountCents: 20_000 })
    expect(result?.loans[0]?.projection.schedule.slice(0, 3).map(({ kind, paymentCents }) => [kind, paymentCents])).toEqual([
      ['extra', 20_000], ['scheduled', 10_000], ['monthly-extra', 1_000],
    ])
  })

  it('supports full payoff today and only-interest balances without phantom future payments', () => {
    const result = projectRecurringPayments([{ ...loan, principalCents: 0, accruedInterestCents: 25_000 }], 1_000, {
      loanId: loan.id, date: loan.balanceDate, amountCents: 25_000,
    })
    expect(result?.projection).toMatchObject({ payoffDate: loan.balanceDate, totalPaymentsCents: 25_000, remainingInterestCents: 25_000 })
    expect(result?.projection.schedule).toHaveLength(1)
  })

  it('reconciles every cent across different due dates, interest, rollover and a lump sum', () => {
    const records = [
      { ...loan, principalCents: 1_800_000, accruedInterestCents: 7_500, annualRatePercent: 5.5, monthlyPaymentCents: 20_000, nextPaymentDate: '2025-01-31' },
      { ...other, annualRatePercent: 6.75 },
      { ...other, id: 'loan-c', principalCents: 250_000, annualRatePercent: 3.25, nextPaymentDate: '2025-02-10' },
    ]
    const result = projectRecurringPayments(records, 15_000, { loanId: other.id, date: '2025-01-16', amountCents: 20_000 })
    if (!result || result.projection.status !== 'paid-off') throw new Error('Expected payoff')
    const { projection } = result
    expect(projection.totalPaymentsCents).toBe(result.principalCents + projection.remainingInterestCents)
    expect(projection.schedule.reduce((sum, payment) => sum + payment.paymentCents, 0)).toBe(projection.totalPaymentsCents)
    expect(projection.schedule.reduce((sum, payment) => sum + payment.principalPaidCents, 0)).toBe(result.principalCents)
    expect(projection.schedule.reduce((sum, payment) => sum + payment.interestPaidCents, 0)).toBe(projection.remainingInterestCents)
    expect(projection.schedule.reduce((sum, payment) => sum + payment.newInterestCents, 0)).toBe(projection.futureInterestCents)
    expect(projection.schedule.every(({ balanceCents }) => balanceCents >= 0)).toBe(true)
  })

  it('does not claim a lifetime total when even the increased budget cannot pay off', () => {
    const result = projectRecurringPayments([{ ...loan, annualRatePercent: 100, monthlyPaymentCents: 1 }], 1)
    expect(result?.projection.status).toBe('projection-limit')
    expect(result?.projection).not.toHaveProperty('payoffDate')
    expect(result?.projection).not.toHaveProperty('remainingInterestCents')
  })

  it('uses stable loan IDs to break equal-rate ties without mutating or depending on array order', () => {
    const inputs = [Object.freeze({ ...loan }), Object.freeze({ ...other })]
    const before = structuredClone(inputs)
    expect(projectRecurringPayments(inputs, 1_000)?.projection).toEqual(projectRecurringPayments([...inputs].reverse(), 1_000)?.projection)
    expect(inputs).toEqual(before)
  })

  it.each([-1, 0.1, Number.NaN, Number.POSITIVE_INFINITY, 1_000_000_001])('rejects invalid extra monthly cents: %s', (amount) => {
    expect(() => projectRecurringPayments([loan], amount)).toThrow()
  })

  it('validates record identity, loan values and one-time targets', () => {
    expect(projectRecurringPayments([], 100)).toBeNull()
    expect(() => projectRecurringPayments([loan, { ...other, id: loan.id }], 100)).toThrow('unique ID')
    expect(projectRecurringPayments([loan, { ...other, balanceDate: '2025-01-02' }], 100)?.loans).toHaveLength(2)
    expect(() => projectRecurringPayments([{ ...loan, annualRatePercent: -1 }], 100)).toThrow()
    expect(() => projectRecurringPayments([loan], 100, { loanId: 'missing', date: loan.balanceDate, amountCents: 100 })).toThrow('existing loan')
    expect(() => projectRecurringPayments([loan], 100, { loanId: loan.id, date: loan.balanceDate, amountCents: -1 })).toThrow()
  })
})

describe('four-scenario comparison', () => {
  const request = { loanId: loan.id, oneTimeCents: 20_000, extraMonthlyCents: 10_000, date: loan.balanceDate }

  it('compares baseline, one-time only, monthly only, and both using a common starting point', () => {
    const result = comparePaymentScenarios([loan], request)
    expect(result.scenarios.map(({ id }) => id)).toEqual(['minimum', 'one-time', 'monthly', 'combined'])
    expect(result.scenarios.map(({ portfolio }) => portfolio.projection.status === 'paid-off' ? portfolio.projection.payoffDate : null)).toEqual([
      '2025-11-01', '2025-09-01', '2025-06-01', '2025-05-01',
    ])
    expect(result.scenarios.every(({ portfolio }) => portfolio.projection.status === 'paid-off' && portfolio.projection.totalPaymentsCents === 100_000)).toBe(true)
    expect(result.monthlyBudgetCents).toBe(20_000)
    expect(result.recurringStartDate).toBe('2025-02-01')
    expect(result.scenarios[3]?.savings?.interestCents).toBe(0)
    expect(result.scenarios[3]?.savings?.days).toBeGreaterThan(0)
  })

  it('treats all-zero inputs as the unchanged minimum baseline when rollover is off, and cascades when rollover is on', () => {
    const offResult = comparePaymentScenarios([loan, other], { ...request, oneTimeCents: 0, extraMonthlyCents: 0, rollFreedMinimums: false })
    for (const scenario of offResult.scenarios) {
      expect(scenario.portfolio).toEqual(offResult.oneTime.baseline)
      expect(scenario.savings).toEqual({ interestCents: 0, days: 0 })
    }
    const onResult = comparePaymentScenarios([loan, other], { ...request, oneTimeCents: 0, extraMonthlyCents: 0, rollFreedMinimums: true })
    expect(onResult.scenarios.find((s) => s.id === 'monthly')?.portfolio.projection).toMatchObject({ status: 'paid-off', payoffDate: '2025-09-01' })
  })

  it('does not use the one-time target to choose where the monthly budget goes', () => {
    const records = [loan, { ...other, annualRatePercent: 12 }]
    const first = comparePaymentScenarios(records, { ...request, oneTimeCents: 0 })
    const second = comparePaymentScenarios(records, { ...request, oneTimeCents: 0, loanId: other.id })
    expect(first.scenarios[2]?.portfolio.projection).toEqual(second.scenarios[2]?.portfolio.projection)
    expect(first.scenarios[3]?.portfolio.projection).toEqual(first.scenarios[2]?.portfolio.projection)
  })

  it('withholds savings against an unpaid baseline even if recurring extra enables payoff', () => {
    const result = comparePaymentScenarios([{ ...loan, annualRatePercent: 12, monthlyPaymentCents: 100 }], {
      ...request, oneTimeCents: 0, extraMonthlyCents: 10_000,
    })
    expect(result.scenarios[0]?.portfolio.projection.status).toBe('insufficient-payment')
    expect(result.scenarios[2]?.portfolio.projection.status).toBe('paid-off')
    expect(result.scenarios.every(({ savings }) => savings === null)).toBe(true)
  })

  it('never assumes historical payments or applies today’s payment to future snapshots', () => {
    expect(() => comparePaymentScenarios([loan], { ...request, date: '2025-02-02' })).toThrow('in the past')
    expect(() => comparePaymentScenarios([loan], { ...request, date: '2024-12-31' })).toThrow('in the future')
  })
})


describe('explicit no-rollover payment plans', () => {
  it('adds only the entered extra after a loan finishes, without silently reusing its minimum', () => {
    const records = [{ ...loan, principalCents: 10000, monthlyPaymentCents: 1000 }, { ...loan, id: 'paid-first', principalCents: 1000, monthlyPaymentCents: 1000 }]
    const fixed = projectRecurringPayments(records, 100, undefined, 'highest-rate', false)!
    const rolling = projectRecurringPayments(records, 100)!
    const extraOn = (portfolio: typeof fixed) => portfolio.loans.flatMap(item => item.projection.schedule).filter(payment => payment.date === '2025-03-01' && payment.kind === 'monthly-extra').reduce((sum, payment) => sum + payment.paymentCents, 0)
    expect(extraOn(fixed)).toBe(100)
    expect(extraOn(rolling)).toBe(1100)
    expect(records.map(record => record.monthlyPaymentCents)).toEqual([1000, 1000])
  })

  it('keeps monthly extra and scheduled payments aligned on a clamped month-end dueDay', () => {
    const clamped = {
      ...loan,
      balanceDate: '2025-02-15',
      nextPaymentDate: '2025-02-28',
      dueDay: 31,
      monthlyPaymentCents: 20_000,
    }
    const recurring = projectRecurringPayments([clamped], 5_000, undefined, 'highest-rate', false)!
    const schedule = recurring.loans[0]!.projection.schedule
    expect(schedule.filter((p) => p.kind === 'scheduled').slice(0, 3).map((p) => p.date)).toEqual([
      '2025-02-28',
      '2025-03-31',
      '2025-04-30',
    ])
    expect(schedule.filter((p) => p.kind === 'monthly-extra').slice(0, 3).map((p) => p.date)).toEqual([
      '2025-02-28',
      '2025-03-31',
      '2025-04-30',
    ])
    // Matches a single loan paying $250/mo fixed with the same anchor.
    const singleFixed = projectRecurringPayments([{ ...clamped, monthlyPaymentCents: 25_000 }], 0)!
    expect(recurring.projection.status === 'paid-off' && singleFixed.projection.status === 'paid-off').toBe(true)
    if (recurring.projection.status === 'paid-off' && singleFixed.projection.status === 'paid-off') {
      expect(recurring.projection.remainingInterestCents).toBe(singleFixed.projection.remainingInterestCents)
      expect(recurring.projection.payoffDate).toBe(singleFixed.projection.payoffDate)
    }
  })

  it('breaks equal earliest effective dates deterministically by smallest dueDay regardless of loan order', () => {
    const a = { ...loan, id: 'a', balanceDate: '2025-02-15', nextPaymentDate: '2025-02-28', dueDay: 31, monthlyPaymentCents: 20_000 }
    const b = { ...loan, id: 'b', balanceDate: '2025-02-15', nextPaymentDate: '2025-02-28', dueDay: 28, monthlyPaymentCents: 20_000 }
    const forward = projectRecurringPayments([a, b], 5_000, undefined, 'highest-rate', false)!
    const reversed = projectRecurringPayments([b, a], 5_000, undefined, 'highest-rate', false)!
    const extraDates = (p: typeof forward) => [...new Set(p.loans.flatMap((l) => l.projection.schedule).filter((e) => e.kind === 'monthly-extra').map((e) => e.date))].slice(0, 3)
    expect(extraDates(forward)).toEqual(['2025-02-28', '2025-03-28', '2025-04-28'])
    expect(extraDates(reversed)).toEqual(extraDates(forward))
  })
})

describe('rollover provenance, target-loan policy, and single-kernel parity', () => {
  it('records partial final-month rollover provenance and rollover-first attribution without negative unused amounts', () => {
    const finishing: LoanRecord = {
      ...loan,
      id: 'finishing',
      name: 'Loan A',
      principalCents: 3_500,
      monthlyPaymentCents: 12_000,
      annualRatePercent: 0,
      nextPaymentDate: '2025-02-01',
    }
    const remaining: LoanRecord = {
      ...loan,
      id: 'remaining',
      name: 'Loan B',
      principalCents: 30_000,
      monthlyPaymentCents: 10_000,
      annualRatePercent: 0,
      nextPaymentDate: '2025-02-01',
    }

    const materialized = materializeRecurringProjection([finishing, remaining], {
      extraMonthlyCents: 0,
      policy: { kind: 'highest-rate' },
      rollFreedMinimums: true,
    })!
    expect(materialized.recurringExtraEvents[0]).toMatchObject({
      date: '2025-02-01',
      enteredMonthlyBudgetCents: 0,
      rolloverBudgetCents: 8_500,
      appliedRolloverCents: 8_500,
      appliedMonthlyExtraCents: 0,
      unusedRolloverCents: 0,
      unusedMonthlyExtraCents: 0,
    })
    expect(materialized.recurringExtraEvents[0]?.rolloverSources).toEqual([
      {
        loanId: 'finishing',
        loanName: 'Loan A',
        freedCents: 8_500,
        fullMinimumCents: 12_000,
        scheduledPaidCents: 3_500,
        isPartialFinalMonth: true,
      },
    ])
    expect(materialized.recurringExtraEvents[1]).toMatchObject({
      date: '2025-03-01',
      rolloverBudgetCents: 12_000,
      appliedRolloverCents: 1_500,
      unusedRolloverCents: 10_500,
    })
  })

  it('attributes rollover first when $50 entered extra + $120 redirected minimum only needs $30', () => {
    const paidToday: LoanRecord = {
      ...loan,
      id: 'paid-today',
      name: 'Loan A',
      principalCents: 1_000,
      monthlyPaymentCents: 12_000,
      annualRatePercent: 0,
      nextPaymentDate: '2025-02-01',
    }
    const tinyRemaining: LoanRecord = {
      ...loan,
      id: 'tiny',
      name: 'Loan B',
      principalCents: 13_000,
      monthlyPaymentCents: 10_000,
      annualRatePercent: 0,
      nextPaymentDate: '2025-02-01',
    }
    const materialized = materializeRecurringProjection([paidToday, tinyRemaining], {
      extraMonthlyCents: 5_000,
      extraPayments: [{ loanId: 'paid-today', date: '2025-01-01', amountCents: 1_000 }],
      policy: { kind: 'highest-rate' },
      rollFreedMinimums: true,
    })!
    // On 2025-02-01: Loan A frees $120, Loan B pays $100 scheduled leaving $30.
    // Total available = $170 ($120 rollover + $50 entered); applied = $30 -> $30 from rollover, $0 from entered!
    expect(materialized.recurringExtraEvents[0]).toMatchObject({
      date: '2025-02-01',
      enteredMonthlyBudgetCents: 5_000,
      rolloverBudgetCents: 12_000,
      totalAvailableCents: 17_000,
      appliedCents: 3_000,
      appliedRolloverCents: 3_000,
      appliedMonthlyExtraCents: 0,
      unusedRolloverCents: 9_000,
      unusedMonthlyExtraCents: 5_000,
    })
  })

  it('tracks same-day scheduled payments accurately when lump sum clears vs partially reduces balance', () => {
    const a: LoanRecord = { ...loan, id: 'a', principalCents: 20_000, monthlyPaymentCents: 10_000, nextPaymentDate: '2025-02-01' }
    const b: LoanRecord = { ...loan, id: 'b', principalCents: 100_000, monthlyPaymentCents: 10_000, nextPaymentDate: '2025-02-01' }
    const res = materializeRecurringProjection([a, b], {
      extraMonthlyCents: 0,
      extraPayments: [
        { loanId: 'a', date: '2025-02-01', amountCents: 20_000 },
        { loanId: 'b', date: '2025-02-01', amountCents: 20_000 },
      ],
      policy: { kind: 'highest-rate' },
      rollFreedMinimums: false,
    })!
    expect(res.sameDayScheduledPayments).toEqual([
      {
        loanId: 'a',
        loanName: 'Loan A',
        monthlyPaymentCents: 10_000,
        scheduledPaidCents: 0,
        balanceAfterScheduledCents: 0,
        clearedByOneTime: true,
      },
      {
        loanId: 'b',
        loanName: 'Loan A',
        monthlyPaymentCents: 10_000,
        scheduledPaidCents: 10_000,
        balanceAfterScheduledCents: 70_000,
        clearedByOneTime: false,
      },
    ])
  })

  it('pins target-loan first for recurring extras and falls back to highest rate after target pays off', () => {
    const lowPin: LoanRecord = { ...loan, id: 'low-pin', name: 'Pinned Low', principalCents: 15_000, annualRatePercent: 3, monthlyPaymentCents: 5_000 }
    const high: LoanRecord = { ...loan, id: 'high', name: 'High APR', principalCents: 100_000, annualRatePercent: 8, monthlyPaymentDate: undefined, monthlyPaymentCents: 10_000 } as LoanRecord
    const mid: LoanRecord = { ...loan, id: 'mid', name: 'Mid APR', principalCents: 100_000, annualRatePercent: 5, monthlyPaymentCents: 10_000 }

    const res = materializeRecurringProjection([lowPin, high, mid], {
      extraMonthlyCents: 10_000,
      policy: { kind: 'target-loan', loanId: 'low-pin' },
      rollFreedMinimums: true,
    })!
    // Month 1 (2025-02-01): low-pin owes ~$150.38, pays $50 min -> $100.38 left -> receives $100 extra.
    expect(res.recurringExtraEvents[0]?.allocations[0]?.loanId).toBe('low-pin')
    // Month 2 (2025-03-01): low-pin clears with its $50 min -> freed minimum + $100 extra goes to 'high' (8% > 5%)!
    expect(res.recurringExtraEvents[1]?.allocations[0]?.loanId).toBe('high')
  })

  it('maintains bit-for-bit parity between fast summary kernel and materialized schedules', () => {
    const records: LoanRecord[] = [
      { ...loan, id: 'l1', principalCents: 600_000, accruedInterestCents: 4_500, annualRatePercent: 6.8, monthlyPaymentCents: 13_000, nextPaymentDate: '2025-02-03' },
      { ...loan, id: 'l2', principalCents: 600_000, accruedInterestCents: 1_200, annualRatePercent: 5.5, monthlyPaymentCents: 12_000, nextPaymentDate: '2025-02-14' },
      { ...loan, id: 'l3', principalCents: 420_000, accruedInterestCents: 0, annualRatePercent: 4.2, monthlyPaymentCents: 15_500, nextPaymentDate: '2025-02-28' },
    ]
    const cal = createPreparedCalendar(records)
    const policies = [
      { kind: 'highest-rate' as const },
      { kind: 'smallest-balance' as const },
      { kind: 'target-loan' as const, loanId: 'l3' },
    ]
    for (const rollFreedMinimums of [false, true]) {
      for (const extraMonthlyCents of [0, 1, 15_000]) {
        for (const policy of policies) {
          const opts = {
            extraMonthlyCents,
            extraPayments: [{ loanId: 'l1', date: '2025-01-15', amountCents: 250_000 }],
            policy,
            rollFreedMinimums,
            calendar: cal,
          }
          const summary = projectRecurringSummary(records, opts)!
          const materialized = materializeRecurringProjection(records, opts)!
          expect(summary.status).toBe(materialized.portfolio.projection.status)
          expect(summary.allocationHash).toBe(materialized.allocationHash)
          if (materialized.portfolio.projection.status === 'paid-off') {
            expect(summary.payoffDate).toBe(materialized.portfolio.projection.payoffDate)
            expect(summary.remainingInterestCents).toBe(materialized.portfolio.projection.remainingInterestCents)
            expect(summary.totalPaymentsCents).toBe(materialized.portfolio.projection.totalPaymentsCents)
          }
        }
      }
    }
  })

  it('evaluates 20 staggered-date loans rapidly via PreparedCalendar summary kernel', () => {
    const loans20: LoanRecord[] = Array.from({ length: 20 }, (_, i) => ({
      id: `loan-${String(i + 1).padStart(2, '0')}`,
      fromExample: false,
      name: `Loan ${i + 1}`,
      type: 'unsubsidized',
      principalCents: 250_000 + i * 35_000,
      accruedInterestCents: i * 500,
      annualRatePercent: 3.5 + (i % 7) * 0.65,
      monthlyPaymentCents: 6_500 + (i % 5) * 1_200,
      balanceDate: '2025-01-01',
      nextPaymentDate: `2025-02-${String((i % 28) + 1).padStart(2, '0')}`,
    }))
    const start = performance.now()
    const cal = createPreparedCalendar(loans20)
    for (const target of loans20) {
      const summary = projectRecurringSummary(loans20, {
        extraMonthlyCents: 25_000,
        extraPayments: [{ loanId: target.id, date: '2025-01-01', amountCents: 100_000 }],
        policy: { kind: 'highest-rate' },
        rollFreedMinimums: true,
        calendar: cal,
      })
      expect(summary?.status).toBe('paid-off')
    }
    const elapsedMs = performance.now() - start
    // Pre-sorted summary kernel should evaluate 20 candidates in well under 1 second.
    expect(elapsedMs).toBeLessThan(1500)

    // S7: One-time-only with rollover OFF must ALSO use the fast summary kernel (not full schedules!)
    const oneTimeStart = performance.now()
    for (const target of loans20) {
      const summary = projectRecurringSummary(loans20, {
        extraMonthlyCents: 0,
        extraPayments: [{ loanId: target.id, date: '2025-01-01', amountCents: 100_000 }],
        policy: { kind: 'highest-rate' },
        rollFreedMinimums: false,
        calendar: cal,
      })
      expect(summary?.status).toBe('paid-off')
    }
    expect(performance.now() - oneTimeStart).toBeLessThan(1500)
  })

  it('matches independent projection insufficient-payment status for zero-minimum loans in summary mode', () => {
    const zeroMinLoan: LoanRecord = { ...loan, id: 'z1', monthlyPaymentCents: 0, annualRatePercent: 6 }
    const otherLoan: LoanRecord = { ...other, id: 'z2', monthlyPaymentCents: 10_000, annualRatePercent: 4 }
    const opts = {
      extraMonthlyCents: 0,
      extraPayments: [{ loanId: 'z2', date: '2025-01-15', amountCents: 5_000 }],
      policy: { kind: 'highest-rate' as const },
      rollFreedMinimums: false,
    }
    const summary = projectRecurringSummary([zeroMinLoan, otherLoan], opts)
    const materialized = materializeRecurringProjection([zeroMinLoan, otherLoan], opts)
    expect(summary?.status).toBe('insufficient-payment')
    expect(materialized?.portfolio.projection.status).toBe('insufficient-payment')
  })
})
