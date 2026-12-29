import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'

const DRAG_THRESHOLD_PX = 6
const HORIZONTAL_RATIO = 1.25

type GestureState = 'idle' | 'pending' | 'dragging' | 'rejected'

export interface UseHorizontalScrubOptions {
  readonly element: Ref<HTMLElement | null>
  readonly isDisabled: () => boolean
  readonly onHoverRatio?: (ratio: number) => void
  readonly onHoverLeave?: () => void
  readonly onScrubStart?: () => void
  readonly onScrubRatio: (ratio: number) => void
  readonly onScrubCommit: (ratio: number) => void
  readonly onScrubCancel: () => void
}

/**
 * iOS Safari-safe horizontal scrub gesture controller mirroring CompactSlider.vue's
 * verified touch contract:
 * - Lazy `window` pointer listeners (no `setPointerCapture` / `lostpointercapture` drop bug).
 * - Rejects non-primary pointers and secondary touches (pinch zoom).
 * - Single `|dx| >= 1.25 * |dy|` horizontal slope decision after 6px travel.
 * - Non-passive `touchmove` calls `preventDefault()` ONLY after horizontal drag locks,
 *   preserving vertical page scroll during pending/vertical motion.
 * - Stationary tap (< 6px, uncanceled) pins the tapped ratio and suppresses synthetic click.
 * - Cancels and restores prior state on secondary touch, `pointercancel`, `blur`,
 *   `document.hidden`, or explicit `cancel()` (e.g. leaving the Plan tab).
 */
export function useHorizontalScrub(options: UseHorizontalScrubOptions) {
  const isDragging = ref(false)

  let gestureState: GestureState = 'idle'
  let activePointerId: number | null = null
  let startX = 0
  let startY = 0
  let rafId: number | null = null
  let queuedRatio: number | null = null
  let windowListenersAttached = false
  let suppressNextClickUntil = 0

  function cancelFrame() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  function clientXToRatio(clientX: number): number | null {
    const rect = options.element.value?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return null
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  }

  function attachWindowPointerListeners() {
    if (windowListenersAttached) return
    windowListenersAttached = true
    window.addEventListener('pointerdown', handleWindowPointerDown)
    window.addEventListener('pointermove', handleWindowPointerMove)
    window.addEventListener('pointerup', handleWindowPointerUp)
    window.addEventListener('pointercancel', handleWindowPointerCancel)
  }

  function detachWindowPointerListeners() {
    if (!windowListenersAttached) return
    windowListenersAttached = false
    window.removeEventListener('pointerdown', handleWindowPointerDown)
    window.removeEventListener('pointermove', handleWindowPointerMove)
    window.removeEventListener('pointerup', handleWindowPointerUp)
    window.removeEventListener('pointercancel', handleWindowPointerCancel)
  }

  function resetGesture() {
    cancelFrame()
    detachWindowPointerListeners()
    gestureState = 'idle'
    activePointerId = null
    queuedRatio = null
    isDragging.value = false
  }

  function cancelActiveGesture() {
    const wasDragging = gestureState === 'dragging'
    const wasActive = gestureState !== 'idle'
    resetGesture()
    if (wasDragging) {
      options.onScrubCancel()
    } else if (wasActive) {
      options.onHoverLeave?.()
    }
  }

  function scheduleRatio(ratio: number) {
    queuedRatio = ratio
    if (rafId !== null) return
    let firedSync = false
    const id = requestAnimationFrame(() => {
      firedSync = true
      rafId = null
      if (gestureState !== 'dragging' || queuedRatio === null) return
      const next = queuedRatio
      queuedRatio = null
      options.onScrubRatio(next)
    })
    if (!firedSync) rafId = id
  }

  function evaluateIntent(clientX: number, clientY: number): GestureState {
    if (gestureState !== 'pending') return gestureState
    const dx = clientX - startX
    const dy = clientY - startY
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return 'pending'
    if (Math.abs(dx) < HORIZONTAL_RATIO * Math.abs(dy)) {
      gestureState = 'rejected'
      return 'rejected'
    }
    gestureState = 'dragging'
    isDragging.value = true
    options.onScrubStart?.()
    return 'dragging'
  }

  function handlePointerDown(event: PointerEvent) {
    if (options.isDisabled()) return
    if (event.isPrimary === false) return
    if (event.pointerType === 'mouse' && event.button !== 0) return

    if (activePointerId !== null && event.pointerId !== activePointerId) {
      if (gestureState === 'dragging') {
        resetGesture()
        options.onScrubCancel()
      } else {
        gestureState = 'rejected'
      }
      return
    }

    startX = event.clientX
    startY = event.clientY
    activePointerId = event.pointerId
    gestureState = 'pending'
    attachWindowPointerListeners()
  }

  function handleWindowPointerDown(event: PointerEvent) {
    if (activePointerId === null || event.pointerId === activePointerId) return
    if (gestureState === 'dragging') {
      resetGesture()
      options.onScrubCancel()
    } else {
      gestureState = 'rejected'
    }
  }

  function handleWindowPointerMove(event: PointerEvent) {
    if (activePointerId !== event.pointerId) return
    if (gestureState === 'idle' || gestureState === 'rejected') return

    const state = evaluateIntent(event.clientX, event.clientY)
    if (state === 'dragging') {
      const ratio = clientXToRatio(event.clientX)
      if (ratio !== null) scheduleRatio(ratio)
    }
  }

  function handleWindowPointerUp(event: PointerEvent) {
    if (activePointerId !== event.pointerId) return
    const state = gestureState
    const finalRatio = clientXToRatio(event.clientX)
    const isTouch = event.pointerType === 'touch'
    resetGesture()

    if (state === 'dragging') {
      if (isTouch) suppressNextClickUntil = Date.now() + 450
      if (finalRatio !== null) options.onScrubCommit(finalRatio)
      return
    }

    if (state === 'pending') {
      const moved = Math.hypot(event.clientX - startX, event.clientY - startY)
      const tapRatio = clientXToRatio(startX)
      if (moved < DRAG_THRESHOLD_PX && tapRatio !== null) {
        if (isTouch) suppressNextClickUntil = Date.now() + 450
        options.onScrubCommit(tapRatio)
      }
      return
    }

    if (state === 'rejected' && event.pointerType === 'mouse') {
      options.onHoverLeave?.()
    }
  }

  function handleWindowPointerCancel(event: PointerEvent) {
    if (activePointerId !== event.pointerId) return
    cancelActiveGesture()
  }

  function handleElementPointerMove(event: PointerEvent) {
    if (options.isDisabled()) return
    if (event.pointerType !== 'mouse' || gestureState !== 'idle') return
    const ratio = clientXToRatio(event.clientX)
    if (ratio !== null) options.onHoverRatio?.(ratio)
  }

  function handleElementPointerLeave(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || gestureState !== 'idle') return
    options.onHoverLeave?.()
  }

  function handleElementClick(event: MouseEvent) {
    if (Date.now() <= suppressNextClickUntil) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function handleTouchMove(event: TouchEvent) {
    if (activePointerId === null) return
    if (event.touches.length !== 1) {
      if (gestureState === 'dragging') {
        resetGesture()
        options.onScrubCancel()
      } else {
        gestureState = 'rejected'
      }
      return
    }
    const touch = event.touches[0]!
    const state = evaluateIntent(touch.clientX, touch.clientY)
    if (state === 'dragging' && event.cancelable) {
      event.preventDefault()
    }
  }

  function handleWindowBlur() {
    if (gestureState !== 'idle') cancelActiveGesture()
  }

  function handleVisibilityChange() {
    if (document.hidden && gestureState !== 'idle') cancelActiveGesture()
  }

  onMounted(() => {
    window.addEventListener('blur', handleWindowBlur)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    options.element.value?.addEventListener('touchmove', handleTouchMove, { passive: false })
  })

  onBeforeUnmount(() => {
    cancelActiveGesture()
    window.removeEventListener('blur', handleWindowBlur)
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    options.element.value?.removeEventListener('touchmove', handleTouchMove)
  })

  return {
    isDragging,
    cancel: cancelActiveGesture,
    reset: resetGesture,
    handlers: {
      onPointerdown: handlePointerDown,
      onPointermove: handleElementPointerMove,
      onPointerleave: handleElementPointerLeave,
      onClick: handleElementClick,
    },
  }
}
