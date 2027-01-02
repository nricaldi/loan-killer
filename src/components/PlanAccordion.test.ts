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
      hasValidPlan: false,
      errors: {},
      ...overrides,
    },
  })
}

describe('PlanAccordion', () => {
  it('opens each lip without injecting arbitrary default amounts or dates and mounts disabled Clear/Save actions', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="once-custom-input"]').element.value).toBe('')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="once-body-clear"]').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="once-body-save"]').element.disabled).toBe(true)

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

  it('emits goal when moving earlier, shows standard mint monthly pill, and emits clearGoal on baseline month', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    await wrapper.get('[data-testid="goal-prev-month"]').trigger('click')
    expect(wrapper.emitted('goal')).toEqual([['2036-10']])

    // Moving back to 2036-11 (noGoalPayoffMonth) clears the goal instead of showing "already on track"
    await wrapper.setProps({
      goalMonth: '2036-10',
      displayedGoalMonth: '2036-10',
      hasValidPlan: true,
      cards: [
        { id: 1, kind: 'one-time', amount: '0', enabled: true },
        { id: 2, kind: 'monthly', amount: '5.00', enabled: true },
      ],
    })
    expect(wrapper.get('[data-testid="acc-pill-month"]').text()).toBe('+$5/mo')

    await wrapper.get('[data-testid="goal-next-month"]').trigger('click')
    expect(wrapper.emitted('clearGoal')).toHaveLength(1)

    wrapper.unmount()
  })

  it('shows compact active pills without collapsed clear buttons and collapses with reveal on Save', async () => {
    const wrapper = mountAccordion({
      hasValidPlan: true,
      cards: [
        { id: 1, kind: 'one-time', amount: '300', enabled: true },
        { id: 2, kind: 'monthly', amount: '50', enabled: true },
      ],
    })

    expect(wrapper.get('[data-testid="acc-pill-once"]').text()).toBe('$300')
    expect(wrapper.get('[data-testid="acc-pill-month"]').text()).toBe('+$50/mo')
    expect(wrapper.find('[data-testid="acc-clear-once"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="acc-clear-month"]').exists()).toBe(false)

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    await wrapper.get('[data-testid="once-body-save"]').trigger('click')
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)
    expect(wrapper.emitted('commit')).toHaveLength(1)
    expect(wrapper.emitted('reveal')).toHaveLength(1)

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    await wrapper.get('[data-testid="once-body-clear"]').trigger('click')
    expect(wrapper.emitted('amount')).toEqual([[1, '0', 'nudge']])
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)

    wrapper.unmount()
  })

  it('tracks monthly slider drags locally in real time and commits once on release', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-month"]').trigger('click')
    const slider = wrapper.get<HTMLInputElement>('[data-testid="month-slider"]')
    const fill = wrapper.get('[data-testid="month-slider-fill"]')

    await slider.trigger('touchstart')
    slider.element.value = '10' // $50 preset
    await slider.trigger('input')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.get('[data-testid="month-preset-50"]').classes()).toContain('on')
    expect(fill.attributes('style')).not.toContain('scaleX(0)')

    slider.element.value = '11' // $55 custom amount
    await slider.trigger('input')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="month-custom-input"]').element.value).toBe('$55')

    // Release on window (simulating finger lifting off the slider on iOS Safari)
    window.dispatchEvent(new Event('touchend'))
    expect(wrapper.emitted('amount')).toEqual([[2, '55', 'nudge']])

    // Simulate parent syncing the committed card amount, then trailing native change event must not double-commit
    await wrapper.setProps({
      cards: [
        { id: 1, kind: 'one-time', amount: '0', enabled: true },
        { id: 2, kind: 'monthly', amount: '55', enabled: true },
      ],
    })
    await slider.trigger('change')
    expect(wrapper.emitted('amount')).toHaveLength(1)

    wrapper.unmount()
  })

  it('tracks one-time and payoff-date slider drags live without firing mid-drag work', async () => {
    const wrapper = mountAccordion()

    // One-time slider live tracking
    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    const onceSlider = wrapper.get<HTMLInputElement>('[data-testid="once-slider"]')
    await onceSlider.trigger('pointerdown')
    onceSlider.element.value = '20' // $100 preset
    await onceSlider.trigger('input')
    expect(wrapper.emitted('amount')).toBeUndefined()
    expect(wrapper.get('[data-testid="once-preset-100"]').classes()).toContain('on')
    window.dispatchEvent(new Event('pointerup'))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('amount')).toEqual([[1, '100', 'nudge']])

    // Payoff-date slider live tracking: updates selects live without emitting mid-drag
    await wrapper.setProps({
      goalMonth: '2026-12',
      displayedGoalMonth: '2026-12',
      hasFullPayoffQuote: true,
    })
    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    const goalSlider = wrapper.get<HTMLInputElement>('[data-testid="goal-slider"]')
    await goalSlider.trigger('touchstart')
    goalSlider.element.value = '12' // 12 months from 2026-12 -> 2027-12
    await goalSlider.trigger('input')
    expect(wrapper.emitted('goal')).toBeUndefined()
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-year-select"]').element.value).toBe('2027')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-month-select"]').element.value).toBe('12')

    window.dispatchEvent(new Event('touchend'))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('goal')).toEqual([['2027-12']])

    wrapper.unmount()
  })
})
