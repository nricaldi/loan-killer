<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { addMonths, parseDate } from '../domain/dates'
import type {
  ExtraChangeSource,
  GoalFailure,
  PlanDrafts,
  PlanGoal,
  SavingCardKind,
} from '../domain/simulatorState'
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

const ONCE_PRESETS = [10_000, 30_000, 50_000] as const
const MONTH_PRESETS = [2_500, 5_000, 10_000] as const

const props = withDefaults(defineProps<{
  userOneTimeCents: number
  userMonthlyCents: number
  effectiveMonthlyCents: number
  solvedMonthlyCents: number | null
  goal: PlanGoal
  goalPayoffDate?: string | null
  goalFailure?: GoalFailure | null
  drafts: PlanDrafts
  isCoveredBudget?: boolean
  fullPayoffTotalCents?: number | null
  disabled: boolean
  balanceCents: number
  minimumCents: number
  goalAnchor: string
  goalMaxMonths: number
  currentProjectedPayoffMonth: string
  isCalculating: boolean
  goalDisabled: boolean
  hasValidPlan: boolean
  errors: { amount?: string; monthly?: string; general?: string }
  preferenceNotice?: string
  goalDeltaNotice?: string
}>(), {
  goalPayoffDate: null,
  goalFailure: null,
  isCoveredBudget: false,
  fullPayoffTotalCents: null,
  preferenceNotice: '',
  goalDeltaNotice: '',
})

const emit = defineEmits<{
  editOneTime: [value: string, source: ExtraChangeSource]
  editMonthly: [value: string, source: ExtraChangeSource]
  clearRow: [field: SavingCardKind]
  adoptSolvedMonthly: []
  setGoal: [goal: Exclude<PlanGoal, { kind: 'none' }>]
  clearGoal: []
  commit: []
  open: []
  reveal: []
}>()

const openRow = ref<AccordionRowKey | ''>('')
const rowTouched = ref(false)
const focusedInput = ref<'once' | 'month' | null>(null)
const draftInputs = ref<{ once: string; month: string }>({ once: '', month: '' })
const inputDirty = { once: false, month: false }
const activeDrag = ref<{ mode: AccordionRowKey; index: number } | null>(null)
let pointerDragMode: AccordionRowKey | null = null
let windowReleaseAttached = false
let lastCommittedSlider: { mode: AccordionRowKey; index: number } | null = null
let pendingKeyboardSlider: { mode: 'once' | 'month'; index: number } | null = null

const isTodayGoal = computed(() => props.goal.kind === 'today')
const isByMonthGoal = computed(() => props.goal.kind === 'by-month')
const hasActiveGoal = computed(() => props.goal.kind !== 'none')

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

// Goal slider positions:
//   0 = explicit "Today" ({ kind: 'today' })
//   1 = anchorMonth ({ kind: 'by-month', month: anchorMonth })
//   1 + k = addMonths(goalAnchor, k) up to 1 + goalMaxMonths
const anchorMonth = computed(() => props.goalAnchor.slice(0, 7))

function monthIndexFromAnchor(ym: string): number {
  if (!ym || !parseDate(`${ym}-01`)) return 0
  return (Number(ym.slice(0, 4)) - Number(anchorMonth.value.slice(0, 4))) * 12
    + Number(ym.slice(5, 7)) - Number(anchorMonth.value.slice(5, 7))
}

function monthAtAnchorOffset(monthOffset: number): string {
  return addMonths(props.goalAnchor, monthOffset).slice(0, 7)
}

const maxSliderPos = computed(() => 1 + Math.max(0, props.goalMaxMonths))
const maxCalendarMonth = computed(() => monthAtAnchorOffset(Math.max(0, props.goalMaxMonths)))

const currentGoalSliderPos = computed(() => {
  if (props.goal.kind === 'today') return 0
  if (props.goal.kind === 'by-month') {
    const idx = monthIndexFromAnchor(props.goal.month)
    return Math.max(1, Math.min(maxSliderPos.value, 1 + idx))
  }
  // No active goal: initialize thumb at current projected payoff without creating a goal.
  const proj = props.currentProjectedPayoffMonth
  if (proj && parseDate(`${proj}-01`)) {
    const idx = monthIndexFromAnchor(proj)
    if (idx >= 0) return Math.max(1, Math.min(maxSliderPos.value, 1 + idx))
  }
  return maxSliderPos.value
})

const displayedGoalPos = computed(() => {
  if (activeDrag.value?.mode === 'goal') {
    return Math.max(0, Math.min(maxSliderPos.value, activeDrag.value.index))
  }
  return currentGoalSliderPos.value
})

const displayedGoalIsToday = computed(() => displayedGoalPos.value === 0)

const displayedGoalMonthValue = computed(() => {
  if (displayedGoalPos.value <= 0) return anchorMonth.value
  return monthAtAnchorOffset(displayedGoalPos.value - 1)
})

const currentGoalYear = computed(() => Number(displayedGoalMonthValue.value.slice(0, 4)))
const currentGoalMonthSelectValue = computed(() =>
  displayedGoalIsToday.value ? 'today' : String(Number(displayedGoalMonthValue.value.slice(5, 7))),
)

const minGoalYear = computed(() => Number(anchorMonth.value.slice(0, 4)))
const maxGoalYear = computed(() => Number(maxCalendarMonth.value.slice(0, 4)))

const availableYears = computed(() => {
  const list: number[] = []
  for (let y = minGoalYear.value; y <= maxGoalYear.value; y++) list.push(y)
  return list
})

function monthBoundsForYear(year: number): { min: number; max: number } {
  const min = year === minGoalYear.value ? Number(anchorMonth.value.slice(5, 7)) : 1
  const max = year === maxGoalYear.value ? Number(maxCalendarMonth.value.slice(5, 7)) : 12
  return { min, max }
}

const availableMonths = computed(() => {
  const { min, max } = monthBoundsForYear(currentGoalYear.value)
  const list: Array<{ value: string; label: string }> = []
  if (currentGoalYear.value === minGoalYear.value) {
    list.push({ value: 'today', label: 'Today' })
  }
  for (let m = min; m <= max; m++) {
    list.push({ value: String(m), label: SHORT_MONTHS[m - 1]! })
  }
  return list
})

const activeMonthlyDisplayCents = computed(() => {
  if (isTodayGoal.value) return props.userMonthlyCents
  if (props.isCoveredBudget) return props.userMonthlyCents
  if (isByMonthGoal.value) return props.effectiveMonthlyCents
  return props.userMonthlyCents
})

const onceSliderIndex = computed(() => {
  const steps = onceSteps.value
  const frac = centsToSliderFraction(props.userOneTimeCents, steps)
  return Math.round(frac * Math.max(0, steps.length - 1))
})

const monthSliderIndex = computed(() => {
  const steps = monthSteps.value
  const frac = centsToSliderFraction(activeMonthlyDisplayCents.value, steps)
  return Math.round(frac * Math.max(0, steps.length - 1))
})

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

const displayedOnceCents = computed(() => {
  if (activeDrag.value?.mode === 'once') {
    return onceSteps.value[displayedOnceIndex.value] ?? 0
  }
  return props.userOneTimeCents
})

const displayedMonthCents = computed(() => {
  if (activeDrag.value?.mode === 'month') {
    return monthSteps.value[displayedMonthIndex.value] ?? 0
  }
  return activeMonthlyDisplayCents.value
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
  const max = Math.max(1, maxSliderPos.value)
  return displayedGoalPos.value / max
})

// Collapsed row pills
const oncePill = computed<{ text: string; tone: 'active' | 'muted' | 'error' } | null>(() => {
  if (props.errors.amount) return { text: 'Fix amount', tone: 'error' }
  if (isTodayGoal.value) {
    return props.userOneTimeCents > 0
      ? { text: `${shortCurrency(props.userOneTimeCents)} · Paused`, tone: 'muted' }
      : null
  }
  if (props.userOneTimeCents <= 0) return null
  return { text: shortCurrency(props.userOneTimeCents), tone: 'active' }
})

const monthPill = computed<{ text: string; tone: 'active' | 'muted' | 'error' } | null>(() => {
  if (props.errors.monthly) return { text: 'Fix amount', tone: 'error' }
  if (isTodayGoal.value) {
    return props.userMonthlyCents > 0
      ? { text: `+${shortCurrency(props.userMonthlyCents)}/mo · Paused`, tone: 'muted' }
      : null
  }
  if (props.isCoveredBudget) {
    return { text: '$0 needed', tone: 'muted' }
  }
  if (isByMonthGoal.value) {
    if (props.solvedMonthlyCents === 0) return { text: '$0 needed', tone: 'muted' }
    if (props.effectiveMonthlyCents > 0) {
      return { text: `+${shortCurrency(props.effectiveMonthlyCents)}/mo · from date`, tone: 'active' }
    }
    return null
  }
  if (props.userMonthlyCents <= 0) return null
  return { text: `+${shortCurrency(props.userMonthlyCents)}/mo`, tone: 'active' }
})

const goalPill = computed<{ text: string; tone: 'active' | 'muted' | 'error' } | null>(() => {
  if (props.goalFailure) return { text: 'Needs date', tone: 'error' }
  if (props.goal.kind === 'today') return { text: 'Today', tone: 'active' }
  if (props.goal.kind === 'by-month') {
    return { text: formatMonthLabel(props.goal.month), tone: 'active' }
  }
  return null
})

const goalOnTrackText = computed(() => {
  if (props.goal.kind !== 'by-month' || props.goalFailure || props.isCalculating) return ''
  if (props.solvedMonthlyCents !== 0) return ''
  if (props.isCoveredBudget) return 'Already on track · Today'
  if (props.goalPayoffDate) return `Already on track · ${formatMonthLabel(props.goalPayoffDate.slice(0, 7))}`
  return 'Already on track'
})

const goalRestoreHint = computed(() => {
  if (!hasActiveGoal.value || props.userMonthlyCents <= 0) return ''
  if (props.goal.kind === 'by-month' && props.userMonthlyCents === props.effectiveMonthlyCents) return ''
  return `Back to ${shortCurrency(props.userMonthlyCents)}/mo`
})

const canAdoptSolvedMonthly = computed(() =>
  isByMonthGoal.value
  && !props.isCoveredBudget
  && !props.goalFailure
  && !props.isCalculating
  && props.solvedMonthlyCents !== null
  && props.solvedMonthlyCents > 0,
)

const isPresetSelectable = (preset: number) => !props.disabled && preset <= props.balanceCents

function isPresetOn(mode: 'once' | 'month', preset: number): boolean {
  if (!isPresetSelectable(preset)) return false
  if (mode === 'once') return displayedOnceCents.value === preset
  return displayedMonthCents.value === preset
}

function customDisplayValue(mode: 'once' | 'month'): string {
  if (focusedInput.value === mode) return draftInputs.value[mode]
  const draft = mode === 'once' ? props.drafts.oneTime : props.drafts.monthly
  if (draft.error) return draft.raw
  const cents = mode === 'once' ? displayedOnceCents.value : displayedMonthCents.value
  if (cents <= 0) return ''
  const presets = mode === 'once' ? ONCE_PRESETS : MONTH_PRESETS
  if ((presets as readonly number[]).includes(cents) && cents <= props.balanceCents) return ''
  return shortCurrency(cents)
}

function isCustomHighlighted(mode: 'once' | 'month'): boolean {
  const draft = mode === 'once' ? props.drafts.oneTime : props.drafts.monthly
  if (draft.error) return false
  const cents = mode === 'once' ? displayedOnceCents.value : displayedMonthCents.value
  if (cents <= 0) return false
  const presets = mode === 'once' ? ONCE_PRESETS : MONTH_PRESETS
  return !((presets as readonly number[]).includes(cents) && cents <= props.balanceCents)
}

function toggleRow(key: AccordionRowKey) {
  if (props.disabled || (key === 'goal' && props.goalDisabled)) return
  finishDrag()
  if (openRow.value === key) {
    openRow.value = ''
    rowTouched.value = false
    return
  }
  // Never inject default values when opening a form — start strictly from current state.
  openRow.value = key
  rowTouched.value = false
  emit('open')
}

function openRowDirectly(key: AccordionRowKey) {
  if (props.disabled || (key === 'goal' && props.goalDisabled)) return
  finishDrag()
  openRow.value = key
  rowTouched.value = false
  emit('open')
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
  rowTouched.value = true
  const formatted = formatSliderCents(cents)
  draftInputs.value[mode] = ''
  if (mode === 'once') emit('editOneTime', formatted, 'nudge')
  else emit('editMonthly', formatted, 'nudge')
}

function handleCustomFocus(mode: 'once' | 'month', event: FocusEvent) {
  resetDragTracking()
  focusedInput.value = mode
  inputDirty[mode] = false
  const draft = mode === 'once' ? props.drafts.oneTime : props.drafts.monthly
  const cents = mode === 'once' ? props.userOneTimeCents : activeMonthlyDisplayCents.value
  draftInputs.value[mode] = draft.error ? draft.raw : cents > 0 ? formatSliderCents(cents) : ''
  const input = event.target as HTMLInputElement | null
  if (input) {
    requestAnimationFrame(() => input.select())
  }
}

function handleCustomInput(mode: 'once' | 'month', event: Event) {
  rowTouched.value = true
  inputDirty[mode] = true
  const raw = (event.target as HTMLInputElement).value
  draftInputs.value[mode] = raw
  const cleaned = raw.replace(/[$,\s]/g, '')
  const val = cleaned === '' ? '0' : cleaned
  if (mode === 'once') emit('editOneTime', val, 'input')
  else emit('editMonthly', val, 'input')
}

function handleCustomBlur(mode: 'once' | 'month') {
  focusedInput.value = null
  if (!inputDirty[mode]) return
  inputDirty[mode] = false
  const cleaned = draftInputs.value[mode].replace(/[$,\s]/g, '')
  const val = cleaned === '' ? '0' : cleaned
  if (mode === 'once') emit('editOneTime', val, 'blur')
  else emit('editMonthly', val, 'blur')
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
  if (mode === 'month' && props.isCoveredBudget) return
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
  rowTouched.value = true
  if (mode === 'goal') {
    commitGoalPos(index)
    return
  }
  const cents = sliderCentsForIndex(mode, index)
  draftInputs.value[mode] = ''
  const formatted = formatSliderCents(cents)
  if (mode === 'once') emit('editOneTime', formatted, 'nudge')
  else emit('editMonthly', formatted, 'nudge')
}

function handleSliderInput(mode: 'once' | 'month', event: Event) {
  const idx = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(idx)) return
  if (pointerDragMode === mode) {
    activeDrag.value = { mode, index: idx }
    return
  }
  rowTouched.value = true
  lastCommittedSlider = null
  pendingKeyboardSlider = { mode, index: idx }
  const cents = sliderCentsForIndex(mode, idx)
  draftInputs.value[mode] = ''
  const formatted = formatSliderCents(cents)
  if (mode === 'once') emit('editOneTime', formatted, 'input')
  else emit('editMonthly', formatted, 'input')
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

function commitGoalPos(pos: number) {
  const clamped = Math.max(0, Math.min(maxSliderPos.value, pos))
  rowTouched.value = true
  if (clamped === 0) {
    emit('setGoal', { kind: 'today' })
    return
  }
  emit('setGoal', { kind: 'by-month', month: monthAtAnchorOffset(clamped - 1) })
}

function handleGoalStep(delta: -1 | 1) {
  if (props.goalDisabled) return
  resetDragTracking()
  commitGoalPos(currentGoalSliderPos.value + delta)
}

function handleGoalMonthSelect(event: Event) {
  resetDragTracking()
  const val = (event.target as HTMLSelectElement).value
  if (val === 'today') {
    commitGoalPos(0)
    return
  }
  const m = Number(val)
  const ym = `${currentGoalYear.value}-${String(m).padStart(2, '0')}`
  commitGoalPos(1 + monthIndexFromAnchor(ym))
}

function handleGoalYearSelect(event: Event) {
  resetDragTracking()
  const y = Number((event.target as HTMLSelectElement).value)
  const { min, max } = monthBoundsForYear(y)
  const baseMonthNum = displayedGoalIsToday.value
    ? Number(anchorMonth.value.slice(5, 7))
    : Number(displayedGoalMonthValue.value.slice(5, 7))
  const m = Math.max(min, Math.min(max, baseMonthNum))
  const ym = `${y}-${String(m).padStart(2, '0')}`
  commitGoalPos(1 + monthIndexFromAnchor(ym))
}

function handleGoalSliderInput(event: Event) {
  const pos = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(pos)) return
  if (pointerDragMode === 'goal') {
    activeDrag.value = { mode: 'goal', index: pos }
    return
  }
  lastCommittedSlider = { mode: 'goal', index: pos }
  commitGoalPos(pos)
}

function handleClearRow(key: AccordionRowKey) {
  resetDragTracking()
  rowTouched.value = true
  if (key === 'once') {
    draftInputs.value.once = ''
    emit('clearRow', 'one-time')
  } else if (key === 'month') {
    draftInputs.value.month = ''
    emit('clearRow', 'monthly')
  } else {
    emit('clearGoal')
  }
  // Clear applies immediately and keeps the row open so replacing a value takes zero re-opening.
}

function handleAdoptSolved() {
  rowTouched.value = true
  emit('adoptSolvedMonthly')
}

function handleChooseLaterDate() {
  openRowDirectly('goal')
  const nextPos = Math.min(maxSliderPos.value, Math.max(2, currentGoalSliderPos.value + 1))
  commitGoalPos(nextPos)
}

function canClickDone(key: AccordionRowKey): boolean {
  if (props.disabled) return false
  if (key === 'once') return !props.errors.amount
  if (key === 'month') return !props.errors.monthly
  return !props.goalDisabled
}

function doneAndMaybeReveal(key: AccordionRowKey) {
  if (!canClickDone(key)) return
  finishDrag()
  if (focusedInput.value) {
    handleCustomBlur(focusedInput.value)
  }
  const shouldReveal = rowTouched.value && (props.hasValidPlan || props.isCalculating)
  openRow.value = ''
  rowTouched.value = false
  if (shouldReveal) {
    emit('reveal')
  } else {
    emit('commit')
  }
}

function collapseAll() {
  finishDrag()
  openRow.value = ''
  rowTouched.value = false
}

watch(() => props.disabled, (isDisabled) => {
  if (isDisabled) collapseAll()
})

watch(() => props.goalDisabled, (isGoalDisabled) => {
  if (isGoalDisabled && openRow.value === 'goal') collapseAll()
})

onBeforeUnmount(() => {
  detachWindowReleaseListeners()
})

defineExpose({ stop: finishDrag, collapseAll, openRow: openRowDirectly })
</script>

<template>
  <div class="accordion" data-testid="plan-accordion">
    <!-- Row 1: Pay extra today -->
    <div
      class="acc-item"
      :class="{ 'is-open': openRow === 'once', 'is-active': !isTodayGoal && userOneTimeCents > 0 }"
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
          <span
            v-if="oncePill && openRow !== 'once'"
            class="acc-pill"
            :class="`is-${oncePill.tone}`"
            data-testid="acc-pill-once"
          >
            {{ oncePill.text }}
          </span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
      </div>

      <div v-if="openRow === 'once'" id="acc-body-once" class="acc-body">
        <p v-if="isTodayGoal && fullPayoffTotalCents" class="row-context" data-testid="once-today-context">
          Estimated payoff today is {{ shortCurrency(fullPayoffTotalCents) }}. Editing this amount removes the payoff goal.
        </p>

        <div class="picks">
          <button
            v-for="preset in ONCE_PRESETS"
            :key="preset"
            class="preset"
            :class="{ on: isPresetOn('once', preset) }"
            type="button"
            :disabled="!isPresetSelectable(preset)"
            :aria-pressed="isPresetOn('once', preset)"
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

        <div class="editor-actions">
          <button
            class="btn-clear"
            type="button"
            :disabled="displayedOnceCents <= 0 && !errors.amount"
            data-testid="once-body-clear"
            @click="handleClearRow('once')"
          >
            Clear
          </button>
          <button
            class="btn-save"
            type="button"
            :disabled="!canClickDone('once')"
            data-testid="once-body-done"
            @click="doneAndMaybeReveal('once')"
          >
            Done
          </button>
        </div>
      </div>
    </div>

    <!-- Row 2: Pay extra each month -->
    <div
      class="acc-item"
      :class="{
        'is-open': openRow === 'month',
        'is-active': !isTodayGoal && !isCoveredBudget && effectiveMonthlyCents > 0,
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
            v-if="monthPill && openRow !== 'month'"
            class="acc-pill"
            :class="`is-${monthPill.tone}`"
            data-testid="acc-pill-month"
          >
            {{ monthPill.text }}
          </span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
      </div>

      <div v-if="openRow === 'month'" id="acc-body-month" class="acc-body">
        <p v-if="isCoveredBudget" class="row-context" data-testid="month-covered-context">
          Today’s payment already covers your balance.
          <button class="inline-action" type="button" @click="openRowDirectly('once')">Edit today’s payment</button>
        </p>
        <p v-else-if="isTodayGoal && fullPayoffTotalCents" class="row-context" data-testid="month-today-context">
          Estimated payoff today is {{ shortCurrency(fullPayoffTotalCents) }}. Editing this amount removes the payoff goal.
        </p>
        <div v-else-if="isByMonthGoal" class="row-context-bar" data-testid="month-goal-context">
          <span class="row-context">Changing this removes your payoff date.</span>
          <button
            v-if="canAdoptSolvedMonthly"
            class="inline-action"
            type="button"
            data-testid="adopt-solved-monthly"
            @click="handleAdoptSolved"
          >
            Keep {{ shortCurrency(solvedMonthlyCents!) }}/mo without date
          </button>
        </div>

        <div class="picks">
          <button
            v-for="preset in MONTH_PRESETS"
            :key="preset"
            class="preset"
            :class="{ on: !isCoveredBudget && isPresetOn('month', preset) }"
            type="button"
            :disabled="isCoveredBudget || !isPresetSelectable(preset)"
            :aria-pressed="!isCoveredBudget && isPresetOn('month', preset)"
            :data-testid="`month-preset-${preset / 100}`"
            @click="selectPreset('month', preset)"
          >
            +{{ shortCurrency(preset) }}
          </button>
          <input
            id="extra-monthly-amount"
            class="custom"
            :class="{ on: !isCoveredBudget && isCustomHighlighted('month'), invalid: Boolean(errors.monthly) }"
            type="text"
            inputmode="decimal"
            placeholder="Other"
            aria-label="Other monthly amount in dollars"
            :aria-invalid="Boolean(errors.monthly)"
            :disabled="isCoveredBudget"
            :value="customDisplayValue('month')"
            autocomplete="off"
            data-testid="month-custom-input"
            @focus="handleCustomFocus('month', $event)"
            @input="handleCustomInput('month', $event)"
            @blur="handleCustomBlur('month')"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          />
        </div>

        <div class="rangebox" :class="{ 'is-disabled': disabled || isCoveredBudget || monthSteps.length <= 1 }">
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
            :disabled="disabled || isCoveredBudget || monthSteps.length <= 1"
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

        <div class="editor-actions">
          <button
            class="btn-clear"
            type="button"
            :disabled="isCoveredBudget || (displayedMonthCents <= 0 && !errors.monthly && !isByMonthGoal)"
            data-testid="month-body-clear"
            @click="handleClearRow('month')"
          >
            {{ isByMonthGoal ? 'Clear monthly & date' : 'Clear' }}
          </button>
          <button
            class="btn-save"
            type="button"
            :disabled="!canClickDone('month')"
            data-testid="month-body-done"
            @click="doneAndMaybeReveal('month')"
          >
            Done
          </button>
        </div>
      </div>
    </div>

    <!-- Row 3: Pick a payoff date -->
    <div
      class="acc-item"
      :class="{ 'is-open': openRow === 'goal', 'is-active': hasActiveGoal && !goalFailure }"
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
          <span
            v-if="goalPill && openRow !== 'goal'"
            class="acc-pill"
            :class="`is-${goalPill.tone}`"
            data-testid="acc-pill-goal"
          >
            {{ goalPill.text }}
          </span>
          <span class="acc-chev" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </span>
        </button>
      </div>

      <div v-if="openRow === 'goal'" id="acc-body-goal" class="acc-body" :aria-busy="isCalculating || undefined">
        <div class="goal-controls">
          <button
            class="goal-step"
            type="button"
            aria-label="Pay off one month earlier"
            :disabled="goalDisabled || currentGoalSliderPos <= 0"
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
            :value="currentGoalMonthSelectValue"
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
            :disabled="goalDisabled || currentGoalSliderPos >= maxSliderPos"
            data-testid="goal-next-month"
            @click="handleGoalStep(1)"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m9 6 6 6-6 6" />
            </svg>
          </button>
        </div>

        <div class="rangebox" :class="{ 'is-disabled': goalDisabled || maxSliderPos <= 0 }">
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
            :max="Math.max(0, maxSliderPos)"
            step="1"
            :value="displayedGoalPos"
            :disabled="goalDisabled || maxSliderPos <= 0"
            aria-label="Target payoff date"
            data-testid="goal-slider"
            @pointerdown="startPointerDrag('goal')"
            @touchstart.passive="startPointerDrag('goal')"
            @input="handleGoalSliderInput"
            @change="handleSliderChange('goal', $event)"
            @blur="finishDrag"
          />
        </div>

        <p v-if="goalOnTrackText" class="row-answer" data-testid="goal-answer">{{ goalOnTrackText }}</p>

        <div class="editor-actions">
          <button
            class="btn-clear"
            type="button"
            :disabled="goalDisabled || (!hasActiveGoal && !goalFailure)"
            data-testid="goal-body-clear"
            @click="handleClearRow('goal')"
          >
            <span>Clear</span>
            <span v-if="goalRestoreHint" class="clear-hint" data-testid="goal-restore-hint">{{ goalRestoreHint }}</span>
          </button>
          <button
            class="btn-save"
            type="button"
            :disabled="!canClickDone('goal')"
            data-testid="goal-body-done"
            @click="doneAndMaybeReveal('goal')"
          >
            Done
          </button>
        </div>
      </div>
    </div>

    <!-- Persistent feedback visible even when rows are collapsed -->
    <p v-if="errors.general" class="accordion-feedback error" role="alert">{{ errors.general }}</p>
    <div v-else-if="goalFailure && !isCalculating" class="accordion-feedback error" role="alert" data-testid="goal-failure-banner">
      <p class="feedback-line">{{ goalFailure.message }}</p>
      <div class="feedback-actions">
        <button class="inline-action" type="button" data-testid="goal-choose-later" @click="handleChooseLaterDate">
          Choose later date
        </button>
        <button class="inline-action" type="button" data-testid="goal-clear-failure" @click="handleClearRow('goal')">
          Clear goal
        </button>
      </div>
    </div>
    <p v-else-if="goalDeltaNotice" class="accordion-feedback" role="status" data-testid="goal-delta-notice">{{ goalDeltaNotice }}</p>
    <p v-else-if="preferenceNotice" class="accordion-feedback" role="status" data-testid="preference-notice">{{ preferenceNotice }}</p>
  </div>
</template>

<style scoped>
.accordion {
  --card-radius: var(--radius-xl);
  --row-inset: 0.5rem;
  --row-radius: calc(var(--card-radius) - var(--row-inset));
  --inner-radius: calc(var(--card-radius) - var(--space-3));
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
  inset: 0 var(--space-3) auto;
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
  border-radius: var(--inner-radius);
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

.acc-pill.is-muted {
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.acc-pill.is-error {
  background: #fdecec;
  color: var(--danger);
}

.acc-chev {
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding-right: var(--space-1);
  transition: color 180ms ease;
}

.acc-chev svg {
  display: block;
  transition: transform 180ms ease;
}

.acc-item.is-open .acc-chev {
  color: var(--text);
}

.acc-item.is-open .acc-chev svg {
  transform: rotate(90deg);
}

.acc-body {
  padding: var(--space-1) var(--space-3) var(--space-3);
}

.row-context {
  margin: 0 0 var(--space-2);
  font-size: var(--font-xs);
  line-height: 1.4;
  color: var(--text-secondary);
}

.row-context-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-2);
  margin: 0 0 var(--space-2);
}

.row-context-bar .row-context {
  margin: 0;
}

.inline-action {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--savings-text);
  font: inherit;
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

.row-answer {
  margin: var(--space-1) 0 0;
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--savings-text);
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
  border-radius: var(--inner-radius);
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

.preset:disabled,
.custom:disabled {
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

.editor-actions {
  margin-top: var(--space-2);
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1.7fr);
  gap: var(--space-2);
}

.btn-clear,
.btn-save {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--inner-radius);
  font-family: inherit;
  font-size: 0.875rem;
  font-weight: 600;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.2;
  transition: background 120ms ease, filter 120ms ease, opacity 120ms ease;
}

.clear-hint {
  font-size: 0.6875rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.btn-clear {
  background: #f2f2f2;
  color: #444444;
}

.btn-save {
  background: var(--savings-text);
  color: var(--highlight-text);
}

.btn-clear:disabled,
.btn-save:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

@media (hover: hover) and (pointer: fine) {
  .btn-clear:hover:not(:disabled) {
    background: #e8e8e8;
    color: var(--text);
  }

  .btn-save:hover:not(:disabled) {
    filter: brightness(1.07);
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
  padding: 0 var(--space-3) var(--space-3);
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
}

.accordion-feedback.error {
  color: var(--danger);
}

.feedback-line {
  margin: 0;
}

.feedback-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: var(--space-1);
}
</style>
