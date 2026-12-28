<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { vZeroOnFocus } from '../directives/zeroOnFocus'
import { parseMoney } from '../domain/loanForm'
import type { ExtraChangeSource } from '../domain/simulatorState'
import { formatSliderCents, stepSliderAmount } from '../domain/sliderScale'
import { money } from '../format'
import CompactSlider from './CompactSlider.vue'

const TRAILING_DECIMAL_RE = /^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)\.$/

const props = withDefaults(defineProps<{
  id: string
  label: string
  switchLabel: string
  sliderLabel: string
  value: string
  enabled: boolean
  disabled: boolean
  steps: readonly number[]
  hasFullPayoffQuote: boolean
  goalBusy: boolean
  suppressBlurCommit?: boolean
}>(), {
  suppressBlurCommit: false,
})

const emit = defineEmits<{
  change: [value: string, source: ExtraChangeSource]
  toggle: []
  dragging: [active: boolean]
  commit: []
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const sliderRef = ref<InstanceType<typeof CompactSlider> | null>(null)

const focused = ref(false)
const focusedDraft = ref<string | null>(null)
let lastEmittedPrefix: string | null = null
let suppressedBlurDraft: { raw: string; emptyNormalized: boolean } | null = null

// Reversible local preview when a drag starts from an active full-payoff quote
const localPreviewCents = ref<number | null>(null)
let localPreviewOnly = false
let dragStartCents = 0
let emittedDragging = false

const parsedPropCents = computed(() => (props.value.trim() === '' ? 0 : parseMoney(props.value)))
const lastValidCents = ref<number>(parsedPropCents.value ?? 0)

watch(parsedPropCents, (next) => {
  if (next !== null) lastValidCents.value = next
})

// External authoritative state changes cancel any local preview and stale drafts
watch(() => props.value, (next) => {
  if (focusedDraft.value !== null && next !== lastEmittedPrefix) {
    focusedDraft.value = null
    lastEmittedPrefix = null
  }
  if (localPreviewOnly && next !== formatSliderCents(dragStartCents)) {
    cancelLocalPreview()
  }
})

watch([() => props.hasFullPayoffQuote, () => props.enabled, () => props.disabled], () => {
  if (localPreviewOnly) cancelLocalPreview()
})

const isInputDisabled = computed(() => props.disabled || !props.enabled)
const isInvalid = computed(() => parsedPropCents.value === null && focusedDraft.value === null)
const sliderValueCents = computed(() => {
  if (localPreviewCents.value !== null) return localPreviewCents.value
  if (parsedPropCents.value !== null) return parsedPropCents.value
  return lastValidCents.value
})

const wholeCurrency = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const preciseCurrency = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const displayedInputValue = computed(() => {
  if (localPreviewCents.value !== null) {
    const raw = formatSliderCents(localPreviewCents.value)
    return (raw.includes('.') ? preciseCurrency : wholeCurrency).format(localPreviewCents.value / 100)
  }
  if (focusedDraft.value !== null) return focusedDraft.value
  if (focused.value || parsedPropCents.value === null) return props.value
  return (props.value.includes('.') ? preciseCurrency : wholeCurrency).format(parsedPropCents.value / 100)
})

const sliderDescribedBy = computed(() => {
  const ids = [`${props.id}-help`]
  if (isInvalid.value && !isInputDisabled.value) {
    ids.push(`${props.id}-error`, `${props.id}-last-valid`)
  }
  return ids.join(' ')
})

function isTransientTrailingDecimal(raw: string): string | null {
  const trimmed = raw.trim()
  if (!TRAILING_DECIMAL_RE.test(trimmed)) return null
  const prefix = trimmed.slice(0, -1)
  return parseMoney(prefix) !== null ? prefix : null
}

function handleFocus() {
  focused.value = true
  suppressedBlurDraft = null
  stop()
}

function handleInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  suppressedBlurDraft = null
  const prefix = isTransientTrailingDecimal(raw)
  if (prefix !== null) {
    focusedDraft.value = raw
    if (prefix !== props.value || props.goalBusy) {
      lastEmittedPrefix = prefix
      emit('change', prefix, 'input')
    }
    return
  }
  focusedDraft.value = null
  lastEmittedPrefix = null
  emit('change', raw, 'input')
}

function handleBlur() {
  focused.value = false
  const pendingDraft = focusedDraft.value
  const wasEmpty = pendingDraft === null && !props.value.trim()

  if (props.suppressBlurCommit) {
    if (pendingDraft !== null) {
      suppressedBlurDraft = { raw: pendingDraft, emptyNormalized: false }
    } else if (wasEmpty) {
      suppressedBlurDraft = { raw: '0', emptyNormalized: true }
    } else {
      suppressedBlurDraft = { raw: props.value, emptyNormalized: false }
    }
    return
  }

  if (pendingDraft !== null) {
    focusedDraft.value = null
    lastEmittedPrefix = null
    emit('change', pendingDraft, 'blur')
    emit('commit')
    return
  }
  if (wasEmpty) {
    emit('change', '0', 'blur')
  }
  emit('commit')
}

function handleEnter() {
  inputRef.value?.blur()
}

function handleInputKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  if (isInputDisabled.value) return
  event.preventDefault()
  const baseCents = parsedPropCents.value ?? lastValidCents.value
  const next = stepSliderAmount(baseCents, props.steps, event.key === 'ArrowUp' ? 1 : -1, 1)
  if (next !== baseCents || isInvalid.value || focusedDraft.value !== null) {
    focusedDraft.value = null
    lastEmittedPrefix = null
    emit('change', formatSliderCents(next), 'nudge')
  }
}

function cancelLocalPreview() {
  localPreviewCents.value = null
  localPreviewOnly = false
  sliderRef.value?.stop()
  if (emittedDragging) {
    emittedDragging = false
    emit('dragging', false)
  }
}

function handleDragStart() {
  if (document.activeElement === inputRef.value) {
    inputRef.value?.blur()
  }
  focusedDraft.value = null
  lastEmittedPrefix = null
  suppressedBlurDraft = null
  localPreviewOnly = props.hasFullPayoffQuote
  dragStartCents = sliderValueCents.value
  emittedDragging = false

  if (localPreviewOnly) {
    localPreviewCents.value = dragStartCents
  } else {
    emittedDragging = true
    emit('dragging', true)
  }
}

function handleDragMove(cents: number) {
  if (localPreviewOnly) {
    localPreviewCents.value = cents
    if (cents !== dragStartCents && !emittedDragging) {
      emittedDragging = true
      emit('dragging', true)
    }
    return
  }
  emit('change', formatSliderCents(cents), 'ruler')
}

function handleDragEnd(cents: number, changed: boolean) {
  if (localPreviewOnly) {
    const wasEmitted = emittedDragging
    localPreviewCents.value = null
    localPreviewOnly = false
    emittedDragging = false

    if (!changed || cents === dragStartCents) {
      if (wasEmitted) emit('dragging', false)
      return
    }
    emit('change', formatSliderCents(cents), 'nudge')
    if (wasEmitted) emit('dragging', false)
    return
  }

  if (changed) {
    emit('change', formatSliderCents(cents), 'ruler')
  }
  if (emittedDragging) {
    emittedDragging = false
    emit('dragging', false)
  }
}

function handleDragCancel() {
  if (localPreviewOnly) {
    cancelLocalPreview()
    return
  }
  if (emittedDragging) {
    emittedDragging = false
    emit('dragging', false)
  }
}

function handleSliderStep(cents: number) {
  focusedDraft.value = null
  lastEmittedPrefix = null
  suppressedBlurDraft = null
  emit('change', formatSliderCents(cents), 'nudge')
}

function flushSuppressedBlur() {
  const pending = suppressedBlurDraft
  suppressedBlurDraft = null
  if (!pending) return
  if (focusedDraft.value !== null) {
    const raw = focusedDraft.value
    focusedDraft.value = null
    lastEmittedPrefix = null
    emit('change', raw, 'blur')
    emit('commit')
    return
  }
  if (pending.emptyNormalized) {
    emit('change', '0', 'blur')
  }
  emit('commit')
}

function discardDraft() {
  focusedDraft.value = null
  lastEmittedPrefix = null
  suppressedBlurDraft = null
}

function stop() {
  if (localPreviewOnly) {
    cancelLocalPreview()
    return
  }
  sliderRef.value?.stop()
  if (emittedDragging) {
    emittedDragging = false
    emit('dragging', false)
  }
}

defineExpose({ stop, discardDraft, flushSuppressedBlur })
</script>

<template>
  <section class="saving-card money-row" :class="{ excluded: !enabled }">
    <div class="money-header">
      <button
        class="payment-toggle"
        type="button"
        role="switch"
        :aria-label="switchLabel"
        :aria-checked="enabled"
        :disabled="disabled"
        @click="emit('toggle')"
      >
        <span class="switch-track"><span class="switch-thumb" /></span>
      </button>

      <label class="money-label" :for="id">{{ label }}</label>

      <div
        class="amount-pill"
        :class="{ invalid: isInvalid && !isInputDisabled, disabled: isInputDisabled }"
        @click="!isInputDisabled && inputRef?.focus()"
      >
        <span class="currency-prefix" aria-hidden="true">$</span>
        <input
          :id="id"
          ref="inputRef"
          v-zero-on-focus
          class="money-input"
          type="text"
          inputmode="decimal"
          autocomplete="off"
          spellcheck="false"
          :value="displayedInputValue"
          :disabled="isInputDisabled"
          :aria-invalid="isInvalid && !isInputDisabled ? 'true' : 'false'"
          :aria-describedby="isInvalid && !isInputDisabled ? `${id}-error` : undefined"
          @focus="handleFocus"
          @input="handleInput"
          @blur="handleBlur"
          @keydown="handleInputKeydown"
          @keydown.enter.prevent="handleEnter"
        />
      </div>
    </div>

    <CompactSlider
      ref="sliderRef"
      :value-cents="sliderValueCents"
      :steps="steps"
      :label="sliderLabel"
      :disabled="isInputDisabled"
      :subdued="isInvalid"
      :aria-describedby="sliderDescribedBy"
      @drag-start="handleDragStart"
      @drag-move="handleDragMove"
      @drag-end="handleDragEnd"
      @drag-cancel="handleDragCancel"
      @step="handleSliderStep"
    />

    <p :id="`${id}-help`" class="sr-only">
      Drag right to increase or left to decrease. Use arrow keys for fine steps, Page Up or Page Down for larger jumps, Home for zero, or type an exact amount up to $10,000,000.
    </p>
    <p v-if="isInvalid && !isInputDisabled" :id="`${id}-last-valid`" class="sr-only">
      Slider shows the last valid amount of {{ money(lastValidCents) }}.
    </p>
  </section>
</template>

<style scoped>
.money-row {
  min-width: 0;
}

.money-row.excluded .money-label,
.money-row.excluded .amount-pill,
.money-row.excluded :deep(.slider-track-wrap) {
  opacity: 0.48;
}

.money-header {
  min-height: var(--size-touch-target);
  display: flex;
  align-items: center;
  gap: 8px;
}

/* True 44x44 touch target clear of the slider below, with its 32x18 track dead-flush on the left rail */
.payment-toggle {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  margin: 0 -4px 0 -6px;
  padding: 0;
  border: 0;
  background: transparent;
  display: grid;
  place-items: center;
  cursor: pointer;
  touch-action: manipulation;
}

.payment-toggle:disabled {
  cursor: default;
  opacity: 0.5;
}

.switch-track {
  position: relative;
  width: 32px;
  height: 18px;
  border-radius: var(--radius-full);
  background: #858585;
  transition: background 140ms ease;
}

.payment-toggle[aria-checked='true'] .switch-track {
  background: var(--highlight-background);
}

.switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--surface);
  transition: transform 140ms ease;
}

.payment-toggle[aria-checked='true'] .switch-thumb {
  transform: translateX(14px);
}

.money-label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.875rem;
  line-height: 1.18;
  font-weight: 650;
  color: var(--text);
  cursor: pointer;
}

.amount-pill {
  flex: 0 0 var(--control-right-width, 172px);
  width: var(--control-right-width, 172px);
  height: 36px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  cursor: text;
  transition: border-color 120ms ease, background 120ms ease;
}

.amount-pill.disabled {
  cursor: not-allowed;
}

.amount-pill:focus-within {
  background: var(--surface);
  border-color: var(--focus);
  box-shadow: 0 0 0 2px rgba(41, 41, 41, 0.14);
}

.amount-pill.invalid {
  border-color: var(--danger);
}

.currency-prefix {
  font-size: 0.9375rem;
  font-weight: 650;
  color: var(--text-secondary);
  margin-right: 2px;
  user-select: none;
}

.money-input {
  width: 100%;
  height: 100%;
  min-width: 0;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: max(16px, 1rem);
  line-height: 1.2;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  text-align: right;
  outline: none;
}

.money-input:focus-visible {
  outline: none;
}

.money-input[aria-invalid='true'] {
  color: var(--danger);
}

.money-input:disabled {
  cursor: not-allowed;
}

@container plan (max-width: 21rem) {
  .money-header {
    gap: 4px;
  }

  .money-label {
    font-size: 0.8125rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .switch-track,
  .switch-thumb,
  .amount-pill {
    transition: none;
  }
}
</style>
