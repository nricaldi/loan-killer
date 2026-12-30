import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SlotValue from './SlotValue.vue'

afterEach(() => {
  vi.useRealTimers()
})

describe('SlotValue', () => {
  it('preserves exact textContent with zero duplicate text while animating changed digits and months', async () => {
    vi.useFakeTimers()
    const wrapper = mount(SlotValue, { props: { text: 'Apr 2032' } })
    expect(wrapper.text()).toBe('Apr 2032')

    await wrapper.setProps({ text: 'Oct 2031' })
    // Text content must remain exact (outgoing value lives only in data-prev ::before)
    expect(wrapper.text()).toBe('Oct 2031')
    expect(wrapper.classes()).toContain('dir-down')

    const rolling = wrapper.findAll('.slot-reel.is-rolling .slot-glyph')
    expect(rolling.map(node => [node.attributes('data-prev'), node.text()])).toEqual([
      ['Apr', 'Oct'],
      ['2', '1'],
    ])

    vi.advanceTimersByTime(350)
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.slot-reel.is-rolling')).toHaveLength(0)
    expect(wrapper.text()).toBe('Oct 2031')
  })

  it('rolls upward when a dollar figure increases and downward when it decreases', async () => {
    vi.useFakeTimers()
    const wrapper = mount(SlotValue, { props: { text: '$8,507.03' } })

    await wrapper.setProps({ text: '$8,350.83' })
    expect(wrapper.text()).toBe('$8,350.83')
    expect(wrapper.classes()).toContain('dir-down')

    await wrapper.setProps({ text: '$8,507.03' })
    expect(wrapper.text()).toBe('$8,507.03')
    expect(wrapper.classes()).toContain('dir-up')
  })
})
