<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { addMonths, parseDate, today } from '../domain/dates'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

const SHORT_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const

const props = defineProps<{
  month: string
  anchor: string
  maxMonths: number
  busy: boolean
  status: string
  disabled: boolean
}>()

const emit = defineEmits<{
  goal: [month: string]
  engage: []
  invalid: [message: string]
}>()

const triggerRef = ref<HTMLButtonElement | null>(null)
const dialogRef = ref<HTMLDialogElement | null>(null)
const monthSelectRef = ref<HTMLSelectElement | null>(null)

const phase = ref<'idle' | 'pending'>('idle')
const draft = ref<string | null>(null)
const pickerOpen = ref(false)
const draftYear = ref(2025)
const draftMonthNum = ref(1)
const activeTodayMonth = ref(today().slice(0, 7))
let previousBodyOverflow = ''
let bodyLocked = false

const anchorMonth = computed(() => props.anchor.slice(0, 7))
const maxMonth = computed(() => addMonths(props.anchor, props.maxMonths).slice(0, 7))

function monthIndex(month: string): number {
  if (!month || !parseDate(`${month}-01`)) return Math.min(120, props.maxMonths)
  const delta = (Number(month.slice(0, 4)) - Number(props.anchor.slice(0, 4))) * 12
    + Number(month.slice(5, 7)) - Number(props.anchor.slice(5, 7))
  return Math.max(0, Math.min(props.maxMonths, delta))
}

function monthAt(index: number): string {
  return addMonths(props.anchor, index).slice(0, 7)
}

const displayMonth = computed(() => draft.value ?? props.month)
const displayIndex = computed(() => monthIndex(displayMonth.value))

function formatShortMonth(month: string): string {
  if (!month || !parseDate(`${month}-01`)) return ''
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7)) - 1
  return `${SHORT_MONTH_NAMES[m] ?? ''} ${year}`
}

const displayLabel = computed(() => formatShortMonth(displayMonth.value) || 'Choose month')
const compactDisplayLabel = computed(() => formatShortMonth(displayMonth.value) || 'Choose')

const minYear = computed(() => Number(anchorMonth.value.slice(0, 4)))
const maxYear = computed(() => Number(maxMonth.value.slice(0, 4)))

const availableYears = computed(() => {
  const years: number[] = []
  for (let year = minYear.value; year <= maxYear.value; year++) {
    years.push(year)
  }
  return years
})

function monthBoundsForYear(year: number): { min: number; max: number } {
  const min = year === minYear.value ? Number(anchorMonth.value.slice(5, 7)) : 1
  const max = year === maxYear.value ? Number(maxMonth.value.slice(5, 7)) : 12
  return { min, max }
}

const availableMonths = computed(() => {
  const { min, max } = monthBoundsForYear(draftYear.value)
  const list: { value: number; label: string }[] = []
  for (let m = min; m <= max; m++) {
    list.push({ value: m, label: MONTH_NAMES[m - 1]! })
  }
  return list
})

const canPayOffToday = computed(() =>
  !props.disabled
  && activeTodayMonth.value >= anchorMonth.value
  && activeTodayMonth.value <= maxMonth.value,
)

function lockBodyScroll() {
  if (bodyLocked) return
  previousBodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  bodyLocked = true
}

function unlockBodyScroll() {
  if (!bodyLocked) return
  document.body.style.overflow = previousBodyOverflow
  bodyLocked = false
}

function reconcile() {
  phase.value = 'idle'
  draft.value = null
}

function closePicker(restoreFocus: boolean) {
  if (!pickerOpen.value) return
  pickerOpen.value = false
  if (dialogRef.value?.open) {
    if (typeof dialogRef.value.close === 'function') {
      dialogRef.value.close()
    } else {
      dialogRef.value.removeAttribute('open')
    }
  }
  unlockBodyScroll()
  if (restoreFocus) {
    void nextTick(() => {
      triggerRef.value?.focus({ preventScroll: true })
    })
  }
}

async function openPicker() {
  if (props.disabled || pickerOpen.value) return
  // Move focus onto the trigger first so any focused money input commits its
  // blur before the dialog opens (preventing blur-driven resets from closing it).
  triggerRef.value?.focus({ preventScroll: true })
  await nextTick()
  if (props.disabled || pickerOpen.value) return
  emit('engage')
  activeTodayMonth.value = today().slice(0, 7)

  const seed = displayMonth.value && parseDate(`${displayMonth.value}-01`)
    ? displayMonth.value
    : monthAt(Math.min(120, props.maxMonths))
  const clampedSeed = seed < anchorMonth.value
    ? anchorMonth.value
    : seed > maxMonth.value
      ? maxMonth.value
      : seed

  draftYear.value = Number(clampedSeed.slice(0, 4))
  draftMonthNum.value = Number(clampedSeed.slice(5, 7))
  pickerOpen.value = true
  lockBodyScroll()

  await nextTick()
  const dialog = dialogRef.value
  if (dialog && !dialog.open) {
    if (typeof dialog.showModal === 'function') {
      dialog.showModal()
    } else {
      dialog.setAttribute('open', '')
    }
  }
  monthSelectRef.value?.focus({ preventScroll: true })
}

function handleYearChange(event: Event) {
  const year = Number((event.target as HTMLSelectElement).value)
  draftYear.value = year
  const { min, max } = monthBoundsForYear(year)
  if (draftMonthNum.value < min) draftMonthNum.value = min
  else if (draftMonthNum.value > max) draftMonthNum.value = max
}

function handleMonthChange(event: Event) {
  draftMonthNum.value = Number((event.target as HTMLSelectElement).value)
}

function commitMonth(month: string) {
  draft.value = month
  phase.value = 'pending'
  emit('goal', month)
}

function stepBy(delta: -1 | 1) {
  if (props.disabled) return
  const nextIndex = Math.max(0, Math.min(props.maxMonths, displayIndex.value + delta))
  if (nextIndex === displayIndex.value && displayMonth.value) return
  emit('engage')
  commitMonth(monthAt(nextIndex))
}

function applyDraft() {
  const target = `${draftYear.value}-${String(draftMonthNum.value).padStart(2, '0')}`
  closePicker(true)
  commitMonth(target)
}

function applyPayOffToday() {
  const nowMonth = today().slice(0, 7)
  activeTodayMonth.value = nowMonth
  if (props.disabled || nowMonth < anchorMonth.value || nowMonth > maxMonth.value) return
  closePicker(true)
  commitMonth(nowMonth)
}

function containFocus(event: KeyboardEvent) {
  const elements = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ?? [],
  ).filter(element => !element.matches(':disabled') && element.tabIndex >= 0)
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

watch(() => props.month, () => {
  if (phase.value === 'idle') reconcile()
})

watch(() => props.busy, (busy, wasBusy) => {
  if (!busy && wasBusy) reconcile()
})

watch(() => props.status, (status) => {
  if (status && !props.busy) reconcile()
})

watch([() => props.anchor, () => props.maxMonths, () => props.disabled], () => {
  closePicker(false)
  reconcile()
})

async function reset() {
  closePicker(false)
  reconcile()
  await nextTick()
  reconcile()
}

function cancelMotion() {
  closePicker(false)
}

onBeforeUnmount(() => {
  closePicker(false)
})

defineExpose({ reset, cancelMotion })
</script>

<template>
  <div class="date-row">
    <div class="date-label-wrap">
      <span id="payoff-goal-label" class="date-label">Debt-free by</span>
      <span class="date-spinner-slot" aria-hidden="true">
        <span v-if="busy" class="goal-spinner" />
      </span>
    </div>

    <div class="date-segment" :class="{ disabled }">
      <button
        class="seg-btn seg-step left"
        type="button"
        aria-label="Pay off one month earlier"
        :disabled="disabled || (!!displayMonth && displayIndex === 0)"
        @click="stepBy(-1)"
      >
        <svg class="seg-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M10 3.5 5.5 8 10 12.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <button
        id="payoff-goal-month"
        ref="triggerRef"
        class="seg-btn seg-picker"
        type="button"
        :data-month="displayMonth"
        :disabled="disabled"
        :aria-label="displayMonth ? `Debt-free by ${displayLabel}, choose payoff month` : 'Choose payoff month'"
        aria-haspopup="dialog"
        :aria-expanded="pickerOpen"
        aria-describedby="goal-help goal-status"
        @click="openPicker"
      >
        <span class="date-text-full">{{ displayLabel }}</span>
        <span class="date-text-compact" aria-hidden="true">{{ compactDisplayLabel }}</span>
        <svg class="date-caret" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>

      <button
        class="seg-btn seg-step right"
        type="button"
        aria-label="Pay off one month later"
        :disabled="disabled || (!!displayMonth && displayIndex >= maxMonths)"
        @click="stepBy(1)"
      >
        <svg class="seg-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>

    <dialog
      v-if="pickerOpen"
      ref="dialogRef"
      class="month-dialog"
      aria-labelledby="month-dialog-title"
      @cancel.prevent="closePicker(true)"
      @click.self="closePicker(true)"
      @keydown.tab="containFocus"
    >
      <div class="month-dialog-body">
        <div class="month-dialog-head">
          <h3 id="month-dialog-title">Choose a payoff month</h3>
          <button
            class="dialog-close"
            type="button"
            aria-label="Close payoff month picker"
            @click="closePicker(true)"
          >
            ×
          </button>
        </div>

        <div class="month-select-grid">
          <div class="select-field">
            <label for="payoff-picker-month">Month</label>
            <select
              id="payoff-picker-month"
              ref="monthSelectRef"
              :value="draftMonthNum"
              @change="handleMonthChange"
            >
              <option v-for="item in availableMonths" :key="item.value" :value="item.value">
                {{ item.label }}
              </option>
            </select>
          </div>

          <div class="select-field">
            <label for="payoff-picker-year">Year</label>
            <select
              id="payoff-picker-year"
              :value="draftYear"
              @change="handleYearChange"
            >
              <option v-for="year in availableYears" :key="year" :value="year">
                {{ year }}
              </option>
            </select>
          </div>
        </div>

        <button
          v-if="canPayOffToday"
          class="payoff-today-button"
          type="button"
          @click="applyPayOffToday"
        >
          Pay off today
        </button>

        <div class="month-dialog-actions">
          <button class="secondary-button" type="button" @click="closePicker(true)">Cancel</button>
          <button class="primary-button" type="button" @click="applyDraft">Apply</button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.date-row {
  min-height: 36px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.date-label-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 auto;
}

.date-label {
  font-size: 0.875rem;
  line-height: 1.18;
  font-weight: 650;
  color: var(--text);
}

.date-spinner-slot {
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
}

.goal-spinner {
  width: 14px;
  height: 14px;
  border: 2px solid var(--border-strong);
  border-top-color: var(--chart-line);
  border-radius: 50%;
  animation: goal-spin 800ms linear infinite;
}

@keyframes goal-spin {
  to { transform: rotate(360deg); }
}

.date-segment {
  position: relative;
  flex: 0 0 var(--control-right-width, 172px);
  width: var(--control-right-width, 172px);
  height: 36px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) 36px;
  align-items: center;
}

.date-segment::before,
.date-segment::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--border);
  pointer-events: none;
}

.date-segment::before {
  left: 36px;
}

.date-segment::after {
  right: 36px;
}

.date-segment.disabled {
  opacity: 0.5;
}

.seg-btn {
  border: 0;
  padding: 0;
  margin-block: -4px;
  height: var(--size-touch-target);
  min-height: var(--size-touch-target);
  background: transparent;
  color: var(--text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  touch-action: manipulation;
}

.seg-btn:disabled {
  opacity: 0.32;
  cursor: not-allowed;
}

.seg-chevron {
  width: 14px;
  height: 14px;
  display: block;
  flex-shrink: 0;
}

.seg-picker {
  gap: 3px;
  padding: 0 4px;
  font-family: inherit;
  font-size: 0.90625rem;
  line-height: 1;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  min-width: 0;
}

.date-text-compact {
  display: none;
}

.date-caret {
  width: 10px;
  height: 10px;
  display: block;
  flex-shrink: 0;
  color: var(--text-secondary);
}

/* Modal dialog: centered on desktop, bottom sheet on mobile */
.month-dialog {
  width: min(24rem, calc(100% - var(--space-6)));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: auto;
}

.month-dialog::backdrop {
  background: #20202080;
}

.month-dialog-body {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.month-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.month-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
}

.dialog-close {
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 1.375rem;
  line-height: 1;
  display: grid;
  place-items: center;
  cursor: pointer;
}

.month-select-grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: var(--space-3);
}

.select-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.select-field label {
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--text-secondary);
}

.select-field select {
  min-height: var(--size-touch-target);
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: max(16px, 1rem);
  font-weight: 600;
}

.payoff-today-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-family: inherit;
  font-size: var(--font-sm);
  font-weight: 650;
  cursor: pointer;
}

.month-dialog-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
}

.secondary-button,
.primary-button {
  min-height: var(--size-touch-target);
  border-radius: var(--radius-sm);
  font-family: inherit;
  font-size: var(--font-sm);
  font-weight: 650;
  cursor: pointer;
}

.secondary-button {
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
}

.primary-button {
  border: 0;
  background: var(--highlight-background);
  color: var(--highlight-text);
}

@media (max-width: 39.999rem) {
  .month-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
}

@container plan (max-width: 21rem) {
  .date-row {
    gap: 4px;
  }

  .date-label {
    font-size: 0.8125rem;
  }

  .date-text-full {
    display: none;
  }

  .date-text-compact {
    display: inline;
  }
}

@media (prefers-reduced-motion: reduce) {
  .goal-spinner {
    animation: none;
  }
}
</style>
