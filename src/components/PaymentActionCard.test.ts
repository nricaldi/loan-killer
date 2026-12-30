import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { money } from '../format'
import { buildActionPlan, type ActionPlanInput } from '../presenters/actionPlan'
import PaymentActionCard from './PaymentActionCard.vue'
import PaymentInstructionsCard from './PaymentInstructionsCard.vue'
import PaymentRecommendationDetails from './PaymentRecommendationDetails.vue'

const loan: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Loan A', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 5.5,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}

function mountActionSurface(
  loans = [loan],
  request: { oneTimeCents?: number; extraMonthlyCents?: number; date?: string } = {},
  selected: ExtraScenarioId = 'one-time',
  overrides: Partial<ActionPlanInput> = {},
) {
  const oneTimeCents = request.oneTimeCents ?? 30000
  const extraMonthlyCents = request.extraMonthlyCents ?? 0
  const date = request.date ?? loan.balanceDate
  const recs = (oneTimeCents > 0 || extraMonthlyCents > 0)
    ? recommendPayments(loans, { oneTimeCents, extraMonthlyCents, date, rollFreedMinimums: false })
    : null
  const activeRecommendation = recs?.plans[selected] ?? null
  const plan = buildActionPlan({
    allSortedLoans: loans,
    includedLoans: loans,
    baselinePortfolio: projectPortfolio(loans),
    warningLoanCount: 0,
    activeRecommendation,
    selected,
    fullPayoff: null,
    fullPayoffSource: null,
    payoffTodayTotalCents: null,
    hasInvalidDraft: false,
    goalBusy: false,
    isUpdating: false,
    disabledOneTimeCents: 0,
    disabledMonthlyCents: 0,
    ...overrides,
  })
  const Harness = defineComponent({
    emits: ['inspectLoan', 'reviewMinimums', 'includeAll', 'viewPlan', 'backToCombined'],
    setup(_, { emit }) {
      return () => h('div', [
        h(PaymentActionCard, {
          model: plan.hero,
          onInspectLoan: (id: string) => emit('inspectLoan', id),
          onReviewMinimums: () => emit('reviewMinimums'),
          onIncludeAll: () => emit('includeAll'),
          onViewPlan: (openWhy: boolean) => emit('viewPlan', openWhy),
        }),
        plan.instructions
          ? h(PaymentInstructionsCard, {
              model: plan.instructions,
              onInspectLoan: (id: string) => emit('inspectLoan', id),
              onBackToCombined: () => emit('backToCombined'),
            }, activeRecommendation
              ? {
                  why: () => h(PaymentRecommendationDetails, {
                    recommendation: activeRecommendation,
                    selected,
                    ordinals: plan.ordinals,
                    explanation: plan.explanation,
                    embedded: true,
                    onInspectLoan: (id: string) => emit('inspectLoan', id),
                  }),
                }
              : {})
          : null,
      ])
    },
  })
  const wrapper = mount(Harness, { attachTo: document.body })
  return { wrapper, activeRecommendation, plan }
}

describe('PaymentActionCard & PaymentInstructionsCard', () => {
  it('shows compact outcome summary + 1-line recipient footer on top and full send directive below without an internal live region', async () => {
    const { wrapper, activeRecommendation } = mountActionSurface()
    const result = activeRecommendation!.result
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free Apr 1, 2025')
    expect(wrapper.get('[data-testid="action-time-saved"]').text()).toBe('1 month sooner')
    expect(wrapper.get('[data-testid="action-interest-saved"]').text()).toBe(money(result.oneTime.savings!.interestCents))
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Send $300.00 to Loan A')
    expect(wrapper.get('[data-testid="action-card"]').attributes('aria-live')).toBeUndefined()

    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $300.00 to Loan A today')
    expect(wrapper.get('.footer-summary').text()).toBe('Why this plan?')

    await wrapper.get('[data-testid="action-plan-footer"]').trigger('click')
    expect(wrapper.emitted('viewPlan')).toEqual([[false]])
    wrapper.unmount()
  })

  it('distinguishes an earlier target-loan payoff from an unchanged whole-plan date', () => {
    const longZero: LoanRecord = { ...loan, id: 'loan-a', name: 'Loan A', principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 10000 }
    const highShort: LoanRecord = { ...loan, id: 'loan-b', name: 'Loan B', principalCents: 50000, accruedInterestCents: 0, annualRatePercent: 10, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-15' }
    const { wrapper } = mountActionSurface([longZero, highShort], { oneTimeCents: 50000 })
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Loan B')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Loan B')
    expect(wrapper.get('[data-testid="action-time-saved"]').text()).toBe('Same payoff date')
    expect(wrapper.text()).toContain('This loan’s payoff: 3 months, 14 days sooner')
    wrapper.unmount()
  })

  it('explains an incomplete plan instead of filling the card with unavailable metrics', () => {
    const { wrapper } = mountActionSurface([{ ...loan, annualRatePercent: 12, monthlyPaymentCents: 100 }], { oneTimeCents: 90000 })
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="action-time-saved"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Payments won’t pay down every loan')
    expect(wrapper.text()).not.toContain('Not available')
    expect(wrapper.get('.footer-action-button').text()).toContain('Review minimums')
    wrapper.unmount()
  })

  it('shows real plan totals when zero minimums prevent a savings comparison', () => {
    const { wrapper, activeRecommendation } = mountActionSurface([{ ...loan, monthlyPaymentCents: 0 }], { oneTimeCents: 0, extraMonthlyCents: 20000 }, 'monthly')
    const projection = activeRecommendation!.result.scenarios.find(({ id }) => id === 'monthly')!.portfolio.projection
    if (projection.status !== 'paid-off') throw new Error('Expected payoff')
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="action-interest-total"]').text()).toContain(money(projection.futureInterestCents))
    expect(wrapper.get('[data-testid="action-total-payments"]').text()).toContain(money(projection.totalPaymentsCents))
    expect(wrapper.get('#action-heading').text()).toMatch(/^Debt-free /)
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('Minimum payments don’t produce a complete payoff estimate')
    wrapper.unmount()
  })

  it('clamps a negative mid-cycle rounding difference to $0.00 saved instead of surfacing fake extra interest', () => {
    const { wrapper } = mountActionSurface([{ ...loan, annualRatePercent: 12 }], { oneTimeCents: 1, date: '2025-01-04' })
    expect(wrapper.get('[data-testid="action-interest-saved"]').text()).toBe('$0.00')
    expect(wrapper.get('[data-testid="action-interest-saved"]').classes()).toContain('tone-neutral')
    wrapper.unmount()
  })

  it('automatically transitions to full payoff today when a lump sum spills across all loans with leftover cash', () => {
    const other: LoanRecord = { ...loan, id: 'loan-b', name: 'Loan B', principalCents: 50000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 25000 }
    const { wrapper } = mountActionSurface([loan, other], { oneTimeCents: 200000 }, 'one-time')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-full-payoff')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free today')
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Pay $1,525.00 across both loans')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,525.00 across both loans today')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$475.00 of your $2,000.00 is left over.')
    wrapper.unmount()
  })

  it('surfaces the Why Loan X over Loan Y cue, pairwise breakdown, and unboxed stale notice', async () => {
    const loanX: LoanRecord = { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 0, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }
    const loanY: LoanRecord = { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }
    const { wrapper } = mountActionSurface([loanX, loanY], { oneTimeCents: 15_000 }, 'one-time', {
      freshness: {
        referenceDate: '2025-01-29',
        byLoanId: {},
        includedCount: 2,
        staleIncludedLoanIds: ['loan-x', 'loan-y'],
        firstStaleIncludedLoanId: 'loan-x',
        staleAllLoanIds: ['loan-x', 'loan-y'],
        uniformStaleAgeLabel: '4 weeks ago',
      },
    })
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Send $150.00 to Loan X')
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Why')
    await wrapper.get('[data-testid="action-plan-footer"]').trigger('click')
    expect(wrapper.emitted('viewPlan')).toEqual([[true]])

    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $150.00 to Loan X today')
    expect(wrapper.get('.footer-summary-title').text()).toBe('Why Loan X over Loan Y?')
    expect(wrapper.get('[data-testid="why-subtitle"]').text()).toContain('Loan Y (6.8%) ends Mar 2026 at $300.00/mo minimum')
    expect(wrapper.get('[data-testid="pairwise-explanation"]').text()).toContain('Sending $150.00 to Loan X costs $26.89 less in projected interest than sending it to Loan Y.')
    expect(wrapper.get('.all-options-list').text()).toContain('Future interest:')
    expect(wrapper.get('[data-testid="check-comparator-loan"]').text()).toContain('Check Loan Y’s $300.00/mo')
    expect(wrapper.get('[data-testid="plan-stale-notice"]').text()).toContain('2 balances need checking')
    await wrapper.get('.stale-review-link').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-x']])
    wrapper.unmount()
  })

  it('renders multi-loan spillover recipients with Pays off pills and labels monthly strategy rows with Future interest', () => {
    const loanA: LoanRecord = { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 600_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 13_000 }
    const loanB: LoanRecord = { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 600_000, accruedInterestCents: 0, annualRatePercent: 5.5, monthlyPaymentCents: 12_000 }
    const split = mountActionSurface([loanA, loanB], { oneTimeCents: 1_000_000 }, 'one-time')
    expect(split.wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Split $10,000.00 across 2 loans')
    expect(split.wrapper.get('#payment-plan-heading').text()).toBe('Split $10,000.00 across 2 loans today')
    expect(split.wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('Pays off')
    expect(split.wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$2,000.00 left')
    split.wrapper.unmount()

    const monthly = mountActionSurface(
      [
        { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 0, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 },
        { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 },
      ],
      { oneTimeCents: 0, extraMonthlyCents: 10_000 },
      'monthly',
    )
    expect(monthly.wrapper.get('[data-testid="monthly-strategy-explanation"]').text()).toContain('Future interest:')
    monthly.wrapper.unmount()

    // S4: Accrued interest since balanceDate can push a single-loan lump sum above saved balance without spilling over
    const accruedWinner: LoanRecord = {
      ...loan,
      id: 'acc-low',
      name: 'Loan Low',
      principalCents: 100_000,
      accruedInterestCents: 0,
      annualRatePercent: 6,
      monthlyPaymentCents: 2_000,
      balanceDate: '2025-01-01',
      nextPaymentDate: '2025-04-01',
    }
    const accruedHigher: LoanRecord = {
      ...loan,
      id: 'acc-high',
      name: 'Loan High',
      principalCents: 100_000,
      accruedInterestCents: 0,
      annualRatePercent: 7,
      monthlyPaymentCents: 50_000,
      balanceDate: '2025-01-01',
      nextPaymentDate: '2025-04-01',
    }
    const accruedRec = recommendPayments([accruedWinner, accruedHigher], {
      oneTimeCents: 100_500,
      extraMonthlyCents: 0,
      date: '2025-03-01',
      rollFreedMinimums: false,
    }).plans['one-time']!
    expect(accruedRec.oneTimePlan.allocations).toHaveLength(1)
    const accruedModel = buildActionPlan({
      allSortedLoans: [accruedWinner, accruedHigher],
      includedLoans: [accruedWinner, accruedHigher],
      baselinePortfolio: projectPortfolio([accruedWinner, accruedHigher]),
      warningLoanCount: 0,
      activeRecommendation: accruedRec,
      selected: 'one-time',
      fullPayoff: null,
      fullPayoffSource: null,
      payoffTodayTotalCents: null,
      hasInvalidDraft: false,
      invalidMessage: undefined,
      unavailableMessage: undefined,
      goalBusy: false,
      isUpdating: false,
      disabledOneTimeCents: 0,
      disabledMonthlyCents: 0,
    })
    const accruedSurface = mount(PaymentRecommendationDetails, {
      props: {
        recommendation: accruedRec,
        selected: 'one-time',
        embedded: true,
        ordinals: accruedModel.ordinals,
        explanation: accruedModel.explanation,
      },
      attachTo: document.body,
    })
    expect(accruedSurface.get('[data-testid="pairwise-explanation"]').text()).not.toContain('starting $1,005.00')
    expect(accruedSurface.get('[data-testid="pairwise-explanation"]').text()).not.toContain('spills over')
    accruedSurface.unmount()

    // S8: Auto winner using a targeted recurring policy labels it by loan name (not "Highest rate first")
    const targetRec = recommendPayments(
      [
        { ...loan, id: 't-high', name: 'High Fast', principalCents: 100_000, accruedInterestCents: 0, annualRatePercent: 8, monthlyPaymentCents: 50_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
        { ...loan, id: 't-mid', name: 'Mid Slow', principalCents: 500_000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 5_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
        { ...loan, id: 't-small', name: 'Tiny Zero', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 1, monthlyPaymentCents: 2_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      ],
      { oneTimeCents: 0, extraMonthlyCents: 10_000, date: '2025-01-01', preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false } },
    ).plans.monthly!
    const targetRecModel = buildActionPlan({
      allSortedLoans: targetRec.result.oneTime.baseline.loans.map((l) => l.loan),
      includedLoans: targetRec.result.oneTime.baseline.loans.map((l) => l.loan),
      baselinePortfolio: targetRec.result.oneTime.baseline,
      warningLoanCount: 0,
      activeRecommendation: targetRec,
      selected: 'monthly',
      fullPayoff: null,
      fullPayoffSource: null,
      payoffTodayTotalCents: null,
      hasInvalidDraft: false,
      invalidMessage: undefined,
      unavailableMessage: undefined,
      goalBusy: false,
      isUpdating: false,
      disabledOneTimeCents: 0,
      disabledMonthlyCents: 0,
    })
    const targetSurface = mount(PaymentRecommendationDetails, {
      props: {
        recommendation: targetRec,
        selected: 'monthly',
        embedded: true,
        ordinals: targetRecModel.ordinals,
        explanation: targetRecModel.explanation,
      },
      attachTo: document.body,
    })
    expect(targetRec.option.recurringPolicy).toEqual({ kind: 'target-loan', loanId: 't-mid' })
    expect(targetSurface.get('[data-testid="monthly-strategy-explanation"]').text()).toContain('Mid Slow first')
    expect(targetSurface.get('[data-testid="monthly-strategy-explanation"]').text()).toContain('Highest rate first')
    targetSurface.unmount()

    // S9: Snowball spillover and pinned spillover starting on the same small loan get distinct labels & keys
    const smallStart: LoanRecord = { ...loan, id: 'sp-small', name: 'Small Loan', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 4, monthlyPaymentCents: 2_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' }
    const midSecond: LoanRecord = { ...loan, id: 'sp-mid', name: 'Mid Loan', principalCents: 100_000, accruedInterestCents: 0, annualRatePercent: 5, monthlyPaymentCents: 5_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' }
    const highThird: LoanRecord = { ...loan, id: 'sp-high', name: 'High Loan', principalCents: 200_000, accruedInterestCents: 0, annualRatePercent: 9, monthlyPaymentCents: 5_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' }
    const spillDupRec = recommendPayments([smallStart, midSecond, highThird], {
      oneTimeCents: 100_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
    }).plans['one-time']!
    const spillDupSurface = mount(PaymentRecommendationDetails, {
      props: { recommendation: spillDupRec, selected: 'one-time', embedded: true },
      attachTo: document.body,
    })
    const allRowsText = spillDupSurface.findAll('.all-options-list .row-loan strong').map((n) => n.text())
    expect(allRowsText).toContain('Small Loan (smallest balance next)')
    expect(allRowsText).toContain('Small Loan (highest rate next)')
    spillDupSurface.unmount()

    // S9 with rollover ON: one-time options that differ by rollover policy include the recurring policy in labels
    const rollDupRec = recommendPayments([smallStart, midSecond, highThird], {
      oneTimeCents: 50_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    }).plans['one-time']!
    const rollDupSurface = mount(PaymentRecommendationDetails, {
      props: { recommendation: rollDupRec, selected: 'one-time', embedded: true },
      attachTo: document.body,
    })
    const rollRowsText = rollDupSurface.findAll('.all-options-list .row-loan strong').map((n) => n.text())
    expect(new Set(rollRowsText).size).toBe(rollRowsText.length)
    expect(rollRowsText.some((text) => text.includes('today · Highest rate first'))).toBe(true)
    rollDupSurface.unmount()

    // S13: Multi-loan rollover plan where all strategies produce identical schedules does not say "There's one loan"
    const identicalA: LoanRecord = { ...loan, id: 'eq-a', name: 'Equal A', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 5, monthlyPaymentCents: 10_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' }
    const identicalB: LoanRecord = { ...loan, id: 'eq-b', name: 'Equal B', principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 5, monthlyPaymentCents: 10_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' }
    const identicalRec = recommendPayments([identicalA, identicalB], {
      oneTimeCents: 0,
      extraMonthlyCents: 0,
      date: '2025-01-01',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    }).plans.monthly!
    expect(identicalRec.alternatives).toHaveLength(1)
    const identicalSurface = mount(PaymentRecommendationDetails, {
      props: { recommendation: identicalRec, selected: 'monthly', embedded: true },
      attachTo: document.body,
    })
    expect(identicalSurface.text()).not.toContain('There’s one loan in this view')
    expect(identicalSurface.text()).toContain('Every compared strategy produces the same modeled payment schedule')
    identicalSurface.unmount()
  })

  it('renders combined two-row plan, subset banner, and emits user navigation intents', async () => {
    const { wrapper } = mountActionSurface([loan], { oneTimeCents: 30000, extraMonthlyCents: 10000 }, 'combined')
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('2-part plan')
    expect(wrapper.findAll('.action-step')).toHaveLength(2)
    expect(wrapper.text()).toContain('Today')
    expect(wrapper.text()).toContain('First monthly extra')
    await wrapper.get('.view-loan-button').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-a']])
    wrapper.unmount()

    const subset = mountActionSurface([loan], { oneTimeCents: 30000, extraMonthlyCents: 10000 }, 'one-time')
    expect(subset.wrapper.text()).toContain('Excluding your $100.00/mo extra')
    subset.wrapper.get<HTMLButtonElement>('.subset-back-button').element.focus()
    await subset.wrapper.get('.subset-back-button').trigger('click')
    expect(subset.wrapper.emitted('backToCombined')).toHaveLength(1)
    expect(document.activeElement).toBe(subset.wrapper.get('#payment-plan-heading').element)
    subset.wrapper.unmount()
  })

  it('emits reviewMinimums in idle state with baseline metrics and includeAll when all loans are hidden', async () => {
    const idle = mountActionSurface([loan], { oneTimeCents: 0, extraMonthlyCents: 0 })
    expect(idle.wrapper.get('[data-testid="action-baseline-interest"]').text()).toMatch(/^\$/)
    expect(idle.wrapper.get('[data-testid="action-baseline-total"]').text()).toMatch(/^\$/)
    expect(idle.wrapper.get('[data-testid="action-breakdown-trigger"]').text()).toContain('View breakdown')
    await idle.wrapper.get('[data-testid="action-breakdown-trigger"]').trigger('click')
    expect(idle.wrapper.get('[data-testid="repayment-breakdown-dialog"]').text()).toContain('How your total adds up')
    expect(idle.wrapper.get('[data-testid="breakdown-accrued"]').text()).toBe('$25.00')
    await idle.wrapper.get('[data-testid="breakdown-close"]').trigger('click')
    expect(idle.wrapper.find('[data-testid="repayment-breakdown-dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(idle.wrapper.get('[data-testid="action-breakdown-trigger"]').element)
    expect(idle.wrapper.get('.footer-action-button').text()).toContain('Review minimums')
    await idle.wrapper.get('.footer-action-button').trigger('click')
    expect(idle.wrapper.emitted('reviewMinimums')).toHaveLength(1)
    idle.wrapper.unmount()

    const hidden = mountActionSurface([loan], { oneTimeCents: 0, extraMonthlyCents: 0 }, 'one-time', {
      includedLoans: [],
      baselinePortfolio: null,
    })
    await hidden.wrapper.get('.footer-action-button').trigger('click')
    expect(hidden.wrapper.emitted('includeAll')).toHaveLength(1)
    hidden.wrapper.unmount()
  })
})
