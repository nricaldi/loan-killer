import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { buildSliderSteps } from '../domain/sliderScale'
import MoneySliderRow from './MoneySliderRow.vue'

describe('MoneySliderRow', () => {
  const steps = buildSliderSteps(2_500_000)

  it('formats thousands when unfocused and reveals raw value on focus', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '1500.5',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: false,
      },
      attachTo: document.body,
    })

    const input = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    expect(input.element.value).toBe('1,500.50')

    await input.trigger('focus')
    expect(input.element.value).toBe('1500.5')

    await input.trigger('blur')
    expect(input.element.value).toBe('1,500.50')
    wrapper.unmount()
  })

  it('holds trailing decimal drafts while focused without flashing invalid, syncs valid prefix, and commits invalid on blur', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '500',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: true,
      },
    })

    const input = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    await input.trigger('focus')
    // Paste "123." over "$500" while goalBusy is true
    input.element.value = '123.'
    await input.trigger('input')

    // Emits valid prefix "123" to cancel busy goal and avoid invalid hero jump, while keeping "123." shown
    expect(wrapper.emitted('change')?.at(-1)).toEqual(['123', 'input'])
    expect(input.element.value).toBe('123.')
    expect(input.attributes('aria-invalid')).toBe('false')

    // Blurring unfinished "123." rejects it on commit
    await input.trigger('blur')
    expect(wrapper.emitted('change')?.at(-1)).toEqual(['123.', 'blur'])
  })

  it('immediately rejects out-of-range trailing decimals like 10000001.', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '500',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: false,
      },
    })

    const input = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    await input.trigger('focus')
    input.element.value = '10000001.'
    await input.trigger('input')

    expect(wrapper.emitted('change')?.at(-1)).toEqual(['10000001.', 'input'])
  })

  it('retains last valid slider position when an invalid draft is entered', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '500',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: false,
      },
    })

    expect(wrapper.get('[role="slider"]').attributes('aria-valuenow')).toBe('50000')
    await wrapper.setProps({ value: 'abc' })
    expect(wrapper.get('#extra-payment-amount').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="slider"]').attributes('aria-valuenow')).toBe('50000')
    expect(wrapper.get('[role="slider"]').classes()).toContain('subdued')
  })

  it('previews full-payoff drags locally without emitting edits when returning to origin', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '36296.46',
        enabled: true,
        disabled: false,
        steps: buildSliderSteps(10_000_000),
        hasFullPayoffQuote: true,
        goalBusy: false,
      },
    })

    const slider = wrapper.findComponent({ name: 'CompactSlider' })
    slider.vm.$emit('dragStart')
    slider.vm.$emit('dragMove', 2_000_000)
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('change')).toBeUndefined()
    expect(wrapper.emitted('dragging')?.at(-1)).toEqual([true])
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('20,000')

    // Return to exact starting cents and release -> zero AmountEdited emitted
    slider.vm.$emit('dragEnd', 3_629_646, false)
    await wrapper.vm.$nextTick()
    expect(wrapper.emitted('change')).toBeUndefined()
    expect(wrapper.emitted('dragging')?.at(-1)).toEqual([false])
    expect(wrapper.get<HTMLInputElement>('#extra-payment-amount').element.value).toBe('36,296.46')
  })

  it('commits a genuinely changed full-payoff drag once on release', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '36296.46',
        enabled: true,
        disabled: false,
        steps: buildSliderSteps(10_000_000),
        hasFullPayoffQuote: true,
        goalBusy: false,
      },
    })

    const slider = wrapper.findComponent({ name: 'CompactSlider' })
    slider.vm.$emit('dragStart')
    slider.vm.$emit('dragMove', 1_000_000)
    slider.vm.$emit('dragEnd', 1_000_000, true)
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('change')).toEqual([['10000', 'nudge']])
    expect(wrapper.emitted('dragging')).toEqual([[true], [false]])
  })

  it('stops the active slider session when an authoritative update invalidates a full-payoff preview', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '36296.46',
        enabled: true,
        disabled: false,
        steps: buildSliderSteps(10_000_000),
        hasFullPayoffQuote: true,
        goalBusy: false,
      },
      attachTo: document.body,
    })

    const sliderEl = wrapper.get('[role="slider"]').element as HTMLElement
    const trackWrap = sliderEl.querySelector<HTMLElement>('.slider-track-wrap')!
    trackWrap.getBoundingClientRect = () => ({
      left: 0, right: 324, top: 0, bottom: 24, width: 324, height: 24, x: 0, y: 0, toJSON: () => ({}),
    })

    const down = new Event('pointerdown', { bubbles: true }) as PointerEvent
    Object.defineProperties(down, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, button: { value: 0 }, clientX: { value: 240 }, clientY: { value: 12 } })
    sliderEl.dispatchEvent(down)

    const move1 = new Event('pointermove', { bubbles: true }) as PointerEvent
    Object.defineProperties(move1, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, clientX: { value: 180 }, clientY: { value: 12 } })
    window.dispatchEvent(move1)

    // External authoritative update invalidates full-payoff quote mid-drag
    await wrapper.setProps({ hasFullPayoffQuote: false, value: '1000' })

    // Subsequent pointermove/pointerup must NOT emit stale deferred edits
    const move2 = new Event('pointermove', { bubbles: true }) as PointerEvent
    Object.defineProperties(move2, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, clientX: { value: 100 }, clientY: { value: 12 } })
    window.dispatchEvent(move2)
    const up = new Event('pointerup', { bubbles: true }) as PointerEvent
    Object.defineProperties(up, { pointerId: { value: 1 }, pointerType: { value: 'touch' }, clientX: { value: 100 }, clientY: { value: 12 } })
    window.dispatchEvent(up)

    expect(wrapper.emitted('change')).toBeUndefined()
    wrapper.unmount()
  })

  it('preserves trailing-decimal draft across stop() so opening the date picker lets blur commit naturally', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '500',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: false,
      },
    })

    const input = wrapper.get<HTMLInputElement>('#extra-payment-amount')
    await input.trigger('focus')
    input.element.value = '123.'
    await input.trigger('input')
    expect(wrapper.emitted('change')?.at(-1)).toEqual(['123', 'input'])

    // stop() (called on date picker engage) must NOT discard the focused draft
    ;(wrapper.vm as unknown as { stop: () => void }).stop()
    await input.trigger('blur')
    expect(wrapper.emitted('change')?.at(-1)).toEqual(['123.', 'blur'])
  })

  it('focuses the money input when tapping the currency prefix or pill padding', async () => {
    const wrapper = mount(MoneySliderRow, {
      props: {
        id: 'extra-payment-amount',
        label: 'Once',
        switchLabel: 'Include one-time payment',
        sliderLabel: 'Once amount',
        value: '500',
        enabled: true,
        disabled: false,
        steps,
        hasFullPayoffQuote: false,
        goalBusy: false,
      },
      attachTo: document.body,
    })

    await wrapper.get('.currency-prefix').trigger('click')
    expect(document.activeElement).toBe(wrapper.get('#extra-payment-amount').element)
    wrapper.unmount()
  })
})
