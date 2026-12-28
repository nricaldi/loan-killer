import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import LoanPaymentChip from './LoanPaymentChip.vue'

const loan: LoanRecord = {
  id: 'loan', name: 'Loan 2', type: 'unsubsidized', fromExample: false,
  principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 5,
  monthlyPaymentCents: 30000, balanceDate: '2026-10-19', nextPaymentDate: '2026-11-19', dueDay: 19,
}

describe('read-only tap-to-edit loan card', () => {
  it('renders a single native button without an inline payment input and emits edit on click', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan } })
    expect(wrapper.element.tagName).toBe('BUTTON')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.text()).toContain('Loan 2')
    expect(wrapper.text()).toContain('$1,000.00')
    expect(wrapper.text()).toContain('$300.00/mo min')
    expect(wrapper.text()).toContain('Ends Feb 2027 at min')
    await wrapper.trigger('click')
    expect(wrapper.emitted('edit')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows principal plus unpaid interest without a balance date description', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan: { ...loan, accruedInterestCents: 2500 } } })
    expect(wrapper.get('.chip-balance strong').text()).toBe('$1,025.00')
    expect(wrapper.text()).not.toContain('Oct 19, 2026')
    await wrapper.setProps({ loan: { ...loan, principalCents: 50000, accruedInterestCents: 1000 } })
    expect(wrapper.get('.chip-balance strong').text()).toBe('$510.00')
    wrapper.unmount()
  })

  it('shows distinct accessible labels for duplicate names, excluded loans, warnings, and today allocations', () => {
    const warning = mount(LoanPaymentChip, {
      props: {
        loan: { ...loan, principalCents: 761500, annualRatePercent: 6.3, monthlyPaymentCents: 500 },
        ordinal: 2,
        hidden: true,
      },
    })
    expect(warning.text()).toContain('#2')
    expect(warning.text()).toContain('Excluded')
    expect(warning.text()).toContain('Minimum won’t pay off')
    expect(warning.attributes('aria-label')).toContain('Edit Loan 2 #2, Excluded from plan')
    warning.unmount()

    const targeted = mount(LoanPaymentChip, {
      props: {
        loan,
        isTarget: true,
        allocation: { loanId: 'loan', oneTimeCents: 15_000, monthlyCents: 0 },
      },
    })
    expect(targeted.classes()).toContain('is-target')
    expect(targeted.text()).toContain('$150.00 today')
    expect(targeted.attributes('aria-label')).toContain('$150.00 today')
    expect(targeted.attributes('aria-label')).toContain('Ends Feb 2027 at minimum')
    targeted.unmount()

    const incompleteWithAllocation = mount(LoanPaymentChip, {
      props: {
        loan: { ...loan, principalCents: 761500, annualRatePercent: 6.3, monthlyPaymentCents: 500 },
        isTarget: true,
        allocation: { loanId: 'loan', oneTimeCents: 15_000, monthlyCents: 0 },
      },
    })
    expect(incompleteWithAllocation.text()).toContain('$150.00 today')
    expect(incompleteWithAllocation.text()).toContain('Minimum won’t pay off')
    incompleteWithAllocation.unmount()
  })
})
