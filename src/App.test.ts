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
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2025, 0, 1, 12))
  wrapper = mount(App, { attachTo: document.body })
})

afterEach(() => {
  wrapper.unmount()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  localStorage.removeItem(LOAN_STORAGE_KEY)
  vi.useRealTimers()
})

function remountApp() {
  wrapper.unmount()
  wrapper = mount(App, { attachTo: document.body })
}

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

async function settleExtras() {
  await vi.advanceTimersByTimeAsync(150)
  await wrapper.vm.$nextTick()
  await flushPromises()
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
    expect(document.activeElement).toBe(wrapper.get('dialog').element)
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
    const dialog = wrapper.get('dialog')
    const first = wrapper.get<HTMLButtonElement>('.close-button')
    const last = wrapper.get<HTMLButtonElement>('[data-testid="cancel-loan-form"]')
    expect(document.activeElement).toBe(dialog.element)
    await dialog.trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first.element)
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
    expect(wrapper.find('[data-testid="toggle-loan-hidden"]').exists()).toBe(false)
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('[data-testid="cancel-loan-form"]').trigger('click')
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$1,025.00')
    expect(document.activeElement).toBe(findLoanCard().element)
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#principal').element.value).toBe('1000.00')
    await wrapper.get('#principal').setValue('2000')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(findLoanCard().element)
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$2,025.00')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
  })

  it('tracks pointer vs keyboard focus modality across modal taps, text entry, and keyboard navigation', async () => {
    const addBtn = wrapper.get<HTMLButtonElement>('.add-button')
    document.dispatchEvent(new Event('touchstart'))
    await addBtn.trigger('click')
    expect(document.documentElement.dataset.modality).toBe('pointer')

    // Pressing Enter inside a text input must not flip touch modality to keyboard
    const nameInput = wrapper.get('#loan-name')
    await nameInput.trigger('keydown', { key: 'Enter' })
    expect(document.documentElement.dataset.modality).toBe('pointer')

    // Tapping close restores focus while keeping pointer modality so mobile shows no stuck ring
    document.dispatchEvent(new Event('pointerdown'))
    await wrapper.get('.close-button').trigger('click')
    expect(document.activeElement).toBe(addBtn.element)
    expect(document.documentElement.dataset.modality).toBe('pointer')

    // Keyboard Tab immediately restores keyboard modality
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    expect(document.documentElement.dataset.modality).toBe('keyboard')
  })
})

describe('loan management', () => {
  it('validates required fields, focuses the first invalid input, and clears errors live as fields are fixed', async () => {
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('[role="alert"]').text()).toContain('Check the highlighted fields')
    expect(wrapper.get('#loan-name').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('#loan-name').element)
    expect(wrapper.find('#plan-heading').exists()).toBe(false)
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
    expect(wrapper.find('#plan-heading').exists()).toBe(false)
  })

  it('supports Save & add another for rapid multi-loan entry', async () => {
    await wrapper.get('.add-button').trigger('click')
    await wrapper.get('#loan-name').setValue('Loan A')
    await wrapper.get('#principal').setValue('1000')
    await wrapper.get('#annual-rate').setValue('5')
    await wrapper.get('#monthly-payment').setValue('200')
    await wrapper.get('[data-testid="save-and-add-another"]').trigger('click')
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
    expect(wrapper.get('#plan-heading').text()).toBe('May 2025')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('#plan-heading').text()).toBe('Mar 2025')
  })

  it('prevents invalid edits from replacing a valid estimate', async () => {
    await enterLoan()
    await editLoan()
    const dateInput = wrapper.get('#next-payment-date')
    await dateInput.setValue('')
    await dateInput.trigger('input')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.get('#next-date-error').text()).toContain('valid date')
    expect(wrapper.get('#plan-heading').text()).toBe('May 2025')
  })

  it('lets someone load example loans in one tap from the empty state and clears the example flag once edited', async () => {
    await wrapper.get('.try-example-button').trigger('click')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.get('#tab-plan').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-testid="portfolio-status"]').text()).toBe('Added 4 example loans.')
    const rows = wrapper.findAll('[data-loan-id]')
    expect(rows).toHaveLength(4)
    expect(new Set(rows.map((row) => row.attributes('data-loan-id'))).size).toBe(4)
    expect(rows.every((row) => row.text().includes('From example'))).toBe(true)
    expect(wrapper.get('#plan-heading').text()).toMatch(/^[A-Z][a-z]{2} \d{4}$/)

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
    expect(wrapper.get('#plan-heading').text()).toBe('May 2025')
    await wrapper.get('[data-testid="confirm-remove-loan"]').trigger('click')
    expect(wrapper.find('#plan-heading').exists()).toBe(false)
    expect(wrapper.find('#principal').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
    expect(JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans).toEqual([])
    await enterLoan()
    remountApp()
    expect(wrapper.get('#plan-heading').text()).toBe('May 2025')
    expect(wrapper.find('dialog').exists()).toBe(false)
    await editLoan()
    expect(wrapper.get<HTMLInputElement>('#loan-name').element.value).toBe('Direct Loan 01')
  })

  it('warns beside an insufficient minimum in the editor and loan card, then recovers when raised', async () => {
    await enterLoan({ '#principal': '18000', '#annual-rate': '5.5', '#monthly-payment': '75' })
    const card = findLoanCard()
    expect(card.classes()).toContain('has-warning')
    expect(card.text()).toContain('Minimum won’t pay off')
    expect(wrapper.get('#plan-heading').text()).toBe('No payoff date')
    await editLoan()
    expect(wrapper.get('#monthly-payment').classes()).toContain('payment-warning')
    expect(wrapper.get('#payment-warning').text()).toContain('doesn’t pay down')
    await wrapper.get('#monthly-payment').setValue('200')
    expect(wrapper.find('#payment-warning').exists()).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(findLoanCard().classes()).not.toContain('has-warning')
    expect(wrapper.get('#plan-heading').text()).toMatch(/^[A-Z][a-z]{2} \d{4}$/)
  })

  it('distinguishes a slow decreasing balance from a payment that does not cover interest', async () => {
    await enterLoan({ '#principal': '100000', '#annual-rate': '0', '#monthly-payment': '1' })
    expect(findLoanCard().text()).toContain('Over 100 yrs')
    expect(findLoanCard().text()).not.toContain('Minimum won’t pay off')
  })

  it('adds another loan without replacing the first and displays combined totals', async () => {
    await enterLoan()
    await addSecondLoan()
    expect(wrapper.findAll('.loan-list li')).toHaveLength(2)
    expect(wrapper.get('[data-testid="loans-minimum-total"]').text()).toBe('$550.00/mo min')
    expect(wrapper.get('[data-testid="hero-total-interest"]').text()).toBe('$0.00')
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$1,525.00')
    expect(wrapper.get('#plan-heading').text()).toBe('May 2025')
  })

  it('preserves month-end due-day anchors and updates balanceDate only when balances change', async () => {
    await enterLoan({ '#next-payment-date': '2025-01-31' })
    await addSecondLoan()
    vi.setSystemTime(new Date(2025, 1, 15, 12))
    remountApp()
    await editLoan('Direct Loan 02')
    await wrapper.get('#principal').setValue('600')
    await wrapper.get('form').trigger('submit')
    const afterSecondEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterSecondEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-01-01', nextPaymentDate: '2025-01-31', dueDay: 31 })
    expect(afterSecondEdit.find(item => item.name === 'Direct Loan 02')).toMatchObject({ balanceDate: '2025-02-15', nextPaymentDate: '2025-02-15', dueDay: 15 })
    await editLoan('Direct Loan 01')
    expect(wrapper.get<HTMLInputElement>('#next-payment-date').element.value).toBe('2025-02-28')
    await wrapper.get('#monthly-payment').setValue('310')
    await wrapper.get('form').trigger('submit')
    const afterMinEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterMinEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-01-01', nextPaymentDate: '2025-01-31', dueDay: 31 })
    await editLoan('Direct Loan 01')
    await wrapper.get('#principal').setValue('900')
    await wrapper.get('form').trigger('submit')
    const afterBalanceEdit = JSON.parse(localStorage.getItem(LOAN_STORAGE_KEY) ?? '{}').loans as { name: string; balanceDate: string; nextPaymentDate: string; dueDay: number }[]
    expect(afterBalanceEdit.find(item => item.name === 'Direct Loan 01')).toMatchObject({ balanceDate: '2025-02-15', nextPaymentDate: '2025-02-28', dueDay: 31 })
  })

  it('allows removal to be canceled and then removes only the confirmed loan', async () => {
    await enterLoan()
    await addSecondLoan()
    await editLoan('Direct Loan 01')
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="cancel-remove-loan"]').element)
    await wrapper.get('[data-testid="cancel-remove-loan"]').trigger('click')
    expect(wrapper.findAll('.loan-list li')).toHaveLength(2)
    await wrapper.get('[data-testid="request-remove-loan"]').trigger('click')
    await wrapper.get('[data-testid="confirm-remove-loan"]').trigger('click')
    expect(wrapper.findAll('.loan-list li')).toHaveLength(1)
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$500.00')
    expect(wrapper.get('[data-testid="loans-minimum-total"]').text()).toBe('$250.00/mo min')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.add-button').element)
  })
})

describe('local loan persistence', () => {
  it('restores multiple loans, stable IDs, all fields and combined totals after a reload', async () => {
    await enterLoan()
    await addSecondLoan()
    const ids = wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id'))
    remountApp()
    expect(wrapper.findAll('[data-loan-id]').map((item) => item.attributes('data-loan-id'))).toEqual(ids)
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$1,525.00')
    expect(wrapper.get('[data-testid="loans-minimum-total"]').text()).toBe('$550.00/mo min')
  })

  it('does not save invalid edits, canceled drafts, or hypothetical extra payments', async () => {
    await enterLoan()
    const saved = localStorage.getItem(LOAN_STORAGE_KEY)
    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    await wrapper.get('[data-testid="once-preset-300"]').trigger('click')
    await settleExtras()
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(saved)
    remountApp()
    expect(wrapper.find('[data-testid="payment-plan-card"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe('$1,025.00')
  })

  it('preserves corrupt saved data until the user explicitly confirms replacement', async () => {
    const original = '{ unreadable loans'
    localStorage.setItem(LOAN_STORAGE_KEY, original)
    remountApp()
    expect(wrapper.get('.storage-notice [role="alert"]').text()).toContain('Saved loans couldn’t be restored')
    await enterLoan()
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBe(original)
    await wrapper.get('.replace-copy').trigger('click')
    await wrapper.get('.replacement-confirmation button:last-child').trigger('click')
    expect(wrapper.find('.storage-notice [role="alert"]').exists()).toBe(false)
    remountApp()
    expect(findLoanCard('Direct Loan 01').exists()).toBe(true)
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
  })
})

describe('unified progressive Plan and synced Loans workspace', () => {
  it('opens accordion rows with zero defaults, syncs extra payments to Hero, Payment Plan, and Loans, and opens Why/Timeline/Breakdown/Strategy sheets', async () => {
    await enterLoan({
      '#loan-name': 'Loan X',
      '#principal': '3500',
      '#accrued-interest': '0',
      '#annual-rate': '6.1',
      '#monthly-payment': '85',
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

    // Only 2 tabs on mobile: Plan | Loans (2) — no Explore tab!
    expect(wrapper.find('#tab-plan').exists()).toBe(true)
    expect(wrapper.find('#tab-loans').exists()).toBe(true)
    expect(wrapper.find('#tab-explore').exists()).toBe(false)
    expect(wrapper.find('[data-testid="payment-plan-card"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="plan-idle-guide"]').text()).toContain('Pick an option above')

    // Opening Pay extra today injects NO default amount
    const baselineTotal = wrapper.get('[data-testid="hero-total-repay"]').text()
    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    expect(wrapper.find('[data-testid="payment-plan-card"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="hero-total-repay"]').text()).toBe(baselineTotal)

    // Picking $300 updates Hero (with Saves under Total interest), Payment Plan, and Loans tab in lockstep
    await wrapper.get('[data-testid="once-preset-300"]').trigger('click')
    await settleExtras()
    expect(wrapper.get('[data-testid="hero-interest-savings"]').text()).toMatch(/^Saves \$/)
    expect(wrapper.get('[data-testid="hero-impact"]').text()).not.toContain('saved')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('Loan X')
    expect(findLoanCard('Loan X').text()).toContain('$300.00 today')

    // Payment plan card sits above the plain-English Strategy pill and utility footer
    const planCardEl = wrapper.get('[data-testid="payment-plan-card"]').element
    const strategyTriggerEl = wrapper.get('[data-testid="strategy-trigger"]').element
    const utilityBarEl = wrapper.get('[data-testid="plan-utility-bar"]').element
    expect(planCardEl.compareDocumentPosition(strategyTriggerEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(strategyTriggerEl.compareDocumentPosition(utilityBarEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(strategyTriggerEl.textContent).toContain('Save the most interest')

    // Tapping Done after an edit collapses the open row, highlights the payment plan card, and shows the $300 pill with no collapsed × button
    await wrapper.get('[data-testid="once-body-done"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)
    expect(wrapper.get('[data-testid="acc-pill-once"]').text()).toBe('$300')
    expect(wrapper.find('[data-testid="acc-clear-once"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="payment-plan-card"]').classes()).toContain('is-highlighted')

    // Tapping Done on a pending custom edit flushes and highlights once the updated recommendation settles
    await vi.advanceTimersByTimeAsync(400)
    expect(wrapper.get('[data-testid="payment-plan-card"]').classes()).not.toContain('is-highlighted')
    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    const customInput = wrapper.get('[data-testid="once-custom-input"]')
    await customInput.trigger('focus')
    await customInput.setValue('450')
    await wrapper.get('[data-testid="once-body-done"]').trigger('click')
    await settleExtras()
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$450')
    expect(wrapper.get('[data-testid="acc-pill-once"]').text()).toBe('$450')
    expect(wrapper.get('[data-testid="payment-plan-card"]').classes()).toContain('is-highlighted')
    expect(document.activeElement).toBe(wrapper.get('#payment-plan-heading').element)

    // Resetting back to $300 for the combined flow assertions below
    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    await wrapper.get('[data-testid="once-preset-300"]').trigger('click')
    await settleExtras()

    // Opening Pay extra each month keeps the $300 pill visible, with NO default monthly amount
    await wrapper.get('[data-testid="acc-toggle-month"]').trigger('click')
    expect(wrapper.get('[data-testid="acc-pill-once"]').text()).toBe('$300')
    expect(wrapper.find('[data-testid="acc-pill-month"]').exists()).toBe(false)

    // Adding +$50/mo combines both and syncs directly to Loans
    await wrapper.get('[data-testid="month-preset-50"]').trigger('click')
    await settleExtras()
    expect(findLoanCard('Loan X').text()).toContain('$300.00 today')
    expect(findLoanCard('Loan X').text()).toContain('+$50.00 first extra')

    // Opening Why? info button opens the plain-English HomeWhyDialog explaining Loan X over Loan Y without focusing ×
    await wrapper.get('[data-testid="payment-plan-why-trigger"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="home-why-dialog"]').text()).toContain('Loan X')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="home-why-dialog"]').element)
    await wrapper.get('[data-testid="home-why-close"]').trigger('click')

    // Opening Breakdown opens RepaymentBreakdownDialog with plain-English Total interest label without focusing ×
    await wrapper.get('[data-testid="action-breakdown-trigger"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="repayment-breakdown-dialog"]').text()).toContain('+ Total interest')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="repayment-breakdown-dialog"]').element)
    await wrapper.get('[data-testid="breakdown-close"]').trigger('click')

    // Opening Payoff timeline via hero sparkline renders BalanceChart inside dialog without focusing ×
    await wrapper.get('[data-testid="hero-sparkline-trigger"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="payoff-timeline-dialog"]').find('figure').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('[data-testid="payoff-timeline-dialog"]').element)
    await wrapper.get('[data-testid="timeline-close"]').trigger('click')

    // Opening Strategy sheet shows Save the most interest + Rollover switch without focusing ×
    await wrapper.get('[data-testid="strategy-trigger"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="strategy-dialog"]').text()).toContain('Save the most interest')
    expect(document.activeElement).toBe(wrapper.get('[data-testid="strategy-dialog"]').element)
    await wrapper.get('[data-testid="strategy-cancel"]').trigger('click')

    // Switching to Loans tab keeps the dark hero card visible and in sync
    await wrapper.get('#tab-loans').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="plan-hero-card"]').element.closest('[hidden]')).toBeNull()
    expect(wrapper.get('[data-testid="plan-accordion"]').element.closest('[hidden]')).not.toBeNull()
    expect(findLoanCard('Loan X').text()).toContain('$300.00 today')

    // Reset returns cleanly to idle with zero pills on Loans
    await wrapper.get('#tab-plan').trigger('click')
    await wrapper.get('[data-testid="reset-plan-button"]').trigger('click')
    await settleExtras()
    expect(wrapper.find('[data-testid="payment-plan-card"]').exists()).toBe(false)
    expect(wrapper.find('.allocation-pill').exists()).toBe(false)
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
    expect(localStorage.getItem(LOAN_STORAGE_KEY)).toBeNull()

    await wrapper.get('[data-testid="import-confirm-empty"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(false)
    expect(window.location.hash).toBe('')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(2)
    expect(wrapper.get('#tab-plan').attributes('aria-selected')).toBe('true')
  })

  it('never silently overwrites existing loans on #import=, offering Add and Replace and clearing hash on cancel', async () => {
    await enterLoan()
    const existingId = wrapper.get('[data-loan-id]').attributes('data-loan-id')
    const built = await buildShareUrl([incomingLoanA], 'http://localhost:3000/')
    if (!built.ok) throw new Error('Expected share url')

    window.history.replaceState(null, '', `/#import=${built.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    await wrapper.get('[data-testid="import-cancel"]').trigger('click')
    await flushPromises()
    expect(window.location.hash).toBe('')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)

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

    const builtReplace = await buildShareUrl([incomingLoanB], 'http://localhost:3000/')
    if (!builtReplace.ok) throw new Error('Expected share url')
    window.history.replaceState(null, '', `/#import=${builtReplace.payload}`)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="import-preview-dialog"]').exists()).toBe(true)
    })
    await wrapper.get('[data-testid="import-confirm-replace"]').trigger('click')
    await flushPromises()
    expect(window.location.hash).toBe('')
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)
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
    await wrapper.get('[data-testid="import-confirm-empty"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-loan-id]')).toHaveLength(1)

    const writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: writeTextMock } })

    await wrapper.get('#tab-loans').trigger('click')
    const shareTrigger = wrapper.get<HTMLButtonElement>('[data-testid="open-share-backup"]')
    await shareTrigger.trigger('click')
    await vi.waitFor(() => {
      expect(wrapper.get<HTMLButtonElement>('[data-testid="copy-share-link"]').element.disabled).toBe(false)
    })
    expect(document.activeElement).toBe(wrapper.get('[data-testid="loan-transfer-dialog"]').element)
    await wrapper.get('[data-testid="copy-share-link"]').trigger('click')
    await flushPromises()
    expect(writeTextMock).toHaveBeenCalledTimes(1)
    expect(writeTextMock.mock.calls[0]?.[0]).toContain('#import=')

    await wrapper.get('[data-testid="loan-transfer-dialog"] .dialog-close').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="loan-transfer-dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(shareTrigger.element)
  })
})
