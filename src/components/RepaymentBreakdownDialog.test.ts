import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import RepaymentBreakdownDialog from './RepaymentBreakdownDialog.vue'

describe('RepaymentBreakdownDialog', () => {
  it('renders principal, unpaid accrued interest, amount owed, future interest, and total to repay cleanly without redundant explanatory prose', () => {
    const wrapper = mount(RepaymentBreakdownDialog, {
      attachTo: document.body,
      props: {
        open: true,
        breakdown: {
          principalCents: 2_483_000,
          accruedInterestCents: 9_500,
          amountOwedCents: 2_492_500,
          futureInterestCents: 1_643_958,
          totalToRepayCents: 4_136_458,
        },
      },
    })

    expect(wrapper.get('#breakdown-dialog-title').text()).toBe('How your total adds up')
    expect(wrapper.get('[data-testid="breakdown-principal"]').text()).toBe('$24,830.00')
    expect(wrapper.get('[data-testid="breakdown-accrued"]').text()).toBe('$95.00')
    expect(wrapper.get('[data-testid="breakdown-owed"]').text()).toBe('$24,925.00')
    expect(wrapper.get('[data-testid="breakdown-future-interest"]').text()).toBe('$16,439.58')
    expect(wrapper.get('[data-testid="breakdown-total"]').text()).toBe('$41,364.58')
    expect(wrapper.find('[data-testid="breakdown-savings"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('already includes')
    wrapper.unmount()
  })

  it('omits principal and unpaid accrued rows when accrued interest is zero and shows the plain-English savings sentence', async () => {
    const wrapper = mount(RepaymentBreakdownDialog, {
      attachTo: document.body,
      props: {
        open: true,
        breakdown: {
          principalCents: 2_492_500,
          accruedInterestCents: 0,
          amountOwedCents: 2_492_500,
          futureInterestCents: 1_031_918,
          totalToRepayCents: 3_524_418,
          savingsSummary: 'Paying an extra $100 a month saves you $6,120.40.',
        },
      },
    })

    expect(wrapper.find('[data-testid="breakdown-principal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="breakdown-accrued"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="breakdown-owed"]').text()).toBe('$24,925.00')
    expect(wrapper.get('[data-testid="breakdown-savings"]').text()).toBe(
      'Paying an extra $100 a month saves you $6,120.40.',
    )
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('dialog').element)

    await wrapper.get('[data-testid="breakdown-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toHaveLength(2)
    wrapper.unmount()
  })
})
