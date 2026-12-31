import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { evaluateLoanFreshness } from '../domain/balanceFreshness'
import type { Loan } from '../domain/loan'
import LoanForm from './LoanForm.vue'

afterEach(() => vi.useRealTimers())

const staleLoan: Loan = {
  name: 'Loan Y',
  type: 'unsubsidized',
  principalCents: 400_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.8,
  monthlyPaymentCents: 30_000,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-01-31',
  dueDay: 31,
}

describe('LoanForm', () => {
  it('supports No minimum? while payment field is blank, fills $0 only, and shows informational 10-year pace', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 0, 25, 12, 0))
    const wrapper = mount(LoanForm, { props: { currentDate: '2026-01-25' } })

    await wrapper.get('#loan-name').setValue('Loan Z')
    await wrapper.get('#principal').setValue('4200')
    await wrapper.get('#annual-rate').setValue('6.5')
    // Monthly minimum is intentionally blank!
    await wrapper.get('[data-testid="no-minimum-toggle"]').trigger('click')
    expect(wrapper.find('[data-testid="no-minimum-drawer"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="pace-guidance"]').text()).toContain('$48.00/mo')
    expect(wrapper.get('[data-testid="no-minimum-drawer"]').text()).toContain('$23.19')

    await wrapper.get('[data-testid="use-zero-minimum"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#monthly-payment').element.value).toBe('0.00')
    expect(wrapper.emitted('submit')).toBeUndefined()
    wrapper.unmount()
  })

  it('preserves Jan 31 dueDay on February balance edits and supports explicit clamped-day override', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 1, 15, 12, 0))
    const freshness = evaluateLoanFreshness({ id: 'y', ...staleLoan }, '2025-02-15')

    // Case 1: Editing principal on Feb 15 updates balanceDate to Feb 15 while keeping dueDay 31
    const editBalance = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15', freshness },
    })
    await editBalance.get('#principal').setValue('3800.00')
    await editBalance.get('form').trigger('submit')
    const saved1 = editBalance.emitted('submit')![0]![0] as Loan
    expect(saved1.balanceDate).toBe('2025-02-15')
    expect(saved1.nextPaymentDate).toBe('2025-02-28')
    expect(saved1.dueDay).toBe(31)
    editBalance.unmount()

    // Case 3: Editing only monthly minimum preserves stale balanceDate, nextPaymentDate & dueDay
    const editMin = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15', freshness },
    })
    await editMin.get('#monthly-payment').setValue('95.00')
    await editMin.get('form').trigger('submit')
    const saved3 = editMin.emitted('submit')![0]![0] as Loan
    expect(saved3.monthlyPaymentCents).toBe(9_500)
    expect(saved3.balanceDate).toBe('2025-01-01')
    expect(saved3.nextPaymentDate).toBe('2025-01-31')
    expect(saved3.dueDay).toBe(31)
    editMin.unmount()

    // Case 2: Confirming balances still current stamps today without changing principal
    const confirmFresh = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15', freshness },
    })
    await confirmFresh.get('[data-testid="confirm-balances-current"]').trigger('click')
    await confirmFresh.get('form').trigger('submit')
    const saved2 = confirmFresh.emitted('submit')![0]![0] as Loan
    expect(saved2.balanceDate).toBe('2025-02-15')
    expect(saved2.nextPaymentDate).toBe('2025-02-28')
    expect(saved2.dueDay).toBe(31)
    confirmFresh.unmount()

    // Case 5: Checking "Use the 28th going forward" persists Feb 28 + dueDay 28 without certifying stale balances
    const overrideDay = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15', freshness },
    })
    expect(overrideDay.get('[data-testid="clamped-due-day"]').text()).toContain('31st')
    await overrideDay.get('[data-testid="use-clamped-day-checkbox"]').setValue(true)
    await overrideDay.get('form').trigger('submit')
    const saved5 = overrideDay.emitted('submit')![0]![0] as Loan
    expect(saved5.balanceDate).toBe('2025-01-01')
    expect(saved5.nextPaymentDate).toBe('2025-02-28')
    expect(saved5.dueDay).toBe(28)
    overrideDay.unmount()
  })

  it('rejects explicitly edited past nextPaymentDate on novalidate submit and omits the include/exclude toggle', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 1, 15, 12, 0))
    const wrapper = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15' },
    })
    const dateInput = wrapper.get('#next-payment-date')
    await dateInput.setValue('2025-02-10')
    await dateInput.trigger('input')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('submit')).toBeUndefined()
    expect(wrapper.get('#next-date-error').text()).toContain('today or a future')
    expect(wrapper.find('[data-testid="toggle-loan-hidden"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps 31st anchor when Feb 28 is reselected, ignores balance reformatting, and keeps projection-limit copy accurate', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 1, 15, 12, 0))
    const freshness = evaluateLoanFreshness({ id: 'y', ...staleLoan }, '2025-02-15')

    // Reformatting 4000.00 -> 4000 and reselecting displayed Feb 28 must NOT clear staleness or lose dueDay 31.
    const wrapper = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15', freshness },
    })
    await wrapper.get('#principal').setValue('4000')
    const dateInput = wrapper.get('#next-payment-date')
    await dateInput.setValue('2025-03-05')
    await dateInput.trigger('input')
    await dateInput.setValue('2025-02-28')
    await dateInput.trigger('input')
    await wrapper.get('form').trigger('submit')
    const saved = wrapper.emitted('submit')![0]![0] as Loan
    expect(saved.balanceDate).toBe('2025-01-01')
    expect(saved.nextPaymentDate).toBe('2025-01-31')
    expect(saved.dueDay).toBe(31)
    wrapper.unmount()

    // 0% APR declining slowly past 100 years (projection-limit) must NOT say "unchanged" or "growing".
    const slow = mount(LoanForm, {
      props: {
        initialLoan: { ...staleLoan, principalCents: 1_000_000, annualRatePercent: 0, monthlyPaymentCents: 100 },
        currentDate: '2025-02-15',
      },
    })
    expect(slow.get('#payment-warning').text()).toContain('1,200 monthly payments')
    expect(slow.get('#payment-warning').text()).not.toContain('unchanged')
    expect(slow.get('#payment-warning').text()).not.toContain('growing')
    slow.unmount()
  })

  it('preserves clamped-day override across midnight, labels due-today interest as monthly estimate, and restores focus on Keep loan', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 1, 28, 23, 55))
    const wrapper = mount(LoanForm, {
      attachTo: document.body,
      props: { initialLoan: staleLoan, currentDate: '2025-02-28' },
    })
    await wrapper.get('[data-testid="use-clamped-day-checkbox"]').setValue(true)
    // Midnight crosses into March 1 before clicking submit!
    vi.setSystemTime(new Date(2025, 2, 1, 0, 5))
    await wrapper.get('form').trigger('submit')
    const saved = wrapper.emitted('submit')![0]![0] as Loan
    expect(saved.nextPaymentDate).toBe('2025-03-28')
    expect(saved.dueDay).toBe(28)

    // Keep loan restores focus to Delete inside dialog
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    await wrapper.get('[data-testid="cancel-remove-loan"]').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="request-remove-loan"]').element)
    wrapper.unmount()

    // Due-today loan labels 30-day interest as monthly estimate, not first period interest
    vi.setSystemTime(new Date(2025, 1, 1, 12, 0))
    const dueToday = mount(LoanForm, {
      props: {
        initialLoan: { ...staleLoan, principalCents: 420_000, annualRatePercent: 6.5, monthlyPaymentCents: 2_000, balanceDate: '2025-02-01', nextPaymentDate: '2025-02-01', dueDay: 1 },
        currentDate: '2025-02-01',
      },
    })
    expect(dueToday.get('#payment-warning').text()).toContain('Average monthly interest')
    expect(dueToday.get('#payment-warning').text()).not.toContain('First period interest')
    dueToday.unmount()
  })

  it('emits example when Try example loans is clicked in add mode and hides it when editing', async () => {
    const addForm = mount(LoanForm, { props: { currentDate: '2025-01-01' } })
    const button = addForm.get('.example-button')
    expect(button.text()).toContain('Try example loans')
    await button.trigger('click')
    expect(addForm.emitted('example')).toHaveLength(1)
    expect(addForm.emitted('submit')).toBeUndefined()
    addForm.unmount()

    const editForm = mount(LoanForm, { props: { initialLoan: staleLoan, currentDate: '2025-01-01' } })
    expect(editForm.find('.example-button').exists()).toBe(false)
    editForm.unmount()
  })

  it('uses an accessible 2-option segmented radio group for federal loan type and binds subsidized/unsubsidized cleanly', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 0, 1, 12, 0))
    const addForm = mount(LoanForm, { props: { currentDate: '2025-01-01' } })
    expect(addForm.find('select').exists()).toBe(false)
    const fieldset = addForm.get('fieldset.loan-type-field')
    expect(fieldset.get('legend').text()).toBe('Federal loan type')

    const unsub = addForm.get<HTMLInputElement>('[data-testid="loan-type-unsubsidized"]')
    const sub = addForm.get<HTMLInputElement>('[data-testid="loan-type-subsidized"]')
    expect(unsub.element.checked).toBe(true)
    expect(sub.element.checked).toBe(false)

    await addForm.get('#loan-name').setValue('Sub Loan')
    await addForm.get('#principal').setValue('4000')
    await addForm.get('#annual-rate').setValue('4.5')
    await addForm.get('#monthly-payment').setValue('100')
    await sub.setValue(true)
    expect(sub.element.checked).toBe(true)
    expect(unsub.element.checked).toBe(false)

    await addForm.get('form').trigger('submit')
    const saved = addForm.emitted('submit')![0]![0] as Loan
    expect(saved.type).toBe('subsidized')
    addForm.unmount()

    const editSub = mount(LoanForm, {
      props: { initialLoan: { ...staleLoan, type: 'subsidized' }, currentDate: '2025-01-01' },
    })
    expect(editSub.get<HTMLInputElement>('[data-testid="loan-type-subsidized"]').element.checked).toBe(true)
    expect(editSub.get<HTMLInputElement>('[data-testid="loan-type-unsubsidized"]').element.checked).toBe(false)
    editSub.unmount()
  })

  it('omits monthly minimum helper text and dirty-state notice while keeping actionable warnings and errors', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 1, 15, 12, 0))
    const wrapper = mount(LoanForm, {
      props: { initialLoan: staleLoan, currentDate: '2025-02-15' },
    })

    expect(wrapper.find('#minimum-help').exists()).toBe(false)
    expect(wrapper.get('#monthly-payment').attributes('aria-describedby')).toBeUndefined()

    await wrapper.get('#monthly-payment').setValue('250')
    expect(wrapper.text()).not.toContain('You have changes.')

    await wrapper.get('#monthly-payment').setValue('10')
    expect(wrapper.find('#payment-warning').exists()).toBe(true)
    expect(wrapper.get('#monthly-payment').attributes('aria-describedby')).toBe('payment-warning')

    await wrapper.get('#monthly-payment').setValue('bad')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.find('#payment-error').exists()).toBe(true)
    expect(wrapper.get('#monthly-payment').attributes('aria-describedby')).toBe('payment-error')
    wrapper.unmount()
  })

  it('renders unified two-tier form actions in add and edit modes with inline delete confirmation', async () => {
    const addForm = mount(LoanForm, { props: { currentDate: '2025-01-01' } })
    expect(addForm.get('[data-testid="submit-loan-form"]').text()).toBe('Add loan')
    expect(addForm.get('[data-testid="save-and-add-another"]').text()).toBe('Save & add another')
    expect(addForm.get('[data-testid="cancel-loan-form"]').text()).toBe('Cancel')
    expect(addForm.find('[data-testid="request-remove-loan"]').exists()).toBe(false)
    addForm.unmount()

    const editForm = mount(LoanForm, {
      attachTo: document.body,
      props: { initialLoan: staleLoan, currentDate: '2025-01-01' },
    })
    expect(editForm.get('[data-testid="submit-loan-form"]').text()).toBe('Update loan')
    expect(editForm.get('[data-testid="cancel-loan-form"]').text()).toBe('Cancel')
    expect(editForm.get('[data-testid="request-remove-loan"]').text()).toBe('Delete')
    expect(editForm.find('[data-testid="save-and-add-another"]').exists()).toBe(false)

    await editForm.get('[data-testid="request-remove-loan"]').trigger('click')
    expect(editForm.find('[data-testid="cancel-loan-form"]').exists()).toBe(false)
    expect(editForm.get('[data-testid="cancel-remove-loan"]').text()).toBe('Keep loan')
    expect(editForm.get('[data-testid="confirm-remove-loan"]').text()).toBe('Confirm delete')
    expect(document.activeElement).toBe(editForm.get('[data-testid="cancel-remove-loan"]').element)

    await editForm.get('[data-testid="confirm-remove-loan"]').trigger('click')
    expect(editForm.emitted('remove')).toHaveLength(1)
    editForm.unmount()
  })
})
