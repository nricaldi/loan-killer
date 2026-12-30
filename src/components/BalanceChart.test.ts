import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { projectLoan, type Loan } from '../domain/loan'
import { projectPortfolio } from '../domain/portfolio'
import BalanceChart from './BalanceChart.vue'

const loan: Loan = {
  name: 'Direct loan',
  type: 'unsubsidized',
  principalCents: 100_000,
  accruedInterestCents: 2_500,
  annualRatePercent: 0,
  monthlyPaymentCents: 30_000,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-02-01',
}

describe('payoff comparison chart', () => {
  it('draws the extra payment as an immediate vertical drop at x = 0 on the nice Y-axis scale', () => {
    const baseline = projectLoan(loan)
    const scenario = projectLoan(loan, { date: loan.balanceDate, amountCents: 30_000 })
    if (baseline.status !== 'paid-off' || scenario.status !== 'paid-off') throw new Error('Expected payoff')
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: baseline,
        comparison: { projection: scenario, label: 'With one-time payment' },
      },
    })
    const comparisonPath = wrapper.get('.comparison-line').attributes('d') ?? ''
    // Scale rounds $1,025 up to $1,200 (step $300): initial $1,025 -> y = (1 - 1025/1200)*220 = 32.08; after $300 -> $725 -> y = 87.08
    expect(comparisonPath).toContain('M0.00,32.08 L0.00,87.08')
    expect(comparisonPath).toContain('L540.00,220.00 L720.00,220.00')
    expect(wrapper.get('.comparison-endpoint').attributes('style')).toContain('left: 75%')
    expect(wrapper.get('svg').text()).toContain('reaches zero on Apr 1, 2025')
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Your plan')
    expect(wrapper.find('figcaption').exists()).toBe(false)
    // Uniform whole-dollar Y-axis ticks below $10k (never mixes $1.2k with $900)
    expect(wrapper.findAll('.y-labels span').map((s) => s.text())).toEqual(['$1,200', '$900', '$600', '$300', '$0'])
    wrapper.unmount()
  })

  it('shows the inline legend and explore cue in the reserved header without repeating the hero payoff date or time pill', () => {
    const baseline = projectLoan(loan)
    const scenario = projectLoan(loan, { date: loan.balanceDate, amountCents: 30_000 })
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: baseline,
        comparison: { projection: scenario, label: 'With one-time payment' },
      },
    })
    expect(wrapper.find('[data-testid="payoff-date"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="plan-time-saved"]').exists()).toBe(false)
    expect(wrapper.find('.payoff-label').exists()).toBe(false)
    expect(wrapper.get('desc').text()).toContain('May 1, 2025')
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Minimums')
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Your plan')
    expect(wrapper.find('.explore-cue').text()).toBe('Drag to explore')
    wrapper.unmount()
  })

  it('notes a payoff beyond the chart without attaching a false endpoint', () => {
    const incomplete = { status: 'insufficient-payment' as const, schedule: [] }
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: incomplete,
        endPoint: { date: '2075-01-01', balanceCents: 102_500 },
        payoffDate: '2080-01-01',
      },
    })
    expect(wrapper.find('.payoff-label').exists()).toBe(false)
    expect(wrapper.get('[data-testid="payoff-beyond-chart"]').text()).toBe('Payoff falls beyond this chart.')
    wrapper.unmount()
  })

  it('uses the later payoff date as the shared time axis', () => {
    const baseline = projectLoan(loan)
    const scenario = projectLoan(loan, { date: loan.balanceDate, amountCents: 30_000 })
    if (baseline.status !== 'paid-off' || scenario.status !== 'paid-off') throw new Error('Expected payoff')
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: scenario,
        comparison: { projection: baseline, label: 'Minimum payments only' },
      },
    })
    expect(wrapper.findAll('.date-labels span').at(-1)?.text()).toBe('May 2025')
    expect(wrapper.get('.projection-line').attributes('d')).toContain('L540.00,220.00')
    expect(wrapper.get('.comparison-endpoint').attributes('style')).toContain('left: 100%')
    wrapper.unmount()
  })

  it('computes the X-axis midpoint chronologically instead of by schedule point index', () => {
    const uneven = {
      status: 'paid-off' as const,
      payoffDate: '2029-01-01',
      paymentCount: 5,
      futureInterestCents: 0,
      remainingInterestCents: 0,
      totalPaymentsCents: 100_000,
      schedule: [
        { kind: 'scheduled' as const, date: '2025-02-01', paymentCents: 20_000, newInterestCents: 0, interestPaidCents: 0, principalPaidCents: 20_000, principalCents: 80_000, accruedInterestCents: 0, balanceCents: 80_000 },
        { kind: 'scheduled' as const, date: '2025-03-01', paymentCents: 20_000, newInterestCents: 0, interestPaidCents: 0, principalPaidCents: 20_000, principalCents: 60_000, accruedInterestCents: 0, balanceCents: 60_000 },
        { kind: 'scheduled' as const, date: '2025-04-01', paymentCents: 20_000, newInterestCents: 0, interestPaidCents: 0, principalPaidCents: 20_000, principalCents: 40_000, accruedInterestCents: 0, balanceCents: 40_000 },
        { kind: 'scheduled' as const, date: '2025-05-01', paymentCents: 20_000, newInterestCents: 0, interestPaidCents: 0, principalPaidCents: 20_000, principalCents: 20_000, accruedInterestCents: 0, balanceCents: 20_000 },
        { kind: 'scheduled' as const, date: '2029-01-01', paymentCents: 20_000, newInterestCents: 0, interestPaidCents: 0, principalPaidCents: 20_000, principalCents: 0, accruedInterestCents: 0, balanceCents: 0 },
      ],
    }
    const wrapper = mount(BalanceChart, {
      props: { balanceDate: '2025-01-01', initialBalanceCents: 100_000, projection: uneven },
    })
    expect(wrapper.get('.midpoint-label').text()).toBe('Jan 2027')
    wrapper.unmount()
  })

  it('supports keyboard scrubbing, prev/next/clear controls, and Escape dismissal with exact cents', async () => {
    const baselinePortfolio = projectPortfolio([{ ...loan, id: 'l1', fromExample: false }])!
    const scenarioProj = projectLoan(loan, { date: loan.balanceDate, amountCents: 30_000 })
    const comparisonPortfolio = { ...baselinePortfolio, loans: [{ loan: baselinePortfolio.loans[0]!.loan, projection: scenarioProj }], projection: scenarioProj }

    const wrapper = mount(BalanceChart, {
      attachTo: document.body,
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: baselinePortfolio.projection,
        baselinePortfolio,
        comparison: {
          projection: scenarioProj,
          label: 'With one-time payment',
          portfolio: comparisonPortfolio,
        },
      },
    })

    const plot = wrapper.get('[data-testid="balance-chart-plot"]')
    expect(plot.attributes('role')).toBe('slider')
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).toContain('is-hidden')

    await plot.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).not.toContain('is-hidden')
    expect(wrapper.get('[data-testid="chart-inspect-date"]').text()).toBe('Jan 1, 2025')
    expect(wrapper.get('[data-testid="chart-inspect-primary"]').text()).toBe('$725.00')
    expect(wrapper.get('[data-testid="chart-inspect-baseline"]').text()).toBe('$1,025.00')
    expect(wrapper.find('.inspection-guide').exists()).toBe(true)

    await wrapper.get('[data-testid="chart-next-stop"]').trigger('click')
    expect(wrapper.get('[data-testid="chart-inspect-date"]').text()).toBe('Jan 31, 2025')
    // 0% loan stays strictly flat on Jan 31 (no false linear interpolation)
    expect(wrapper.get('[data-testid="chart-inspect-primary"]').text()).toBe('$725.00')
    expect(wrapper.get('[data-testid="chart-inspect-baseline"]').text()).toBe('$1,025.00')

    await plot.trigger('keydown', { key: 'End' })
    expect(wrapper.get('[data-testid="chart-inspect-primary"]').text()).toBe('$0.00')
    expect(wrapper.get('[data-testid="chart-inspect-baseline"]').text()).toBe('$0.00')

    await wrapper.get('[data-testid="chart-clear-selection"]').trigger('click')
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).toContain('is-hidden')
    expect(document.activeElement).toBe(plot.element)
    wrapper.unmount()
  })

  it('disables slider interaction on a single-date domain while still honoring and clearing an explicit pin', async () => {
    const sameDay = projectLoan({ ...loan, monthlyPaymentCents: 102_500, nextPaymentDate: loan.balanceDate })
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: sameDay,
        pinnedDate: loan.balanceDate,
      },
    })
    expect(wrapper.get('[data-testid="balance-chart-plot"]').attributes('role')).toBeUndefined()
    expect(wrapper.find('.explore-cue').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).not.toContain('is-hidden')
    expect(wrapper.get('[data-testid="chart-inspect-primary"]').text()).toBe('$0.00')

    await wrapper.get('[data-testid="chart-clear-selection"]').trigger('click')
    expect(wrapper.emitted('update:pinnedDate')?.at(-1)).toEqual([null])
    wrapper.unmount()
  })
})

describe('incomplete comparison curves', () => {
  it('ends an unpaid extra-payment curve at its real balance rather than drawing it to zero', () => {
    const baseline = projectLoan({ ...loan, monthlyPaymentCents: 0 })
    const scenario = projectLoan({ ...loan, monthlyPaymentCents: 1 })
    const wrapper = mount(BalanceChart, {
      props: {
        balanceDate: loan.balanceDate,
        initialBalanceCents: 102_500,
        projection: { ...baseline, schedule: baseline.schedule.slice(0, 600) },
        comparison: { projection: { ...scenario, schedule: scenario.schedule.slice(0, 600) }, label: 'With extra payments' },
      },
    })
    expect(wrapper.get('.comparison-line').attributes('d')).not.toContain('L720.00,220.00')
    expect(wrapper.get('.comparison-endpoint').attributes('style')).not.toContain('top: 100%')
    expect(wrapper.get('desc').text()).not.toContain('reaches zero')
    expect(wrapper.find('.inspection-details').exists()).toBe(false)
    wrapper.unmount()
  })
})
