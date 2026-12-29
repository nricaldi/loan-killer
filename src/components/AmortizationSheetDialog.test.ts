import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { computeDuplicateOrdinals } from '../presenters/actionPlan'
import AmortizationSheetDialog from './AmortizationSheetDialog.vue'

const loanA: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Federal Loan',
  type: 'subsidized',
  principalCents: 100_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.0,
  monthlyPaymentCents: 30_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-02-05',
}

const loanB: LoanRecord = {
  id: 'loan-b',
  fromExample: false,
  name: 'Federal Loan',
  type: 'unsubsidized',
  principalCents: 200_000,
  accruedInterestCents: 0,
  annualRatePercent: 4.5,
  monthlyPaymentCents: 25_000,
  balanceDate: '2026-01-01',
  nextPaymentDate: '2026-02-20',
}

describe('AmortizationSheetDialog', () => {
  it('focuses the dialog heading rather than the loan select, opens pinned month/year, and expands multi-payment events', async () => {
    const loans = [loanA, loanB]
    const rec = recommendPayments(loans, {
      oneTimeCents: 0,
      extraMonthlyCents: 10_000,
      date: '2026-01-01',
      preferences: { strategy: { kind: 'highest-rate' }, rollFreedMinimums: true },
    }).plans.monthly!
    const portfolio = rec.result.scenarios.find((s) => s.id === 'monthly')!.portfolio

    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio,
        recurringExtraEvents: rec.recurringExtraEvents,
        ordinals: computeDuplicateOrdinals(loans),
        pinnedDate: '2026-03-31',
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()

    expect(document.activeElement?.id).toBe('schedule-dialog-title')
    expect(wrapper.get('[data-testid="schedule-summary"]').text()).toContain('Through Mar 31, 2026')
    // Year 2026 and Mar 2026 are auto-expanded
    expect(wrapper.find('[data-month-key="2026-03"] .event-list').exists()).toBe(true)
    expect(wrapper.find('[data-month-key="2026-03"] .event-list').text()).toContain('Federal Loan #1')
    expect(wrapper.find('[data-month-key="2026-03"] .event-list').text()).toContain('Federal Loan #2')

    // Filtering by a single loan keeps pinned date and flattens single-payment months
    await wrapper.get('[data-testid="schedule-loan-filter"]').setValue('loan-b')
    expect(wrapper.get('[data-testid="schedule-summary"]').text()).toContain('Through Mar 31, 2026')
    expect(wrapper.find('[data-month-key="2026-03"] .month-row-static').exists()).toBe(true)

    await wrapper.get('.dialog-close').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows post-payoff notice when opened from an inspected date after final payoff', async () => {
    const portfolio = projectPortfolio([loanA])!
    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio,
        recurringExtraEvents: [],
        ordinals: {},
        pinnedDate: '2030-05-31',
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="schedule-post-payoff-notice"]').text()).toContain('Your plan was paid off on')
    wrapper.unmount()
  })

  it('shows empty state with zero fake rows for a zero-minimum loan', async () => {
    const portfolio = projectPortfolio([{ ...loanA, monthlyPaymentCents: 0 }])!
    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio,
        recurringExtraEvents: [],
        ordinals: {},
        pinnedDate: null,
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="schedule-empty"]').text()).toBe('No payments are projected under this plan.')
    expect(wrapper.findAll('.year-card')).toHaveLength(0)
    wrapper.unmount()
  })

  it('includes the recipient loan name on flattened single-payment months when viewing all loans', async () => {
    const loans: LoanRecord[] = [
      { ...loanA, principalCents: 30_000, monthlyPaymentCents: 30_000, annualRatePercent: 0 },
      { ...loanB, principalCents: 100_000, monthlyPaymentCents: 25_000, annualRatePercent: 0 },
    ]
    const portfolio = projectPortfolio(loans)!
    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio,
        recurringExtraEvents: [],
        ordinals: computeDuplicateOrdinals(loans),
        pinnedDate: '2026-04-30',
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-month-key="2026-04"] .month-row-static .month-title').text()).toContain('Federal Loan #2')
    wrapper.unmount()
  })

  it('reseeds expanded accordions when the portfolio updates while the sheet is open', async () => {
    const initial = projectPortfolio([loanA])!
    const nextPortfolio = projectPortfolio([{ ...loanA, balanceDate: '2028-01-01', nextPaymentDate: '2028-02-05' }])!
    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio: initial,
        recurringExtraEvents: [],
        ordinals: {},
        pinnedDate: '2026-03-31',
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-year="2026"]').attributes('aria-expanded')).toBe('true')

    await wrapper.setProps({ portfolio: nextPortfolio, pinnedDate: null })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-year="2028"]').attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
  })

  it('resets schedule scroll position when changing loan filter without a pinned target month', async () => {
    const portfolio = projectPortfolio([loanA, loanB])!
    const wrapper = mount(AmortizationSheetDialog, {
      attachTo: document.body,
      props: {
        open: true,
        portfolio,
        recurringExtraEvents: [],
        ordinals: computeDuplicateOrdinals([loanA, loanB]),
        pinnedDate: null,
        targetDate: null,
      },
    })
    await wrapper.vm.$nextTick()

    const bodyEl = wrapper.get('.schedule-body').element as HTMLElement
    bodyEl.scrollTop = 420
    await wrapper.get('[data-testid="schedule-loan-filter"]').setValue('loan-b')
    await wrapper.vm.$nextTick()
    expect(bodyEl.scrollTop).toBe(0)
    wrapper.unmount()
  })
})
