<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type { ExtraChangeSource } from '../domain/simulatorState'
import { buildSliderSteps, sliderMaxCents } from '../domain/sliderScale'
import MoneySliderRow from './MoneySliderRow.vue'
import PayoffDateControl from './PayoffDateControl.vue'

const props = withDefaults(defineProps<{
  cards: { id: number; kind: 'monthly' | 'one-time'; amount: string; enabled: boolean }[]
  disabled: boolean
  balanceCents: number
  minimumCents: number
  goalMonth: string
  goalAnchor: string
  goalMaxMonths: number
  goalBusy: boolean
  goalStatus: string
  goalDisabled: boolean
  hasFullPayoffQuote?: boolean
  errors: { amount?: string; monthly?: string; general?: string }
  hasInvalidDraft: boolean
  canReset: boolean
}>(), {
  hasFullPayoffQuote: false,
})

const emit = defineEmits<{
  amount: [id: number, value: string, source: ExtraChangeSource]
  dragging: [active: boolean]
  commit: []
  toggle: [id: number]
  goal: [month: string]
  goalError: [message: string]
  reset: []
  submit: []
}>()

const containerRef = ref<HTMLElement | null>(null)
const moneyRows = ref<InstanceType<typeof MoneySliderRow>[]>([])
const dateControl = ref<InstanceType<typeof PayoffDateControl> | null>(null)
const suppressingResetBlur = ref(false)

const draggingCards = new Set<number>()
let preparingGoal = false
let goalIntent = 0
let cleanupResetPointerListeners: (() => void) | null = null

const onceSteps = computed(() =>
  buildSliderSteps(sliderMaxCents('one-time', props.balanceCents, props.minimumCents)),
)
const monthlySteps = computed(() =>
  buildSliderSteps(sliderMaxCents('monthly', props.balanceCents, props.minimumCents)),
)

const inputId = (kind: 'monthly' | 'one-time') =>
  kind === 'monthly' ? 'extra-monthly-amount' : 'extra-payment-amount'

const rowLabel = (kind: 'monthly' | 'one-time') =>
  kind === 'monthly' ? 'Each month' : 'Once'

const switchLabel = (kind: 'monthly' | 'one-time') =>
  kind === 'monthly' ? 'Include extra monthly payment' : 'Include one-time payment'

const sliderLabel = (kind: 'monthly' | 'one-time') =>
  kind === 'monthly' ? 'Each month amount' : 'Once amount'

const stepsFor = (kind: 'monthly' | 'one-time') =>
  kind === 'monthly' ? monthlySteps.value : onceSteps.value

function clearResetPointerListeners() {
  cleanupResetPointerListeners?.()
  cleanupResetPointerListeners = null
}

function stopMoney() {
  preparingGoal = true
  moneyRows.value.forEach(row => row.stop())
  if (draggingCards.size) {
    draggingCards.clear()
    emit('dragging', false)
  }
  preparingGoal = false
}

function handleDragging(id: number, active: boolean) {
  const wasDragging = draggingCards.size > 0
  if (active) draggingCards.add(id)
  else draggingCards.delete(id)
  const isDragging = draggingCards.size > 0
  if (wasDragging !== isDragging) emit('dragging', isDragging)
}

function changeAmount(id: number, value: string, source: ExtraChangeSource) {
  if (!preparingGoal) {
    goalIntent++
    void dateControl.value?.reset()
  }
  emit('amount', id, value, source)
}

function toggle(id: number) {
  stopMoney()
  goalIntent++
  void dateControl.value?.reset()
  emit('toggle', id)
}

async function chooseGoal(month: string) {
  const intent = ++goalIntent
  stopMoney()
  await nextTick()
  if (intent !== goalIntent) return
  emit('goal', month)
  await nextTick()
  if (intent === goalIntent && !props.goalBusy && props.goalStatus) {
    void dateControl.value?.reset()
  }
}

function prepareResetPointerDown(event: PointerEvent) {
  if (props.disabled || !props.canReset) return
  if (event.pointerType === 'mouse' && event.button !== 0) return

  clearResetPointerListeners()
  suppressingResetBlur.value = true

  const onPointerFinish = () => {
    clearResetPointerListeners()
    // Wait one microtask/tick so a successful click runs first and clears suppressingResetBlur
    window.setTimeout(() => {
      if (!suppressingResetBlur.value) return
      suppressingResetBlur.value = false
      moneyRows.value.forEach(row => row.flushSuppressedBlur())
    }, 0)
  }

  window.addEventListener('pointerup', onPointerFinish, { once: true })
  window.addEventListener('pointercancel', onPointerFinish, { once: true })
  cleanupResetPointerListeners = () => {
    window.removeEventListener('pointerup', onPointerFinish)
    window.removeEventListener('pointercancel', onPointerFinish)
  }
}

function handleResetClick(event: MouseEvent) {
  if (props.disabled || !props.canReset) return
  clearResetPointerListeners()
  suppressingResetBlur.value = false
  moneyRows.value.forEach(row => row.discardDraft())
  stopMoney()
  goalIntent++
  void dateControl.value?.reset()
  emit('reset')

  // If activated via keyboard (detail === 0), move focus off the newly disabled Reset button
  if (event.detail === 0) {
    void nextTick(() => {
      const firstSwitch = containerRef.value?.querySelector<HTMLButtonElement>('.payment-toggle:not(:disabled)')
      firstSwitch?.focus({ preventScroll: true })
    })
  }
}

function stopAll() {
  clearResetPointerListeners()
  suppressingResetBlur.value = false
  stopMoney()
  dateControl.value?.cancelMotion()
}

onBeforeUnmount(() => {
  clearResetPointerListeners()
})

defineExpose({ stop: stopAll })
</script>

<template>
  <section id="extra-payment" ref="containerRef" class="simulator" aria-labelledby="extra-payment-heading">
    <form class="scenario-form" novalidate @submit.prevent="emit('submit')">
      <div class="controls-card">
        <div class="controls-header">
          <h2 id="extra-payment-heading" class="controls-title">Extra payments</h2>
          <button
            class="text-button reset-extras"
            type="button"
            :disabled="disabled || !canReset"
            @pointerdown="prepareResetPointerDown"
            @click="handleResetClick"
          >
            Reset
          </button>
        </div>

        <div class="money-rows">
          <template v-for="(card, index) in cards" :key="card.id">
            <div v-if="index > 0" class="row-divider money-divider" aria-hidden="true" />
            <MoneySliderRow
              :id="inputId(card.kind)"
              ref="moneyRows"
              :label="rowLabel(card.kind)"
              :switch-label="switchLabel(card.kind)"
              :slider-label="sliderLabel(card.kind)"
              :value="card.amount"
              :enabled="card.enabled"
              :disabled="disabled"
              :steps="stepsFor(card.kind)"
              :has-full-payoff-quote="hasFullPayoffQuote"
              :goal-busy="goalBusy"
              :suppress-blur-commit="suppressingResetBlur"
              @change="(value, source) => changeAmount(card.id, value, source)"
              @toggle="toggle(card.id)"
              @dragging="handleDragging(card.id, $event)"
              @commit="emit('commit')"
            />
          </template>
        </div>

        <div class="row-divider date-divider" aria-hidden="true" />

        <section class="goal-control" :aria-busy="goalBusy">
          <PayoffDateControl
            ref="dateControl"
            :month="goalMonth"
            :anchor="goalAnchor"
            :max-months="goalMaxMonths"
            :busy="goalBusy"
            :status="goalStatus"
            :disabled="goalDisabled"
            @engage="stopMoney"
            @goal="chooseGoal"
            @invalid="emit('goalError', $event)"
          />
          <p id="goal-help" class="sr-only">
            Step one month earlier or later, or open the payoff month picker to calculate the monthly extra needed. Choosing this month uses a full one-time payoff and no monthly extra; later goals keep your one-time payment fixed.
          </p>
          <p id="goal-status" class="sr-only" role="status">
            {{ goalBusy ? 'Calculating monthly extra…' : goalStatus }}
          </p>
        </section>
      </div>

      <div
        v-if="errors.amount || errors.monthly || errors.general || (goalStatus && !goalBusy) || hasInvalidDraft"
        class="controls-feedback"
      >
        <p v-if="errors.amount" id="extra-payment-amount-error" class="field-error">
          Once: {{ errors.amount }}
        </p>
        <p v-if="errors.monthly" id="extra-monthly-amount-error" class="field-error">
          Each month: {{ errors.monthly }}
        </p>
        <p v-if="goalStatus && !goalBusy" class="goal-error">
          {{ goalStatus }}
        </p>
        <p v-if="Object.keys(errors).length" class="field-error form-alert" role="alert" tabindex="-1">
          {{ errors.general ?? 'Check the highlighted fields.' }}
        </p>
        <p v-if="hasInvalidDraft" class="date-warning" role="status">
          Invalid inputs aren’t applied; the chart still shows your last valid comparison.
        </p>
      </div>
    </form>
  </section>
</template>

<style scoped>
.simulator {
  margin: var(--space-2) 0;
  min-width: 0;
}

.scenario-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.controls-card {
  --card-pad: 14px;
  --control-right-width: 172px;
  padding: var(--card-pad);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.controls-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: 20px;
  margin-bottom: 10px;
}

.controls-title {
  margin: 0;
  font-size: var(--font-xs);
  line-height: 1.3;
  font-weight: 700;
  color: var(--text-secondary);
}

.reset-extras {
  min-height: var(--size-touch-target);
  margin-block: -12px;
  margin-right: -4px;
  padding: 0 4px;
  display: inline-flex;
  align-items: center;
  font-size: 0.8125rem;
  font-weight: 650;
  color: var(--text-link);
}

.reset-extras:disabled {
  color: var(--text-muted);
  opacity: 0.42;
  cursor: not-allowed;
  text-decoration: none;
}

.money-rows {
  display: flex;
  flex-direction: column;
}

.row-divider {
  height: 1px;
  background: var(--border);
}

/* Slider rows already have 10px below their 24px thumb inside the 44px track band */
.money-divider {
  margin: 2px 0 10px;
}

.date-divider {
  margin: 2px 0 12px;
}

.goal-control {
  min-width: 0;
}

.controls-feedback {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 4px;
}

.field-error,
.goal-error {
  margin: 0;
  color: var(--danger);
  font-size: var(--font-xs);
  line-height: 1.45;
}

.date-warning {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-xs);
  line-height: 1.45;
}

@container plan (max-width: 22rem) {
  .controls-card {
    --card-pad: 12px;
    --control-right-width: 154px;
  }
}

@container plan (min-width: 39rem) {
  .money-rows {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-4);
  }

  .money-divider {
    display: none;
  }
}
</style>
