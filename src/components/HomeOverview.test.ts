import { flushPromises, mount } from '@vue/test-utils'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PLAN_PREFERENCES } from '../domain/oneTimePayment'
import type { LoanRecord } from '../domain/portfolio'
import HomeOverview from './HomeOverview.vue'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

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

describe('HomeOverview', () => {
  it('renders the Answer-First A2-1 hero, opens the clean Why sheet, opens Breakdown, and bridges to Explore', async () => {
    const loans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 5_000 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, annualRatePercent: 6.8, monthlyPaymentCents: 30_000 }),
    ]

    const wrapper = mount(HomeOverview, {
      attachTo: document.body,
      props: {
        loans,
        allLoans: loans,
        currentDate: '2025-01-01',
        preferences: DEFAULT_PLAN_PREFERENCES,
      },
    })
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Focus on Loan X first')
    })
    expect(wrapper.get('[data-testid="home-hero-subline"]').text()).toBe('6.1% APR · $3,500.00 balance')
    expect(wrapper.get('[data-testid="home-debt-free-value"]').text()).toBe('Apr 2032')
    expect(wrapper.get('[data-testid="home-breakdown-trigger"]').text()).toContain('View breakdown')

    // Single-"Why" footer lip (never duplicates "Why" + "See why")
    const footer = wrapper.get('[data-testid="home-hero-footer"]')
    expect(footer.text()).toContain('Why Loan X over Loan Y?')
    expect(footer.text()).not.toContain('See why')

    // Open Why bottom sheet
    await footer.trigger('click')
    await flushPromises()
    const whyDialog = wrapper.get('[data-testid="home-why-dialog"]')
    expect(whyDialog.text()).toContain('Why Loan X over Loan Y?')
    expect(whyDialog.text()).toContain('$300.00 monthly payment')
    expect(wrapper.get('[data-testid="home-why-winner-savings"]').text()).toBe('$54.40')
    expect(wrapper.get('[data-testid="home-why-comparator-savings"]').text()).toBe('$8.17')

    // Close Why sheet restores focus to footer button
    await wrapper.get('[data-testid="home-why-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="home-why-dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(footer.element)

    // Open RepaymentBreakdownDialog
    await wrapper.get('[data-testid="home-breakdown-trigger"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="repayment-breakdown-dialog"]').text()).toContain('Total to repay')
    await wrapper.get('[data-testid="breakdown-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="repayment-breakdown-dialog"]').exists()).toBe(false)

    // Explore bridge button emits openExplore
    await wrapper.get('[data-testid="home-open-explore"]').trigger('click')
    expect(wrapper.emitted('openExplore')).toHaveLength(1)

    wrapper.unmount()
  })

  it('hides the Explore bridge and offers Include all loans when all loans are hidden', async () => {
    const loans = [makeLoan({ id: 'x', name: 'Loan X' })]
    const wrapper = mount(HomeOverview, {
      props: {
        loans: [],
        allLoans: loans,
        currentDate: '2025-01-01',
        preferences: DEFAULT_PLAN_PREFERENCES,
      },
    })
    await flushPromises()

    expect(wrapper.get('#home-heading').text()).toBe('Your loan is hidden')
    expect(wrapper.find('[data-testid="home-open-explore"]').exists()).toBe(false)
    await wrapper.get('[data-testid="home-hero-footer"]').trigger('click')
    expect(wrapper.emitted('includeAll')).toHaveLength(1)
  })
})
