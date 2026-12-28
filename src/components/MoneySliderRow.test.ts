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
})
