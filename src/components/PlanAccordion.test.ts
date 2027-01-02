import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PlanAccordion from './PlanAccordion.vue'

function mountAccordion(overrides: Partial<InstanceType<typeof PlanAccordion>['$props']> = {}) {
  return mount(PlanAccordion, {
    props: {
      userOneTimeCents: 0,
      userMonthlyCents: 0,
      effectiveMonthlyCents: 0,
      solvedMonthlyCents: null,
      goal: { kind: 'none' },
      goalPayoffDate: null,
      goalFailure: null,
      drafts: { oneTime: { raw: '0' }, monthly: { raw: '0' } },
      isCoveredBudget: false,
      fullPayoffTotalCents: null,
      disabled: false,
      balanceCents: 2_559_500,
      minimumCents: 31_500,
      goalAnchor: '2026-12-30',
      goalMaxMonths: 119,
      currentProjectedPayoffMonth: '2036-11',
      isCalculating: false,
      goalDisabled: false,
      hasValidPlan: false,
      errors: {},
      ...overrides,
    },
  })
}

describe('PlanAccordion', () => {
  it('opens each lip without injecting defaults, enables Done on valid rows, and keeps Clear disabled when empty', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    expect(wrapper.emitted('editOneTime')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="once-custom-input"]').element.value).toBe('')
    expect(wrapper.get<HTMLButtonElement>('[data-testid="once-body-clear"]').element.disabled).toBe(true)
    expect(wrapper.get<HTMLButtonElement>('[data-testid="once-body-done"]').element.disabled).toBe(false)

    // Untouched Done collapses without triggering reveal
    await wrapper.get('[data-testid="once-body-done"]').trigger('click')
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)
    expect(wrapper.emitted('reveal')).toBeUndefined()

    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    expect(wrapper.emitted('setGoal')).toBeUndefined()
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-month-select"]').element.value).toBe('11')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-year-select"]').element.value).toBe('2036')
    expect(wrapper.find('[data-testid="acc-pill-goal"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('distinguishes slider position 0 (Today) from position 1 (current calendar month) and keeps slider unlocked', async () => {
    const wrapper = mountAccordion({
      goal: { kind: 'today' },
      fullPayoffTotalCents: 2_559_500,
      hasValidPlan: true,
    })

    expect(wrapper.get('[data-testid="acc-pill-goal"]').text()).toBe('Today')
    expect(wrapper.find('[data-testid="acc-pill-once"]').exists()).toBe(false)

    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-month-select"]').element.value).toBe('today')
    expect(wrapper.get<HTMLInputElement>('[data-testid="goal-slider"]').element.value).toBe('0')

    // Stepping +1 moves from Today (pos 0) to current calendar month Dec 2026 (pos 1)
    await wrapper.get('[data-testid="goal-next-month"]').trigger('click')
    expect(wrapper.emitted('setGoal')).toEqual([[{ kind: 'by-month', month: '2026-12' }]])

    // Dragging slider to pos 13 (12 months after 2026-12 -> 2027-12) works freely without lock-in
    const goalSlider = wrapper.get<HTMLInputElement>('[data-testid="goal-slider"]')
    await goalSlider.trigger('touchstart')
    goalSlider.element.value = '13'
    await goalSlider.trigger('input')
    expect(wrapper.emitted('setGoal')).toHaveLength(1)
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-year-select"]').element.value).toBe('2027')
    expect(wrapper.get<HTMLSelectElement>('[data-testid="goal-month-select"]').element.value).toBe('12')

    window.dispatchEvent(new Event('touchend'))
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('setGoal')?.[1]).toEqual([{ kind: 'by-month', month: '2027-12' }])

    wrapper.unmount()
  })

  it('highlights goal-solved matching presets, offers Keep $X/mo without date, and shows Back to $X/mo on Goal Clear', async () => {
    const wrapper = mountAccordion({
      userMonthlyCents: 7_500,
      effectiveMonthlyCents: 5_000,
      solvedMonthlyCents: 5_000,
      goal: { kind: 'by-month', month: '2032-10' },
      hasValidPlan: true,
    })

    expect(wrapper.get('[data-testid="acc-pill-month"]').text()).toBe('+$50/mo · from date')
    expect(wrapper.get('[data-testid="acc-pill-goal"]').text()).toBe('Oct 2032')

    // Opening Monthly highlights matching $50 preset (no blanking!) and shows adoption link + Clear monthly & date
    await wrapper.get('[data-testid="acc-toggle-month"]').trigger('click')
    expect(wrapper.get('[data-testid="month-preset-50"]').classes()).toContain('on')
    expect(wrapper.get('[data-testid="adopt-solved-monthly"]').text()).toBe('Keep $50/mo without date')
    expect(wrapper.get('[data-testid="month-body-clear"]').text()).toBe('Clear monthly & date')

    await wrapper.get('[data-testid="adopt-solved-monthly"]').trigger('click')
    expect(wrapper.emitted('adoptSolvedMonthly')).toHaveLength(1)

    // Focusing Monthly during a pending goal update and blurring after settlement without typing must NOT emit editMonthly
    const monthInput = wrapper.get('[data-testid="month-custom-input"]')
    await monthInput.trigger('focus')
    await wrapper.setProps({ effectiveMonthlyCents: 12_500, solvedMonthlyCents: 12_500 })
    await monthInput.trigger('blur')
    expect(wrapper.emitted('editMonthly')).toBeUndefined()

    // Opening Goal shows "Back to $75/mo" restoration hint beside Clear, and Clear keeps row open
    await wrapper.get('[data-testid="acc-toggle-goal"]').trigger('click')
    expect(wrapper.get('[data-testid="goal-restore-hint"]').text()).toBe('Back to $75/mo')
    await wrapper.get('[data-testid="goal-body-clear"]').trigger('click')
    expect(wrapper.emitted('clearGoal')).toHaveLength(1)
    expect(wrapper.find('#acc-body-goal').exists()).toBe(true)

    wrapper.unmount()
  })

  it('keeps row open on Clear, collapses with reveal on Done after an edit, and shows persistent goal failure actions', async () => {
    const wrapper = mountAccordion({
      userOneTimeCents: 30_000,
      hasValidPlan: true,
      goal: { kind: 'by-month', month: '2026-12' },
      goalFailure: { kind: 'impossible', message: 'Cannot reach Dec 2026.' },
    })

    // Failure banner is visible even when all rows are collapsed
    expect(wrapper.get('[data-testid="goal-failure-banner"]').text()).toContain('Cannot reach Dec 2026.')
    expect(wrapper.get('[data-testid="acc-pill-goal"]').text()).toBe('Needs date')

    await wrapper.get('[data-testid="goal-clear-failure"]').trigger('click')
    expect(wrapper.emitted('clearGoal')).toHaveLength(1)

    await wrapper.get('[data-testid="acc-toggle-once"]').trigger('click')
    await wrapper.get('[data-testid="once-body-clear"]').trigger('click')
    expect(wrapper.emitted('clearRow')).toEqual([['one-time']])
    expect(wrapper.find('#acc-body-once').exists()).toBe(true)

    await wrapper.get('[data-testid="once-preset-300"]').trigger('click')
    await wrapper.get('[data-testid="once-body-done"]').trigger('click')
    expect(wrapper.find('#acc-body-once').exists()).toBe(false)
    expect(wrapper.emitted('reveal')).toHaveLength(1)

    wrapper.unmount()
  })

  it('tracks monthly slider drags locally and commits once on release', async () => {
    const wrapper = mountAccordion()

    await wrapper.get('[data-testid="acc-toggle-month"]').trigger('click')
    const slider = wrapper.get<HTMLInputElement>('[data-testid="month-slider"]')
    const fill = wrapper.get('[data-testid="month-slider-fill"]')

    await slider.trigger('touchstart')
    slider.element.value = '10' // $50 preset
    await slider.trigger('input')
    expect(wrapper.emitted('editMonthly')).toBeUndefined()
    expect(wrapper.get('[data-testid="month-preset-50"]').classes()).toContain('on')
    expect(fill.attributes('style')).not.toContain('scaleX(0)')

    slider.element.value = '11' // $55 custom amount
    await slider.trigger('input')
    expect(wrapper.emitted('editMonthly')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('[data-testid="month-custom-input"]').element.value).toBe('$55')

    window.dispatchEvent(new Event('touchend'))
    expect(wrapper.emitted('editMonthly')).toEqual([['55', 'nudge']])

    await wrapper.setProps({ userMonthlyCents: 5_500, effectiveMonthlyCents: 5_500 })
    await slider.trigger('change')
    expect(wrapper.emitted('editMonthly')).toHaveLength(1)

    wrapper.unmount()
  })
})
