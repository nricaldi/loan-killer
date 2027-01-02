import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { buildRepaymentBreakdown } from '../presenters/repaymentCosts'
import PlanHeroCard from './PlanHeroCard.vue'

const loans: LoanRecord[] = [
  {
    id: 'l1',
    name: 'Direct Loan 01',
    type: 'unsubsidized',
    fromExample: false,
    principalCents: 1_240_000,
    accruedInterestCents: 6_500,
    annualRatePercent: 6.8,
    monthlyPaymentCents: 14_500,
    balanceDate: '2026-12-30',
    nextPaymentDate: '2027-01-30',
    dueDay: 30,
  },
]

describe('PlanHeroCard', () => {
  it('shows finish date, minimums subline, Total interest, Total to repay with View breakdown, and sparkline', async () => {
    const baseline = projectPortfolio(loans)!
    const breakdown = baseline.projection.status === 'paid-off'
      ? buildRepaymentBreakdown({ portfolio: baseline, projection: baseline.projection })
      : null

    const wrapper = mount(PlanHeroCard, {
      props: {
        baseline,
        activePortfolio: null,
        isActivePlan: false,
        breakdown,
      },
    })

    expect(wrapper.text()).toContain('Debt-free by')
    expect(wrapper.text()).toContain('Total interest')
    expect(wrapper.text()).not.toContain('Interest from now')
    expect(wrapper.get('[data-testid="hero-impact"]').text()).toContain('$145/mo in minimums')
    expect(wrapper.get('[data-testid="hero-interest-savings"]').text()).toBe('')
    expect(wrapper.get('[data-testid="action-breakdown-trigger"]').text()).toContain('View breakdown')
    expect(wrapper.find('[data-testid="hero-sparkline-trigger"]').exists()).toBe(true)

    await wrapper.get('[data-testid="hero-sparkline-trigger"]').trigger('click')
    expect(wrapper.emitted('openTimeline')).toHaveLength(1)
    wrapper.unmount()
  })

  it('places dollar savings under Total interest and time savings alone on the impact line', () => {
    const baseline = projectPortfolio(loans)!
    const withExtra = projectPortfolio(loans, { loanId: 'l1', date: '2026-12-30', amountCents: 50_000 })!
    const breakdown = withExtra.projection.status === 'paid-off'
      ? buildRepaymentBreakdown({ portfolio: withExtra, projection: withExtra.projection })
      : null

    const wrapper = mount(PlanHeroCard, {
      props: {
        baseline,
        activePortfolio: withExtra,
        isActivePlan: true,
        breakdown,
      },
    })

    expect(wrapper.get('[data-testid="hero-impact"]').text()).toContain('sooner')
    expect(wrapper.get('[data-testid="hero-impact"]').text()).not.toContain('saved')
    expect(wrapper.get('[data-testid="hero-interest-savings"]').text()).toMatch(/^Saves \$/)
    wrapper.unmount()
  })

  it('shows Debt-free today with Left over surplus and dims with Last valid estimate on invalid drafts', () => {
    const baseline = projectPortfolio(loans)!
    const fullPayoff = projectPortfolio(loans, { loanId: 'l1', date: '2026-12-30', amountCents: 1_246_500 })!

    const covered = mount(PlanHeroCard, {
      props: {
        baseline,
        activePortfolio: fullPayoff,
        isActivePlan: true,
        leftoverCents: 80_000,
        breakdown: null,
      },
    })
    expect(covered.get('[data-testid="hero-finish-date"]').text()).toBe('Debt-free today')
    expect(covered.text()).not.toContain('Debt-free by')
    expect(covered.get('[data-testid="hero-leftover"]').text()).toContain('Left over $800.00')
    covered.unmount()

    const invalid = mount(PlanHeroCard, {
      props: {
        baseline,
        activePortfolio: fullPayoff,
        isActivePlan: true,
        invalidDraft: true,
        invalidMessage: 'Enter a valid amount.',
        breakdown: null,
      },
    })
    expect(invalid.get('[data-testid="plan-hero-card"]').classes()).toContain('is-updating')
    expect(invalid.get('[data-testid="hero-stale-badge"]').text()).toBe('Last valid estimate')
    invalid.unmount()
  })
})
