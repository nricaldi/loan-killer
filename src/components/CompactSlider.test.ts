import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSliderSteps } from '../domain/sliderScale'
import CompactSlider from './CompactSlider.vue'

function mockTrackRect(el: HTMLElement, left = 0, width = 324) {
  const wrap = el.querySelector<HTMLElement>('.slider-track-wrap')!
  vi.spyOn(wrap, 'getBoundingClientRect').mockReturnValue({
    left,
    right: left + width,
    top: 0,
    bottom: 24,
    width,
    height: 24,
    x: left,
    y: 0,
    toJSON: () => ({}),
  })
}

function pointerEvent(type: string, init: Partial<PointerEventInit> = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? 'touch' },
    button: { value: init.button ?? 0 },
    clientX: { value: init.clientX ?? 0 },
    clientY: { value: init.clientY ?? 0 },
  })
  return event
}

describe('CompactSlider', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16))
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('supports keyboard Arrow, PageUp/PageDown, Home, and End navigation with directional off-step math', async () => {
    const steps = buildSliderSteps(1_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 5_025, steps, label: 'Once amount', disabled: false },
    })
    const slider = wrapper.get('[role="slider"]')

    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('step')?.at(-1)).toEqual([5_500])

    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.emitted('step')?.at(-1)).toEqual([5_000])

    await slider.trigger('keydown', { key: 'PageUp' })
    expect(wrapper.emitted('step')?.at(-1)).toEqual([10_000])

    await slider.trigger('keydown', { key: 'Home' })
    expect(wrapper.emitted('step')?.at(-1)).toEqual([0])

    await slider.trigger('keydown', { key: 'End' })
    expect(wrapper.emitted('step')?.at(-1)).toEqual([1_000_000])
  })

  it('preserves above-cap values on ArrowRight and announces slider limit in aria-valuetext', async () => {
    const steps = buildSliderSteps(10_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 50_000_000, steps, label: 'Once amount', disabled: false },
    })
    const slider = wrapper.get('[role="slider"]')
    expect(slider.attributes('aria-valuenow')).toBe('10000000')
    expect(slider.attributes('aria-valuetext')).toContain('$500,000.00')
    expect(slider.attributes('aria-valuetext')).toContain('$100,000.00')

    await slider.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('step')).toBeUndefined()

    await slider.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.emitted('step')?.[0]).toEqual([10_000_000])
  })

  it('rejects vertical and diagonal scroll gestures for the entire pointer session', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
    })
    mockTrackRect(wrapper.element as HTMLElement)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 12 }))
    // Vertical gesture exceeds 6px -> rejected
    el.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 53, clientY: 24 }))
    // Subsequent horizontal movement in the SAME gesture must NOT reacquire the slider
    el.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 24 }))
    el.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 24 }))

    expect(wrapper.emitted('dragStart')).toBeUndefined()
    expect(wrapper.emitted('dragMove')).toBeUndefined()
    expect(wrapper.emitted('step')).toBeUndefined()
  })

  it('does not jump on touch tap without drag, but jumps immediately on mouse track click', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    // Touch tap far down the track -> no jump
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 12 }))
    el.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 12 }))
    expect(wrapper.emitted('step')).toBeUndefined()

    // Mouse click on track -> jumps immediately
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'mouse', clientX: 162, clientY: 12 }))
    el.dispatchEvent(pointerEvent('pointerup', { pointerId: 2, pointerType: 'mouse', clientX: 162, clientY: 12 }))
    expect(wrapper.emitted('step')?.length).toBe(1)
    expect(wrapper.emitted('step')![0]![0]).toBeGreaterThan(0)
  })

  it('locks horizontal drag, coalesces moves to animation frames, and restores exact off-step origin on return', () => {
    const steps = buildSliderSteps(10_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 3_629_646, steps, label: 'Once amount', disabled: false },
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement
    // Start directly on thumb position (approximate X near 76% of 300px usable + 12px)
    const startX = 240
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: startX, clientY: 12 }))
    el.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: startX - 40, clientY: 12 }))
    vi.advanceTimersByTime(16)
    expect(wrapper.emitted('dragStart')).toHaveLength(1)
    expect(wrapper.emitted('dragMove')?.at(-1)?.[0]).toBeLessThan(3_629_646)

    // Return to exact starting X and release -> restores exact off-step starting cents
    el.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: startX, clientY: 12 }))
    expect(wrapper.emitted('dragEnd')?.at(-1)).toEqual([3_629_646, false])
  })

  it('abandons active drag cleanly on secondary pointer (pinch)', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Once amount', disabled: false },
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 12 }))
    el.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 12 }))
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 140, clientY: 12 }))
    expect(wrapper.emitted('dragCancel')).toHaveLength(1)
  })
})
