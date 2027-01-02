import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import StrategySheetDialog from './StrategySheetDialog.vue'

const loans: LoanRecord[] = [
  {
    id: 'grad',
    fromExample: false,
    name: 'Grad PLUS',
    type: 'unsubsidized',
    principalCents: 600_000,
    accruedInterestCents: 0,
    annualRatePercent: 6.8,
    monthlyPaymentCents: 13_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
  },
  {
    id: 'sub',
    fromExample: false,
    name: 'Direct Sub C',
    type: 'subsidized',
    principalCents: 420_000,
    accruedInterestCents: 0,
    annualRatePercent: 4.2,
    monthlyPaymentCents: 15_500,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
  },
]

describe('StrategySheetDialog', () => {
  afterEach(() => {
    document.body.style.overflow = ''
  })

  it('requires an explicit target loan before enabling Apply and never silently selects the first loan', async () => {
    const wrapper = mount(StrategySheetDialog, {
      props: {
        open: true,
        loans,
        ordinals: {},
        preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
      },
      attachTo: document.body,
    })

    const apply = () => wrapper.get<HTMLButtonElement>('[data-testid="strategy-apply"]')
    expect(apply().element.disabled).toBe(false)
    expect(wrapper.text()).toContain('Save the most interest')
    expect(wrapper.text()).toContain('Focus on a specific loan')

    await wrapper.get('input[value="target-loan"]').setValue(true)
    expect(wrapper.get<HTMLSelectElement>('[data-testid="strategy-target-select"]').element.value).toBe('')
    expect(apply().element.disabled).toBe(true)

    await wrapper.get('[data-testid="strategy-target-select"]').setValue('sub')
    expect(apply().element.disabled).toBe(false)

    await apply().trigger('click')
    expect(wrapper.emitted('apply')).toEqual([
      [{ strategy: { kind: 'target-loan', loanId: 'sub' }, rollFreedMinimums: false }],
    ])
    wrapper.unmount()
  })

  it('invalidates drafted target if that loan disappears while open and discards drafts on Cancel', async () => {
    const third: LoanRecord = { ...loans[1]!, id: 'unsub', name: 'Direct Unsub' }
    const wrapper = mount(StrategySheetDialog, {
      props: {
        open: true,
        loans: [...loans, third],
        ordinals: {},
        preferences: { strategy: { kind: 'target-loan', loanId: 'sub' }, rollFreedMinimums: false },
      },
      attachTo: document.body,
    })

    expect(wrapper.get<HTMLButtonElement>('[data-testid="strategy-apply"]').element.disabled).toBe(false)

    // Remove the drafted target while keeping 2 loans so dialog stays open
    await wrapper.setProps({ loans: [loans[0]!, third] })
    expect(wrapper.get<HTMLSelectElement>('[data-testid="strategy-target-select"]').element.value).toBe('')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="strategy-apply"]').element.disabled).toBe(true)

    // Toggle rollover copy and cancel -> emits close without apply
    const rollSwitch = wrapper.get('[data-testid="strategy-rollover-switch"]')
    expect(wrapper.text()).toContain('Your monthly total drops as loans are paid off.')
    await rollSwitch.trigger('click')
    expect(wrapper.text()).toContain('When a loan finishes, redirect its payment toward your remaining loans.')
    await wrapper.get('[data-testid="strategy-cancel"]').trigger('click')
    expect(wrapper.emitted('apply')).toBeUndefined()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })

  it('traps Tab and Shift+Tab cleanly across radio groups and buttons', async () => {
    const wrapper = mount(StrategySheetDialog, {
      props: {
        open: true,
        loans,
        ordinals: {},
        preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
      },
      attachTo: document.body,
    })
    await wrapper.vm.$nextTick()

    const dialog = wrapper.get('dialog')
    const closeBtn = wrapper.get<HTMLButtonElement>('.dialog-close')
    const applyBtn = wrapper.get<HTMLButtonElement>('[data-testid="strategy-apply"]')

    expect(document.activeElement).toBe(dialog.element)
    await dialog.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(closeBtn.element)

    applyBtn.element.focus()
    await applyBtn.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(closeBtn.element)

    await closeBtn.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(applyBtn.element)
    wrapper.unmount()
  })
})
