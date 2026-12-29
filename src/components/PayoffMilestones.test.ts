import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { buildPayoffMilestonesView } from '../presenters/payoffMilestonesView'
import PayoffMilestones from './PayoffMilestones.vue'

function makeLoans(count: number): LoanRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `loan-${index + 1}`,
    fromExample: false,
    name: `Loan ${index + 1}`,
    type: 'unsubsidized',
    principalCents: (index + 1) * 60_000,
    accruedInterestCents: 0,
    annualRatePercent: 0,
    monthlyPaymentCents: 30_000,
    balanceDate: '2026-01-01',
    nextPaymentDate: '2026-02-01',
  }))
}

describe('PayoffMilestones', () => {
  it('shows first 3 + singular expander + final milestone for 5 dates and highlights collapsed selection without auto-expanding', async () => {
    const portfolio = projectPortfolio(makeLoans(5))!
    const model = buildPayoffMilestonesView({
      effectivePortfolio: portfolio,
      baselinePortfolio: portfolio,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
    })!

    const middleDate = model.items[3]!.date
    const wrapper = mount(PayoffMilestones, {
      attachTo: document.body,
      props: { model, pinnedDate: null },
    })

    expect(wrapper.findAll('.milestone-row')).toHaveLength(4)
    expect(wrapper.get('[data-testid="expand-milestones"]').text()).toContain('Show 1 more milestone')

    await wrapper.setProps({ pinnedDate: middleDate })
    // Does not auto-expand on scrub, but flags that the collapsed group includes the selected date
    expect(wrapper.findAll('.milestone-row')).toHaveLength(4)
    expect(wrapper.get('[data-testid="expand-milestones"]').text()).toContain('Includes selected date · Show 1 more milestone')

    await wrapper.get('[data-testid="expand-milestones"]').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.milestone-row')).toHaveLength(5)
    expect(wrapper.get(`[data-milestone-date="${middleDate}"]`).classes()).toContain('selected')
    expect(document.activeElement).toBe(wrapper.get(`[data-milestone-date="${middleDate}"]`).element)

    await wrapper.get('.milestone-collapse-button').trigger('click')
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('[data-testid="expand-milestones"]').element)
    wrapper.unmount()
  })

  it('emits selectInWindow for in-window milestones and selectOutOfWindow for beyond-chart milestones', async () => {
    const portfolio = projectPortfolio(makeLoans(3))!
    const model = buildPayoffMilestonesView({
      effectivePortfolio: portfolio,
      baselinePortfolio: portfolio,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
      chartEndDate: '2026-04-01',
    })!

    const wrapper = mount(PayoffMilestones, {
      props: { model, pinnedDate: null },
    })

    const rows = wrapper.findAll('.milestone-row')
    await rows[0]!.trigger('click')
    expect(wrapper.emitted('selectInWindow')?.[0]).toEqual([model.items[0]!.date])

    const lastRow = rows.at(-1)!
    expect(lastRow.text()).toContain('View in schedule')
    await lastRow.trigger('click')
    expect(wrapper.emitted('selectOutOfWindow')?.[0]?.[0]).toBe(model.items.at(-1)!.date)
    wrapper.unmount()
  })

  it('renders an unresolved notice when loans do not pay off within the projection limit', () => {
    const loans: LoanRecord[] = [
      ...makeLoans(1),
      { ...makeLoans(1)[0]!, id: 'unpaid', name: 'Growing Loan', monthlyPaymentCents: 0, annualRatePercent: 7 },
    ]
    const portfolio = projectPortfolio(loans)!
    const model = buildPayoffMilestonesView({
      effectivePortfolio: portfolio,
      baselinePortfolio: portfolio,
      recurringExtraEvents: [],
      rollFreedMinimums: false,
      ordinals: {},
    })!

    const wrapper = mount(PayoffMilestones, {
      props: { model, pinnedDate: null },
    })
    expect(wrapper.get('[data-testid="milestones-unresolved"]').text()).toContain('Growing Loan')
    wrapper.unmount()
  })
})
