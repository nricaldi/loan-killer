import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import PayoffDateControl from './PayoffDateControl.vue'

describe('PayoffDateControl', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2025, 0, 15, 12))
  })

  afterEach(() => {
    document.body.style.overflow = ''
    vi.useRealTimers()
  })

  it('accumulates rapid earlier clicks while busy and reconciles to achieved month on settle', async () => {
    const wrapper = mount(PayoffDateControl, {
      props: { month: '2026-06', anchor: '2025-01-01', maxMonths: 36, busy: false, status: '', disabled: false },
    })

    const earlier = wrapper.get('[aria-label="Pay off one month earlier"]')
    await earlier.trigger('click')
    expect(wrapper.emitted('goal')?.[0]).toEqual(['2026-05'])
    expect(wrapper.get('#payoff-goal-month').text()).toContain('May 2026')

    await wrapper.setProps({ busy: true })
    await earlier.trigger('click')
    expect(wrapper.emitted('goal')?.[1]).toEqual(['2026-04'])
    expect(wrapper.get('#payoff-goal-month').text()).toContain('Apr 2026')

    // Stale incoming month while busy must not overwrite pending draft
    await wrapper.setProps({ month: '2026-05' })
    expect(wrapper.get('#payoff-goal-month').text()).toContain('Apr 2026')

    // Settled achieved month reconciles
    await wrapper.setProps({ month: '2026-03', busy: false })
    await wrapper.vm.$nextTick()
    expect(wrapper.get('#payoff-goal-month').text()).toContain('Mar 2026')
  })

  it('restores achieved month when goal calculation fails', async () => {
    const wrapper = mount(PayoffDateControl, {
      props: { month: '2026-06', anchor: '2025-01-01', maxMonths: 36, busy: false, status: '', disabled: false },
    })
    await wrapper.get('[aria-label="Pay off one month earlier"]').trigger('click')
    expect(wrapper.get('#payoff-goal-month').text()).toContain('May 2026')

    await wrapper.setProps({ status: 'Not reachable within limit.', busy: false })
    expect(wrapper.get('#payoff-goal-month').text()).toContain('Jun 2026')
  })

  it('supports empty baseline projection with Choose month placeholder and min(120, maxMonths) origin', async () => {
    const wrapper = mount(PayoffDateControl, {
      props: { month: '', anchor: '2025-01-01', maxMonths: 600, busy: false, status: '', disabled: false },
    })

    expect(wrapper.get('#payoff-goal-month').text()).toContain('Choose month')
    const earlier = wrapper.get('[aria-label="Pay off one month earlier"]')
    expect(earlier.attributes('disabled')).toBeUndefined()

    await earlier.trigger('click')
    // min(120, 600) - 1 = 119 months from 2025-01 -> 2034-12
    expect(wrapper.emitted('goal')?.[0]).toEqual(['2034-12'])
  })

  it('opens a transactional dialog picker, filters boundary months, clamps year switches, and emits once on Apply', async () => {
    const wrapper = mount(PayoffDateControl, {
      props: { month: '2026-05', anchor: '2025-06-01', maxMonths: 14, busy: false, status: '', disabled: false },
      attachTo: document.body,
    })

    await wrapper.get('#payoff-goal-month').trigger('click')
    expect(wrapper.find('dialog.month-dialog').exists()).toBe(true)

    const yearSelect = wrapper.get<HTMLSelectElement>('#payoff-picker-year')
    const monthSelect = wrapper.get<HTMLSelectElement>('#payoff-picker-month')

    // Changing to partial boundary year 2025 (min month = June / 6) clamps May (5) -> June (6)
    await yearSelect.setValue('2025')
    expect(monthSelect.findAll('option').map(o => o.element.value)).toEqual(['6', '7', '8', '9', '10', '11', '12'])
    expect(monthSelect.element.value).toBe('6')
    expect(wrapper.emitted('goal')).toBeUndefined()

    // Incoming achieved month while dialog is open must not overwrite user's draft
    await wrapper.setProps({ month: '2026-08' })
    expect(yearSelect.element.value).toBe('2025')
    expect(monthSelect.element.value).toBe('6')

    // Apply emits one goal request and closes dialog
    await wrapper.get('.month-dialog .primary-button').trigger('click')
    expect(wrapper.emitted('goal')).toEqual([['2025-06']])
    expect(wrapper.find('dialog.month-dialog').exists()).toBe(false)
    wrapper.unmount()
  })

  it('enables Pay off today only when today is within [anchor, maxMonth]', async () => {
    // Future balance date -> anchor is 2025-04 > today (2025-01) -> Pay off today hidden
    const futureWrapper = mount(PayoffDateControl, {
      props: { month: '2026-01', anchor: '2025-04-01', maxMonths: 24, busy: false, status: '', disabled: false },
    })
    await futureWrapper.get('#payoff-goal-month').trigger('click')
    expect(futureWrapper.find('.payoff-today-button').exists()).toBe(false)
    futureWrapper.unmount()

    // Current anchor -> Pay off today visible and emits current month
    const currentWrapper = mount(PayoffDateControl, {
      props: { month: '2026-01', anchor: '2025-01-01', maxMonths: 24, busy: false, status: '', disabled: false },
    })
    await currentWrapper.get('#payoff-goal-month').trigger('click')
    await currentWrapper.get('.payoff-today-button').trigger('click')
    expect(currentWrapper.emitted('goal')).toEqual([['2025-01']])
    currentWrapper.unmount()
  })

  it('renders optically centered SVG chevrons on stepper buttons without leaking text glyphs', () => {
    const wrapper = mount(PayoffDateControl, {
      props: { month: '2036-09', anchor: '2025-01-01', maxMonths: 240, busy: false, status: '', disabled: false },
    })

    const left = wrapper.get('[aria-label="Pay off one month earlier"]')
    const right = wrapper.get('[aria-label="Pay off one month later"]')
    expect(left.find('svg.seg-chevron').exists()).toBe(true)
    expect(right.find('svg.seg-chevron').exists()).toBe(true)
    expect(left.text()).toBe('')
    expect(right.text()).toBe('')
    expect(wrapper.get('#payoff-goal-month').find('svg.date-caret').exists()).toBe(true)
  })
})
