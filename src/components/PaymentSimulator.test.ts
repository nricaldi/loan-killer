import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recommendPayments } from '../domain/paymentRecommendations'
import type { LoanRecord } from '../domain/portfolio'
import type { PaymentRecommendationWorkerRequest } from '../workers/paymentRecommendation.worker'
import PaymentSimulator from './PaymentSimulator.vue'

const loan: LoanRecord = {
  id: 'loan-a', fromExample: false, name: 'Undergraduate loan', type: 'unsubsidized',
  principalCents: 100000, accruedInterestCents: 2500, annualRatePercent: 0,
  monthlyPaymentCents: 30000, balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01',
}
const other: LoanRecord = { ...loan, id: 'loan-b', name: 'Graduate loan', principalCents: 50000, accruedInterestCents: 0, monthlyPaymentCents: 25000, nextPaymentDate: '2025-02-15' }
let wrapper: VueWrapper
function render(loans = [loan], allLoans?: LoanRecord[]) {
  wrapper = mount(PaymentSimulator, { props: { loans, allLoans }, attachTo: document.body })
}
async function settle() {
  await vi.advanceTimersByTimeAsync(150)
  await wrapper.vm.$nextTick()
}
async function oneTime(amount = '300', wait = true) {
  await wrapper.get('#extra-payment-amount').setValue(amount)
  if (wait) await settle()
}
async function monthly(amount = '100', wait = true) {
  await wrapper.get('#extra-monthly-amount').setValue(amount)
  if (wait) await settle()
}
async function chooseGoal(month: string) {
  await wrapper.get('#payoff-goal-month').trigger('click')
  const [year, mon] = month.split('-')
  await wrapper.get('#payoff-picker-year').setValue(year!)
  await wrapper.get('#payoff-picker-month').setValue(String(Number(mon!)))
  await wrapper.get('.month-dialog .primary-button').trigger('click')
}
function goalMonthAttr() {
  return wrapper.get('#payoff-goal-month').attributes('data-month') ?? ''
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2025, 0, 1, 12)) })
afterEach(() => { wrapper.unmount(); vi.useRealTimers() })

describe('guided payment exploration', () => {
  it('starts in idle state with action hero above Once, Each month, and Debt-free by', () => {
    render()
    expect(wrapper.find('#extra-payment-amount').exists()).toBe(true)
    expect(wrapper.find('#extra-monthly-amount').exists()).toBe(true)
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.get('#action-heading').text()).toContain('Debt-free')
    expect(wrapper.find('.plan-comparison').exists()).toBe(false)
    expect(wrapper.findAll('#extra-payment [role="slider"]')).toHaveLength(2)
    expect(wrapper.find('[data-testid="balance-chart-plot"][role="slider"]').exists()).toBe(true)
    expect(wrapper.find('input[type="range"]').exists()).toBe(false)

    // Verify control DOM order: Once -> Each month -> Debt-free by
    const html = wrapper.get('#extra-payment').html()
    expect(html.indexOf('Once')).toBeLessThan(html.indexOf('Each month'))
    expect(html.indexOf('Each month')).toBeLessThan(html.indexOf('Debt-free by'))
  })

  it('opens and focuses the chosen control and supports quick amounts immediately via keyboard nudge', async () => {
    render()
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.focus()
    for (let step = 0; step < 5; step++) await wrapper.get('[aria-label="Each month amount"]').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('25')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send your first $25.00 extra to Undergraduate loan')
    expect(wrapper.get('[data-testid="action-plan-footer"]').text()).toContain('Send $25.00 extra to Undergraduate loan')
  })

  it('keeps the settled card layout stable while valid typing is debouncing without flashing invalid-input warnings', async () => {
    render([loan, other])
    await oneTime('150')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send $150.00')

    // Type a new valid amount without settling yet
    await oneTime('250', false)
    const card = wrapper.get('[data-testid="action-card"]')
    expect(card.classes()).toContain('kind-active')
    expect(card.classes()).toContain('is-updating')
    expect(card.attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.action-badge').text()).toBe('Updating…')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send $150.00')
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(true)
    expect(wrapper.find('.action-card-footer').exists()).toBe(true)
    expect(wrapper.find('.date-warning').exists()).toBe(false)
    expect(wrapper.emitted('allocations')?.at(-1)?.[0]).toEqual([])

    // Blur flushes immediately
    await wrapper.get('#extra-payment-amount').trigger('blur')
    expect(wrapper.get('[data-testid="action-card"]').classes()).not.toContain('is-updating')
    expect(wrapper.get('[data-testid="action-card"]').attributes('aria-busy')).toBeUndefined()
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send $250.00')
  })

  it('excludes each payment independently and restores its amount without changing saved loans', async () => {
    render()
    await oneTime('500')
    await monthly('50')
    const combinedText = wrapper.get('[data-testid="action-card"]').text()
    const recurring = wrapper.get('[aria-label="Include extra monthly payment"]')
    const lump = wrapper.get('[aria-label="Include one-time payment"]')
    await recurring.trigger('click')
    expect(recurring.attributes('aria-checked')).toBe('false')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send $500.00 to Undergraduate loan today')
    await lump.trigger('click')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.get('[data-testid="action-card"]').text()).toContain('switched off')
    await recurring.trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send your first $50.00 extra to Undergraduate loan')
    await lump.trigger('click')
    expect(wrapper.get('[data-testid="action-card"]').text()).toBe(combinedText)
    expect(loan.monthlyPaymentCents).toBe(30000)
  })

  it('supports keyboard slider steps and restores a full-payoff simulation after toggling it', async () => {
    render()
    await wrapper.get('[aria-label="Once amount"]').trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('5')
    await wrapper.get('[aria-label="Once amount"]').trigger('keydown', { key: 'ArrowLeft' })
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#payment-plan-heading').text()).toContain('to pay off Undergraduate loan today')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('to pay off Undergraduate loan today')
  })

  it('shows actual one-time savings and emits the matching plan without changing loan records', async () => {
    render()
    await oneTime()
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $300.00 to Undergraduate loan today')
    expect(wrapper.emitted('preview')?.at(-1)?.[1]).toBe('With one-time payment')
    expect(loan.monthlyPaymentCents).toBe(30000)
    expect(loan.principalCents).toBe(100000)
  })

  it('returns to idle baseline when extras reach zero, including after scope changes', async () => {
    render([loan, other])
    await oneTime()
    await oneTime('0')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
    await wrapper.setProps({ loans: [other] })
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.get('[data-testid="action-card"]').text()).not.toContain('Same payoff date')
  })

  it('combines both choices, compares four options, and supports Back to combined from subset preview', async () => {
    render()
    await oneTime()
    await monthly()
    expect(wrapper.findAll('.action-step')).toHaveLength(2)
    expect(wrapper.get('[data-scenario-id="combined"] button').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('[data-scenario-id]')).toHaveLength(4)
    expect(wrapper.findAll('figure')).toHaveLength(1)
    await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send your first $100.00 extra to Undergraduate loan')
    expect(wrapper.get('.subset-banner').text()).toContain('Excluding your $300.00 one-time payment')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('300')
    await wrapper.get('[data-scenario-id="one-time"] button').trigger('click')
    expect(wrapper.get('.subset-banner').text()).toContain('Excluding your $100.00/mo extra')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('100')
    await wrapper.get('.subset-back-button').trigger('click')
    expect(wrapper.find('.subset-banner').exists()).toBe(false)
    expect(wrapper.findAll('.action-step')).toHaveLength(2)
  })

  it('clears a focused zero without generating an invalid-input error or changing the last preview', async () => {
    render()
    await oneTime()
    const headline = wrapper.get('#action-heading').text()
    const preview = wrapper.emitted('preview')?.at(-1)
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.focus()
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('')
    expect(wrapper.get('#extra-monthly-amount').attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('#action-heading').text()).toBe(headline)
    expect(wrapper.emitted('preview')?.at(-1)).toBe(preview)
    wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.blur()
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
  })

  it.each(['-1', '1.234', '1e3', '1,00', '10000000.01'])('rejects invalid monthly amounts and suppresses the send imperative while keeping last valid chart: %s', async (value) => {
    render()
    await monthly()
    const lastPreview = wrapper.emitted('preview')?.at(-1)?.[0]
    const field = wrapper.get<HTMLInputElement>('#extra-monthly-amount')
    field.element.focus()
    await field.setValue(value)
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-invalid')
    expect(wrapper.get('#action-heading').text()).toBe('Check your payment amounts')
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toEqual(lastPreview)
    expect(wrapper.text()).toContain('last valid comparison')
    expect(document.activeElement).toBe(field.element)
  })

  it('focuses an invalid one-time amount on submission', async () => {
    render()
    await oneTime('-1', false)
    await wrapper.get('.scenario-form').trigger('submit')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-invalid')
  })

  it('spills a covering lump sum automatically across all loans and exits smoothly if balances grow above budget', async () => {
    render([loan, other])
    await oneTime('5000')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-full-payoff')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('5,000')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,525.00 across both loans today')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$3,475.00 of your $5,000.00 is left over.')

    // If balance grows above budget, smoothly returns to regular active plan without mutating $5,000
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 600000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('5,000')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
  })

  it('replaces excluded targets while preserving amounts when loan scope changes', async () => {
    render([loan, other])
    await oneTime('100')
    await monthly('50')
    await wrapper.setProps({ loans: [other] })
    expect(wrapper.find('#extra-payment-target').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('[data-testid="action-card"]').text()).toContain('Graduate loan')
    expect(wrapper.find('.strategy-field').exists()).toBe(false)
  })

  it('recommends the better one-time loan without asking the user to choose a target', async () => {
    render([
      { ...loan, principalCents: 0, accruedInterestCents: 100000, annualRatePercent: 100, monthlyPaymentCents: 1000 },
      { ...other, principalCents: 10000, annualRatePercent: 12, monthlyPaymentCents: 1000 },
    ])
    await oneTime('50')
    expect(wrapper.findAll('select')).toHaveLength(0)
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Graduate loan')
    expect(wrapper.get('.recommendation-details .recommended').text()).toContain('Graduate loan')
    expect(wrapper.findAll('.recommendation-details .all-options-list .comparison-row')).toHaveLength(2)
  })

  it('automatically compares monthly methods and shows where the first extra payment goes', async () => {
    render([
      { ...loan, principalCents: 0, accruedInterestCents: 100000, annualRatePercent: 100, monthlyPaymentCents: 1000 },
      { ...other, principalCents: 10000, annualRatePercent: 12, monthlyPaymentCents: 1000 },
    ])
    await monthly('50')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send your first $50.00 extra to Graduate loan')
    expect(wrapper.get('.monthly-recommendation').text()).toContain('$50.00 to Graduate loan')
    expect(wrapper.get('.recommendation-details .recommended').text()).toContain('Smallest balance first')
    await monthly('100')
    expect(wrapper.get('.monthly-recommendation').text()).toContain('$100.00 to Graduate loan')
    expect(wrapper.get('[data-testid="monthly-budget"]').text()).toContain('$20.00 minimums + $100.00 extra = $120.00')
    expect(wrapper.findAll('select')).toHaveLength(0)
  })

  it('shows the cost/time tradeoff in the payment plan card', async () => {
    render([
      { ...loan, accruedInterestCents: 0, annualRatePercent: 24, monthlyPaymentCents: 20000 },
      { ...other, principalCents: 100000, annualRatePercent: 1, monthlyPaymentCents: 1000 },
    ])
    await oneTime('100')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Undergraduate loan')
    expect(wrapper.get('.plan-tradeoff').text()).toBe('An alternative finishes 11 months sooner for $2.85 more interest.')
  })

  it('does not call an incomplete allocation a lowest-cost recommendation', async () => {
    render([{ ...loan, principalCents: 1000000000, annualRatePercent: 100, monthlyPaymentCents: 1 }, other])
    await monthly('0.01')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-incomplete')
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
  })

  it('shows a payable monthly plan without fabricating savings against an unpaid baseline', async () => {
    render([{ ...loan, monthlyPaymentCents: 0 }])
    await monthly()
    expect(wrapper.find('[data-testid="action-interest-saved"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('savings aren’t available')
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
    await oneTime('0')
    await monthly('0')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.findAll('.saving-card')).toHaveLength(2)
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
  })

  it('treats cleared tool inputs as zero immediately', async () => {
    render()
    expect(wrapper.find('.reset-tools').exists()).toBe(false)
    await oneTime('0')
    await monthly('0')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await oneTime('100')
    await monthly('50')
    expect(wrapper.get('[aria-label="Each month amount"]').attributes('aria-valuenow')).toBe('5000')
    const recurring = wrapper.get<HTMLInputElement>('#extra-monthly-amount')
    await recurring.setValue('')
    await settle()
    expect(recurring.attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $100.00 to Undergraduate loan today')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    await recurring.trigger('blur')
    expect(recurring.element.value).toBe('0')
    await wrapper.get('#extra-payment-amount').setValue('')
    await settle()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.emitted('preview')?.at(-1)?.[0]).toBeNull()
  })

  it('solves a payoff month while preserving the one-time payment and cancels pending goals when an amount is edited', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await oneTime('100')
    await chooseGoal('2026-01')
    expect(wrapper.get('#goal-status').text()).toContain('Calculating')
    await vi.runAllTimersAsync()
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    const preview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { status: string; payoffDate: string } }
    expect(preview.projection.status).toBe('paid-off')
    expect(preview.projection.payoffDate <= '2026-01-31').toBe(true)
    await wrapper.get('[aria-label="Pay off one month earlier"]').trigger('click')
    await oneTime('0')
    await monthly('0')
    await vi.advanceTimersByTimeAsync(200)
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
  })

  it('shows impossible goal feedback inline without replacing the current amounts', async () => {
    render([{ ...loan, nextPaymentDate: '2028-01-01' }])
    await oneTime('1')
    await chooseGoal('2025-02')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toContain('Try a later month')
    expect(wrapper.get('#goal-status').classes()).toContain('sr-only')
    expect(wrapper.get('.goal-error').text()).toContain('Try a later month')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1')
    expect(goalMonthAttr()).not.toBe('2025-02')
  })

  it('ignores a worker reply after editing an amount has canceled the goal', async () => {
    class MockWorker {
      static goalLatest: MockWorker
      onmessage?: (event: { data: unknown }) => void
      onerror?: () => void
      terminate = vi.fn()
      postMessage = vi.fn((payload: unknown) => {
        if (this.isComparison) {
          const req = payload as PaymentRecommendationWorkerRequest
          this.onmessage?.({ data: { generation: req.generation, recommendations: recommendPayments(req.loans, req.request) } })
        }
      })
      isComparison: boolean
      constructor(url: URL | string) {
        this.isComparison = String(url).includes('paymentRecommendation')
        if (!this.isComparison) MockWorker.goalLatest = this
      }
    }
    vi.stubGlobal('Worker', MockWorker)
    try {
      render()
      await chooseGoal('2025-03')
      await vi.runAllTimersAsync()
      const worker = MockWorker.goalLatest
      expect(worker.postMessage).toHaveBeenCalledOnce()
      await oneTime('0')
      await monthly('0')
      expect(worker.terminate).toHaveBeenCalledOnce()
      worker.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 99900, payoffDate: '2025-03-01', requestedGoalMonth: '2025-03', isCurrentMonthPayoff: false } } })
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
      expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
      expect(wrapper.get('#goal-status').text()).toBe('')
    } finally { vi.unstubAllGlobals() }
  })

  it('reuses a completed goal worker and immediately previews a new month while its result is pending', async () => {
    class MockWorker {
      static goalInstances: MockWorker[] = []
      onmessage?: (event: { data: unknown }) => void
      onerror?: (event: { preventDefault: () => void }) => void
      terminate = vi.fn()
      postMessage = vi.fn((payload: unknown) => {
        if (this.isComparison) {
          const req = payload as PaymentRecommendationWorkerRequest
          this.onmessage?.({ data: { generation: req.generation, recommendations: recommendPayments(req.loans, req.request) } })
        }
      })
      isComparison: boolean
      constructor(url: URL | string) {
        this.isComparison = String(url).includes('paymentRecommendation')
        if (!this.isComparison) MockWorker.goalInstances.push(this)
      }
    }
    vi.stubGlobal('Worker', MockWorker)
    try {
      render()
      await chooseGoal('2025-04')
      await vi.runAllTimersAsync()
      const worker = MockWorker.goalInstances[0]!
      worker.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 10000, payoffDate: '2025-04-01', requestedGoalMonth: '2025-04', isCurrentMonthPayoff: false } } })
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      await wrapper.get('[aria-label="Pay off one month earlier"]').trigger('click')
      expect(goalMonthAttr()).toBe('2025-03')
      await vi.runAllTimersAsync()
      expect(MockWorker.goalInstances).toHaveLength(1)
      expect(worker.postMessage).toHaveBeenCalledTimes(2)
      expect(worker.terminate).not.toHaveBeenCalled()
      worker.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 25000, payoffDate: '2025-03-01', requestedGoalMonth: '2025-03', isCurrentMonthPayoff: false } } })
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      expect(wrapper.get('#goal-status').text()).toBe('')
      expect(goalMonthAttr()).toBe('2025-03')
      await monthly('0')
      worker.onerror?.({ preventDefault: vi.fn() })
      expect(worker.terminate).toHaveBeenCalledOnce()
      await chooseGoal('2025-04')
      await vi.runAllTimersAsync()
      expect(MockWorker.goalInstances).toHaveLength(2)
    } finally { vi.unstubAllGlobals() }
  })

  it('calculates a goal locally if workers cannot start', async () => {
    vi.stubGlobal('Worker', class { constructor() { throw new Error('Workers unavailable') } })
    try {
      render([{ ...loan, monthlyPaymentCents: 1000 }])
      await chooseGoal('2026-01')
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
      const initial = goalMonthAttr()
      wrapper.findComponent({ name: 'PaymentControls' }).vm.$emit('goal', '2024-12')
      await wrapper.vm.$nextTick()
      expect(goalMonthAttr()).toBe(initial)
      await chooseGoal('2026-01')
      await vi.runAllTimersAsync()
      expect(wrapper.get('#goal-status').text()).toBe('')
      expect(goalMonthAttr() <= '2026-01').toBe(true)
      expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    } finally { vi.unstubAllGlobals() }
  })

  it('fills a portfolio-wide one-time payoff and zero monthly extra for the current month', async () => {
    render([loan, other])
    const saved = structuredClone([loan, other])
    await monthly('100')
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1,525.00')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0.00')
    const preview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { status: string; payoffDate: string; totalPaymentsCents: number } }
    expect(preview.projection).toMatchObject({ status: 'paid-off', payoffDate: '2025-01-01', totalPaymentsCents: 152500 })
    expect(wrapper.emitted('allocations')!.at(-1)![0]).toEqual([
      { loanId: loan.id, oneTimeCents: 102500, monthlyCents: 0 },
      { loanId: other.id, oneTimeCents: 50000, monthlyCents: 0 },
    ])
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,525.00 across both loans today')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).not.toContain('left over')
    expect([loan, other]).toEqual(saved)
    await oneTime('bad', false)
    expect(wrapper.emitted('preview')!.at(-1)![0]).toEqual(preview)
    expect(wrapper.get('.date-warning').text()).toContain('last valid comparison')
    await oneTime('1600')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$75.00 of your $1,600.00 is left over')
    await monthly('1')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('No monthly extra is needed')
    await oneTime('100')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
  })

  it('escapes payoff-today mode to a later month and restores the prior one-time amount', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await oneTime('100')
    await monthly('50')
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#payment-plan-heading').text()).toContain('to pay off Undergraduate loan today')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1,000.00')
    await chooseGoal('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
    expect(goalMonthAttr()).toBe('2026-01')
  })

  it('recomputes full payoff across loan edits and retains pre-payoff inputs for later escape', async () => {
    render([loan, other])
    await oneTime('100')
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1,525.00')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 110000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1,625.00')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,625.00 across both loans today')
    // Even with invalid monthly draft text, a loan edit refreshes the quote while keeping the invalid-draft guard on the hero
    await monthly('bad', false)
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('1,725.00')
    expect(wrapper.get('#extra-monthly-amount').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-invalid')
    await monthly('0')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,725.00 across both loans today')
    // Hiding all loans shows all-hidden recovery and retains full-payoff mode & snapshot when loans return
    await wrapper.setProps({ loans: [], allLoans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-all-hidden')
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other], allLoans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,725.00 across both loans today')
    await chooseGoal('2025-04')
    await vi.runAllTimersAsync()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
  })

  it('preserves an explicitly selected single-tool plan across loan-only refreshes and invalid drafts', async () => {
    render([loan, other])
    await oneTime('300')
    await monthly('100')
    await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send your first $100.00 extra')
    expect(wrapper.get('[data-testid="action-card"]').attributes('aria-live')).toBeUndefined()
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 110000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send your first $100.00 extra')
    await oneTime('bad', false)
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 120000 }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-invalid')
    expect(wrapper.get('#extra-payment-amount').attributes('aria-invalid')).toBe('true')
    expect(wrapper.emitted('preview')!.at(-1)![1]).toBe('With extra monthly payments')
  })

  it('restores pre-payoff inputs and shows feedback if a loan edit pushes full payoff over the $10M limit', async () => {
    render([loan])
    await oneTime('100')
    await monthly('50')
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.setProps({ loans: [{ ...loan, principalCents: 1_000_000_000 }, { ...other, principalCents: 100_000 }] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('50')
    expect(wrapper.get('.goal-error').text()).toContain('supported one-time payment limit')
  })

  it('handles invalid pre-payoff snapshots, excluded lump sums, repeated rejected goals, and pending draft edits cleanly', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    const initialMonth = goalMonthAttr()
    await oneTime('bad', false)
    await chooseGoal('2026-01')
    await wrapper.vm.$nextTick()
    expect(goalMonthAttr()).toBe(initialMonth)
    await chooseGoal('2026-02')
    await wrapper.vm.$nextTick()
    expect(goalMonthAttr()).toBe(initialMonth)
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    await chooseGoal('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    await oneTime('100')
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    await chooseGoal('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('[aria-label="Include one-time payment"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('100')
  })

  it('retains last valid comparison amounts on loan edits when either draft is invalid and preserves covering later goals', async () => {
    render([loan, other])
    await oneTime('100')
    await monthly('50')
    await monthly('bad', false)
    await oneTime('400', false)
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed loan' }, other] })
    await wrapper.vm.$nextTick()
    // Chart preview stays on $100 one-time + $50 monthly, NOT pending $400
    const chartLabel = wrapper.emitted('preview')!.at(-1)![1]
    expect(chartLabel).toBe('With one-time + monthly payments')
    // S14: manually entered covering lump sum stays 2,000.00 across current-month -> later-month -> rename
    await monthly('0')
    await oneTime('2000')
    await wrapper.setProps({ loans: [loan, other] })
    await chooseGoal('2025-01')
    await vi.runAllTimersAsync()
    await chooseGoal('2025-04')
    await vi.runAllTimersAsync()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('2,000')
    await wrapper.setProps({ loans: [{ ...loan, name: 'Renamed' }, other] })
    await wrapper.vm.$nextTick()
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('2,000')
    // S18/S21/S22: Goal-compatible allocation survives zero toggle and name-only edit
    await wrapper.get('.reset-extras').trigger('click')
    const tradeoffLoans = [
      { ...loan, accruedInterestCents: 0, annualRatePercent: 24, monthlyPaymentCents: 20000 },
      { ...other, principalCents: 100000, annualRatePercent: 1, monthlyPaymentCents: 1000 },
    ]
    await wrapper.setProps({ loans: tradeoffLoans })
    await oneTime('100')
    await monthly('50')
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await chooseGoal('2033-01')
    await vi.runAllTimersAsync()
    const goalPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(goalPreview.projection.payoffDate <= '2033-01-31').toBe(true)
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await wrapper.setProps({ loans: [{ ...tradeoffLoans[0]!, name: 'Renamed zero toggle' }, tradeoffLoans[1]!] })
    await wrapper.vm.$nextTick()
    const toggledPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(toggledPreview.projection.payoffDate <= '2033-01-31').toBe(true)
    await wrapper.get('[aria-label="Include extra monthly payment"]').trigger('click')
    await monthly('bad', false)
    await wrapper.setProps({ loans: [{ ...tradeoffLoans[0]!, name: 'Renamed tradeoff loan' }, tradeoffLoans[1]!] })
    await wrapper.vm.$nextTick()
    const renamedPreview = wrapper.emitted('preview')!.at(-1)![0] as { projection: { payoffDate: string } }
    expect(renamedPreview.projection.payoffDate <= '2033-01-31').toBe(true)
  })

  it('does not cancel an active goal when focusing and blurring a zero MoneySliderRow', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await chooseGoal('2026-01')
    await vi.runAllTimersAsync()
    const solvedMonthly = wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value
    const oneTimeInput = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    oneTimeInput.element.focus()
    oneTimeInput.element.blur()
    await wrapper.vm.$nextTick()
    expect(goalMonthAttr()).toBe('2026-01')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe(solvedMonthly)
  })

  it('solves a payoff goal even when extra monthly contains invalid draft text', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await monthly('abc', false)
    await chooseGoal('2026-01')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#goal-status').text()).toBe('')
    expect(Number(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value)).toBeGreaterThan(0)
  })

  it('keeps Reset mounted and enables it when active to restore extras, switches, and goal state', async () => {
    render()
    expect(wrapper.get('.reset-extras').attributes('disabled')).toBeDefined()
    await oneTime('100')
    await monthly('50')
    await wrapper.get('[aria-label="Include one-time payment"]').trigger('click')
    expect(wrapper.get('.reset-extras').attributes('disabled')).toBeUndefined()
    await wrapper.get('.reset-extras').trigger('click')
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('0')
    expect(wrapper.get<HTMLInputElement>('#extra-monthly-amount').element.value).toBe('0')
    expect(wrapper.get('[aria-label="Include one-time payment"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
    expect(wrapper.get('.reset-extras').attributes('disabled')).toBeDefined()
  })

  it('shows inline out-of-range feedback when an earlier month is requested', async () => {
    render([{ ...loan, monthlyPaymentCents: 1000 }])
    wrapper.findComponent({ name: 'PaymentControls' }).vm.$emit('goal', '2024-12')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.goal-error').text()).toContain('this month or later')
  })

  it('recomputes the current entered amount if a payoff goal fails while a comparison was pending (S1)', async () => {
    render([{ ...loan, nextPaymentDate: '2028-01-01' }])
    await oneTime('100')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $100.00 to Undergraduate loan today')
    // Type $250 (debounced, not settled yet) then trigger an impossible goal
    await oneTime('250', false)
    await chooseGoal('2025-02')
    await vi.runAllTimersAsync()
    expect(wrapper.get('.goal-error').text()).toContain('Try a later month')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $250.00 to Undergraduate loan today')
  })

  it('keeps monthly-only comparison selectable when a covering lump sum and monthly extra are both entered', async () => {
    render([loan, other])
    await oneTime('5000')
    await monthly('100')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-full-payoff')
    expect(wrapper.get('[data-scenario-id="combined"] button').text()).toBe('Pay off today ($1,525.00)')
    expect(wrapper.find('[data-scenario-id="one-time"]').exists()).toBe(false)

    // Switch to Extra monthly only without editing any amount — collapsed "Pay off today" row must stay collapsed (S5)!
    await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get('.subset-banner').text()).toContain('Excluding your $5,000.00 one-time payment')
    expect(wrapper.find('[data-scenario-id="one-time"]').exists()).toBe(false)
    expect(wrapper.get('[data-scenario-id="combined"] button').text()).toBe('Pay off today ($1,525.00)')

    // Return cleanly to Pay off today
    await wrapper.get('[data-scenario-id="combined"] button').trigger('click')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-full-payoff')
  })

  it('automatically pays off two $0-minimum loans when cash covers both via spillover', async () => {
    const zeroA: LoanRecord = { ...loan, monthlyPaymentCents: 0 }
    const zeroB: LoanRecord = { ...other, monthlyPaymentCents: 0 }
    render([zeroA, zeroB])
    await oneTime('5000')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-full-payoff')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Pay $1,525.00 across both loans today')
  })

  it('hides the Strategy row for a single loan and applies Rollover ON + Snowball from the Strategy sheet for multi-loan portfolios', async () => {
    render([loan])
    expect(wrapper.find('[data-testid="strategy-trigger"]').exists()).toBe(false)
    wrapper.unmount()

    render([loan, other])
    const trigger = wrapper.get('[data-testid="strategy-trigger"]')
    expect(trigger.text()).toContain('Auto')
    expect(trigger.text()).toContain('Rollover off')

    // Open Strategy sheet, turn Rollover ON at $0 extra, and Apply
    await trigger.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-testid="strategy-dialog"]').exists()).toBe(true)
    await wrapper.get('[data-testid="strategy-rollover-switch"]').trigger('click')
    await wrapper.get('[data-testid="strategy-apply"]').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="strategy-trigger"]').text()).toContain('Rollover on')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Keep paying')

    // Reset restores Auto + Rollover off + idle
    await wrapper.get('.reset-extras').trigger('click')
    expect(wrapper.get('[data-testid="strategy-trigger"]').text()).toContain('Rollover off')
    expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-idle')
  })

  it('hides scenario comparison while goal is busy and recomputes current amounts if goal is canceled without amount change (S6)', async () => {
    render([{ ...loan, principalCents: 100000, accruedInterestCents: 0, annualRatePercent: 6, monthlyPaymentCents: 1000 }])
    await oneTime('100')
    await monthly('50')
    expect(wrapper.find('.plan-comparison').exists()).toBe(true)

    // Type new pending one-time amount ($250), then start a goal
    await oneTime('250', false)
    await chooseGoal('2026-01')
    expect(wrapper.find('.plan-comparison').exists()).toBe(false)

    // Re-enter the same $250 to cancel the in-flight goal without changing effective amount
    await wrapper.get('#extra-payment-amount').setValue('250')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Your two-part payment plan')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$250.00')

    // Out-of-range replacement month while goal is busy also recomputes the current pending amount (S9)
    await oneTime('300', false)
    await chooseGoal('2026-01')
    wrapper.findComponent({ name: 'PaymentControls' }).vm.$emit('goal', '2024-12')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.goal-error').text()).toContain('this month or later')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$300.00')
  })

  it('switches to combined when a failed goal interrupts a newly added monthly extra (A1)', async () => {
    render([{ ...loan, nextPaymentDate: '2028-01-01' }])
    await oneTime('100')
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Send $100.00 to Undergraduate loan today')
    await monthly('50', false)
    await chooseGoal('2025-02')
    await vi.runAllTimersAsync()
    expect(wrapper.get('#payment-plan-heading').text()).toBe('Your two-part payment plan')
    expect(wrapper.get('[data-testid="payment-plan-card"]').text()).toContain('$50.00')
  })

  it('preserves an accepted goal deadline if a replacement goal fails before the first recommendation settles', async () => {
    const recRequests: PaymentRecommendationWorkerRequest[] = []
    const deliverRecs: ((payload: unknown) => void)[] = []
    class StubWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      private isGoal: boolean
      constructor(url: URL) {
        this.isGoal = url.href.includes('payoffGoal')
      }
      postMessage(data: unknown) {
        if (this.isGoal) {
          const { request } = data as { request: { goalMonth: string } }
          setTimeout(() => {
            if (request.goalMonth === '2025-03') {
              this.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 10000, payoffDate: '2025-03-15', requestedGoalMonth: '2025-03', isCurrentMonthPayoff: false } } } as MessageEvent)
            } else {
              this.onmessage?.({ data: { error: 'This date cannot be reached.' } } as MessageEvent)
            }
          }, 0)
        } else {
          recRequests.push(data as PaymentRecommendationWorkerRequest)
          deliverRecs.push(payload => this.onmessage?.({ data: payload } as MessageEvent))
        }
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', StubWorker)
    try {
      render([loan, other])
      // Goal A succeeds, dispatching a recommendation worker request that stays pending
      await chooseGoal('2025-03')
      await vi.runAllTimersAsync()
      expect(recRequests).toHaveLength(1)
      expect(recRequests[0]!.request.payoffBy).toBe('2025-03-31')

      // Before Goal A's recommendation settles, user tries Goal B which fails
      await chooseGoal('2025-02')
      await vi.runAllTimersAsync()
      expect(wrapper.get('.goal-error').text()).toContain('cannot be reached')
      expect(recRequests).toHaveLength(2)
      expect(recRequests[1]!.request.payoffBy).toBe('2025-03-31')

      // Settle the retried recommendation and confirm it resolves cleanly
      const settled = recommendPayments(recRequests[1]!.loans, recRequests[1]!.request)
      deliverRecs.at(-1)?.({ generation: recRequests[1]!.generation, recommendations: settled })
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-testid="action-card"]').classes()).toContain('kind-active')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not restore a cleared goal deadline after selecting a scenario when a later goal fails (S4)', async () => {
    const recRequests: PaymentRecommendationWorkerRequest[] = []
    class StubWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      private isGoal: boolean
      constructor(url: URL) {
        this.isGoal = url.href.includes('payoffGoal')
      }
      postMessage(data: unknown) {
        if (this.isGoal) {
          const { request } = data as { request: { goalMonth: string } }
          setTimeout(() => {
            if (request.goalMonth === '2025-03') {
              this.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 10000, payoffDate: '2025-03-15', requestedGoalMonth: '2025-03', isCurrentMonthPayoff: false } } } as MessageEvent)
            } else {
              this.onmessage?.({ data: { error: 'This date cannot be reached.' } } as MessageEvent)
            }
          }, 0)
        } else {
          const req = data as PaymentRecommendationWorkerRequest
          recRequests.push(req)
          const settled = recommendPayments(req.loans, req.request)
          this.onmessage?.({ data: { generation: req.generation, recommendations: settled } } as MessageEvent)
        }
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', StubWorker)
    try {
      render([loan, other])
      await oneTime('100')
      await chooseGoal('2025-03')
      await vi.runAllTimersAsync()
      expect(recRequests.at(-1)!.request.payoffBy).toBe('2025-03-31')

      // Selecting a scenario clears the accepted goal deadline and recomputes without payoffBy (S5)
      await wrapper.get('[data-scenario-id="monthly"] button').trigger('click')
      expect(recRequests.at(-1)!.request.payoffBy).toBeUndefined()
      expect(wrapper.get('#payment-plan-heading').text()).toContain('Send your first $100.00 extra')

      // A subsequent failed goal does not restore the cleared deadline (S4)
      await chooseGoal('2025-02')
      await vi.runAllTimersAsync()
      expect(recRequests.at(-1)!.request.payoffBy).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the open comparison mounted with focus preserved while a post-goal scenario switch recalculates (S7)', async () => {
    const recRequests: PaymentRecommendationWorkerRequest[] = []
    const deliverRecs: ((payload: unknown) => void)[] = []
    let deferRecs = false
    class StubWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: ErrorEvent) => void) | null = null
      private isGoal: boolean
      constructor(url: URL) {
        this.isGoal = url.href.includes('payoffGoal')
      }
      postMessage(data: unknown) {
        if (this.isGoal) {
          setTimeout(() => {
            this.onmessage?.({ data: { result: { status: 'found', extraMonthlyCents: 10000, payoffDate: '2025-03-15', requestedGoalMonth: '2025-03', isCurrentMonthPayoff: false } } } as MessageEvent)
          }, 0)
        } else {
          const req = data as PaymentRecommendationWorkerRequest
          recRequests.push(req)
          const deliver = (payload: unknown) => this.onmessage?.({ data: payload } as MessageEvent)
          deliverRecs.push(deliver)
          if (!deferRecs) {
            deliver({ generation: req.generation, recommendations: recommendPayments(req.loans, req.request) })
          }
        }
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', StubWorker)
    try {
      render([loan, other])
      await oneTime('100')
      await chooseGoal('2025-03')
      await vi.runAllTimersAsync()

      const details = wrapper.get<HTMLDetailsElement>('.plan-comparison').element
      details.open = true
      const monthlyBtn = wrapper.get<HTMLButtonElement>('[data-scenario-id="monthly"] button')
      monthlyBtn.element.focus()
      deferRecs = true
      await monthlyBtn.trigger('click')

      // While worker runs, comparison stays open, mounted, focused, and marked updating
      expect(wrapper.get<HTMLDetailsElement>('.plan-comparison').element.open).toBe(true)
      expect(document.activeElement).toBe(monthlyBtn.element)
      expect(wrapper.get('[data-testid="extra-payment-results"]').attributes('aria-busy')).toBe('true')
      expect(wrapper.get('.updating-note').text()).toBe('Updating options…')

      // Settle worker and verify comparison remains open with updating cleared
      const last = recRequests.at(-1)!
      deliverRecs.at(-1)?.({ generation: last.generation, recommendations: recommendPayments(last.loans, last.request) })
      await wrapper.vm.$nextTick()
      expect(wrapper.get<HTMLDetailsElement>('.plan-comparison').element.open).toBe(true)
      expect(wrapper.get('[data-testid="extra-payment-results"]').attributes('aria-busy')).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('commits a focused trailing-decimal draft without closing the payoff month picker when opening it', async () => {
    render()
    const input = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    input.element.focus()
    await input.trigger('focus')
    input.element.value = '123.'
    await input.trigger('input')

    await wrapper.get('#payoff-goal-month').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('dialog.month-dialog').exists()).toBe(true)
    expect(input.attributes('aria-invalid')).toBe('true')
  })

  it('shows Rollover only comparison when lump sum and rollover are active with $0 extra monthly (S10)', async () => {
    render([loan, other])
    await oneTime('100')
    await wrapper.get('[data-testid="strategy-trigger"]').trigger('click')
    await wrapper.get('[data-testid="strategy-rollover-switch"]').trigger('click')
    await wrapper.get('[data-testid="strategy-apply"]').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.plan-comparison').exists()).toBe(true)
    const monthlyBtn = wrapper.get('[data-scenario-id="monthly"] button')
    expect(monthlyBtn.text()).toBe('Rollover only')
    await monthlyBtn.trigger('click')
    expect(wrapper.text()).toContain('Excluding your $100.00 one-time payment')
    await wrapper.get('.subset-back-button').trigger('click')
    expect(wrapper.get('#payment-plan-heading').text()).toContain('Send $100.00')
  })
})
