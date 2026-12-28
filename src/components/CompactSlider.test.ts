import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSliderSteps, centsToSliderFraction } from '../domain/sliderScale'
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

function touchMoveEvent(touches: { clientX: number; clientY: number }[]) {
  const event = new Event('touchmove', { bubbles: true, cancelable: true }) as TouchEvent
  Object.defineProperty(event, 'touches', { value: touches })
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

  it('rejects vertical and steep diagonal scroll gestures for the entire pointer session without calling preventDefault', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 12 }))
    const verticalTouch = touchMoveEvent([{ clientX: 53, clientY: 24 }])
    el.dispatchEvent(verticalTouch)
    expect(verticalTouch.defaultPrevented).toBe(false)

    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 53, clientY: 24 }))
    // Subsequent horizontal movement in the SAME gesture must NOT reacquire the slider
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 24 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 24 }))

    expect(wrapper.emitted('dragStart')).toBeUndefined()
    expect(wrapper.emitted('dragMove')).toBeUndefined()
    expect(wrapper.emitted('step')).toBeUndefined()
    wrapper.unmount()
  })

  it('locks natural slightly-angled horizontal thumb swipes, prevents scroll on touchmove, and keeps dragging continuously', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 12, clientY: 12 }))
    // Slight angle: dx = 5.6, dy = 2.5 -> hypot = 6.13 >= 6 and |dx| >= 1.25 * |dy| -> MUST lock
    const lockTouch = touchMoveEvent([{ clientX: 17.6, clientY: 14.5 }])
    el.dispatchEvent(lockTouch)
    expect(lockTouch.defaultPrevented).toBe(true)
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    // Continue sliding across multiple ticks even as thumb arcs vertically outside the 44px bar
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 90, clientY: 40 }))
    vi.advanceTimersByTime(16)
    const firstTick = wrapper.emitted('dragMove')?.at(-1)?.[0] as number
    expect(firstTick).toBeGreaterThan(0)

    const midTouch = touchMoveEvent([{ clientX: 200, clientY: 60 }])
    el.dispatchEvent(midTouch)
    expect(midTouch.defaultPrevented).toBe(true)

    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 60 }))
    vi.advanceTimersByTime(16)
    const secondTick = wrapper.emitted('dragMove')?.at(-1)?.[0] as number
    expect(secondTick).toBeGreaterThan(firstTick)

    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 260, clientY: 60 }))
    expect(wrapper.emitted('dragEnd')?.at(-1)?.[0] as number).toBeGreaterThan(secondTick)
    expect(wrapper.emitted('dragEnd')?.at(-1)?.[1]).toBe(true)
    wrapper.unmount()
  })

  it('does not jump on touch tap without drag, but jumps immediately on mouse track click', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    // Touch tap far down the track -> no jump
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 12 }))
    expect(wrapper.emitted('step')).toBeUndefined()

    // Mouse click on track -> jumps immediately
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'mouse', clientX: 162, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 2, pointerType: 'mouse', clientX: 162, clientY: 12 }))
    expect(wrapper.emitted('step')?.length).toBe(1)
    expect(wrapper.emitted('step')![0]![0]).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('restores exact off-step origin on return during a thumb drag', () => {
    const steps = buildSliderSteps(10_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 3_629_646, steps, label: 'Once amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement
    const startX = 12 + centsToSliderFraction(3_629_646, steps) * 300
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: startX, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: startX - 40, clientY: 12 }))
    vi.advanceTimersByTime(16)
    expect(wrapper.emitted('dragStart')).toHaveLength(1)
    expect(wrapper.emitted('dragMove')?.at(-1)?.[0]).toBeLessThan(3_629_646)

    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: startX, clientY: 12 }))
    expect(wrapper.emitted('dragEnd')?.at(-1)).toEqual([3_629_646, false])
    wrapper.unmount()
  })

  it('does not snap back to an off-step origin when a track drag crosses its initial press coordinate far from the thumb', () => {
    const steps = buildSliderSteps(10_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 3_629_646, steps, label: 'Once amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    // Thumb sits near ~240px; start a track drag far left at 60px (grabOffsetPx === null)
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 60, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 90, clientY: 12 }))
    vi.advanceTimersByTime(16)
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    // Cross back over the initial track press coordinate (60px) and release -> maps to ~60px on track, NOT $36,296.46
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 60, clientY: 12 }))
    const [finalCents, changed] = wrapper.emitted('dragEnd')!.at(-1) as [number, boolean]
    expect(finalCents).not.toBe(3_629_646)
    expect(finalCents).toBeLessThan(100_000)
    expect(changed).toBe(true)
    wrapper.unmount()
  })

  it('does not block scrolling on ambiguous diagonal swipes (dx=7, dy=6) that fail the horizontal ratio', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 12 }))
    const diagTouch = touchMoveEvent([{ clientX: 57, clientY: 18 }])
    el.dispatchEvent(diagTouch)
    expect(diagTouch.defaultPrevented).toBe(false)
    expect(wrapper.emitted('dragStart')).toBeUndefined()
    wrapper.unmount()
  })

  it('does not prevent scroll during a pending 4px horizontal move followed by a vertical swipe', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Each month amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 12 }))
    const pendingTouch = touchMoveEvent([{ clientX: 54, clientY: 12 }])
    el.dispatchEvent(pendingTouch)
    expect(pendingTouch.defaultPrevented).toBe(false)

    const verticalTouch = touchMoveEvent([{ clientX: 54, clientY: 19 }])
    el.dispatchEvent(verticalTouch)
    expect(verticalTouch.defaultPrevented).toBe(false)
    expect(wrapper.emitted('dragStart')).toBeUndefined()
    wrapper.unmount()
  })

  it('allows dragging from an above-cap value onto the slider cap while keeping exact origin reversible at the upper edge', () => {
    const steps = buildSliderSteps(10_000_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 50_000_000, steps, label: 'Once amount', disabled: false },
      attachTo: document.body,
    })
    // usable = 300px (left 12..312); 88 intervals -> ~3.41px per stop
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    // Start at thumb center (312px)
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 312, clientY: 12 }))
    // Lock drag left (10px left)
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 302, clientY: 12 }))
    vi.advanceTimersByTime(16)
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    // Move to 311px (just inside upper edge, fraction = 299/300 -> rounds to last stop = $100,000 cap!)
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 311, clientY: 12 }))
    vi.advanceTimersByTime(16)
    expect(wrapper.emitted('dragMove')?.at(-1)).toEqual([10_000_000])

    // Return to 312px (rawFraction >= 1) -> restores exact $500,000 origin
    window.dispatchEvent(pointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 312, clientY: 12 }))
    expect(wrapper.emitted('dragEnd')?.at(-1)).toEqual([50_000_000, false])
    wrapper.unmount()
  })

  it('abandons active drag cleanly on secondary pointer (pinch)', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Once amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 80, clientY: 12 }))
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 140, clientY: 12 }))
    expect(wrapper.emitted('dragCancel')).toHaveLength(1)
    wrapper.unmount()
  })

  it('cancels active drag when a second finger lands outside the slider and clears pending press on window blur', () => {
    const steps = buildSliderSteps(100_000)
    const wrapper = mount(CompactSlider, {
      props: { valueCents: 0, steps, label: 'Once amount', disabled: false },
      attachTo: document.body,
    })
    mockTrackRect(wrapper.element as HTMLElement, 0, 324)
    const el = wrapper.element as HTMLElement

    // Pending mouse press cleared on window blur
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 20, clientY: 12 }))
    window.dispatchEvent(new Event('blur'))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', clientX: 180, clientY: 12 }))
    expect(wrapper.emitted('dragStart')).toBeUndefined()

    // Secondary touch pointer landing on window outside the slider cancels active drag
    el.dispatchEvent(pointerEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 20, clientY: 12 }))
    window.dispatchEvent(pointerEvent('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 80, clientY: 12 }))
    expect(wrapper.emitted('dragStart')).toHaveLength(1)

    window.dispatchEvent(pointerEvent('pointerdown', { pointerId: 3, pointerType: 'touch', clientX: 200, clientY: 200 }))
    expect(wrapper.emitted('dragCancel')).toHaveLength(1)
    wrapper.unmount()
  })
})
