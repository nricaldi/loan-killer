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
    expect(wrapper.find('[data-testid="home-quick-cash-card"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-open-explore"]').exists()).toBe(false)
    await wrapper.get('[data-testid="home-hero-footer"]').trigger('click')
    expect(wrapper.emitted('includeAll')).toHaveLength(1)
  })

  it('supports +$300 chip toggle, typing custom cash, Clear, and updated Breakdown & Why sheets', async () => {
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

    // Tap +$300 chip -> immediate update
    await wrapper.get('[data-testid="home-cash-chip-300"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Send $300 to Loan X')
    })
    expect(wrapper.get('[data-testid="home-hero-subline"]').text()).toBe('Saves $156.20 in interest')
    expect(wrapper.get('[data-testid="home-debt-free-value"]').text()).toBe('Jul 2031')
    expect(wrapper.get('[data-testid="home-debt-free-caption"]').text()).toContain('sooner')
    expect(wrapper.get('[data-testid="home-breakdown-trigger"]').text()).toContain('View breakdown')
    expect(wrapper.get('[data-testid="home-cash-chip-300"]').attributes('aria-pressed')).toBe('true')

    // Why sheet reflects exact $300 comparison
    await wrapper.get('[data-testid="home-hero-footer"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="home-why-dialog"]').text()).toContain('With $300 extra today')
    expect(wrapper.get('[data-testid="home-why-winner-savings"]').text()).toBe('$156.20')
    expect(wrapper.get('[data-testid="home-why-comparator-savings"]').text()).toBe('$24.27')
    await wrapper.get('[data-testid="home-why-close"]').trigger('click')
    await flushPromises()

    // Tapping active +$300 chip toggles back to idle
    await wrapper.get('[data-testid="home-cash-chip-300"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Focus on Loan X first')
    })
    expect(wrapper.get<HTMLInputElement>('[data-testid="home-cash-input"]').element.value).toBe('')

    // Entering invalid text after a valid $300 restores idle guidance and shows inline alert
    await wrapper.get('[data-testid="home-cash-chip-300"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Send $300 to Loan X')
    })
    await wrapper.get('[data-testid="home-cash-input"]').setValue('abc')
    expect(wrapper.get('[data-testid="home-cash-error"]').text()).toContain('Enter a dollar amount')
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Focus on Loan X first')
    })
    await wrapper.get('[data-testid="home-cash-clear"]').trigger('click')
    expect(wrapper.find('[data-testid="home-cash-error"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('handles unpaid-interest crossover flip ($100 -> X, $300 -> Y) and 2-loan spillover split sheet', async () => {
    const crossoverLoans = [
      makeLoan({ id: 'x', name: 'Loan X', principalCents: 350_000, annualRatePercent: 6.1, monthlyPaymentCents: 8_500 }),
      makeLoan({ id: 'y', name: 'Loan Y', principalCents: 400_000, accruedInterestCents: 10_000, annualRatePercent: 6.8, monthlyPaymentCents: 11_000 }),
    ]
    const wrapper = mount(HomeOverview, {
      attachTo: document.body,
      props: {
        loans: crossoverLoans,
        allLoans: crossoverLoans,
        currentDate: '2025-01-01',
        preferences: DEFAULT_PLAN_PREFERENCES,
      },
    })
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Focus on Loan X first')
    })

    await wrapper.get('[data-testid="home-cash-chip-300"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get('#home-heading').text()).toBe('Send $300 to Loan Y')
    })
    expect(wrapper.get('[data-testid="home-hero-subline"]').text()).toBe('Saves $76.80 in interest')
    wrapper.unmount()

    // Spillover scenario
    const splitLoans = [
      makeLoan({ id: 'a', name: 'Loan A', principalCents: 7_842, annualRatePercent: 18.0, monthlyPaymentCents: 300 }),
      makeLoan({ id: 'b', name: 'Loan B', principalCents: 540_000, annualRatePercent: 5.0, monthlyPaymentCents: 10_000 }),
    ]
    const splitWrapper = mount(HomeOverview, {
      attachTo: document.body,
      props: {
        loans: splitLoans,
        allLoans: splitLoans,
        currentDate: '2025-01-01',
        preferences: DEFAULT_PLAN_PREFERENCES,
      },
    })
    await splitWrapper.get('[data-testid="home-cash-chip-300"]').trigger('click')
    await vi.waitFor(() => {
      expect(splitWrapper.get('#home-heading').text()).toBe('Split $300 across 2 loans')
    })
    expect(splitWrapper.get('[data-testid="home-hero-subline"]').text()).toContain('Saves')
    expect(splitWrapper.get('[data-testid="home-hero-subline"]').text()).toContain('Pays off Loan A')
    await splitWrapper.get('[data-testid="home-hero-footer"]').trigger('click')
    await flushPromises()
    expect(splitWrapper.get('[data-testid="home-why-split"]').text()).toContain('Loan A · Pays it off')
    expect(splitWrapper.get('[data-testid="home-why-split"]').text()).toContain('$78.42')
    expect(splitWrapper.get('[data-testid="home-why-split"]').text()).toContain('$221.58')
    splitWrapper.unmount()
  })
})
