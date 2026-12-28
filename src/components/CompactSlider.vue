<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  centsToSliderFraction,
  fractionToSliderCents,
  stepSliderAmount,
} from '../domain/sliderScale'
import { money } from '../format'

const THUMB_HALF_PX = 12
const DRAG_THRESHOLD_PX = 6
const HORIZONTAL_RATIO = 1.25
const THUMB_HIT_RADIUS_PX = 22

const props = withDefaults(defineProps<{
  valueCents: number
  steps: readonly number[]
  label: string
  disabled: boolean
  subdued?: boolean
  ariaDescribedby?: string
}>(), {
  subdued: false,
  ariaDescribedby: undefined,
})

const emit = defineEmits<{
  dragStart: []
  dragMove: [cents: number]
  dragEnd: [cents: number, changed: boolean]
  dragCancel: []
  step: [cents: number]
}>()

const sliderRef = ref<HTMLElement | null>(null)
const trackWrapRef = ref<HTMLElement | null>(null)
const dragging = ref(false)

const maxCents = computed(() => props.steps[props.steps.length - 1] ?? 0)
const isDisabled = computed(() => props.disabled || props.steps.length <= 1 || maxCents.value <= 0)
const fraction = computed(() => centsToSliderFraction(props.valueCents, props.steps))
const ariaValueNow = computed(() => Math.min(maxCents.value, Math.max(0, Math.round(props.valueCents))))
const ariaValueText = computed(() => {
  if (props.valueCents > maxCents.value && maxCents.value > 0) {
    return `${money(props.valueCents)} (above ${money(maxCents.value)} slider limit)`
  }
  return money(Math.max(0, props.valueCents))
})

type GestureState = 'idle' | 'pending' | 'dragging' | 'rejected'

let gestureState: GestureState = 'idle'
let activePointerId: number | null = null
let activePointerType = ''
let startX = 0
let startY = 0
let startCents = 0
let startIsInRangeOffStep = false
let grabOffsetPx: number | null = null
let rafId: number | null = null
let queuedCents: number | null = null
let lastEmittedCents: number | null = null
let windowListenersAttached = false

function cancelFrame() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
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
  activePointerType = ''
  grabOffsetPx = null
  queuedCents = null
  lastEmittedCents = null
  dragging.value = false
}

function trackMetrics() {
  const rect = trackWrapRef.value?.getBoundingClientRect()
  if (!rect || rect.width <= THUMB_HALF_PX * 2) return null
  const left = rect.left + THUMB_HALF_PX
  const usable = rect.width - THUMB_HALF_PX * 2
  return { left, usable }
}

function centsForPointer(clientX: number): number {
  const metrics = trackMetrics()
  if (!metrics) return startCents

  // Preserve exact in-range off-step origin when returning the thumb within a sub-step tolerance
  const returnTolerance = Math.min(4, Math.max(1.5, metrics.usable / (props.steps.length * 2)))
  if (startIsInRangeOffStep && grabOffsetPx !== null && Math.abs(clientX - startX) <= returnTolerance) {
    return startCents
  }

  const effectiveX = grabOffsetPx !== null ? clientX - grabOffsetPx : clientX
  const rawFraction = (effectiveX - metrics.left) / metrics.usable

  // Preserve exact above-cap origin at/past the upper endpoint while keeping maxCents reachable inward
  if (startCents > maxCents.value && rawFraction >= 1) {
    return startCents
  }
  return fractionToSliderCents(rawFraction, props.steps)
}

function scheduleMove(nextCents: number) {
  queuedCents = nextCents
  if (rafId !== null) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    if (gestureState !== 'dragging' || queuedCents === null) return
    const value = queuedCents
    queuedCents = null
    if (value !== lastEmittedCents) {
      lastEmittedCents = value
      emit('dragMove', value)
    }
  })
}

function lockDragging() {
  gestureState = 'dragging'
  dragging.value = true
  lastEmittedCents = startCents
  emit('dragStart')
}

function isHorizontalSlope(dx: number, dy: number): boolean {
  return Math.abs(dx) >= HORIZONTAL_RATIO * Math.abs(dy)
}

function evaluateIntent(clientX: number, clientY: number): GestureState {
  if (gestureState !== 'pending') return gestureState
  const dx = clientX - startX
  const dy = clientY - startY
  if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return 'pending'
  if (!isHorizontalSlope(dx, dy)) {
    gestureState = 'rejected'
    return 'rejected'
  }
  lockDragging()
  return 'dragging'
}

function handlePointerDown(event: PointerEvent) {
  if (isDisabled.value) return
  if (event.isPrimary === false) return
  if (event.pointerType === 'mouse' && event.button !== 0) return

  // Secondary pointer (e.g. pinch zoom): abandon active slider drag cleanly
  if (activePointerId !== null && event.pointerId !== activePointerId) {
    if (gestureState === 'dragging') {
      resetGesture()
      emit('dragCancel')
    } else {
      gestureState = 'rejected'
    }
    return
  }

  const metrics = trackMetrics()
  startX = event.clientX
  startY = event.clientY
  startCents = props.valueCents
  startIsInRangeOffStep = startCents <= maxCents.value && !props.steps.includes(startCents)
  activePointerId = event.pointerId
  activePointerType = event.pointerType
  gestureState = 'pending'

  if (metrics) {
    const thumbCenterX = metrics.left + fraction.value * metrics.usable
    grabOffsetPx = Math.abs(event.clientX - thumbCenterX) <= THUMB_HIT_RADIUS_PX
      ? event.clientX - thumbCenterX
      : null
  } else {
    grabOffsetPx = null
  }

  attachWindowPointerListeners()
}

function handleWindowPointerDown(event: PointerEvent) {
  if (activePointerId === null || event.pointerId === activePointerId) return
  if (gestureState === 'dragging') {
    resetGesture()
    emit('dragCancel')
  } else {
    gestureState = 'rejected'
  }
}

function handleWindowPointerMove(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  if (gestureState === 'idle' || gestureState === 'rejected') return

  const state = evaluateIntent(event.clientX, event.clientY)
  if (state !== 'dragging') return

  if (event.cancelable) event.preventDefault()
  scheduleMove(centsForPointer(event.clientX))
}

function handleWindowPointerUp(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return

  if (gestureState === 'dragging') {
    const finalCents = centsForPointer(event.clientX)
    cancelFrame()
    if (finalCents !== lastEmittedCents) {
      lastEmittedCents = finalCents
      emit('dragMove', finalCents)
    }
    const changed = finalCents !== startCents
    resetGesture()
    emit('dragEnd', finalCents, changed)
    return
  }

  if (gestureState === 'pending' && activePointerType === 'mouse') {
    const metrics = trackMetrics()
    const clickedTrack = grabOffsetPx === null && metrics !== null
    resetGesture()
    if (clickedTrack && metrics) {
      const targetCents = fractionToSliderCents((event.clientX - metrics.left) / metrics.usable, props.steps)
      if (targetCents !== props.valueCents) {
        emit('step', targetCents)
      }
    }
    return
  }

  resetGesture()
}

function handleWindowPointerCancel(event: PointerEvent) {
  if (activePointerId !== event.pointerId) return
  const wasDragging = gestureState === 'dragging'
  resetGesture()
  if (wasDragging) emit('dragCancel')
}

// Non-passive touchmove listener stops iOS Safari's pan-y scroll recognizer
// from stealing a horizontal drag. Uses the exact same horizontal slope rule
// as evaluateIntent so no gesture can block scrolling and still be rejected.
function handleTouchMove(event: TouchEvent) {
  if (gestureState === 'idle' || gestureState === 'rejected') return
  if (event.touches.length !== 1) {
    if (gestureState === 'dragging') {
      resetGesture()
      emit('dragCancel')
    } else {
      gestureState = 'rejected'
    }
    return
  }
  const touch = event.touches[0]!
  const dx = touch.clientX - startX
  const dy = touch.clientY - startY
  const state = evaluateIntent(touch.clientX, touch.clientY)
  if (state === 'dragging' && event.cancelable) {
    event.preventDefault()
    return
  }
  if (state === 'pending' && Math.hypot(dx, dy) >= 3 && isHorizontalSlope(dx, dy) && event.cancelable) {
    event.preventDefault()
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (isDisabled.value) return
  let nextCents: number
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      nextCents = stepSliderAmount(props.valueCents, props.steps, 1, 1)
      break
    case 'ArrowLeft':
    case 'ArrowDown':
      nextCents = stepSliderAmount(props.valueCents, props.steps, -1, 1)
      break
    case 'PageUp':
      nextCents = stepSliderAmount(props.valueCents, props.steps, 1, 10)
      break
    case 'PageDown':
      nextCents = stepSliderAmount(props.valueCents, props.steps, -1, 10)
      break
    case 'Home':
      nextCents = 0
      break
    case 'End':
      nextCents = maxCents.value
      break
    default:
      return
  }
  event.preventDefault()
  if (nextCents !== props.valueCents) {
    emit('step', nextCents)
  }
}

function stop() {
  const wasDragging = gestureState === 'dragging'
  resetGesture()
  if (wasDragging) emit('dragCancel')
}

function handleWindowBlur() {
  if (gestureState !== 'idle') stop()
}

function handleVisibilityChange() {
  if (document.hidden && gestureState !== 'idle') stop()
}

onMounted(() => {
  sliderRef.value?.addEventListener('touchmove', handleTouchMove, { passive: false })
  window.addEventListener('blur', handleWindowBlur)
  document.addEventListener('visibilitychange', handleVisibilityChange)
})

onBeforeUnmount(() => {
  sliderRef.value?.removeEventListener('touchmove', handleTouchMove)
  window.removeEventListener('blur', handleWindowBlur)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  resetGesture()
})

defineExpose({ stop, dragging })
</script>

<template>
  <div
    ref="sliderRef"
    class="compact-slider"
    :class="{ disabled: isDisabled, dragging, subdued }"
    role="slider"
    :tabindex="isDisabled ? -1 : 0"
    :aria-label="label"
    :aria-disabled="isDisabled ? 'true' : undefined"
    :aria-valuemin="0"
    :aria-valuemax="maxCents"
    :aria-valuenow="ariaValueNow"
    :aria-valuetext="ariaValueText"
    :aria-describedby="ariaDescribedby"
    @pointerdown="handlePointerDown"
    @keydown="handleKeydown"
  >
    <div ref="trackWrapRef" class="slider-track-wrap">
      <div class="slider-track">
        <div class="slider-fill" :style="{ width: `${(fraction * 100).toFixed(2)}%` }" />
      </div>
      <div
        class="slider-thumb"
        :style="{ left: `calc(12px + (100% - 24px) * ${fraction.toFixed(4)})` }"
      />
    </div>
  </div>
</template>

<style scoped>
.compact-slider {
  height: var(--size-touch-target);
  display: flex;
  align-items: center;
  touch-action: pan-y pinch-zoom;
  overscroll-behavior-x: contain;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  cursor: pointer;
  border-radius: var(--radius-sm);
}

.compact-slider.disabled {
  cursor: not-allowed;
}

.compact-slider.subdued .slider-fill {
  background: var(--border-strong);
}

.compact-slider.subdued .slider-thumb {
  border-color: var(--text-muted);
}

.slider-track-wrap {
  position: relative;
  width: 100%;
  height: 24px;
  display: flex;
  align-items: center;
}

.slider-track {
  position: relative;
  width: 100%;
  height: 6px;
  border-radius: var(--radius-full);
  background: var(--border);
  overflow: hidden;
}

.slider-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--highlight-background);
  border-radius: var(--radius-full);
}

.slider-thumb {
  position: absolute;
  top: 50%;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--surface);
  border: 2.5px solid var(--highlight-background);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition: transform 90ms ease;
}

.compact-slider.dragging .slider-thumb {
  transform: translate(-50%, -50%) scale(1.08);
}

@media (prefers-reduced-motion: reduce) {
  .slider-thumb {
    transition: none;
  }
}
</style>
