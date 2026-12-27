import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoanRecord } from '../domain/portfolio'
import PaymentSimulator from './PaymentSimulator.vue'

const loan: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Undergraduate loan', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 0,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}
const other: LoanRecord = { ...loan, id: 'loan-b', name: 'Graduate loan', principalCents: 50000, accruedInterestCents: 0, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-15' }
let wrapper: VueWrapper
function render(loans = [loan]) {
  wrapper = mount(PaymentSimulator, { props: { loans }, attachTo: document.body })
}
async function oneTime(amount = '300') {
  await wrapper.get('#extra-payment-amount').setValue(amount)
}
async function monthly(amount = '100') {
  await wrapper.get('#extra-monthly-amount').setValue(amount)
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2025, 0, 1, 12)) })
afterEach(() => { wrapper.unmount(); vi.useRealTimers() })

describe('guided payment exploration', () => {
  it('starts with two choices and no empty form or zero-impact result', () => {
    render()
    expect(wrapper.find('#extra-payment-amount').exists()).toBe(true)
    expect(wrapper.find('#extra-monthly-amount').exists()).toBe(true)
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.find('.plan-comparison').exists()).toBe(false)
    expect(wrapper.findAll('[role="slider"]')).toHaveLength(3)
    expect(wrapper.find('input[type="range"]').exists()).toBe(false)
  })

  it('opens and focuses the chosen control and supports quick amounts', async () => {
    render()
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.focus()
    expect(wrapper.find('#extra-payment-amount').exists()).toBe(true)
    for (let step = 0; step < 5; step++) await wrapper.get('[aria-label="Extra each month ruler"]').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('25')
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $25.00 extra each month')
  })

  it('excludes each payment independently and restores its amount without changing saved loans', async () => {
    render()
    await oneTime('500')
    await monthly('50')
    const combined = wrapper.get('.payment-summary h3').text()
    const recurring = wrapper.get('[aria-label="Include extra monthly payment"]')
    const lump = wrapper.get('[aria-label="Include one-time payment"]')
    await recurring.trigger('click')
    expect(recurring.attributes('aria-checked')).toBe('false')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('.payment-summary h3').text()).not.toContain('extra each month')
    await lump.trigger('click')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    await recurring.trigger('click')
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $50.00 extra each month')
    await lump.trigger('click')
    expect(wrapper.get('.payment-summary h3').text()).toBe(combined)
    expect(loan.monthlyPaymentCents).toBe(30000)
  })

  it('supports five-dollar buttons and restores a full-payoff simulation after toggling it', async () => {
    render()
    await wrapper.get('[aria-label="Increase pay once by five dollars"]').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('5')
    await wrapper.get('[aria-label="Decrease pay once by five dollars"]').trigger('click')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.payment-summary').text()).toContain('across your loan today')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.get('.payment-summary').text()).toContain('across your loan today')
  })

  it('shows actual one-time savings and emits the matching plan without changing loan records', async () => {
    render()
    await oneTime()
    expect(wrapper.find('.impact-highlight').exists()).toBe(false)
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $300.00 toward Undergraduate loan today')
    expect(wrapper.emitted('preview')?.at(-1)?.[1]).toBe('With one-time payment')
    expect(loan.monthlyPaymentCents).toBe(30000)
    expect(loan.principalCents).toBe(100000)
  })

  it('returns to the baseline when extras reach zero, including after scope changes', async () => {
    render([loan, other])
    await oneTime()
    await oneTime('0')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
    await wrapper.setProps({ loans: [other] })
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Same payoff date')
  })

  it('combines both choices and compares four options without duplicate analysis', async () => {
    render()
    await oneTime()
    await monthly()
    expect(wrapper.get('.payment-summary h3').text()).toContain('$300.00 toward Undergraduate loan today and $100.00 extra each month')
    expect(wrapper.get('[data-scenario-id="combined"] button').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('[data-scenario-id]')).toHaveLength(4)
    expect(wrapper.find('.savings-grid').exists()).toBe(false)
    expect(wrapper.find('.schedule').exists()).toBe(false)
    expect(wrapper.find('figure').exists()).toBe(false)
    await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $100.00 extra each month')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('300')
    await wrapper.get('[data-scenario-id="one-time"] button').trigger('click')
    expect(wrapper.get('.payment-summary').text()).toContain('This preview excludes your extra monthly budget')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
  })

  it('clears a focused zero without generating an invalid-input error or changing the last preview', async () => {
    render()
    await oneTime()
    const summary = wrapper.get('.payment-summary').text()
    const preview = wrapper.emitted('preview')?.at(-1)
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.focus()
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('')
    expect(wrapper.get('#extra-monthly-amount').attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('.payment-summary').text()).toBe(summary)
    expect(wrapper.emitted('preview')?.at(-1)).toBe(preview)
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.blur()
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
  })

  it.each(['-1', '1.234', '1e3', '1,00', '10000000.01'])('rejects invalid monthly amounts without replacing the last valid result: %s', async (value) => {
    render()
    await monthly()
    const result = wrapper.get('.payment-summary').text()
    const field = wrapper.get<HTMLInputElement>('#extra-monthly-amount')
    field.element.focus()
    await field.setValue(value)
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('.payment-summary').text()).toBe(result)
    expect(wrapper.text()).toContain('last valid comparison')
    expect(document.activeElement).toBe(field.element)
  })

  it('focuses an invalid one-time amount on submission', async () => {
    render()
    await oneTime('-1')
    await wrapper.get('.scenario-form').trigger('submit')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
  })

  it('keeps an oversized payment visibly unused instead of redirecting it', async () => {
    render([loan, other])
    await oneTime('2000')
    expect(wrapper.get('.payment-summary').text()).toContain('$975.00 unused; it isn’t moved to another loan')
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $1,025.00 toward Undergraduate loan today')
  })

  it('replaces excluded targets while preserving amounts when loan scope changes', async () => {
    render([loan, other])
    await oneTime('100')
    await monthly('50')
    await wrapper.setProps({ loans: [other] })
    expect(wrapper.find('#extra-payment-target').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('.payment-summary h3').text()).toContain('Graduate loan')
    expect(wrapper.find('.strategy-field').exists()).toBe(false)
  })

  it('recommends the better one-time loan without asking the user to choose a target', async () => {
    render([
      { ...loan, principalCents: 0, accruedInterestCents: 100000, annualRatePercent: 100, monthlyPaymentCents: 1000 },
      { ...other, principalCents: 10000, annualRatePercent: 12, monthlyPaymentCents: 1000 },
    ])
    await oneTime('50')
    expect(wrapper.findAll('select')).toHaveLength(0)
    expect(wrapper.find('.one-time-recommendation').exists()).toBe(false)
    expect(wrapper.get('.payment-summary h3').text()).toContain('Graduate loan')
    expect(wrapper.get('.recommendation-details .recommended').text()).toContain('Graduate loan')
    expect(wrapper.findAll('.recommendation-details tbody tr')).toHaveLength(2)
  })

  it('automatically compares monthly methods and shows where the first extra payment goes', async () => {
    render([
      { ...loan, principalCents: 0, accruedInterestCents: 100000, annualRatePercent: 100, monthlyPaymentCents: 1000 },
      { ...other, principalCents: 10000, annualRatePercent: 12, monthlyPaymentCents: 1000 },
    ])
    await monthly('50')
    expect(wrapper.get('.monthly-recommendation').text()).toContain('$50.00 to Graduate loan')
    expect(wrapper.get('.recommendation-details .recommended').text()).toContain('Smallest balance first')
    await wrapper.get('#extra-monthly-amount').setValue('100')
    expect(wrapper.get('.monthly-recommendation').text()).toContain('$100.00 to Graduate loan')
    expect(wrapper.get('[data-testid="monthly-budget"]').text()).toContain('$20.00 minimums + $100.00 extra = $120.00')
    expect(wrapper.findAll('select')).toHaveLength(0)
  })

  it('shows the cost/time tradeoff instead of claiming the lowest-interest target is also fastest', async () => {
    render([
      { ...loan, accruedInterestCents: 0, annualRatePercent: 24, monthlyPaymentCents: 20000 },
      { ...other, principalCents: 100000, annualRatePercent: 1, monthlyPaymentCents: 1000 },
    ])
    await oneTime('100')
    expect(wrapper.get('.payment-summary h3').text()).toContain('Undergraduate loan')
    expect(wrapper.get('.tradeoff').text()).toBe('An alternative finishes 11 months sooner for $2.85 more interest.')
  })

  it('does not call an incomplete allocation a lowest-cost recommendation', async () => {
    render([{ ...loan, principalCents: 1000000000, annualRatePercent: 100, monthlyPaymentCents: 1 }, other])
    await monthly('0.01')
    expect(wrapper.find('.impact-highlight').exists()).toBe(false)
    expect(wrapper.get('.recommendation-details').text()).toContain('not a lowest-cost recommendation')
    expect(wrapper.find('[data-testid="plan-interest-saved"]').exists()).toBe(false)
  })

  it('shows a payable monthly plan without fabricating savings against an unpaid baseline', async () => {
    render([{ ...loan, monthlyPaymentCents: 0 }])
    await monthly()
    expect(wrapper.find('[data-testid="plan-interest-saved"]').exists()).toBe(false)
    expect(wrapper.find('.impact-highlight').exists()).toBe(false)
    expect(wrapper.get('.payment-summary').text()).toContain('savings aren’t available')
  })

  it('blocks unknown payment history and refreshes today when comparing after midnight', async () => {
    render()
    await oneTime()
    vi.setSystemTime(new Date(2025, 0, 2, 12))
    await oneTime('100')
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).not.toBeNull()
    vi.setSystemTime(new Date(2025, 2, 1, 12))
    await oneTime('200')
    expect(wrapper.get('[role="alert"]').text()).toContain('Update')
    expect(wrapper.text()).toContain('last valid comparison')
  })

  it('clears the preview when both amounts return to zero', async () => {
    render()
    await oneTime()
    await monthly()
    await wrapper.get('#extra-payment-amount').setValue('0')
    await wrapper.get('#extra-monthly-amount').setValue('0')
    expect(wrapper.find('#extra-monthly-amount').exists()).toBe(true)
    expect(wrapper.find('#extra-payment-amount').exists()).toBe(true)
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.findAll('.saving-card')).toHaveLength(2)
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
  })
  it('treats cleared tool inputs as zero immediately', async () => {
    render()
    expect(wrapper.find('.reset-tools').exists()).toBe(false)
    await wrapper.get('#extra-payment-amount').setValue('0')
    await wrapper.get('#extra-monthly-amount').setValue('0')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await oneTime('100')
    await monthly('50')
    expect(wrapper.get('[aria-label="Extra each month ruler"]').attributes('aria-valuenow')).toBe('50')
    const recurring = wrapper.get<HTMLInputElement>('#extra-monthly-amount')
    await recurring.setValue('')
    expect(recurring.attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('.payment-summary h3').text()).not.toContain('extra each month')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await recurring.trigger('blur')
    expect(recurring.element.value).toBe('0')
    await wrapper.get('#extra-payment-amount').setValue('')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
    expect(wrapper.find('.reset-tools').exists()).toBe(false)
  })

  it('solves a payoff month while preserving the one-time payment and cancels pending goals when an amount is edited', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await oneTime('100')
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    expect(wrapper.get('#goal-status').text()).toContain('Calculating')
    await vi.runAllTimersAsync()
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    const preview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { status: string; payoffDate: string } }
    expect(preview.projection.status).toBe('paid-off')
    expect(preview.projection.payoffDate <= '2026-01-31').toBe(true)
    await wrapper.get('[aria-label="Pay off one month earlier"]').trigger('click')
    await wrapper.get('#extra-payment-amount').setValue('0')
    await wrapper.get('#extra-monthly-amount').setValue('0')
    await vi.advanceTimersByTimeAsync(200)
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
  })

  it('shows impossible goal feedback inline without replacing the current amounts', async () => {
    render([{ ...loan, nextPaymentDate: '2028-01-01' }])
    await oneTime('1')
    await wrapper.get('#payoff-goal-month').setValue('2025-02')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toContain('Try a later month')
    expect(wrapper.get('#goal-status').classes()).toContain('sr-only')
    expect(wrapper.get('.goal-error').text()).toContain('Try a later month')
    expect(wrapper.find('.goal-feedback').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1')
    expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).not.toBe('2025-02')
  })

  it('ignores a worker reply after editing an amount has canceled the goal', async () => {
    class GoalWorker {
      static latest: GoalWorker
      onmessage?: (event: { data: unknown }) => void
      onerror?: () => void
      terminate = vi.fn()
      postMessage = vi.fn()
      constructor() { GoalWorker.latest = this }
    }
    vi.stubGlobal('Worker', GoalWorker)
    try {
      render()
      await wrapper.get('#payoff-goal-month').setValue('2025-03')
      await vi.runAllTimersAsync()
      const worker = GoalWorker.latest
      expect(worker.postMessage).toHaveBeenCalledOnce()
      await wrapper.get('#extra-payment-amount').setValue('0')
      await wrapper.get('#extra-monthly-amount').setValue('0')
      expect(worker.terminate).toHaveBeenCalledOnce()
      worker.onmessage?.({ data: { result: { extraMonthlyCents: 99900, payoffDate: '2025-03-01' } } })
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.payment-summary').exists()).toBe(false)
      expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
      expect(wrapper.get('#goal-status').text()).toBe('')
    } finally { vi.unstubAllGlobals() }
  })

  it('reuses a completed worker and immediately previews a new month while its result is pending', async () => {
    class GoalWorker {
      static instances: GoalWorker[] = []
      onmessage?: (event: { data: unknown }) => void
      onerror?: (event: { preventDefault: () => void }) => void
      terminate = vi.fn()
      postMessage = vi.fn()
      constructor() { GoalWorker.instances.push(this) }
    }
    vi.stubGlobal('Worker', GoalWorker)
    try {
      render()
      await wrapper.get('#payoff-goal-month').setValue('2025-04')
      await vi.runAllTimersAsync()
      const worker = GoalWorker.instances[0]!
      worker.onmessage?.({ data: { result: { extraMonthlyCents: 10000, payoffDate: '2025-04-01' } } })
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      await wrapper.get('[aria-label="Pay off one month earlier"]').trigger('click')
      expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe('2025-03')
      await vi.runAllTimersAsync()
      expect(GoalWorker.instances).toHaveLength(1)
      expect(worker.postMessage).toHaveBeenCalledTimes(2)
      expect(worker.postMessage.mock.calls[1]![0].request.extraMonthlyHintCents).toBe(10000)
      expect(worker.terminate).not.toHaveBeenCalled()
      worker.onmessage?.({ data: { result: { extraMonthlyCents: 25000, payoffDate: '2025-03-01' } } })
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      expect(wrapper.get('#goal-status').text()).toBe('')
      expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe('2025-03')
      await monthly('0') // Changes the generation while retaining the idle worker.
      worker.onerror?.({ preventDefault: vi.fn() })
      expect(worker.terminate).toHaveBeenCalledOnce()
      await wrapper.get('#payoff-goal-month').setValue('2025-04')
      await vi.runAllTimersAsync()
      expect(GoalWorker.instances).toHaveLength(2)
    } finally { vi.unstubAllGlobals() }
  })

  it('calculates a goal locally if workers cannot start', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw new Error('Workers unavailable') } })
    try {
      render([{ ...loan, monthlyPaymentCents: 1000 }])
      await wrapper.get('#payoff-goal-month').setValue('2026-01')
      await vi.runAllTimersAsync()
      expect(wrapper.get('#goal-status').text()).toBe('')
      expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
      const preview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
      expect(preview.projection.payoffDate <= '2026-01-31').toBe(true)
    } finally { vi.unstubAllGlobals() }
  })

  it('retries a worker loading error locally and restores the date after an invalid goal', async () => {
    class BrokenWorker {
      onerror?: (event: { preventDefault: () => void }) => void
      terminate = vi.fn()
      postMessage() { setTimeout(() => this.onerror?.({ preventDefault: vi.fn() }), 0) }
    }
    vi.stubGlobal('Worker', BrokenWorker)
    try {
      render([{ ...loan, monthlyPaymentCents: 1000 }])
      const initial = wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value
      await wrapper.get('#payoff-goal-month').setValue('2024-12')
      await wrapper.vm.$nextTick()
      expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe(initial)
      await wrapper.get('#payoff-goal-month').setValue('2026-01')
      await vi.runAllTimersAsync()
      expect(wrapper.get('#goal-status').text()).toBe('')
      expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value <= '2026-01').toBe(true)
      expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    } finally { vi.unstubAllGlobals() }
  })

  it('fills a portfolio-wide one-time payoff and zero monthly extra for the current month', async () => {
    render([loan, other])
    const saved = structuredClone([loan, other])
    await monthly('100')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1525.00')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0.00')
    const preview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { status: string; payoffDate: string; totalPaymentsCents: number } }
    expect(preview.projection).toMatchObject({ status: 'paid-off', payoffDate: '2025-01-01', totalPaymentsCents: 152500 })
    expect(wrapper.emitted('allocations')!.at(-1)![0]).toEqual([{ loanId: loan.id, oneTimeCents: 102500, monthlyCents: 0 }, { loanId: other.id, oneTimeCents: 50000, monthlyCents: 0 }])
    expect(wrapper.get('.payment-summary').text()).toContain('all included loans today')
    expect(wrapper.find('.payment-summary').text()).not.toContain('unused')
    expect([loan, other]).toEqual(saved)
    await wrapper.get('#extra-payment-amount').setValue('bad')
    expect(wrapper.emitted('preview')!.at(-1)![0]).toEqual(preview)
    expect(wrapper.get('.date-warning').text()).toContain('last valid comparison')
    await wrapper.get('#extra-payment-amount').setValue('1600')
    expect(wrapper.get('.payment-summary').text()).toContain('$75.00 unused')
    await monthly('1')
    expect(wrapper.get('.payment-summary').text()).toContain('No recurring payments are needed')
    await wrapper.get('#extra-payment-amount').setValue('100')
    expect(wrapper.get('.payment-summary').text()).not.toContain('all included loans today')
  })

  it('escapes payoff-today mode to a later month and restores the prior one-time amount', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await oneTime('100')
    await monthly('50')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.payment-summary').text()).toContain('across your loan today')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1000.00')
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.payment-summary').text()).not.toContain('across your loan today')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe('2026-01')
  })

  it('recomputes full payoff across loan edits and retains pre-payoff inputs for later escape', async () => {
    render([loan, other])
    await oneTime('100')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1525.00')
    expect(wrapper.get('.payment-summary').text()).toContain('all included loans today')
    // Loan balance changes (e.g. saved edit or midnight interest accrual): full payoff updates portfolio-wide.
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 110000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1625.00')
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $1,625.00 across all included loans today')
    // Even with invalid monthly draft text, a loan edit refreshes the full-payoff quote while keeping the error.
    await monthly('bad')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $1,725.00 across all included loans today')
    expect(wrapper.get('#extra-monthly-amount').attributes('aria-invalid')).toBe('true')
    await monthly('0')
    // Hiding all loans clears the displayed quote but retains full-payoff mode & snapshot when loans return.
    await wrapper.setProps({ loans: [] })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $1,725.00 across all included loans today')
    // Escaping to a later month still restores the original $100 one-time amount.
    await wrapper.get('#payoff-goal-month').setValue('2025-04')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.payment-summary').text()).not.toContain('all included loans today')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
  })

  it('preserves an explicitly selected single-tool plan across loan-only refreshes and invalid drafts', async () => {
    render([loan, other])
    await oneTime('300')
    await monthly('100')
    await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $100.00 extra each month')
    expect(wrapper.get('.payment-summary').attributes('aria-live')).toBeUndefined()
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 110000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $100.00 extra each month')
    await oneTime('bad')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $100.00 extra each month')
    expect(wrapper.get('#extra-payment-amount').attributes('aria-invalid')).toBe('true')
  })

  it('restores pre-payoff inputs and shows feedback if a loan edit pushes full payoff over the $10M limit', async () => {
    render([loan])
    await oneTime('100')
    await monthly('50')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.payment-summary').attributes('aria-live')).toBeUndefined()
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 1_000_000_000 }, { ...other, principalCents: 100_000 }] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('.goal-error').text()).toContain('supported one-time payment limit')
  })

  it('handles invalid pre-payoff snapshots, excluded lump sums, repeated rejected goals, and pending draft edits cleanly', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    // S5: Repeated goal attempts while Pay once is invalid reconcile DateRuler every time.
    const initialMonth = wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value
    await oneTime('bad')
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe(initialMonth)
    await wrapper.get('#payoff-goal-month').setValue('2026-02')
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe(initialMonth)
    // S1: Entering payoff-today while Pay once had an invalid draft normalizes the snapshot so later goals still work.
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    // S2: Excluding Pay once after payoff-today does not silently re-enable the prior lump sum on a later goal.
    await oneTime('100')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('[aria-label="Include one-time payment"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
  })

  it('retains last valid comparison amounts on loan edits when either draft is invalid (regular and full-payoff)', async () => {
    render([loan, other])
    // S4: Pending lump sum change is NOT applied on loan rename while monthly draft is invalid.
    await oneTime('100')
    await monthly('50')
    await monthly('bad')
    await oneTime('400')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed loan' }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toContain('$100.00 toward')
    expect(wrapper.get('.payment-summary h3').text()).not.toContain('$400.00')
    // S3: Invalid one-time draft during full-payoff refreshes against updated loans using last valid quote request.
    await monthly('0')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await oneTime('1600')
    await oneTime('bad')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed again', principalCents: 105000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $1,575.00 across all included loans today')
    expect(wrapper.get('#extra-payment-amount').attributes('aria-invalid')).toBe('true')
    // S3 continued: Balance increase beyond previous payoff quote (including >$10M) falls back to regular comparison,
    // and hiding the extra loan restores full-payoff eligibility across all included loans.
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 200000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.payment-summary').exists()).toBe(true)
    expect(wrapper.get('.payment-summary h3').text()).toContain('$1,600.00')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 1_000_000_000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.payment-summary').exists()).toBe(true)
    expect(wrapper.get('.payment-summary h3').text()).toContain('$1,600.00')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 105000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $1,575.00 across all included loans today')
    // S9 & S13: With full payoff switched off, a regular monthly comparison survives invalid draft + hide-all + show-all.
    await oneTime('100')
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    await monthly('50')
    await monthly('bad')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Loan Renamed', principalCents: 200000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $50.00 extra each month')
    await wrapper.setProps({ loans: [] })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    await wrapper.setProps({ loans: [{ ...loan, name: 'Loan Renamed', principalCents: 200000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $50.00 extra each month')
    // S15: Re-enabling Pay once while monthly draft is still invalid does not turn the $50 monthly comparison into full payoff on loan rename.
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Loan Renamed 2', principalCents: 200000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary h3').text()).toBe('With $50.00 extra each month')
    // S14: A manually entered lump sum covering debt stays intact across current-month -> later-month -> loan rename.
    await monthly('0')
    await oneTime('2000')
    await wrapper.setProps({ loans: [loan, other] })
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.get('#payoff-goal-month').setValue('2025-04')
    await vi.runAllTimersAsync()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('2000.00')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed' }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('2000.00')
    // S16 & S17: After full payoff, invalid monthly + balance increase refreshes quote & stored request,
    // so disabling Pay once and renaming keeps the refreshed payoff quote.
    await wrapper.get('#payoff-goal-month').setValue('2025-01')
    await vi.runAllTimersAsync()
    await monthly('bad')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 150000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $2,025.00 across all included loans today')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed 3', principalCents: 150000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.payment-summary').text()).toContain('Pay $2,025.00 across all included loans today')
    // S18, S21, S22: Goal-compatible allocation runs even when a disabled monthly solves to $0,
    // and survives a name-only edit (including while monthly draft is invalid).
    await wrapper.get('.reset-extras').trigger('click')
    const tradeoffLoans = [
      { ...loan, accruedInterestCents: 0, annualRatePercent: 24, monthlyPaymentCents: 20000 },
      { ...other, principalCents: 100000, annualRatePercent: 1, monthlyPaymentCents: 1000 },
    ]
    await wrapper.setProps({ loans: tradeoffLoans })
    await oneTime('100')
    await monthly('50')
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await wrapper.get('#payoff-goal-month').setValue('2033-01')
    await vi.runAllTimersAsync()
    const goalPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(goalPreview.projection.payoffDate <= '2033-01-31').toBe(true)
    // Toggling off a $0 monthly extra or reformatting an unchanged amount preserves the solved deadline across renames.
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await wrapper.setProps({ loans: [{ ...tradeoffLoans[0]!, name: 'Renamed zero toggle' }, tradeoffLoans[1]!] })
    await wrapper.vm.$nextTick()
    const toggledPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(toggledPreview.projection.payoffDate <= '2033-01-31').toBe(true)
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await monthly('bad')
    await wrapper.setProps({ loans: [{ ...tradeoffLoans[0]!, name: 'Renamed tradeoff loan' }, tradeoffLoans[1]!] })
    await wrapper.vm.$nextTick()
    const renamedPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(renamedPreview.projection.payoffDate <= '2033-01-31').toBe(true)
  })

  it('does not cancel an active goal when focusing and blurring a zero MoneyRuler', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await vi.runAllTimersAsync()
    const solvedMonthly = wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value
    const oneTimeInput = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    oneTimeInput.element.focus()
    oneTimeInput.element.blur()
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#payoff-goal-month').element.value).toBe('2026-01')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe(solvedMonthly)
  })

  it('solves a payoff goal even when extra monthly contains invalid draft text', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await monthly('abc')
    await wrapper.get('#payoff-goal-month').setValue('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
  })

  it('shows Reset extras when active and restores extras, switches, and goal state', async () => {
    render()
    expect(wrapper.find('.reset-extras').exists()).toBe(false)
    await oneTime('100')
    await monthly('50')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.find('.reset-extras').exists()).toBe(true)
    await wrapper.get('.reset-extras').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    expect(wrapper.get('[aria-label="Include one-time payment"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.find('.payment-summary').exists()).toBe(false)
    expect(wrapper.find('.reset-extras').exists()).toBe(false)
  })

  it('shows inline out-of-range feedback when an earlier month is entered', async () => {
    render([{ ...loan, monthlyPaymentCents: 1000 }])
    await wrapper.get('#payoff-goal-month').setValue('2024-12')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.goal-error').text()).toContain('this month or later')
  })

})
