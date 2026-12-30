import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { computeDuplicateOrdinals } from './actionPlan'
import { buildPayoffMilestonesView } from './payoffMilestonesView'

const loanA: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Federal Loan',
  type: 'subsidized',
  principalCents: 120_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.5,
  monthlyPaymentCents: 30_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-02-05',
}

const loanB: LoanRecord = {
  id: 'loan-b',
  fromExample: false,
  name: 'Federal Loan',
  type: 'unsubsidized',
  principalCents: 400_000,
  accruedInterestCents: 0,
  annualRatePercent: 5.0,
  monthlyPaymentCents: 35_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-02-15',
}

describe('buildPayoffMilestonesView', () => {
  it('returns null for a single included loan', () => {
    const single = projectPortfolio([loanA])!
    expect(buildPayoffMilestonesView({
      effectivePortfolio: single,
      baselinePortfolio: single,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
    })).toBeNull()
  })

  it('uses truthful rollover OFF vs ON copy and disambiguates duplicate loan names', () => {
    const loans = [loanA, loanB]
    const ordinals = computeDuplicateOrdinals(loans)
    const baseline = projectPortfolio(loans)!

    const offRec = recommendPayments(loans, {
      oneTimeCents: 0,
      extraMonthlyCents: 20_000,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: false },
    }).plans.monthly!

    const offView = buildPayoffMilestonesView({
      effectivePortfolio: offRec.result.scenarios.find((s) => s.id === 'monthly')!.portfolio,
      baselinePortfolio: baseline,
      recurringExtraEvents: offRec.recurringExtraEvents,
      rollFreedMinimums: false,
      ordinals,
    })!

    expect(offView.items).toHaveLength(2)
    expect(offView.items[0]!.title).toBe('Federal Loan #1')
    expect(offView.items[0]!.summaryText).toBe('$300.00 monthly minimum ends')
    expect(offView.items[0]!.rolloverHighlight).toBeNull()
    expect(offView.items[1]!.isFinal).toBe(true)
    expect(offView.items[1]!.summaryText).toBe('All included loans paid off')

    const onRec = recommendPayments(loans, {
      oneTimeCents: 0,
      extraMonthlyCents: 20_000,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans.monthly!

    const onView = buildPayoffMilestonesView({
      effectivePortfolio: onRec.result.scenarios.find((s) => s.id === 'monthly')!.portfolio,
      baselinePortfolio: baseline,
      recurringExtraEvents: onRec.recurringExtraEvents,
      rollFreedMinimums: true,
      ordinals,
    })!

    expect(onView.hasActiveRollover).toBe(true)
    expect(onView.items[0]!.rolloverHighlight).toMatch(/redirected/)
    expect(onView.items[0]!.timingText).not.toBeNull()
    expect(onView.items[1]!.isFinal).toBe(true)
    expect(onView.items[1]!.timingText).toBeNull()
    expect(onView.items[1]!.summaryText).toBe('All included loans paid off')
    expect(onView.items[1]!.summaryText).not.toContain('freed')
  })

  it('computes collapsed hidden count correctly for 5+ milestone dates and marks out-of-window rows', () => {
    const fiveLoans: LoanRecord[] = Array.from({ length: 5 }, (_, i) => ({
      ...loanA,
      id: `l-${i}`,
      name: `Loan ${i + 1}`,
      principalCents: (i + 1) * 60_000,
      monthlyPaymentCents: 30_000,
      annualRatePercent: 0,
    }))
    const portfolio = projectPortfolio(fiveLoans)!
    const view = buildPayoffMilestonesView({
      effectivePortfolio: portfolio,
      baselinePortfolio: portfolio,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
      chartEndDate: '2026-05-01',
    })!

    expect(view.items).toHaveLength(5)
    expect(view.hiddenCountWhenCollapsed).toBe(1) // 5 - 4 = 1 ("Show 1 more milestone")
    expect(view.items[0]!.inWindow).toBe(true)
    expect(view.items.at(-1)!.inWindow).toBe(false)
  })

  it('surfaces unresolved loans without marking the last known payoff as debt-free', () => {
    const loans: LoanRecord[] = [
      loanA,
      { ...loanB, id: 'unpaid', name: 'Unpaid Loan', monthlyPaymentCents: 0, annualRatePercent: 8 },
    ]
    const portfolio = projectPortfolio(loans)!
    const view = buildPayoffMilestonesView({
      effectivePortfolio: portfolio,
      baselinePortfolio: portfolio,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
    })!

    expect(view.items).toHaveLength(1)
    expect(view.items[0]!.isFinal).toBe(false)
    expect(view.items[0]!.summaryText).not.toBe('All included loans paid off')
    expect(view.unresolvedNames).toEqual(['Unpaid Loan'])
  })

  it('explicitly labels pooled rollover amounts when another loan also supplies freed minimums on that date', () => {
    const loans: LoanRecord[] = [
      { ...loanA, id: 'l1', name: 'Loan 1', principalCents: 30_000, monthlyPaymentCents: 30_000, nextPaymentDate: '2026-02-05', annualRatePercent: 0 },
      { ...loanA, id: 'l2', name: 'Loan 2', principalCents: 60_000, monthlyPaymentCents: 30_000, nextPaymentDate: '2026-03-05', annualRatePercent: 0 },
      { ...loanB, id: 'l3', name: 'Loan 3', principalCents: 500_000, monthlyPaymentCents: 20_000, nextPaymentDate: '2026-02-05', annualRatePercent: 5 },
    ]
    const baseline = projectPortfolio(loans)!
    const view = buildPayoffMilestonesView({
      effectivePortfolio: baseline,
      baselinePortfolio: baseline,
      recurringExtraEvents: [
        {
          date: '2026-04-05',
          enteredMonthlyBudgetCents: 0,
          rolloverSources: [
            { loanId: 'l1', loanName: 'Loan 1', freedCents: 30_000, fullMinimumCents: 30_000, scheduledPaidCents: 0, isPartialFinalMonth: false },
            { loanId: 'l2', loanName: 'Loan 2', freedCents: 30_000, fullMinimumCents: 30_000, scheduledPaidCents: 0, isPartialFinalMonth: false },
          ],
          rolloverBudgetCents: 60_000,
          totalAvailableCents: 60_000,
          appliedCents: 60_000,
          appliedRolloverCents: 60_000,
          appliedMonthlyExtraCents: 0,
          unusedRolloverCents: 0,
          unusedMonthlyExtraCents: 0,
          allocations: [{ loanId: 'l3', loanName: 'Loan 3', amountCents: 60_000, paidOff: false }],
        },
      ],
      rollFreedMinimums: true,
      ordinals: {},
    })!

    expect(view.items[0]!.rolloverHighlight).toContain('pooled freed minimums')
  })
})
