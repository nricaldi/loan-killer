import { h } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { money } from '../format'
import { buildActionPlan, type ActionPlanInput } from '../presenters/actionPlan'
import PaymentActionCard from './PaymentActionCard.vue'
import PaymentRecommendationDetails from './PaymentRecommendationDetails.vue'

const loan: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Loan A', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 5.5,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}

function mountActionCard(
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
  const wrapper = mount(PaymentActionCard, {
    attachTo: document.body,
    props: { model: plan.hero },
    slots: activeRecommendation
      ? {
          why: () => h(PaymentRecommendationDetails, {
            recommendation: activeRecommendation,
            selected,
            ordinals: plan.ordinals,
            embedded: true,
          }),
        }
      : {},
  })
  return { wrapper, activeRecommendation, plan }
}

describe('PaymentActionCard', () => {
  it('highlights the unmistakable send directive, savings, and payoff date without an internal live region', () => {
    const { wrapper, activeRecommendation } = mountActionCard()
    const result = activeRecommendation!.result
    expect(wrapper.get('#action-heading').text()).toBe('Send $300.00 to Loan A today')
    expect(wrapper.get('[data-testid="action-interest-saved"]').text()).toBe(money(result.oneTime.savings!.interestCents))
    expect(wrapper.get('[data-testid="action-time-saved"]').text()).toBe('1 month sooner')
    expect(wrapper.get('[data-testid="action-payoff-date"]').text()).toBe('Apr 1, 2025')
    expect(wrapper.text()).toContain('Debt-free')
    expect(wrapper.attributes('aria-live')).toBeUndefined()
    expect(wrapper.get('.footer-summary').text()).toBe('Why this plan?')
    wrapper.unmount()
  })

  it('distinguishes an earlier target-loan payoff from an unchanged whole-plan date', () => {
    const longZero: LoanRecord = { ...loan, id: 'loan-a', name: 'Loan A', principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 10000 }
    const highShort: LoanRecord = { ...loan, id: 'loan-b', name: 'Loan B', principalCents: 50000, accruedInterestCents: 0, annualRatePercent: 10, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-15' }
    const { wrapper } = mountActionCard([longZero, highShort], { oneTimeCents: 50000 })
    expect(wrapper.get('#action-heading').text()).toContain('Loan B')
    expect(wrapper.get('[data-testid="action-time-saved"]').text()).toBe('Same payoff date')
    expect(wrapper.text()).toContain('This loan’s payoff: 3 months, 14 days sooner')
    wrapper.unmount()
  })

  it('explains an incomplete plan instead of filling the card with unavailable metrics', () => {
    const { wrapper } = mountActionCard([{ ...loan, annualRatePercent: 12, monthlyPaymentCents: 100 }], { oneTimeCents: 90000 })
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="action-time-saved"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="action-payoff-date"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Payments won’t pay down every loan')
    expect(wrapper.text()).not.toContain('Not available')
    expect(wrapper.get('.footer-action-button').text()).toContain('Review minimums')
    wrapper.unmount()
  })

  it('shows real plan totals when zero minimums prevent a savings comparison', () => {
    const { wrapper, activeRecommendation } = mountActionCard([{ ...loan, monthlyPaymentCents: 0 }], { oneTimeCents: 0, extraMonthlyCents: 20000 }, 'monthly')
    const projection = activeRecommendation!.result.scenarios.find(({ id }) => id === 'monthly')!.portfolio.projection
    if (projection.status !== 'paid-off') throw new Error('Expected payoff')
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="action-interest-total"]').text()).toContain(money(projection.remainingInterestCents))
    expect(wrapper.get('[data-testid="action-total-payments"]').text()).toContain(money(projection.totalPaymentsCents))
    expect(wrapper.get('[data-testid="action-payoff-date"]').text()).not.toContain('Not available')
    expect(wrapper.text()).toContain('Minimum payments don’t produce a complete payoff estimate')
    wrapper.unmount()
  })

  it('calls a negative rounding difference additional interest, not savings', () => {
    const { wrapper } = mountActionCard([{ ...loan, annualRatePercent: 12 }], { oneTimeCents: 1, date: '2025-01-04' })
    expect(wrapper.get('[data-testid="action-interest-saved"]').text()).toBe('$0.01 additional interest')
    expect(wrapper.get('[data-testid="action-interest-saved"]').classes()).toContain('tone-warning')
    wrapper.unmount()
  })

  it('caps the displayed payment at the amount applied and emits budget full-payoff preview intent', async () => {
    const other: LoanRecord = { ...loan, id: 'loan-b', name: 'Loan B', principalCents: 50000, accruedInterestCents: 0, annualRatePercent: 0, monthlyPaymentCents: 25000 }
    const quote = payoffToday([loan, other], loan.balanceDate)
    const { wrapper } = mountActionCard([loan, other], { oneTimeCents: 200000 }, 'one-time', { payoffTodayTotalCents: quote.totalCents })
    expect(wrapper.get('#action-heading').text()).toBe('Send $1,025.00 to Loan A today')
    expect(wrapper.text()).toContain('$975.00 left over')
    await wrapper.get('.dark-action-button').trigger('click')
    expect(wrapper.emitted('previewFullPayoff')).toHaveLength(1)
    wrapper.unmount()
  })

  it('surfaces the Why Loan X over Loan Y white-footer cue, pairwise breakdown, and unboxed stale notice', async () => {
    const loanX: LoanRecord = { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 0, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }
    const loanY: LoanRecord = { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }
    const { wrapper } = mountActionCard([loanX, loanY], { oneTimeCents: 15_000 }, 'one-time', {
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
    expect(wrapper.get('#action-heading').text()).toBe('Send $150.00 to Loan X today')
    expect(wrapper.get('.footer-summary-title').text()).toBe('Why Loan X over Loan Y?')
    expect(wrapper.get('[data-testid="why-subtitle"]').text()).toContain('Loan Y (6.8%) ends Mar 2026 at $300.00/mo minimum')
    expect(wrapper.get('[data-testid="pairwise-explanation"]').text()).toContain('Sending $150.00 to Loan X costs $26.89 less in projected interest than sending it to Loan Y.')
    expect(wrapper.get('.all-options-list').text()).toContain('Plan interest:')
    expect(wrapper.get('[data-testid="check-comparator-loan"]').text()).toContain('Check Loan Y’s $300.00/mo')
    expect(wrapper.get('[data-testid="plan-stale-notice"]').text()).toContain('2 balances need checking')
    await wrapper.get('.stale-review-link').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-x']])
    wrapper.unmount()
  })

  it('uses applied amounts in pairwise copy when the winner caps the one-time budget and labels monthly strategy rows with Plan interest', () => {
    const smallLower: LoanRecord = { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 10_000, accruedInterestCents: 0, annualRatePercent: 5, monthlyPaymentCents: 500 }
    const largeHigher: LoanRecord = { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 40_000, accruedInterestCents: 0, annualRatePercent: 7, monthlyPaymentCents: 40_000 }
    const capped = mountActionCard([smallLower, largeHigher], { oneTimeCents: 50_000 }, 'one-time')
    expect(capped.wrapper.get('#action-heading').text()).toBe('Send $100.00 to Loan X today')
    expect(capped.wrapper.get('[data-testid="pairwise-explanation"]').text()).toContain('Sending $100.00 to Loan X')
    expect(capped.wrapper.get('[data-testid="pairwise-explanation"]').text()).not.toContain('Sending $500.00 to Loan X')
    capped.wrapper.unmount()

    const monthly = mountActionCard(
      [
        { ...loan, id: 'loan-x', name: 'Loan X', principalCents: 350_000, accruedInterestCents: 0, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 },
        { ...loan, id: 'loan-y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 0, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 },
      ],
      { oneTimeCents: 0, extraMonthlyCents: 10_000 },
      'monthly',
    )
    expect(monthly.wrapper.get('[data-testid="monthly-strategy-explanation"]').text()).toContain('Plan interest:')
    monthly.wrapper.unmount()
  })

  it('renders combined two-row plan, subset banner, and emits user navigation intents', async () => {
    const { wrapper } = mountActionCard([loan], { oneTimeCents: 30000, extraMonthlyCents: 10000 }, 'combined')
    expect(wrapper.findAll('.action-step')).toHaveLength(2)
    expect(wrapper.text()).toContain('Today')
    expect(wrapper.text()).toContain('First monthly extra')
    await wrapper.get('.view-loan-button').trigger('click')
    expect(wrapper.emitted('inspectLoan')).toEqual([['loan-a']])
    wrapper.unmount()

    const subset = mountActionCard([loan], { oneTimeCents: 30000, extraMonthlyCents: 10000 }, 'one-time')
    expect(subset.wrapper.text()).toContain('Excluding your $100.00/mo extra')
    subset.wrapper.get<HTMLButtonElement>('.subset-back-button').element.focus()
    await subset.wrapper.get('.subset-back-button').trigger('click')
    expect(subset.wrapper.emitted('backToCombined')).toHaveLength(1)
    expect(document.activeElement).toBe(subset.wrapper.get('#action-heading').element)
    subset.wrapper.unmount()
  })

  it('emits reviewMinimums in idle state with baseline metrics and includeAll when all loans are hidden', async () => {
    const idle = mountActionCard([loan], { oneTimeCents: 0, extraMonthlyCents: 0 })
    expect(idle.wrapper.get('[data-testid="action-baseline-interest"]').text()).toMatch(/^\$/)
    expect(idle.wrapper.get('[data-testid="action-baseline-total"]').text()).toMatch(/^\$/)
    expect(idle.wrapper.get('.footer-action-button').text()).toContain('Review minimums')
    await idle.wrapper.get('.footer-action-button').trigger('click')
    expect(idle.wrapper.emitted('reviewMinimums')).toHaveLength(1)
    idle.wrapper.unmount()

    const hidden = mountActionCard([loan], { oneTimeCents: 0, extraMonthlyCents: 0 }, 'one-time', {
      includedLoans: [],
      baselinePortfolio: null,
    })
    await hidden.wrapper.get('.footer-action-button').trigger('click')
    expect(hidden.wrapper.emitted('includeAll')).toHaveLength(1)
    hidden.wrapper.unmount()
  })
})
