import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PlanAccordion from './PlanAccordion.vue'

function mountAccordion(overrides: Partial<InstanceType<typeof PlanAccordion>['$props']> = {}) {
  return mount(PlanAccordion, {
    props: {
      cards: [
        { id: 1, kind: 'one-time', amount: '0', enabled: true },
        { id: 2, kind: 'monthly', amount: '0', enabled: true },
      ],
      disabled: false,
      balanceCents: 2_559_500,
      minimumCents: 31_500,
      goalMonth: '',
      displayedGoalMonth: '2036-11',
      noGoalPayoffMonth: '2036-11',
      goalAnchor: '2026-12-30',
      goalMaxMonths: 119,
      goalBusy: false,
      goalStatus: '',
      goalDisabled: false,
      hasFullPayoffQuote: false,
      fullPayoffTotalCents: null,
      errors: {},
      ...overrides,
    },
  })
}

describe('PlanAccordion', () => {
  it('opens each lip without injecting arbitrary default amounts or dates', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="once-custom-input"]').element.value).toBe('')
    expect(wrapper.find('[data-testid="once-body-clear"]').exists()).toBe(false)

    await wrapper.get('[data-testid="acc-toggle-month"]').trigger('click')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)
    expect(wrapper.find('#acc-body-month').exists()).toBe(true)

    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    expect(wrapper.emitted('goal')).toBeUndefined()
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-month-select"]').element.value).toBe('11')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-year-select"]').element.value).toBe('2036')
    expect(wrapper.find('[data-testid="goal-answer"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="acc-pill-goal"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('emits goal when moving earlier and emits clearGoal when returning to the no-goal finish month', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    await wrapper.get('[data-testid="goal-prev-month"]').trigger('click')
    expect(wrapper.emitted('goal')).toEqual([['2036-10']])

    // Moving back to 2036-11 (noGoalPayoffMonth) clears the goal instead of showing "already on track"
    await wrapper.setProps({ goalMonth: '2036-10', displayedGoalMonth: '2036-10', cards: [
      { id: 1, kind: 'one-time', amount: '0', enabled: true },
      { id: 2, kind: 'monthly', amount: '5.00', enabled: true },
    ] })
    expect(wrapper.get('[data-testid="acc-pill-month"]').text()).toBe('+$5/mo · from date')
    expect(wrapper.get('[data-testid="goal-answer"]').text()).toContain('+$5.00/mo')

    await wrapper.get('[data-testid="goal-next-month"]').trigger('click')
    expect(wrapper.emitted('clearGoal')).toHaveLength(1)

    wrapper.unmount()
  })

  it('shows compact active pill and 1-tap clear button on collapsed rows', async () => {
    const wrapper = mountAccordion({
      cards: [
        { id: 1, kind: 'one-time', amount: '300', enabled: true },
        { id: 2, kind: 'monthly', amount: '50', enabled: true },
      ],
    })

    expect(wrapper.get('[data-testid="acc-pill-once"]').text()).toBe('$300')
    expect(wrapper.get('[data-testid="acc-pill-month"]').text()).toBe('+$50/mo')

    await wrapper.get('[data-testid="acc-clear-once"]').trigger('click')
    expect(wrapper.emitted('amount')).toEqual([[1, '0', 'nudge']])

    wrapper.unmount()
  })
})
