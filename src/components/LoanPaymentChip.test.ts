import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import LoanPaymentChip from './LoanPaymentChip.vue'

const loan: LoanRecord = {
  id: 'loan', name: 'Loan 2', type: 'unsubsidized', fromExample: false,
  principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 5,
  monthlyPaymentCents: 30000, balanceDate: '2026-10-19', nextPaymentDate: '2026-11-19',
}

describe('editable loan chip', () => {
  it('commits valid minimums on blur or Enter without saving blank, negative, or mid-type drafts', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan } })
    await wrapper.get('input').setValue('3')
    expect(wrapper.emitted('payment')).toBeUndefined()
    await wrapper.get('input').setValue('0')
    await wrapper.get('input').trigger('blur')
    expect(wrapper.emitted('payment')).toEqual([[0]])
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('false')
    await wrapper.setProps({ loan: { ...loan, monthlyPaymentCents: 0 } })
    for (const value of ['', '-1', '0.001']) {
      await wrapper.get('input').setValue(value)
      await wrapper.get('input').trigger('blur')
      expect(wrapper.get('input').attributes('aria-invalid')).toBe('true')
      expect(wrapper.emitted('payment')).toEqual([[0]])
    }
    await wrapper.get('input').setValue('0.00')
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('false')
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('reverts draft edits cleanly on Escape, including after committing from zero', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan }, attachTo: document.body })
    await wrapper.get('input').setValue('bad')
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true')
    await wrapper.get('input').trigger('keydown', { key: 'Escape' })
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('300.00')
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('false')
    expect(wrapper.emitted('payment')).toBeUndefined()
    await wrapper.setProps({ loan: { ...loan, monthlyPaymentCents: 0 } })
    const field = wrapper.get<HTMLInputElement>('input')
    field.element.focus()
    await field.setValue('500')
    await field.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('payment')).toEqual([[50000]])
    await wrapper.setProps({ loan: { ...loan, monthlyPaymentCents: 50000 } })
    field.element.focus()
    await field.setValue('')
    await field.trigger('blur')
    expect(field.element.value).toBe('')
    expect(field.attributes('aria-invalid')).toBe('true')
    await field.trigger('keydown', { key: 'Escape' })
    expect(field.element.value).toBe('500.00')
    wrapper.unmount()
  })

  it('shows the saved principal plus unpaid interest without a date description', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan: { ...loan, accruedInterestCents: 2500 } } })
    expect(wrapper.get('.chip-balance strong').text()).toBe('$1,025.00')
    expect(wrapper.find('.chip-balance span').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Oct 19, 2026')
    await wrapper.setProps({ loan: { ...loan, principalCents: 50000, accruedInterestCents: 1000 } })
    expect(wrapper.get('.chip-balance strong').text()).toBe('$510.00')
    wrapper.unmount()
  })

  it('keeps the loan name static while editing its payment', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan } })
    expect(wrapper.get('.chip-name').element.tagName).toBe('DIV')
    await wrapper.get('input').setValue('350.25')
    expect(wrapper.emitted('payment')).toBeUndefined()
    await wrapper.get('input').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('payment')).toEqual([[35025]])
    wrapper.unmount()
  })

  it('syncs external modal edits without reformatting the amount while typing', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan } })
    await wrapper.get('input').setValue('400')
    await wrapper.setProps({ loan: { ...loan, monthlyPaymentCents: 40000 } })
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('400')
    await wrapper.setProps({ loan: { ...loan, monthlyPaymentCents: 50025 } })
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe('500.25')
    expect(wrapper.get('.chip-balance').text()).toBe('$1,000.00')
    wrapper.unmount()
  })
})

describe('low-payment action', () => {
  it('shows and applies a concrete ten-year suggestion without selecting the loan', async () => {
    const wrapper = mount(LoanPaymentChip, { props: { loan: { ...loan, principalCents: 761500, annualRatePercent: 6.3, monthlyPaymentCents: 500 } } })
    const button = wrapper.get('.suggest-payment')
    expect(button.text()).toContain('10-year plan:')
    await button.trigger('click')
    const cents = wrapper.emitted('payment')![0]![0] as number
    expect(cents).toBeGreaterThan(500)
    expect(wrapper.get<HTMLInputElement>('input').element.value).toBe((cents / 100).toFixed(2))
    expect(wrapper.emitted('select')).toBeUndefined()
    await wrapper.setProps({ loan: { ...loan, principalCents: 761500, annualRatePercent: 6.3, monthlyPaymentCents: cents } })
    expect(wrapper.find('.minimum-warning').exists()).toBe(false)
    wrapper.unmount()
  })
})
