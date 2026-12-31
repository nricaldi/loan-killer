<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { addMonths, parseDate } from '../domain/dates'
import { parseExtraAmount, type ExtraChangeSource } from '../domain/simulatorState'
import {
  buildSliderSteps,
  centsToSliderFraction,
  formatSliderCents,
  sliderMaxCents,
} from '../domain/sliderScale'
import { money } from '../format'

export type AccordionRowKey = 'once' | 'month' | 'goal'

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const

const ONCE_PRESETS = [10_000, 30_000, 50_000] as const // $100, $300, $500
const MONTH_PRESETS = [2_500, 5_000, 10_000] as const // $25, $50, $100

const props = withDefaults(defineProps<{
  cards: { id: number; kind: 'monthly' | 'one-time'; amount: string; enabled: boolean }[]
  disabled: boolean
  balanceCents: number
  minimumCents: number
  goalMonth: string
  displayedGoalMonth: string
  noGoalPayoffMonth: string
  goalAnchor: string
  goalMaxMonths: number
  goalBusy: boolean
  goalStatus: string
  goalDisabled: boolean
  hasFullPayoffQuote: boolean
  fullPayoffTotalCents: number | null
  errors: { amount?: string; monthly?: string; general?: string }
  preferenceNotice?: string
}>(), {
  preferenceNotice: '',
})

const emit = defineEmits<{
  amount: [id: number, value: string, source: ExtraChangeSource]
  commit: []
  goal: [month: string]
  clearGoal: []
}>()

const openRow = ref<AccordionRowKey | ''>('')
const focusedInput = ref<'once' | 'month' | null>(null)
const draftInputs = ref<{ once: string; month: string }>({ once: '', month: '' })
const activeDrag = ref<{ mode: AccordionRowKey; index: number } | null>(null)
let pointerDragMode: AccordionRowKey | null = null
let windowReleaseAttached = false
let lastCommittedSlider: { mode: AccordionRowKey; index: number } | null = null
let pendingKeyboardSlider: { mode: 'once' | 'month'; index: number } | null = null

const onceCard = computed(() => props.cards.find(c => c.kind === 'one-time')!)
const monthCard = computed(() => props.cards.find(c => c.kind === 'monthly')!)

const onceCents = computed(() => parseExtraAmount(onceCard.value.amount))
const monthCents = computed(() => parseExtraAmount(monthCard.value.amount))

const validOnceCents = computed(() => onceCents.value ?? 0)
const validMonthCents = computed(() => monthCents.value ?? 0)

// A date goal is only "active" if it actually changes the plan (full payoff today or needs >$0/mo extra)
const hasActiveGoal = computed(() =>
  Boolean(props.goalMonth)
  && (props.goalBusy || props.hasFullPayoffQuote || validMonthCents.value > 0),
)

const onceSteps = computed(() =>
  buildSliderSteps(sliderMaxCents('one-time', props.balanceCents, props.minimumCents)),
)
const monthSteps = computed(() =>
  buildSliderSteps(sliderMaxCents('monthly', props.balanceCents, props.minimumCents)),
)

function shortCurrency(cents: number): string {
  if (cents % 100 === 0) return `$${(cents / 100).toLocaleString('en-US')}`
  return money(cents)
}

function formatMonthLabel(ym: string): string {
  if (!ym || !parseDate(`${ym}-01`)) return ''
  const year = ym.slice(0, 4)
  const monthIdx = Number(ym.slice(5, 7)) - 1
  return `${SHORT_MONTHS[monthIdx] ?? ''} ${year}`
}

// Goal month range bounded to anchorMonth .. effectiveMaxMonth
const anchorMonth = computed(() => props.goalAnchor.slice(0, 7))

function monthIndexFromAnchor(ym: string): number {
  if (!ym || !parseDate(`${ym}-01`)) return 0
  return (Number(ym.slice(0, 4)) - Number(anchorMonth.value.slice(0, 4))) * 12
    + Number(ym.slice(5, 7)) - Number(anchorMonth.value.slice(5, 7))
}

function monthAtAnchorOffset(offset: number): string {
  return addMonths(props.goalAnchor, offset).slice(0, 7)
}

const effectiveGoalMaxOffset = computed(() => {
  if (props.noGoalPayoffMonth && parseDate(`${props.noGoalPayoffMonth}-01`)) {
    const noGoalOffset = monthIndexFromAnchor(props.noGoalPayoffMonth)
    if (noGoalOffset >= 0) return Math.min(props.goalMaxMonths, noGoalOffset)
  }
  return props.goalMaxMonths
})

const effectiveMaxMonth = computed(() => monthAtAnchorOffset(effectiveGoalMaxOffset.value))

const currentGoalMonth = computed(() => {
  const candidate = props.displayedGoalMonth || effectiveMaxMonth.value
  if (!candidate || !parseDate(`${candidate}-01`)) return effectiveMaxMonth.value
  if (candidate < anchorMonth.value) return anchorMonth.value
  if (candidate > effectiveMaxMonth.value) return effectiveMaxMonth.value
  return candidate
})

const currentGoalOffset = computed(() =>
  Math.max(0, Math.min(effectiveGoalMaxOffset.value, monthIndexFromAnchor(currentGoalMonth.value))),
)

const displayedOnceIndex = computed(() => {
  if (activeDrag.value?.mode === 'once') {
    return Math.max(0, Math.min(Math.max(0, onceSteps.value.length - 1), activeDrag.value.index))
  }
  return onceSliderIndex.value
})

const displayedMonthIndex = computed(() => {
  if (activeDrag.value?.mode === 'month') {
    return Math.max(0, Math.min(Math.max(0, monthSteps.value.length - 1), activeDrag.value.index))
  }
  return monthSliderIndex.value
})

const displayedGoalOffset = computed(() => {
  if (activeDrag.value?.mode === 'goal') {
    return Math.max(0, Math.min(effectiveGoalMaxOffset.value, activeDrag.value.index))
  }
  return currentGoalOffset.value
})

const displayedOnceCents = computed(() => {
  if (activeDrag.value?.mode === 'once') {
    return onceSteps.value[displayedOnceIndex.value] ?? 0
  }
  return validOnceCents.value
})

const displayedMonthCents = computed(() => {
  if (activeDrag.value?.mode === 'month') {
    return monthSteps.value[displayedMonthIndex.value] ?? 0
  }
  return validMonthCents.value
})

const displayedGoalMonthValue = computed(() => {
  if (activeDrag.value?.mode === 'goal') {
    return monthAtAnchorOffset(displayedGoalOffset.value)
  }
  return currentGoalMonth.value
})

const isDraggingMonth = computed(() => activeDrag.value?.mode === 'month')
const isGoalPreviewStale = computed(() =>
  activeDrag.value?.mode === 'goal' && displayedGoalOffset.value !== currentGoalOffset.value,
)

const currentGoalYear = computed(() => Number(displayedGoalMonthValue.value.slice(0, 4)))
const currentGoalMonthNum = computed(() => Number(displayedGoalMonthValue.value.slice(5, 7)))

const minGoalYear = computed(() => Number(anchorMonth.value.slice(0, 4)))
const maxGoalYear = computed(() => Number(effectiveMaxMonth.value.slice(0, 4)))

const availableYears = computed(() => {
  const list: number[] = []
  for (let y = minGoalYear.value; y <= maxGoalYear.value; y++) list.push(y)
  return list
})

function monthBoundsForYear(year: number): { min: number; max: number } {
  const min = year === minGoalYear.value ? Number(anchorMonth.value.slice(5, 7)) : 1
  const max = year === maxGoalYear.value ? Number(effectiveMaxMonth.value.slice(5, 7)) : 12
  return { min, max }
}

const availableMonths = computed(() => {
  const { min, max } = monthBoundsForYear(currentGoalYear.value)
  const list: { value: number; label: string }[] = []
  for (let m = min; m <= max; m++) {
    list.push({ value: m, label: SHORT_MONTHS[m - 1]! })
  }
  return list
})

// Pills and clear-button visibility
const oncePill = computed(() => {
  if (validOnceCents.value <= 0) return ''
  return shortCurrency(validOnceCents.value)
})

const monthIsAuto = computed(() => hasActiveGoal.value && !isDraggingMonth.value && validMonthCents.value > 0)

const monthPill = computed(() => {
  if (monthIsAuto.value) return `+${shortCurrency(validMonthCents.value)}/mo · from date`
  if (!hasActiveGoal.value && validMonthCents.value > 0) return `+${shortCurrency(validMonthCents.value)}/mo`
  return ''
})

const goalPill = computed(() => {
  if (!hasActiveGoal.value) return ''
  return formatMonthLabel(props.goalMonth)
})

const onceSliderIndex = computed(() => {
  const steps = onceSteps.value
  const frac = centsToSliderFraction(validOnceCents.value, steps)
  return Math.round(frac * Math.max(0, steps.length - 1))
})

const monthSliderIndex = computed(() => {
  const steps = monthSteps.value
  const frac = centsToSliderFraction(validMonthCents.value, steps)
  return Math.round(frac * Math.max(0, steps.length - 1))
})

const onceFraction = computed(() => {
  const max = Math.max(1, onceSteps.value.length - 1)
  return displayedOnceIndex.value / max
})

const monthFraction = computed(() => {
  const max = Math.max(1, monthSteps.value.length - 1)
  return displayedMonthIndex.value / max
})

const goalFraction = computed(() => {
  const max = Math.max(1, effectiveGoalMaxOffset.value)
  return displayedGoalOffset.value / max
})

function customDisplayValue(mode: 'once' | 'month'): string {
  if (focusedInput.value === mode) return draftInputs.value[mode]
  if (activeDrag.value?.mode === mode) {
    const draggedCents = mode === 'once' ? displayedOnceCents.value : displayedMonthCents.value
    if (draggedCents <= 0) return ''
    const presets = mode === 'once' ? ONCE_PRESETS : MONTH_PRESETS
    if ((presets as readonly number[]).includes(draggedCents)) return ''
    return shortCurrency(draggedCents)
  }
  const card = mode === 'once' ? onceCard.value : monthCard.value
  const cents = mode === 'once' ? onceCents.value : monthCents.value
  if (cents === null) return card.amount
  if (cents <= 0) return ''
  const presets = mode === 'once' ? ONCE_PRESETS : MONTH_PRESETS
  if ((presets as readonly number[]).includes(cents)) return ''
  return shortCurrency(cents)
}

function isCustomHighlighted(mode: 'once' | 'month'): boolean {
  const cents = activeDrag.value?.mode === mode
    ? (mode === 'once' ? displayedOnceCents.value : displayedMonthCents.value)
    : (mode === 'once' ? onceCents.value : monthCents.value)
  if (cents === null || cents <= 0) return false
  const presets = mode === 'once' ? ONCE_PRESETS : MONTH_PRESETS
  return !(presets as readonly number[]).includes(cents)
}

function toggleRow(key: AccordionRowKey) {
  if (props.disabled) return
  finishDrag()
  if (openRow.value === key) {
    openRow.value = ''
    return
  }
  // Never inject default values when opening a form — start strictly from current state.
  openRow.value = key
}

function resetDragTracking() {
  detachWindowReleaseListeners()
  pointerDragMode = null
  activeDrag.value = null
  lastCommittedSlider = null
  pendingKeyboardSlider = null
}

function selectPreset(mode: 'once' | 'month', cents: number) {
  if (props.disabled) return
  resetDragTracking()
  const card = mode === 'once' ? onceCard.value : monthCard.value
  const formatted = formatSliderCents(cents)
  draftInputs.value[mode] = ''
  emit('amount', card.id, formatted, 'nudge')
}

function handleCustomFocus(mode: 'once' | 'month', event: FocusEvent) {
  resetDragTracking()
  focusedInput.value = mode
  const cents = mode === 'once' ? onceCents.value : monthCents.value
  const card = mode === 'once' ? onceCard.value : monthCard.value
  draftInputs.value[mode] = cents === null ? card.amount : cents > 0 ? formatSliderCents(cents) : ''
  const input = event.target as HTMLInputElement | null
  if (input) {
    requestAnimationFrame(() => input.select())
  }
}

function handleCustomInput(mode: 'once' | 'month', event: Event) {
  const raw = (event.target as HTMLInputElement).value
  draftInputs.value[mode] = raw
  const cleaned = raw.replace(/[$,\s]/g, '')
  const card = mode === 'once' ? onceCard.value : monthCard.value
  emit('amount', card.id, cleaned === '' ? '0' : cleaned, 'input')
}

function handleCustomBlur(mode: 'once' | 'month') {
  focusedInput.value = null
  const card = mode === 'once' ? onceCard.value : monthCard.value
  const cleaned = draftInputs.value[mode].replace(/[$,\s]/g, '')
  emit('amount', card.id, cleaned === '' ? '0' : cleaned, 'blur')
}

function attachWindowReleaseListeners() {
  if (windowReleaseAttached || typeof window === 'undefined') return
  windowReleaseAttached = true
  window.addEventListener('pointerup', handleWindowRelease)
  window.addEventListener('pointercancel', handleWindowRelease)
  window.addEventListener('touchend', handleWindowRelease)
  window.addEventListener('touchcancel', handleWindowRelease)
}

function detachWindowReleaseListeners() {
  if (!windowReleaseAttached || typeof window === 'undefined') return
  windowReleaseAttached = false
  window.removeEventListener('pointerup', handleWindowRelease)
  window.removeEventListener('pointercancel', handleWindowRelease)
  window.removeEventListener('touchend', handleWindowRelease)
  window.removeEventListener('touchcancel', handleWindowRelease)
}

function startPointerDrag(mode: AccordionRowKey) {
  if (props.disabled || (mode === 'goal' && props.goalDisabled)) return
  if (pointerDragMode && pointerDragMode !== mode) {
    finishDrag()
  }
  pointerDragMode = mode
  lastCommittedSlider = null
  pendingKeyboardSlider = null
  attachWindowReleaseListeners()
}

function sliderCentsForIndex(mode: 'once' | 'month', idx: number): number {
  const steps = mode === 'once' ? onceSteps.value : monthSteps.value
  const clamped = Math.max(0, Math.min(Math.max(0, steps.length - 1), idx))
  return steps[clamped] ?? 0
}

function commitSliderValue(mode: AccordionRowKey, index: number) {
  lastCommittedSlider = { mode, index }
  pendingKeyboardSlider = null
  if (mode === 'goal') {
    commitGoalOffset(index)
    return
  }
  const cents = sliderCentsForIndex(mode, index)
  const card = mode === 'once' ? onceCard.value : monthCard.value
  draftInputs.value[mode] = ''
  emit('amount', card.id, formatSliderCents(cents), 'nudge')
}

function handleSliderInput(mode: 'once' | 'month', event: Event) {
  const idx = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(idx)) return
  if (pointerDragMode === mode) {
    activeDrag.value = { mode, index: idx }
    return
  }
  // Keyboard or discrete input without an active pointer drag updates immediately (debounced).
  lastCommittedSlider = null
  pendingKeyboardSlider = { mode, index: idx }
  const cents = sliderCentsForIndex(mode, idx)
  const card = mode === 'once' ? onceCard.value : monthCard.value
  draftInputs.value[mode] = ''
  emit('amount', card.id, formatSliderCents(cents), 'input')
}

function handleSliderChange(mode: AccordionRowKey, event: Event) {
  const idx = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(idx)) {
    finishDrag()
    return
  }
  if (activeDrag.value?.mode === mode || pointerDragMode === mode) {
    activeDrag.value = { mode, index: idx }
    finishDrag()
    return
  }
  if (pendingKeyboardSlider?.mode === mode && pendingKeyboardSlider.index === idx) {
    pendingKeyboardSlider = null
    emit('commit')
    return
  }
  if (lastCommittedSlider?.mode === mode && lastCommittedSlider.index === idx) {
    lastCommittedSlider = null
    return
  }
  commitSliderValue(mode, idx)
}

function handleWindowRelease() {
  finishDrag()
}

function finishDrag() {
  detachWindowReleaseListeners()
  const drag = activeDrag.value
  pointerDragMode = null
  activeDrag.value = null
  if (!drag) return
  commitSliderValue(drag.mode, drag.index)
}

function commitGoalOffset(offset: number) {
  const clamped = Math.max(0, Math.min(effectiveGoalMaxOffset.value, offset))
  const targetMonth = monthAtAnchorOffset(clamped)
  // Choosing the same month (or later) as the user's current no-goal finish date clears the date goal.
  if (props.noGoalPayoffMonth && targetMonth >= props.noGoalPayoffMonth) {
    emit('clearGoal')
    return
  }
  emit('goal', targetMonth)
}

function handleGoalStep(delta: -1 | 1) {
  if (props.goalDisabled) return
  resetDragTracking()
  commitGoalOffset(currentGoalOffset.value + delta)
}

function handleGoalMonthSelect(event: Event) {
  resetDragTracking()
  const m = Number((event.target as HTMLSelectElement).value)
  const ym = `${currentGoalYear.value}-${String(m).padStart(2, '0')}`
  commitGoalOffset(monthIndexFromAnchor(ym))
}

function handleGoalYearSelect(event: Event) {
  resetDragTracking()
  const y = Number((event.target as HTMLSelectElement).value)
  const { min, max } = monthBoundsForYear(y)
  const m = Math.max(min, Math.min(max, currentGoalMonthNum.value))
  const ym = `${y}-${String(m).padStart(2, '0')}`
  commitGoalOffset(monthIndexFromAnchor(ym))
}

function handleGoalSliderInput(event: Event) {
  const offset = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(offset)) return
  if (pointerDragMode === 'goal') {
    activeDrag.value = { mode: 'goal', index: offset }
    return
  }
  lastCommittedSlider = { mode: 'goal', index: offset }
  commitGoalOffset(offset)
}

function clearRow(key: AccordionRowKey) {
  resetDragTracking()
  if (key === 'once') {
    draftInputs.value.once = ''
    emit('amount', onceCard.value.id, '0', 'nudge')
  } else if (key === 'month') {
    draftInputs.value.month = ''
    emit('amount', monthCard.value.id, '0', 'nudge')
  } else {
    emit('clearGoal')
  }
  if (openRow.value === key) {
    openRow.value = ''
  }
}

function collapseAll() {
  finishDrag()
  openRow.value = ''
}

watch(() => props.disabled, (isDisabled) => {
  if (isDisabled) collapseAll()
})

onBeforeUnmount(() => {
  detachWindowReleaseListeners()
})

defineExpose({ stop: finishDrag, collapseAll })
</script>

<template>
  <div class="accordion" data-testid="plan-accordion">
    <!-- Row 1: Pay extra today -->
    <div
      class="acc-item"
      :class="{ 'is-open': openRow === 'once', 'is-active': validOnceCents > 0 }"
      data-testid="acc-row-once"
    >
      <div class="acc-head">
        <button
          class="acc-trigger"
          type="button"
          :disabled="disabled"
          :aria-expanded="openRow === 'once'"
          aria-controls="acc-body-once"
          data-testid="acc-toggle-once"
          @click="toggleRow('once')"
        >
          <span class="acc-glyph" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M6 12h.1M18 12h.1" />
            </svg>
          </span>
          <span class="acc-title">Pay extra today</span>
          <span v-if="oncePill && openRow !== 'once'" class="acc-pill" data-testid="acc-pill-once">{{ oncePill }}</span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
        <button
          v-if="validOnceCents > 0 && openRow !== 'once'"
          class="acc-clear"
          type="button"
          aria-label="Clear extra today"
          data-testid="acc-clear-once"
          @click="clearRow('once')"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div v-if="openRow === 'once'" id="acc-body-once" class="acc-body">
        <div class="picks">
          <button
            v-for="preset in ONCE_PRESETS"
            :key="preset"
            class="preset"
            :class="{ on: displayedOnceCents === preset }"
            type="button"
            :disabled="disabled || preset > balanceCents"
            :aria-pressed="displayedOnceCents === preset"
            :data-testid="`once-preset-${preset / 100}`"
            @click="selectPreset('once', preset)"
          >
            {{ shortCurrency(preset) }}
          </button>
          <input
            id="extra-payment-amount"
            class="custom"
            :class="{ on: isCustomHighlighted('once'), invalid: Boolean(errors.amount) }"
            type="text"
            inputmode="decimal"
            placeholder="Other"
            aria-label="Other one-time amount in dollars"
            :aria-invalid="Boolean(errors.amount)"
            :value="customDisplayValue('once')"
            autocomplete="off"
            data-testid="once-custom-input"
            @focus="handleCustomFocus('once', $event)"
            @input="handleCustomInput('once', $event)"
            @blur="handleCustomBlur('once')"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </div>

        <div class="rangebox" :class="{ 'is-disabled': disabled || onceSteps.length <= 1 }">
          <div class="slider-track" aria-hidden="true">
            <div
              class="slider-fill"
              data-testid="once-slider-fill"
              :style="{ transform: `scaleX(${onceFraction})` }"
            />
          </div>
          <input
            class="slider"
            type="range"
            min="0"
            :max="Math.max(0, onceSteps.length - 1)"
            step="1"
            :value="displayedOnceIndex"
            :disabled="disabled || onceSteps.length <= 1"
            aria-label="Extra payment today"
            data-testid="once-slider"
            @pointerdown="startPointerDrag('once')"
            @touchstart.passive="startPointerDrag('once')"
            @input="handleSliderInput('once', $event)"
            @change="handleSliderChange('once', $event)"
            @blur="finishDrag"
          />
        </div>

        <p v-if="errors.amount" class="row-error" role="alert">{{ errors.amount }}</p>

        <div class="body-foot">
          <span class="body-note">One-time payment applied today</span>
          <button
            v-if="displayedOnceCents > 0 || errors.amount"
            class="text-btn"
            type="button"
            data-testid="once-body-clear"
            @click="clearRow('once')"
          >
            Clear
          </button>
        </div>
      </div>
    </div>

    <!-- Row 2: Pay extra each month -->
    <div
      class="acc-item"
      :class="{
        'is-open': openRow === 'month',
        'is-active': !hasActiveGoal && validMonthCents > 0,
        'is-auto': monthIsAuto,
      }"
      data-testid="acc-row-month"
    >
      <div class="acc-head">
        <button
          class="acc-trigger"
          type="button"
          :disabled="disabled"
          :aria-expanded="openRow === 'month'"
          aria-controls="acc-body-month"
          data-testid="acc-toggle-month"
          @click="toggleRow('month')"
        >
          <span class="acc-glyph" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M20 9V7a2 2 0 0 0-2-2H4m0 0 3-3M4 5l3 3M4 15v2a2 2 0 0 0 2 2h14m0 0-3-3m3 3-3 3" />
            </svg>
          </span>
          <span class="acc-title">Pay extra each month</span>
          <span
            v-if="monthPill && (openRow !== 'month' || monthIsAuto)"
            class="acc-pill"
            :class="{ auto: monthIsAuto }"
            data-testid="acc-pill-month"
          >
            {{ monthPill }}
          </span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
        <button
          v-if="!hasActiveGoal && validMonthCents > 0 && openRow !== 'month'"
          class="acc-clear"
          type="button"
          aria-label="Clear extra each month"
          data-testid="acc-clear-month"
          @click="clearRow('month')"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div v-if="openRow === 'month'" id="acc-body-month" class="acc-body">
        <div class="picks">
          <button
            v-for="preset in MONTH_PRESETS"
            :key="preset"
            class="preset"
            :class="{ on: (!hasActiveGoal || isDraggingMonth) && displayedMonthCents === preset }"
            type="button"
            :disabled="disabled || preset > balanceCents"
            :aria-pressed="(!hasActiveGoal || isDraggingMonth) && displayedMonthCents === preset"
            :data-testid="`month-preset-${preset / 100}`"
            @click="selectPreset('month', preset)"
          >
            +{{ shortCurrency(preset) }}
          </button>
          <input
            id="extra-monthly-amount"
            class="custom"
            :class="{ on: (!hasActiveGoal || isDraggingMonth) && isCustomHighlighted('month'), invalid: Boolean(errors.monthly) }"
            type="text"
            inputmode="decimal"
            placeholder="Other"
            aria-label="Other monthly amount in dollars"
            :aria-invalid="Boolean(errors.monthly)"
            :value="customDisplayValue('month')"
            autocomplete="off"
            data-testid="month-custom-input"
            @focus="handleCustomFocus('month', $event)"
            @input="handleCustomInput('month', $event)"
            @blur="handleCustomBlur('month')"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </div>

        <div class="rangebox" :class="{ 'is-disabled': disabled || monthSteps.length <= 1 }">
          <div class="slider-track" aria-hidden="true">
            <div
              class="slider-fill"
              data-testid="month-slider-fill"
              :style="{ transform: `scaleX(${monthFraction})` }"
            />
          </div>
          <input
            class="slider"
            type="range"
            min="0"
            :max="Math.max(0, monthSteps.length - 1)"
            step="1"
            :value="displayedMonthIndex"
            :disabled="disabled || monthSteps.length <= 1"
            aria-label="Extra monthly payment"
            data-testid="month-slider"
            @pointerdown="startPointerDrag('month')"
            @touchstart.passive="startPointerDrag('month')"
            @input="handleSliderInput('month', $event)"
            @change="handleSliderChange('month', $event)"
            @blur="finishDrag"
          />
        </div>

        <p v-if="errors.monthly" class="row-error" role="alert">{{ errors.monthly }}</p>

        <div class="body-foot">
          <span class="body-note" data-testid="month-body-note">
            <template v-if="displayedMonthCents > 0">
              {{ shortCurrency(minimumCents + displayedMonthCents) }}/mo total ({{ shortCurrency(minimumCents) }} min + {{ shortCurrency(displayedMonthCents) }} extra)
            </template>
            <template v-else>
              Added on top of {{ shortCurrency(minimumCents) }}/mo minimums
            </template>
          </span>
          <button
            v-if="displayedMonthCents > 0 || errors.monthly"
            class="text-btn"
            type="button"
            data-testid="month-body-clear"
            @click="clearRow('month')"
          >
            Clear
          </button>
        </div>
      </div>
    </div>

    <!-- Row 3: Pick a payoff date -->
    <div
      class="acc-item"
      :class="{ 'is-open': openRow === 'goal', 'is-active': hasActiveGoal }"
      data-testid="acc-row-goal"
    >
      <div class="acc-head">
        <button
          class="acc-trigger"
          type="button"
          :disabled="goalDisabled"
          :aria-expanded="openRow === 'goal'"
          aria-controls="acc-body-goal"
          data-testid="acc-toggle-goal"
          @click="toggleRow('goal')"
        >
          <span class="acc-glyph" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM8 3v4m8-4v4M3 10h18m-12 5 2 2 4-4" />
            </svg>
          </span>
          <span class="acc-title">Pick a payoff date</span>
          <span v-if="goalPill && openRow !== 'goal'" class="acc-pill" data-testid="acc-pill-goal">{{ goalPill }}</span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
        <button
          v-if="hasActiveGoal && openRow !== 'goal'"
          class="acc-clear"
          type="button"
          aria-label="Clear payoff date"
          data-testid="acc-clear-goal"
          @click="clearRow('goal')"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div v-if="openRow === 'goal'" id="acc-body-goal" class="acc-body" :aria-busy="goalBusy || undefined">
        <div class="goal-controls">
          <button
            class="goal-step"
            type="button"
            aria-label="Pay off one month earlier"
            :disabled="goalDisabled || currentGoalOffset <= 0"
            data-testid="goal-prev-month"
            @click="handleGoalStep(-1)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m15 6-6 6 6 6" />
            </svg>
          </button>

          <select
            id="payoff-goal-month-select"
            class="goal-select"
            aria-label="Payoff month"
            :disabled="goalDisabled"
            :value="currentGoalMonthNum"
            data-testid="goal-month-select"
            @change="handleGoalMonthSelect"
          >
            <option v-for="item in availableMonths" :key="item.value" :value="item.value">
              {{ item.label }}
            </option>
          </select>

          <select
            id="payoff-goal-year-select"
            class="goal-select"
            aria-label="Payoff year"
            :disabled="goalDisabled"
            :value="currentGoalYear"
            data-testid="goal-year-select"
            @change="handleGoalYearSelect"
          >
            <option v-for="year in availableYears" :key="year" :value="year">
              {{ year }}
            </option>
          </select>

          <button
            class="goal-step"
            type="button"
            aria-label="Pay off one month later"
            :disabled="goalDisabled || currentGoalOffset >= effectiveGoalMaxOffset"
            data-testid="goal-next-month"
            @click="handleGoalStep(1)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
        </div>

        <div class="rangebox" :class="{ 'is-disabled': goalDisabled || effectiveGoalMaxOffset <= 0 }">
          <div class="slider-track" aria-hidden="true">
            <div
              class="slider-fill"
              data-testid="goal-slider-fill"
              :style="{ transform: `scaleX(${goalFraction})` }"
            />
          </div>
          <input
            class="slider"
            type="range"
            min="0"
            :max="Math.max(0, effectiveGoalMaxOffset)"
            step="1"
            :value="displayedGoalOffset"
            :disabled="goalDisabled || effectiveGoalMaxOffset <= 0"
            aria-label="Target payoff date"
            data-testid="goal-slider"
            @pointerdown="startPointerDrag('goal')"
            @touchstart.passive="startPointerDrag('goal')"
            @input="handleGoalSliderInput"
            @change="handleSliderChange('goal', $event)"
            @blur="finishDrag"
          />
        </div>

        <div v-if="goalBusy" class="goal-answer" role="status" data-testid="goal-answer">
          <span>Calculating monthly extra…</span>
        </div>
        <div v-else-if="!isGoalPreviewStale && hasFullPayoffQuote && fullPayoffTotalCents !== null" class="goal-answer" data-testid="goal-answer">
          <span>Pay off everything today</span>
          <strong>{{ money(fullPayoffTotalCents) }}</strong>
        </div>
        <div v-else-if="!isGoalPreviewStale && hasActiveGoal && validMonthCents > 0" class="goal-answer" data-testid="goal-answer">
          <span>{{ validOnceCents > 0 ? `With ${shortCurrency(validOnceCents)} today, needs` : 'Needs extra monthly' }}</span>
          <strong>+{{ money(validMonthCents) }}/mo</strong>
        </div>

        <p v-if="goalStatus && !goalBusy" class="row-error" role="alert">{{ goalStatus }}</p>

        <div class="body-foot">
          <span class="body-note">Sets your monthly extra automatically</span>
          <button
            v-if="hasActiveGoal"
            class="text-btn"
            type="button"
            data-testid="goal-body-clear"
            @click="clearRow('goal')"
          >
            Clear
          </button>
        </div>
      </div>
    </div>

    <p v-if="errors.general" class="accordion-feedback error" role="alert">{{ errors.general }}</p>
    <p v-else-if="preferenceNotice" class="accordion-feedback" role="status" data-testid="preference-notice">{{ preferenceNotice }}</p>
  </div>
</template>

<style scoped>
.accordion {
  --card-radius: 1.25rem;
  --row-inset: 0.5rem;
  --row-radius: calc(var(--card-radius) - var(--row-inset));
  position: relative;
  isolation: isolate;
  padding-top: var(--space-1);
  border-radius: 0 0 var(--card-radius) var(--card-radius);
}

/* Seamlessly tuck the white drawer behind the flush dark hero's bottom corners */
.accordion::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: calc(-1 * var(--card-radius)) 0 0;
  border: 1px solid var(--border);
  border-top: 0;
  border-radius: inherit;
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  pointer-events: none;
}

.acc-item {
  position: relative;
}

.acc-item + .acc-item::before {
  content: '';
  position: absolute;
  inset: 0 var(--space-4) auto;
  height: 1px;
  background: var(--border);
}

.acc-head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--row-inset);
}

/* Exact concentric 8px inset on left, right, and bottom of the last collapsed lip */
.acc-item:last-of-type:not(.is-open) .acc-head {
  padding-bottom: var(--row-inset);
}

.acc-trigger {
  flex: 1;
  min-width: 0;
  min-height: 3rem;
  padding: var(--space-1);
  border: 0;
  border-radius: var(--row-radius);
  background: transparent;
  color: var(--text);
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-2);
  font-size: 0.9375rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  text-align: left;
  transition: background 150ms ease;
}

@media (hover: hover) and (pointer: fine) {
  .acc-trigger:hover:not(:disabled) {
    background: #efefef;
  }
}

.acc-trigger:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.acc-glyph {
  width: 2.5rem;
  height: 2.5rem;
  border-radius: calc(var(--row-radius) - var(--space-1));
  background: var(--surface-muted);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 150ms ease, color 150ms ease;
}

.acc-item.is-active .acc-glyph {
  background: var(--savings-surface);
  color: var(--savings-text);
}

.acc-item.is-auto .acc-glyph {
  background: #eef4f1;
  color: var(--savings-text);
}

.acc-title {
  flex: 1;
  min-width: 0;
  line-height: 1.25rem;
}

.acc-pill {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-full);
  font-size: 0.8125rem;
  line-height: 1rem;
  font-weight: 700;
  white-space: nowrap;
  background: var(--savings-surface);
  color: var(--savings-text);
  font-variant-numeric: tabular-nums;
}

.acc-pill.auto {
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-weight: 600;
}

.acc-chev {
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding-right: var(--space-1);
  transition: transform 180ms ease;
}

.acc-item.is-open .acc-chev {
  transform: rotate(90deg);
  color: var(--text);
}

.acc-clear {
  width: var(--size-touch-target);
  min-height: 3rem;
  padding: 0;
  border: 0;
  border-radius: var(--row-radius);
  background: transparent;
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

@media (hover: hover) and (pointer: fine) {
  .acc-clear:hover {
    background: var(--surface-muted);
    color: var(--text);
  }
}

.acc-body {
  padding: var(--space-1) var(--space-4) var(--space-4);
}

.picks {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(6rem, 1.24fr);
  gap: var(--space-2);
  min-height: var(--size-touch-target);
}

.preset,
.custom,
.goal-step,
.goal-select {
  min-height: var(--size-touch-target);
  border: 0;
  border-radius: var(--radius-md);
  box-shadow: inset 0 0 0 1px #dcdcdc;
  background: #f7f7f7;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.preset {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 var(--space-2);
  font-size: 0.9375rem;
  font-weight: 600;
}

.preset:disabled {
  opacity: 0.38;
  cursor: not-allowed;
}

.custom {
  width: 100%;
  min-width: 0;
  padding: 0 var(--space-2);
  background: var(--surface);
  text-align: center;
  font-size: max(16px, 1rem);
  font-weight: 600;
}

.custom::placeholder {
  color: var(--text-secondary);
  font-weight: 500;
}

.preset.on,
.custom.on {
  background: var(--highlight-background);
  color: var(--highlight-text);
  box-shadow: none;
}

.custom:focus {
  background: var(--surface);
  color: var(--text);
  outline: 2px solid var(--highlight-background);
  outline-offset: -2px;
}

.custom.invalid {
  box-shadow: inset 0 0 0 1.5px var(--danger);
}

.goal-controls {
  display: grid;
  grid-template-columns: var(--size-touch-target) minmax(0, 1fr) minmax(0, 1.15fr) var(--size-touch-target);
  gap: var(--space-2);
}

.goal-step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}

.goal-step:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

.goal-select {
  width: 100%;
  min-width: 0;
  padding: 0 var(--space-1);
  text-align: center;
  text-align-last: center;
  font-size: max(16px, 1rem);
  font-weight: 600;
  cursor: pointer;
}

.rangebox {
  position: relative;
  height: var(--size-touch-target);
  margin-top: var(--space-1);
  display: flex;
  align-items: center;
}

.rangebox.is-disabled {
  opacity: 0.42;
}

.slider-track {
  position: absolute;
  left: 0;
  right: 0;
  top: 50%;
  height: 4px;
  transform: translateY(-50%);
  border-radius: var(--radius-full);
  background: #e5e5e5;
  overflow: hidden;
  pointer-events: none;
}

.slider-fill {
  width: 100%;
  height: 100%;
  background: var(--highlight-background);
  transform-origin: left center;
  will-change: transform;
}

.slider {
  position: relative;
  z-index: 1;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  height: var(--size-touch-target);
  margin: 0;
  background: transparent;
  touch-action: pan-y;
}

.slider:disabled {
  cursor: not-allowed;
}

.slider::-webkit-slider-runnable-track {
  height: 4px;
  background: transparent;
}

.slider::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  height: 1.5rem;
  width: 1.5rem;
  margin-top: -0.625rem;
  border-radius: 50%;
  border: 3px solid var(--highlight-background);
  background: var(--surface);
  box-shadow: 0 2px 4px rgba(32, 32, 32, 0.14);
}

.slider::-moz-range-track {
  height: 4px;
  background: transparent;
}

.slider::-moz-range-thumb {
  height: 1.25rem;
  width: 1.25rem;
  border-radius: 50%;
  border: 3px solid var(--highlight-background);
  background: var(--surface);
  box-shadow: 0 2px 4px rgba(32, 32, 32, 0.14);
}

.goal-answer {
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: var(--font-sm);
  line-height: 1.25rem;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-variant-numeric: tabular-nums;
}

.goal-answer strong {
  white-space: nowrap;
}

.body-foot {
  margin-top: var(--space-1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 2.25rem;
}

.body-note {
  font-size: var(--font-xs);
  line-height: 1rem;
  color: var(--text-secondary);
}

.text-btn {
  min-height: 2.25rem;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.8125rem;
  font-weight: 600;
}

@media (hover: hover) and (pointer: fine) {
  .text-btn:hover {
    background: var(--surface-muted);
    color: var(--text);
  }
}

.row-error {
  margin: var(--space-1) 0 0;
  font-size: var(--font-xs);
  line-height: 1.4;
  color: var(--danger);
}

.accordion-feedback {
  margin: 0;
  padding: 0 var(--space-4) var(--space-3);
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
}

.accordion-feedback.error {
  color: var(--danger);
}
</style>
