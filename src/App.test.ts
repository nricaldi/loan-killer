import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { encodeLoans, LOAN_STORAGE_KEY } from './storage/loanStorage'
import { buildShareUrl, exportLoansToJson } from './storage/loanTransfer'

let wrapper: VueWrapper

// jsdom has no dialog top layer; real-browser checks cover native focus containment.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

afterAll(() => {
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
})

beforeEach(() => {
  localStorage.removeItem(LOAN_STORAGE_KEY)
  localStorage.removeItem('loan-killer.hidden-loans')
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2025, 0, 1, 12))
  wrapper = mount(App, { attachTo: document.body })
})

afterEach(() => {
  wrapper.unmount()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  localStorage.removeItem(LOAN_STORAGE_KEY)
  localStorage.removeItem('loan-killer.hidden-loans')
  vi.useRealTimers()
})

async function enterLoan(overrides: Record<string, string> = {}) {
  if (!wrapper.find('#loan-name').exists()) await wrapper.get('.add-button').trigger('click')
  const fields = {
    '#loan-name': 'Direct Loan 01',
    '#principal': '1000',
    '#accrued-interest': '25',
    '#annual-rate': '0',
    '#monthly-payment': '300',
    '#next-payment-date': '2025-02-01',
    ...overrides,
  }
  for (const [selector, value] of Object.entries(fields)) {
    await wrapper.get(selector).setValue(value)
  }
  await wrapper.get('form').trigger('submit')
}

function findLoanCard(name = 'Direct Loan 01') {
  const card = wrapper.findAll<HTMLButtonElement>('[data-chip-id]').find((btn) =>
    btn.attributes('aria-label')?.startsWith(`Edit ${name},`),
  )
  if (!card) throw new Error(`Loan card not found: ${name}`)
  return card
}

async function editLoan(name = 'Direct Loan 01') {
  const button = findLoanCard(name)
  button.element.focus()
  await button.trigger('click')
}

async function toggleLoanViaModal(name = 'Direct Loan 01') {
  await editLoan(name)
  await wrapper.get('[data-testid="toggle-loan-hidden"]').trigger('click')
  await wrapper.get('.close-button').trigger('click')
}

async function removeLoanViaModal(name = 'Direct Loan 01') {
  await editLoan(name)
  await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
  await wrapper.get('[data-testid="confirm-remove-loan"]').trigger('click')
}

describe('loan modal', () => {
  it('clears a submitted loan, validation errors, and example state for the next entry', async () => {
    const button = wrapper.get<HTMLButtonElement>('.add-button')
    button.element.focus()
    await enterLoan()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    expect(document.body.style.overflow).toBe('')
    await wrapper.get('.add-button').trigger('click')
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    expect(document.activeElement).toBe(wrapper.get('#loan-name').element)
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('#annual-rate').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('#monthly-payment').element.value).toBe('')
    expect(wrapper.get<HTMLInputElement>('#accrued-interest').element.value).toBe('0')
    expect(wrapper.find('#balance-date').exists()).toBe(false)
    expect(wrapper.text()).toContain('Forecasts start today using saved balances.')
    expect(wrapper.find('#loan-details-heading small').exists()).toBe(false)
    expect(wrapper.find('[aria-invalid="true"]').exists()).toBe(false)
  })

  it('handles Escape cancellation, discards drafts and restores focus and scrolling', async () => {
    document.body.style.overflow = 'auto'
    const button = wrapper.get<HTMLButtonElement>('.add-button')
    button.element.focus()
    await button.trigger('click')
    expect(document.body.style.overflow).toBe('hidden')
    await wrapper.get('#loan-name').setValue('Unsaved')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(button.element)
    expect(document.body.style.overflow).toBe('auto')
    await button.trigger('click')
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('')
    expect(wrapper.find('[aria-invalid="true"]').exists()).toBe(false)
    await wrapper.get('.close-button').trigger('click')
    document.body.style.overflow = ''
  })

  it('closes on the backdrop, but not when interacting with the form', async () => {
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(true)
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  it('wraps Tab and Shift+Tab inside the dialog', async () => {
    await wrapper.get('.add-button').trigger('click')
    const first = wrapper.get<HTMLButtonElement>('.close-button')
    const last = wrapper.get<HTMLButtonElement>('.form-actions .text-button')
    last.element.focus()
    await last.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first.element)
    await first.trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last.element)
  })

  it('discards canceled edits and restores focus to the loan card after saving', async () => {
    await enterLoan()
    await wrapper.get('#tab-loans').trigger('click')
    await editLoan()
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('.form-actions .text-button').trigger('click')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
    expect(document.activeElement).toBe(findLoanCard().element)
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('1000.00')
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(findLoanCard().element)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$2,025.00 owed')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
  })
})

async function addSecondLoan(overrides: Record<string, string> = {}) {
  await wrapper.get('.add-button').trigger('click')
  await enterLoan({
    '#loan-name': 'Direct Loan 02',
    '#principal': '500',
    '#accrued-interest': '0',
    '#monthly-payment': '250',
    '#next-payment-date': '2025-02-15',
    ...overrides,
  })
}

describe('loan management', () => {
  it('validates required fields, focuses the first invalid input, and clears errors live as fields are fixed', async () => {
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toContain('Check the highlighted fields')
    expect(wrapper.get('#loan-name').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('#loan-name').element)
    expect(wrapper.find('#action-heading').exists()).toBe(false)
    await wrapper.get('#loan-name').setValue('Direct Loan 01')
    expect(wrapper.get('#loan-name').attributes('aria-invalid')).toBe('false')
    expect(wrapper.find('#name-error').exists()).toBe(false)
    expect(wrapper.get('#principal').attributes('aria-invalid')).toBe('true')
    await wrapper.get('#principal').setValue('$1,000')
    await wrapper.get('#annual-rate').setValue('5.5%')
    await wrapper.get('#monthly-payment').setValue('$200')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('[aria-invalid="true"]').exists()).toBe(false)
  })

  it('rejects past and out-of-range next payment dates and keeps timing disclosure open while fixing', async () => {
    await enterLoan({ '#next-payment-date': '2024-02-05' })
    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(wrapper.get('.timing-details').attributes('open')).toBeDefined()
    expect(wrapper.get('#next-date-error').text()).toContain('on or after')
    await wrapper.get('#next-payment-date').setValue('2025-02-05')
    expect(wrapper.find('#next-date-error').exists()).toBe(false)
    expect(wrapper.get('.timing-details').attributes('open')).toBeDefined()
    await wrapper.get('#next-payment-date').setValue('0001-01-01')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('#next-date-error').text()).toContain('1900 and 2100')
    expect(wrapper.find('#action-heading').exists()).toBe(false)
  })

  it('supports Save & add another for rapid multi-loan entry', async () => {
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').setValue('Loan A')
    await wrapper.get('#principal').setValue('1000')
    await wrapper.get('#annual-rate').setValue('5')
    await wrapper.get('#monthly-payment').setValue('200')
    await wrapper.get('.secondary-button').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(true)
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('')
    expect(document.activeElement).toBe(wrapper.get('#loan-name').element)
    await wrapper.get('#loan-name').setValue('Loan B')
    await wrapper.get('#principal').setValue('500')
    await wrapper.get('#annual-rate').setValue('4')
    await wrapper.get('#monthly-payment').setValue('100')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(2)
  })

  it('keeps the previous estimate until edits are explicitly applied', async () => {
    await enterLoan()
    await editLoan()
    await wrapper.get('#monthly-payment').setValue('1000')
    expect(wrapper.text()).toContain('You have changes.')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free Mar 1, 2025')
    expect(wrapper.text()).not.toContain('You have changes.')
  })

  it('prevents invalid edits from replacing a valid estimate', async () => {
    await enterLoan()
    await editLoan()
    const dateInput = wrapper.get('#next-payment-date')
    await dateInput.setValue('')
    await dateInput.trigger('input')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('#next-date-error').text()).toContain('valid date')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
  })

  it('lets someone load example loans in one tap from the empty state and clears the example flag once edited', async () => {
    await wrapper.get('.try-example-button').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.get('#tab-home').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-testid="portfolio-status"]').text()).toBe('Added 4 example loans.')
    const rows = wrapper.findAll('[data-loan-id]')
    expect(rows).toHaveLength(4)
    expect(new Set(rows.map((row) => row.attributes('data-loan-id'))).size).toBe(4)
    expect(rows.every((row) => row.text().includes('From example'))).toBe(true)
    expect(wrapper.get('#action-heading').text()).toMatch(/^Debt-free /)

    await editLoan('Direct Loan 01')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('12400.00')
    expect(wrapper.get('#loan-details-heading').text()).toContain('Example')
    await wrapper.get('#loan-name').setValue('My actual loan')
    await wrapper.get('form').trigger('submit')
    expect(findLoanCard('My actual loan').text()).not.toContain('From example')
    expect(wrapper.findAll('[data-loan-id]').filter((row) => row.text().includes('From example'))).toHaveLength(3)
    await editLoan('My actual loan')
    expect(wrapper.get('#loan-details-heading').text()).not.toContain('Example')
    await wrapper.get('.close-button').trigger('click')
  })

  it('persists confirmed removal and restores loans added afterwards', async () => {
    await enterLoan()
    await editLoan()
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
    await wrapper.get('[data-testid="confirm-remove-loan"]').trigger('click')
    expect(wrapper.find('#action-heading').exists()).toBe(false)
    expect(wrapper.find('#principal').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    expect(JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans).toEqual([])
    await enterLoan()
    wrapper.unmount()
    wrapper = mount(App, { attachTo: document.body })
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
    expect(wrapper.find('dialog').exists()).toBe(false)
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('Direct Loan 01')
  })

  it('warns beside an insufficient minimum in the editor and loan card, then recovers when raised', async () => {
    await enterLoan({ '#principal': '18000', '#annual-rate': '5.5', '#monthly-payment': '75' })
    const card = findLoanCard()
    expect(card.classes()).toContain('has-warning')
    expect(card.text()).toContain('Minimum won’t pay off')
    expect(wrapper.find('.balance-chart.unpaid').exists()).toBe(true)
    expect(wrapper.findAll('button').filter((button) => button.text() === '+ Add loan')).toHaveLength(1)
    await editLoan()
    expect(wrapper.get('#monthly-payment').classes()).toContain('payment-warning')
    expect(wrapper.get('#payment-warning').text()).toContain('doesn’t pay down')
    expect(wrapper.get('#payment-warning').text()).toContain('10-year payoff')
    await wrapper.get('#monthly-payment').setValue('200')
    expect(wrapper.find('#payment-warning').exists()).toBe(false)
    expect(wrapper.get('#monthly-payment').classes()).not.toContain('payment-warning')
    await wrapper.get('form').trigger('submit')
    expect(findLoanCard().classes()).not.toContain('has-warning')
    expect(wrapper.find('.balance-chart.unpaid').exists()).toBe(false)
    expect(wrapper.get('#action-heading').text()).toMatch(/^Debt-free /)
  })

  it('distinguishes a slow decreasing balance from a payment that does not cover interest', async () => {
    await enterLoan({ '#principal': '100000', '#annual-rate': '0', '#monthly-payment': '1' })
    expect(findLoanCard().text()).toContain('Over 100 yrs')
    expect(findLoanCard().text()).not.toContain('Minimum won’t pay off')
    expect(wrapper.find('.balance-chart.unpaid').exists()).toBe(true)
  })

  it('adds another loan without replacing the first and displays combined totals', async () => {
    await enterLoan()
    await addSecondLoan()
    expect(wrapper.findAll('.loan-list li')).toHaveLength(2)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,525.00 owed')
    expect(wrapper.get('[data-testid="monthly-minimum"]').text()).toBe('$550.00')
    expect(wrapper.get('[data-testid="action-baseline-interest"]').text()).toBe('$0.00')
    expect(wrapper.get('[data-testid="action-baseline-total"]').text()).toBe('$1,525.00')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
    expect(wrapper.get('[data-testid="monthly-minimum"]').text()).toBe('$550.00')
  })

  it('defaults a new loan to today independently of existing snapshots', async () => {
    localStorage.setItem(LOAN_STORAGE_KEY, encodeLoans([{
      id: 'older-loan', name: 'Older loan', type: 'unsubsidized', fromExample: false,
      principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 0,
      monthlyPaymentCents: 30000, balanceDate: '2024-12-15', nextPaymentDate: '2025-01-15',
    }]))
    remountApp()
    await wrapper.get('.add-button').trigger('click')
    expect(wrapper.find('#balance-date').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-02-01')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('')
    expect(wrapper.text()).toContain('Forecasts start today using saved balances.')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
  })

  it('preserves month-end due-day anchors and updates balanceDate only when balances change', async () => {
    await enterLoan({ '#next-payment-date': '2025-01-31' })
    await addSecondLoan()
    vi.setSystemTime(new Date(2025, 1, 15, 12))
    remountApp()
    // Editing Loan 2 must not clamp Loan 1's Jan 31 due-day anchor to Feb 28.
    await editLoan('Direct Loan 02')
    await wrapper.get('#principal').setValue('600')
    await wrapper.get('form').trigger('submit')
    const afterSecondEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterSecondEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-01-01', nextPaymentDate: '2025-01-31', dueDay: 31 })
    expect(afterSecondEdit.find(item => item.name === 'Direct Loan 02')).toMatchObject({ balanceDate: '2025-02-15', nextPaymentDate: '2025-02-15', dueDay: 15 })
    // Editing Loan 1's minimum preserves stale balanceDate and 31st anchor.
    await editLoan('Direct Loan 01')
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-02-28')
    await wrapper.get('#monthly-payment').setValue('310')
    await wrapper.get('form').trigger('submit')
    const afterMinEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterMinEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-01-01', nextPaymentDate: '2025-01-31', dueDay: 31 })
    // Updating Loan 1's principal stamps today and preserves dueDay: 31 so March snaps back to the 31st.
    await editLoan('Direct Loan 01')
    await wrapper.get('#principal').setValue('900')
    await wrapper.get('form').trigger('submit')
    const afterBalanceEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterBalanceEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-02-15', nextPaymentDate: '2025-02-28', dueDay: 31 })
    vi.setSystemTime(new Date(2025, 2, 15, 12))
    remountApp()
    await editLoan('Direct Loan 01')
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-03-31')
  })

  it('keeps the portfolio unchanged when an invalid new loan is submitted', async () => {
    await enterLoan()
    await addSecondLoan({ '#principal': '-1' })
    expect(wrapper.find('#principal-error').exists()).toBe(true)
    expect(wrapper.findAll('.loan-list li')).toHaveLength(1)
    expect(wrapper.get('[data-testid="monthly-minimum"]').text()).toBe('$300.00')
  })

  it('edits a specific loan without duplicating it or modifying another loan', async () => {
    await enterLoan()
    await addSecondLoan()
    const ids = wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id'))
    await editLoan('Direct Loan 01')
    expect(document.activeElement).toBe(wrapper.get('#loan-name').element)
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('1000.00')
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('#loan-name').setValue('Renamed loan')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id')).sort()).toEqual([...ids].sort())
    expect(findLoanCard('Renamed loan').exists()).toBe(true)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$2,525.00 owed')
    expect(findLoanCard('Direct Loan 02').text()).toContain('$500.00')
  })

  it('cancels adding a loan without saving a partial draft', async () => {
    await enterLoan()
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').setValue('Unsaved loan')
    await wrapper.get('.form-actions .text-button').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.findAll('.loan-list li')).toHaveLength(1)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
  })

  it('allows removal to be canceled and then removes only the confirmed loan', async () => {
    await enterLoan()
    await addSecondLoan()
    await editLoan('Direct Loan 01')
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.remove-confirmation .text-button').element)
    await wrapper.get('.remove-confirmation .text-button').trigger('click')
    expect(wrapper.findAll('.loan-list li')).toHaveLength(2)
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    await wrapper.get('[data-testid="confirm-remove-loan"]').trigger('click')
    expect(wrapper.findAll('.loan-list li')).toHaveLength(1)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$500.00 owed')
    expect(wrapper.get('[data-testid="monthly-minimum"]').text()).toBe('$250.00')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
  })

  it('supports loans with identical names using stable IDs', async () => {
    await enterLoan()
    await addSecondLoan({ '#loan-name': 'Direct Loan 01' })
    const rows = wrapper.findAll('[data-loan-id]')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.attributes('data-loan-id')).not.toBe(rows[1]?.attributes('data-loan-id'))
    await rows[1]!.get('[data-chip-id]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('500.00')
    await wrapper.get('#principal').setValue('700')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,725.00 owed')
  })

})

function remountApp() {
  wrapper.unmount()
  wrapper = mount(App, { attachTo: document.body })
}

describe('local loan persistence', () => {
  it('restores multiple loans, stable IDs, all fields and combined totals after a reload', async () => {
    await enterLoan()
    await addSecondLoan()
    const ids = wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id'))
    remountApp()
    expect(wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id'))).toEqual(ids)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,525.00 owed')
    expect(wrapper.get('[data-testid="monthly-minimum"]').text()).toBe('$550.00')
    expect(wrapper.find('dialog').exists()).toBe(false)
    await editLoan('Direct Loan 02')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('500.00')
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-02-15')
  })

  it('persists updates and confirmed removals, without resurrecting removed loans', async () => {
    await enterLoan()
    await addSecondLoan()
    await editLoan('Direct Loan 02')
    await wrapper.get('#principal').setValue('700')
    await wrapper.get('#loan-name').setValue('Renamed loan')
    await wrapper.get('form').trigger('submit')
    await removeLoanViaModal('Direct Loan 01')
    remountApp()
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
    expect(findLoanCard('Renamed loan').exists()).toBe(true)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$700.00 owed')
    await removeLoanViaModal('Renamed loan')
    remountApp()
    expect(wrapper.find('[data-testid="action-card"]').exists()).toBe(false)
  })

  it('does not save invalid or unapplied edits, canceled drafts, or hypothetical scenarios', async () => {
    await enterLoan()
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    await editLoan()
    await wrapper.get('#principal').setValue('-1')
    await wrapper.get('form').trigger('submit')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('.close-button').trigger('click')
    await wrapper.get('#extra-payment-amount').setValue('300')
    await wrapper.get('#extra-monthly-amount').setValue('100')
    await wrapper.get('.scenario-form').trigger('submit')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    remountApp()
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('1000.00')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    expect(wrapper.find('[data-testid="extra-payment-results"]').exists()).toBe(false)
    await wrapper.get('.close-button').trigger('click')
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').setValue('Unsaved draft')
    await wrapper.get('.form-actions .text-button').trigger('click')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
  })

  it('starts forecasts today on return without requiring date edits or changing money', async () => {
    await enterLoan()
    vi.setSystemTime(new Date(2025, 2, 15, 12))
    remountApp()
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-04-01')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('1000.00')
    await wrapper.get('#principal').setValue('900')
    await wrapper.get('form').trigger('submit')
    await wrapper.get('#extra-payment-amount').setValue('100')
    await wrapper.get('.scenario-form').trigger('submit')
    expect(wrapper.text()).not.toContain('A next payment date is in the past')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
  })

  it('refreshes the forecast date when an open dashboard is revisited after midnight', async () => {
    await enterLoan()
    vi.setSystemTime(new Date(2025, 2, 15, 12))
    window.dispatchEvent(new Event('focus'))
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-04-01')
  })

  it('restores explicitly labeled example loans from the add-loan modal and never writes unrelated site storage', async () => {
    const unrelated = 'loan-killer-test-unrelated'
    localStorage.setItem(unrelated, 'keep me')
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('.example-button').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    expect(wrapper.get('#tab-home').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-testid="portfolio-status"]').text()).toBe('Added 4 example loans.')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(4)

    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('.example-button').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    expect(wrapper.get('[data-testid="portfolio-status"]').text()).toBe('Added 4 example loans (8 total).')
    const rows = wrapper.findAll('[data-loan-id]')
    expect(rows).toHaveLength(8)
    expect(new Set(rows.map((row) => row.attributes('data-loan-id'))).size).toBe(8)

    remountApp()
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(8)
    expect(wrapper.findAll('[data-loan-id]').every((row) => row.text().includes('From example'))).toBe(true)
    await editLoan('Direct Loan 01 #1')
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('12400.00')
    expect(localStorage.getItem(unrelated)).toBe('keep me')
    localStorage.removeItem(unrelated)
  })

  it('preserves corrupt saved data until the user explicitly confirms replacement', async () => {
    const original = '{ unreadable loans'
    localStorage.setItem(LOAN_STORAGE_KEY, original)
    remountApp()
    expect(wrapper.get('.storage-notice [role="alert"]').text()).toContain('Saved loans couldn’t be restored')
    await enterLoan()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(original)
    await wrapper.get('.replace-copy').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('.cancel-replacement').element)
    await wrapper.get('.cancel-replacement').trigger('click')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(original)
    expect(document.activeElement).toBe(wrapper.get('.replace-copy').element)
    await wrapper.get('.replace-copy').trigger('click')
    await wrapper.get('.replacement-confirmation button:last-child').trigger('click')
    expect(wrapper.find('.storage-notice [role="alert"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    remountApp()
    expect(findLoanCard('Direct Loan 01').exists()).toBe(true)
  })

  it('protects unsupported formats and explicitly warns before replacing them with an empty plan', async () => {
    const future = '{"version":3,"loans":[]}'
    localStorage.setItem(LOAN_STORAGE_KEY, future)
    remountApp()
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(future)
    await wrapper.get('.replace-copy').trigger('click')
    expect(wrapper.get('.replacement-confirmation').text()).toContain('empty plan')
    await wrapper.get('.cancel-replacement').trigger('click')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(future)
  })

  it('continues in memory if storage is inaccessible and can recover after explicit confirmation', async () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError') })
    remountApp()
    await enterLoan()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
    expect(wrapper.find('.storage-notice [role="alert"]').exists()).toBe(true)
    getter.mockRestore()
    await wrapper.get('.replace-copy').trigger('click')
    await wrapper.get('.replacement-confirmation button:last-child').trigger('click')
    remountApp()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
  })

  it('shows write failures honestly, keeps memory edits, and retries the latest plan', async () => {
    await enterLoan()
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError') })
    await editLoan()
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$2,025.00 owed')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    expect(wrapper.get('.storage-notice [role="alert"]').text()).toContain('couldn’t be saved')
    write.mockRestore()
    await wrapper.get('.storage-actions button').trigger('click')
    expect(wrapper.find('.storage-notice [role="alert"]').exists()).toBe(false)
    remountApp()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$2,025.00 owed')
  })

  it('does not silently overwrite another tab’s newer saved loan list', async () => {
    await enterLoan()
    const otherCopy = encodeLoans([{
      id: 'other-tab', name: 'Other tab’s loan', type: 'subsidized', fromExample: false,
      principalCents: 50_000, accruedInterestCents: 0, annualRatePercent: 3,
      monthlyPaymentCents: 10_000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-15',
    }])
    localStorage.setItem(LOAN_STORAGE_KEY, otherCopy)
    await editLoan()
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('.storage-notice [role="alert"]').text()).toContain('changed in another tab')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(otherCopy)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$2,025.00 owed')
    remountApp()
    expect(findLoanCard('Other tab’s loan').exists()).toBe(true)
  })
})

describe('guided payoff flow', () => {
  async function settleExtras() {
    await vi.advanceTimersByTimeAsync(150)
    await wrapper.vm.$nextTick()
  }

  it('shows action card, payment controls, then balance chart without duplicate repayment totals or removed analysis panels', async () => {
    await enterLoan()
    const actionCard = wrapper.get('[data-testid="action-card"]').element
    const choices = wrapper.get('#extra-payment').element
    const outlook = wrapper.get('.journey-visual').element
    expect(actionCard.compareDocumentPosition(choices) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(choices.compareDocumentPosition(outlook) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(wrapper.find('.repayment-track').exists()).toBe(false)
    expect(wrapper.find('.repayment-visual').exists()).toBe(false)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,025.00 owed')
    expect(wrapper.get('[data-testid="action-baseline-interest"]').text()).toBe('$0.00')
    expect(wrapper.get('[data-testid="action-baseline-total"]').text()).toBe('$1,025.00')
    expect(wrapper.get('#action-heading').text()).toBe('Debt-free May 1, 2025')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    for (const selector of ['.payment-summary', '.schedule', '.inspection-details', '.chart-switch', '.balance-card', '.assumptions', '.storage-status', '.site-footer']) {
      expect(wrapper.find(selector).exists()).toBe(false)
    }
    expect(wrapper.findAll('figure')).toHaveLength(1)
  })

  it('keeps a zero minimum clean without silent persistence when opening and canceling the editor', async () => {
    await enterLoan({ '#monthly-payment': '0' })
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    expect(findLoanCard().text()).toContain('$0.00/mo min')
    await editLoan()
    const minimum = wrapper.get<HTMLInputElement>('#monthly-payment')
    minimum.element.focus()
    expect(minimum.element.value).toBe('')
    await wrapper.get('.form-actions .text-button').trigger('click')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
  })

  it('includes all loans by default, persists hidden state with clear cues, and updates live announcements', async () => {
    await enterLoan()
    await addSecondLoan()
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    const statusRegion = () => wrapper.findAll('main > [role="status"]').map(el => el.text()).join(' ')
    await toggleLoanViaModal('Direct Loan 01')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$500.00 owed')
    expect(wrapper.get('#loans-heading').text()).toContain('1 of 2 included')
    expect(wrapper.get('[data-testid="loans-minimum-total"]').text()).toBe('$250.00/mo included')
    expect(wrapper.find('.show-all-button').exists()).toBe(true)
    expect(findLoanCard('Direct Loan 01').classes()).toContain('hidden')
    expect(findLoanCard('Direct Loan 01').text()).toContain('Excluded')
    expect(statusRegion()).toContain('1 of 2 loans included')
    expect(statusRegion()).toContain('$500.00 estimated total to repay')
    remountApp()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$500.00 owed')
    expect(wrapper.get('#loans-heading').text()).toContain('1 of 2 included')
    await toggleLoanViaModal('Direct Loan 02')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-all-hidden')
    expect(wrapper.get('#action-heading').text()).toContain('All 2 loans are hidden')
    expect(statusRegion()).toContain('All 2 loans are hidden')
    expect(wrapper.findAll('.loan-chip')).toHaveLength(2)
    await wrapper.get('.show-all-button').trigger('click')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$1,525.00 owed')
    expect(wrapper.find('.show-all-button').exists()).toBe(false)
    expect(statusRegion()).toContain('Included all loans.')
    // Hiding a loan after Include all replaces lastAction cleanly without contradictory wording.
    await toggleLoanViaModal('Direct Loan 01')
    expect(statusRegion()).toContain('Hid Direct Loan 01.')
    expect(statusRegion()).not.toContain('Included all loans.')
    await wrapper.get('.show-all-button').trigger('click')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    expect(localStorage.getItem('loan-killer.hidden-loans')).toBeNull()
  })

  it('opens a focused monthly control and updates one shared chart without changing the baseline', async () => {
    await enterLoan({ '#annual-rate': '6' })
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    const baseline = wrapper.get('[data-testid="action-baseline-total"]').text()
    const date = wrapper.get('#action-heading').text().replace(/^Debt-free /, '')
    await wrapper.get('#extra-monthly-amount').trigger('focus')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    for (let step = 0; step < 5; step++) await wrapper.get('[aria-label="Each month amount"]').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.findAll('figure')).toHaveLength(1)
    expect(wrapper.find('.comparison-line').exists()).toBe(true)
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Minimums')
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Your plan')
    expect(wrapper.get('.balance-chart title').text()).toContain('With extra monthly payments')
    expect(wrapper.get('[data-testid="action-total-payments"]').text()).not.toBe(baseline)
    expect(wrapper.get('.balance-chart desc').text()).toContain(date)
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    await wrapper.get('#extra-monthly-amount').setValue('0')
    await settleExtras()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.find('.comparison-line').exists()).toBe(false)
  })

  it('compares only meaningful plans and preserves amounts while changing the viewed plan', async () => {
    await enterLoan()
    await wrapper.get('#extra-monthly-amount').setValue('100')
    await settleExtras()
    expect(wrapper.find('.plan-comparison').exists()).toBe(false)
    await wrapper.get('#extra-payment-amount').setValue('300')
    await settleExtras()
    expect(wrapper.findAll('[data-scenario-id]')).toHaveLength(4)
    expect(wrapper.get('[data-scenario-id="combined"] button').attributes('aria-pressed')).toBe('true')
    await wrapper.get('[data-scenario-id="one-time"] button').trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $300.00 to Direct Loan 01 today')
    expect(wrapper.get('.balance-chart title').text()).toContain('With one-time payment')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('300')
    expect(wrapper.find('.schedule').exists()).toBe(false)
  })

  it('keeps both curves when minimums do not pay off and an extra monthly payment does', async () => {
    await enterLoan({ '#monthly-payment': '0', '#annual-rate': '6' })
    expect(wrapper.get('#action-heading').text()).not.toMatch(/^Debt-free /)
    expect(wrapper.get('.horizon-note').text()).toContain('50 years')
    await wrapper.get('#extra-monthly-amount').setValue('100')
    await settleExtras()
    expect(wrapper.find('.comparison-line').exists()).toBe(true)
    expect(wrapper.get('#action-heading').text()).toMatch(/^Debt-free /)
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="action-interest-total"]').exists()).toBe(true)
    expect(wrapper.get('.horizon-note').text()).not.toContain('50 years')
    expect(wrapper.get('.horizon-note').text()).toContain('Showing the first')
    expect(wrapper.get('.balance-chart desc').text()).toContain('No payoff date is estimated')
    expect(wrapper.get('.balance-chart desc').text()).toContain('reaches zero')
    expect(wrapper.get('main > p.sr-only[role="status"]').text()).toContain('With extra monthly payments.')
  })

  it('recomputes preserved extra amounts across scope changes, modal minimum edits, and midnight rollover', async () => {
    await enterLoan()
    await addSecondLoan()
    await wrapper.get('#extra-monthly-amount').setValue('100')
    await settleExtras()
    await wrapper.get('#extra-payment-amount').setValue('50')
    await settleExtras()
    await toggleLoanViaModal('Direct Loan 01')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
    expect(wrapper.get('[data-testid="action-card"]').text()).toContain('Direct Loan 02')
    expect(wrapper.find('.strategy-field').exists()).toBe(false)
    await toggleLoanViaModal('Direct Loan 01')
    expect(wrapper.findAll('select')).toHaveLength(0)
    expect(wrapper.get('.impact-details .monthly-recommendation').text()).toContain('First extra payment')
    await editLoan('Direct Loan 02')
    await wrapper.get('#monthly-payment').setValue('350')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[data-testid="portfolio-status"]').text()).toBe('Updated Direct Loan 02.')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('50')
    vi.setSystemTime(new Date(2025, 0, 2, 12))
    window.dispatchEvent(new Event('focus'))
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
  })
  it('keeps two tools visible and labels the recommended recipients on loan cards', async () => {
    await enterLoan()
    expect(wrapper.findAll('.saving-card')).toHaveLength(2)
    expect(wrapper.find('.add-actions').exists()).toBe(false)
    await wrapper.get('#extra-monthly-amount').setValue('50')
    await settleExtras()
    await wrapper.get('#extra-payment-amount').setValue('100')
    await settleExtras()
    expect(findLoanCard().text()).toContain('$100.00 today')
    expect(findLoanCard().text()).toContain('+$50.00 first extra')
    await wrapper.get('#extra-monthly-amount').setValue('0')
    await settleExtras()
    expect(findLoanCard().text()).not.toContain('first extra')
    await wrapper.get('#extra-payment-amount').setValue('0')
    await settleExtras()
    expect(wrapper.find('.allocation-pill').exists()).toBe(false)
  })

  it('navigates from Why and Review minimums to Loans, and walks through the forgotten $300/mo recovery flow', async () => {
    await enterLoan({ '#loan-name': 'Loan X', '#principal': '3500', '#accrued-interest': '0', '#annual-rate': '6.1', '#monthly-payment': '85' })
    await addSecondLoan({ '#loan-name': 'Loan Y', '#principal': '4000', '#accrued-interest': '0', '#annual-rate': '6.8', '#monthly-payment': '300', '#next-payment-date': '2025-02-01' })
    // Single + Add loan in header (no duplicate inside LoanList)
    expect(wrapper.findAll('.add-button')).toHaveLength(1)
    expect(wrapper.get('.site-header .add-button').text()).toContain('+ Add loan')

    // Return 4 weeks later with $150 one-time extra in Explore
    vi.setSystemTime(new Date(2025, 0, 29, 12))
    remountApp()
    await wrapper.get('#tab-explore').trigger('click')
    expect(wrapper.get('[data-testid="loans-freshness-note"]').text()).toContain('4 weeks ago')
    await wrapper.get('#extra-payment-amount').setValue('150')
    expect(wrapper.get('[data-testid="plan-status"]').text()).toBe('')
    await settleExtras()
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Send $150.00 to Loan X')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $150.00 to Loan X today')
    expect(wrapper.get('.footer-summary-title').text()).toBe('Why Loan X over Loan Y?')
    expect(wrapper.get('[data-testid="why-subtitle"]').text()).toContain('$300.00/mo')
    expect(wrapper.get('[data-testid="plan-stale-notice"]').text()).toContain('2 balances need checking')

    // Direct 1-tap path from Why into Loan Y's editor focused on #monthly-payment
    await wrapper.get('[data-testid="check-comparator-loan"]').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('#monthly-payment').element)
    await wrapper.get('#monthly-payment').setValue('95')
    await wrapper.get('form').trigger('submit')
    await settleExtras()

    // Preserved $150 extra now flips recommendation to Loan Y!
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('150')
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Send $150.00 to Loan Y')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $150.00 to Loan Y today')
    expect(wrapper.get('.footer-summary-title').text()).toBe('Why this plan?')
    // Since trigger disappeared on mobile Explore tab, focus returns to #action-heading instead of hidden Loans panel.
    expect(document.activeElement).toBe(wrapper.get('#action-heading').element)
    // Per-loan freshness cue identifies stale cards on Loans tab.
    expect(wrapper.findAll('[data-testid="loan-freshness-tag"]')).toHaveLength(2)

    // View loan inside Why jumps to Loans tab and focuses the target loan card button
    await wrapper.get('.view-loan-button').trigger('click')
    await flushPromises()
    expect(wrapper.get('#tab-loans').attributes('aria-selected')).toBe('true')
    const focused = document.activeElement as HTMLElement | null
    expect(focused?.hasAttribute('data-loan-heading')).toBe(true)
    expect(focused?.tagName).toBe('BUTTON')
  })

  it('lands on Answer-First Home without leaking idle probe allocations into Loans and bridges to Explore', async () => {
    await enterLoan({
      '#loan-name': 'Loan X',
      '#principal': '3500',
      '#accrued-interest': '0',
      '#annual-rate': '6.1',
      '#monthly-payment': '50',
      '#next-payment-date': '2025-02-01',
    })
    await addSecondLoan({
      '#loan-name': 'Loan Y',
      '#principal': '4000',
      '#accrued-interest': '0',
      '#annual-rate': '6.8',
      '#monthly-payment': '300',
      '#next-payment-date': '2025-02-01',
    })
    await vi.advanceTimersByTimeAsync(250)
    await flushPromises()

    expect(wrapper.get('#tab-home').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('#home-heading').text()).toBe('Focus on Loan X first')
    expect(wrapper.get('[data-testid="home-hero-footer"]').text()).toContain('Why Loan X over Loan Y?')

    // Idle $100 Home probe must NOT paint hypothetical allocation pills onto Loans cards
    expect(wrapper.findAll('.allocation-pill')).toHaveLength(0)

    // Tapping the Explore bridge switches to Explore and keeps simulator idle & intact
    await wrapper.get('[data-testid="home-open-explore"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('#tab-explore').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('#panel-explore').attributes('hidden')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
  })
})

describe('share link and JSON backup flows', () => {
  const incomingLoanA = {
    id: 'sender-1',
    fromExample: true,
    name: 'Shared Sub A',
    type: 'subsidized' as const,
    principalCents: 400_000,
    accruedInterestCents: 0,
    annualRatePercent: 4.5,
    monthlyPaymentCents: 10_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-01',
    dueDay: 1,
  }
  const incomingLoanB = {
    id: 'sender-2',
    fromExample: false,
    name: 'Shared Unsub B',
    type: 'unsubsidized' as const,
    principalCents: 600_000,
    accruedInterestCents: 5_000,
    annualRatePercent: 6.25,
    monthlyPaymentCents: 15_000,
    balanceDate: '2025-01-01',
    nextPaymentDate: '2025-02-15',
    dueDay: 15,
  }

  beforeEach(() => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2025, 0, 1, 12))
  })

  it('previews incoming #import= links on an empty browser, imports cleanly, and clears the hash', async () => {
    const built = await buildShareUrl([incomingLoanA, incomingLoanB], 'http://localhost:3000/')
    if (!built.ok) throw new Error('Expected share url')
    window.history.replaceState(null, '', `/#import=${built.payload}`)

    remountApp()
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })

    expect(wrapper.get('[data-testid="import-combined-balance"]').text()).toBe('$10,050.00')
    expect(wrapper.findAll('[data-testid="import-preview-item"]')).toHaveLength(2)
    expect(wrapper.get('[data-testid="import-confirm-empty"]').text()).toBe('Import 2 loans')
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBeNull()

    await wrapper.get('[data-testid="import-confirm-empty"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)
    expect(window.location.hash).toBe('')
    expect(wrapper.get('.action-eyebrow').text()).toContain('$10,050.00 owed')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(2)
    // Reloading does not re-trigger the import dialog
    remountApp()
    await flushPromises()
    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$10,050.00 owed')
  })

  it('never silently overwrites existing loans on #import=, offering Add and Replace and clearing hash on cancel', async () => {
    await enterLoan()
    const existingId = wrapper.get('[data-loan-id]').attributes('data-loan-id')
    const built = await buildShareUrl([incomingLoanA], 'http://localhost:3000/')
    if (!built.ok) throw new Error('Expected share url')

    // Cancel clears the hash and leaves existing loans untouched
    window.history.replaceState(null, '', `/#import=${built.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    expect(wrapper.get('[data-testid="import-confirm-replace"]').text()).toBe('Replace current loans (1)')
    await wrapper.get('[data-testid="import-cancel"]').trigger('click')
    await flushPromises()
    expect(window.location.hash).toBe('')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)

    // Add to current loans merges with fresh unique IDs
    window.history.replaceState(null, '', `/#import=${built.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    await wrapper.get('[data-testid="import-confirm-add"]').trigger('click')
    await flushPromises()
    const idsAfterAdd = wrapper.findAll('[data-loan-id]').map((el) => el.attributes('data-loan-id'))
    expect(idsAfterAdd).toHaveLength(2)
    expect(idsAfterAdd).toContain(existingId)
    expect(new Set(idsAfterAdd).size).toBe(2)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$5,025.00 owed')

    // Replace current loans replaces the portfolio cleanly
    const builtReplace = await buildShareUrl([incomingLoanB], 'http://localhost:3000/')
    if (!builtReplace.ok) throw new Error('Expected share url')
    window.history.replaceState(null, '', `/#import=${builtReplace.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    expect(wrapper.get('[data-testid="import-confirm-replace"]').text()).toBe('Replace current loans (2)')
    await wrapper.get('[data-testid="import-confirm-replace"]').trigger('click')
    await flushPromises()
    expect(window.location.hash).toBe('')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
    expect(wrapper.get('.action-eyebrow').text()).toContain('$6,050.00 owed')
  })

  it('shows a clear error dialog for corrupted or unsupported #import= links and clears hash on dismiss', async () => {
    await enterLoan()
    window.history.replaceState(null, '', '/#import=v2z.corrupted-truncated-data')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-error"]').exists()).toBe(true)
    })
    expect(wrapper.get('[data-testid="import-error"]').text()).toContain('corrupted or incomplete')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)

    await wrapper.get('[data-testid="import-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)
    expect(window.location.hash).toBe('')
  })

  it('supports importing a JSON backup from the empty state and sharing/exporting from the Loans tab', async () => {
    const emptyImportBtn = wrapper.get<HTMLButtonElement>('[data-testid="empty-import-button"]')
    await emptyImportBtn.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="loan-transfer-dialog"]').exists()).toBe(true)

    const backupJson = exportLoansToJson([incomingLoanA])
    await wrapper.get('[data-testid="paste-import-textarea"]').setValue(backupJson)
    await wrapper.get('[data-testid="preview-paste-import"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    expect(wrapper.find('[data-testid="loan-transfer-dialog"]').exists()).toBe(false)

    await wrapper.get('[data-testid="import-confirm-empty"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('.action-eyebrow').text()).toContain('$4,000.00 owed')

    // Open Share / backup from Loans tab and copy share link
    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: writeTextMock } })

    await wrapper.get('#tab-loans').trigger('click')
    const shareTrigger = wrapper.get<HTMLButtonElement>('[data-testid="open-share-backup"]')
    await shareTrigger.trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get<HTMLButtonElement>('[data-testid="copy-share-link"]').element.disabled).toBe(false)
    })
    await wrapper.get('[data-testid="copy-share-link"]').trigger('click')
    await flushPromises()
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('#import=')

    await wrapper.get('[data-testid="loan-transfer-dialog"] .dialog-close').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="loan-transfer-dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(shareTrigger.element)
  })

  it('defers incoming #import= preview while editing a loan and dismisses hash previews on browser Back', async () => {
    const built = await buildShareUrl([incomingLoanA], 'http://localhost:3000/')
    if (!built.ok) throw new Error('Expected share url')

    // Open loan editor with unsaved draft
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').setValue('Unsaved draft')

    // Navigating to #import= while editing must keep the editor and draft intact
    window.history.replaceState(null, '', `/#import=${built.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()
    expect(wrapper.find('#loan-name').exists()).toBe(true)
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('Unsaved draft')
    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)

    // Closing the editor then opens the deferred #import= preview
    await wrapper.get('.close-button').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })

    // Browser Back removing the #import= fragment dismisses the preview
    window.history.replaceState(null, '', '/')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await flushPromises()
    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)
  })
})
