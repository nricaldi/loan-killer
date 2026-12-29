import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHorizontalScrub } from './useHorizontalScrub'

function createHarness(disabled = false) {
  const events: string[] = []
  const ratios: number[] = []
  const commits: number[] = []
  let cancelFn: (() => void) | null = null

  const Comp = defineComponent({
    setup() {
      const el = ref<HTMLElement | null>(null)
      const { handlers, cancel, isDragging } = useHorizontalScrub({
        element: el,
        isDisabled: () => disabled,
        onHoverRatio: (r) => events.push(`hover:${r.toFixed(2)}`),
        onHoverLeave: () => events.push('leave'),
        onScrubStart: () => events.push('start'),
        onScrubRatio: (r) => ratios.push(r),
        onScrubCommit: (r) => commits.push(r),
        onScrubCancel: () => events.push('cancel'),
      })
      cancelFn = cancel
      return () => h('div', { ref: el, 'data-dragging': String(isDragging.value), ...handlers })
    },
  })

  const wrapper = mount(Comp, { attachTo: document.body })
  vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue({
    left: 100,
    right: 300,
    top: 0,
    bottom: 100,
    width: 200,
    height: 100,
    x: 100,
    y: 0,
    toJSON: () => ({}),
  })
  return { wrapper, events, ratios, commits, cancel: () => cancelFn?.() }
}

function dispatchPointer(target: EventTarget, type: string, init: Partial<PointerEventInit> & { pointerType?: string } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? 'touch' },
    isPrimary: { value: init.isPrimary ?? true },
    button: { value: init.button ?? 0 },
    clientX: { value: init.clientX ?? 100 },
    clientY: { value: init.clientY ?? 50 },
  })
  target.dispatchEvent(event)
  return event
}

describe('useHorizontalScrub', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('locks horizontal drag after 6px and commits on pointerup (hold-on-lift)', () => {
    const { wrapper, events, ratios, commits } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { clientX: 150, clientY: 50 })
    dispatchPointer(window, 'pointermove', { clientX: 162, clientY: 52 }) // dx=12, dy=2 -> horizontal
    dispatchPointer(window, 'pointermove', { clientX: 200, clientY: 52 })
    dispatchPointer(window, 'pointerup', { clientX: 200, clientY: 52 })

    expect(events).toEqual(['start'])
    expect(ratios.at(-1)).toBeCloseTo(0.5, 4)
    expect(commits).toEqual([0.5])
    wrapper.unmount()
  })

  it('rejects vertical scroll motion without scrubbing or committing', () => {
    const { wrapper, events, ratios, commits } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { clientX: 150, clientY: 50 })
    dispatchPointer(window, 'pointermove', { clientX: 152, clientY: 65 }) // vertical
    dispatchPointer(window, 'pointermove', { clientX: 220, clientY: 70 })
    dispatchPointer(window, 'pointerup', { clientX: 220, clientY: 70 })

    expect(events).toEqual([])
    expect(ratios).toEqual([])
    expect(commits).toEqual([])
    wrapper.unmount()
  })

  it('pins the tapped ratio on a stationary tap (< 6px)', () => {
    const { wrapper, commits } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { clientX: 200, clientY: 50 })
    dispatchPointer(window, 'pointerup', { clientX: 201, clientY: 51 })

    expect(commits).toEqual([0.5])
    wrapper.unmount()
  })

  it('cancels active drag cleanly on secondary pointer or window blur', () => {
    const { wrapper, events, commits } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { pointerId: 1, clientX: 150, clientY: 50 })
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 170, clientY: 50 })
    // Secondary touch (pinch)
    dispatchPointer(window, 'pointerdown', { pointerId: 2, isPrimary: false, clientX: 220, clientY: 50 })
    dispatchPointer(window, 'pointerup', { pointerId: 1, clientX: 180, clientY: 50 })

    expect(events).toEqual(['start', 'cancel'])
    expect(commits).toEqual([])
    wrapper.unmount()
  })

  it('only calls preventDefault on touchmove once horizontal intent locks, including on the threshold-crossing touchmove itself', () => {
    const { wrapper } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { clientX: 150, clientY: 50 })

    const pendingTouch = new Event('touchmove', { bubbles: true, cancelable: true })
    Object.defineProperty(pendingTouch, 'touches', { value: [{ clientX: 151, clientY: 50 }] })
    wrapper.element.dispatchEvent(pendingTouch)
    expect(pendingTouch.defaultPrevented).toBe(false)

    // Threshold-crossing touchmove before pointermove locks horizontal drag and prevents default immediately
    const crossingTouch = new Event('touchmove', { bubbles: true, cancelable: true })
    Object.defineProperty(crossingTouch, 'touches', { value: [{ clientX: 170, clientY: 50 }] })
    wrapper.element.dispatchEvent(crossingTouch)
    expect(crossingTouch.defaultPrevented).toBe(true)

    wrapper.unmount()
  })

  it('commits clientX === 0 cleanly without falling back to an earlier move', () => {
    const { wrapper, commits } = createHarness()
    dispatchPointer(wrapper.element, 'pointerdown', { clientX: 150, clientY: 50 })
    dispatchPointer(window, 'pointermove', { clientX: 170, clientY: 50 })
    dispatchPointer(window, 'pointerup', { clientX: 0, clientY: 50 })

    expect(commits).toEqual([0])
    wrapper.unmount()
  })

  it('supports desktop mouse hover when idle and clears hover after a rejected vertical mouse drag', () => {
    const { wrapper, events } = createHarness()
    dispatchPointer(wrapper.element, 'pointermove', { pointerType: 'mouse', clientX: 250, clientY: 50 })
    dispatchPointer(wrapper.element, 'pointerleave', { pointerType: 'mouse' })

    expect(events).toEqual(['hover:0.75', 'leave'])

    events.length = 0
    dispatchPointer(wrapper.element, 'pointermove', { pointerType: 'mouse', clientX: 200, clientY: 50 })
    dispatchPointer(wrapper.element, 'pointerdown', { pointerType: 'mouse', clientX: 200, clientY: 50 })
    dispatchPointer(window, 'pointermove', { pointerType: 'mouse', clientX: 201, clientY: 70 })
    dispatchPointer(window, 'pointerup', { pointerType: 'mouse', clientX: 201, clientY: 70 })

    expect(events).toEqual(['hover:0.50', 'leave'])
    wrapper.unmount()
  })
})
