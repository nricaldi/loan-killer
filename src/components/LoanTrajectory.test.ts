import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { daysBetween } from '../domain/dates'
import { comparePaymentScenarios } from '../domain/paymentScenarios'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import BalanceChart from './BalanceChart.vue'
import LoanTrajectory from './LoanTrajectory.vue'

const loans: LoanRecord[] = Array.from({ length: 5 }, (_, index) => ({
  id: `loan-${index}`, name: `Loan ${index + 1}`, type: 'unsubsidized', fromExample: false,
  principalCents: 752_500, accruedInterestCents: 0, annualRatePercent: 0,
  monthlyPaymentCents: 2_500, balanceDate: '2026-10-21', nextPaymentDate: '2026-11-13',
}))

describe('unpaid balance projection', () => {
  it('shows 50 years of growing debt without inventing a payoff or a zero endpoint', () => {
    const portfolio = projectPortfolio([{ ...loans[0]!, principalCents: 1800000, annualRatePercent: 5.5, monthlyPaymentCents: 7500 }])!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    const chart = wrapper.getComponent(BalanceChart)
    const projection = chart.props('projection')
    expect(projection.status).toBe('insufficient-payment')
    expect(projection.schedule.every((payment) => payment.date <= '2076-10-21')).toBe(true)
    expect(chart.props('endPoint')!.date).toBe('2076-10-21')
    expect(chart.props('endPoint')!.balanceCents).toBeGreaterThan(1800000)
    expect(chart.get('desc').text()).toContain('No payoff date is estimated')
    expect(chart.get('desc').text()).not.toContain('reaches zero')
    expect(chart.findAll('.endpoint').at(-1)!.attributes('style')).not.toContain('top: 100%')
    expect(wrapper.find('.repayment-visual').exists()).toBe(false)
    expect(wrapper.find('.repayment-track').exists()).toBe(false)
    wrapper.unmount()
  })

  it('aggregates mixed paid and unpaid loans and accrues through the exact 50-year endpoint', () => {
    const portfolio = projectPortfolio([
      { ...loans[0]!, principalCents: 100000, monthlyPaymentCents: 0, annualRatePercent: 0 },
      { ...loans[1]!, principalCents: 50000, monthlyPaymentCents: 25000, annualRatePercent: 0 },
    ])!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    const chart = wrapper.getComponent(BalanceChart)
    expect(chart.props('initialBalanceCents')).toBe(150000)
    expect(chart.props('projection').schedule.at(-1)!.balanceCents).toBe(100000)
    expect(chart.props('endPoint')).toEqual({ date: '2076-10-21', balanceCents: 100000 })
    expect(chart.get('desc').text()).toContain('$1,000.00 on Oct 21, 2076')
    expect(chart.get('.projection-line').attributes('d')).not.toContain('NaN')
    wrapper.unmount()
  })

  it('includes interest through the horizon when no payment falls within the window', () => {
    const portfolio = projectPortfolio([{ ...loans[0]!, principalCents: 100000, annualRatePercent: 10, monthlyPaymentCents: 0, nextPaymentDate: '2099-01-01' }])!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    const chart = wrapper.getComponent(BalanceChart)
    expect(chart.props('projection').schedule).toHaveLength(0)
    expect(chart.props('endPoint')!.balanceCents).toBe(100000 + Math.round(100000 * 0.1 * daysBetween('2026-10-21', '2076-10-21') / 365))
    expect(chart.get('.projection-line').attributes('d')).not.toContain('NaN')
    wrapper.unmount()
  })

  it('keeps flat zero-interest debt visible and updates an incomplete monthly preview', async () => {
    const records = [{ ...loans[0]!, principalCents: 100000, monthlyPaymentCents: 0 }]
    const portfolio = projectPortfolio(records)!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    expect(wrapper.getComponent(BalanceChart).props('endPoint')!.balanceCents).toBe(100000)
    const result = comparePaymentScenarios(records, { loanId: records[0]!.id, date: records[0]!.balanceDate, oneTimeCents: 0, extraMonthlyCents: 1 })
    const monthly = result.scenarios.find(({ id }) => id === 'monthly')!.portfolio
    await wrapper.setProps({ comparison: { portfolio: monthly, label: 'With extra monthly payments' } })
    expect(wrapper.getComponent(BalanceChart).props('comparison')!.endPoint!.balanceCents).toBeLessThan(100000)
    expect(wrapper.getComponent(BalanceChart).props('projection').schedule.every((payment) => payment.date <= '2076-10-21')).toBe(true)
    wrapper.unmount()
  })
  it('updates the chart comparison while keeping the baseline curve intact, then restores idle state on reset', async () => {
    const records = [{ ...loans[0]!, principalCents: 100000, annualRatePercent: 6, monthlyPaymentCents: 10000 }]
    const portfolio = projectPortfolio(records)!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    expect(wrapper.find('.repayment-visual').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Minimums')
    expect(wrapper.get('[data-testid="chart-legend"]').text()).not.toContain('Your plan')

    const result = comparePaymentScenarios(records, { loanId: records[0]!.id, date: records[0]!.balanceDate, oneTimeCents: 20000, extraMonthlyCents: 5000 })
    const plan = result.scenarios.find(({ id }) => id === 'combined')!.portfolio
    await wrapper.setProps({ comparison: { portfolio: plan, label: 'With extra payments' } })
    expect(wrapper.get('[data-testid="chart-legend"]').text()).toContain('Your plan')
    expect(wrapper.find('.comparison-line').exists()).toBe(true)
    expect(wrapper.get('desc').text()).toContain('With extra payments')

    await wrapper.setProps({ comparison: null })
    expect(wrapper.find('.comparison-line').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chart-legend"]').text()).not.toContain('Your plan')
    wrapper.unmount()
  })

  it('bounds the chart horizon around a paid-off comparison instead of crushing it into 50 years', () => {
    const records = [{ ...loans[0]!, principalCents: 100000, monthlyPaymentCents: 0 }]
    const portfolio = projectPortfolio(records)!
    const result = comparePaymentScenarios(records, { loanId: records[0]!.id, date: records[0]!.balanceDate, oneTimeCents: 0, extraMonthlyCents: 10000 })
    const plan = result.scenarios.find(({ id }) => id === 'monthly')!.portfolio
    const wrapper = mount(LoanTrajectory, { props: { portfolio, comparison: { portfolio: plan, label: 'Monthly' } } })
    const chart = wrapper.getComponent(BalanceChart)
    expect(chart.props('endPoint')!.date).toBe('2027-10-21')
    expect(wrapper.get('.horizon-note').text()).toBe('Showing the first 1 year. A line ending above zero still has a balance.')
    expect(wrapper.get('desc').text()).toContain('No payoff date is estimated')
    expect(wrapper.find('.repayment-visual').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders a zero-interest, same-date plan without NaN widths or positions', () => {
    const portfolio = projectPortfolio([{ ...loans[0]!, principalCents: 10000, monthlyPaymentCents: 10000, nextPaymentDate: loans[0]!.balanceDate }])!
    const wrapper = mount(LoanTrajectory, { props: { portfolio } })
    expect(wrapper.get('desc').text()).toContain('Oct 21, 2026')
    expect(wrapper.html()).not.toContain('NaN')
    wrapper.unmount()
  })

  it('pins the chart when tapping a milestone and clears the pin on scenario change', async () => {
    const twoLoans: LoanRecord[] = [
      { ...loans[0]!, id: 'first', name: 'Loan A', principalCents: 60_000, monthlyPaymentCents: 30_000, annualRatePercent: 0 },
      { ...loans[1]!, id: 'second', name: 'Loan B', principalCents: 150_000, monthlyPaymentCents: 30_000, annualRatePercent: 0 },
    ]
    const portfolio = projectPortfolio(twoLoans)!
    const wrapper = mount(LoanTrajectory, { attachTo: document.body, props: { portfolio } })

    const firstMilestone = wrapper.findAll('.milestone-row')[0]!
    await firstMilestone.trigger('click')
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).not.toContain('is-hidden')

    const result = comparePaymentScenarios(twoLoans, { loanId: twoLoans[0]!.id, date: twoLoans[0]!.balanceDate, oneTimeCents: 10_000, extraMonthlyCents: 0 })
    const oneTimePlan = result.scenarios.find(({ id }) => id === 'one-time')!.portfolio
    await wrapper.setProps({ comparison: { portfolio: oneTimePlan, label: 'With one-time payment' } })
    expect(wrapper.get('[data-testid="chart-inspect-header"]').classes()).toContain('is-hidden')
    wrapper.unmount()
  })

  it('scrolls the enclosing dialog container instead of window when a milestone reveals an obscured chart', async () => {
    const twoLoans: LoanRecord[] = [
      { ...loans[0]!, id: 'first', name: 'Loan A', principalCents: 60_000, monthlyPaymentCents: 30_000, annualRatePercent: 0 },
      { ...loans[1]!, id: 'second', name: 'Loan B', principalCents: 150_000, monthlyPaymentCents: 30_000, annualRatePercent: 0 },
    ]
    const portfolio = projectPortfolio(twoLoans)!
    const scrollHost = document.createElement('div')
    scrollHost.setAttribute('data-scroll-container', '')
    document.body.appendChild(scrollHost)

    const scrollBySpy = vi.fn()
    scrollHost.scrollBy = scrollBySpy
    vi.spyOn(scrollHost, 'getBoundingClientRect').mockReturnValue({
      top: 100, bottom: 500, left: 0, right: 400, width: 400, height: 400, x: 0, y: 100, toJSON: () => ({}),
    })

    const wrapper = mount(LoanTrajectory, { attachTo: scrollHost, props: { portfolio } })
    const chartPanel = wrapper.get('.chart-panel').element as HTMLElement
    const panelRect = vi.spyOn(chartPanel, 'getBoundingClientRect')

    // Case 1: chart top obscured behind dialog header -> scroll container up by -68px (40 - 108)
    panelRect.mockReturnValue({
      top: 40, bottom: 320, left: 0, right: 368, width: 368, height: 280, x: 0, y: 40, toJSON: () => ({}),
    })
    await wrapper.findAll('.milestone-row')[0]!.trigger('click')
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: -68, behavior: 'smooth' })

    // Case 2: chart already fully visible inside dialog body -> no scroll
    scrollBySpy.mockClear()
    panelRect.mockReturnValue({
      top: 112, bottom: 392, left: 0, right: 368, width: 368, height: 280, x: 0, y: 112, toJSON: () => ({}),
    })
    await wrapper.findAll('.milestone-row')[1]!.trigger('click')
    expect(scrollBySpy).not.toHaveBeenCalled()

    // Case 3: chart taller than container -> align top to container top + 8px clearance
    panelRect.mockReturnValue({
      top: 150, bottom: 620, left: 0, right: 368, width: 368, height: 470, x: 0, y: 150, toJSON: () => ({}),
    })
    await wrapper.findAll('.milestone-row')[0]!.trigger('click')
    expect(scrollBySpy).toHaveBeenLastCalledWith({ top: 42, behavior: 'smooth' })

    wrapper.unmount()
    scrollHost.remove()
  })
})
