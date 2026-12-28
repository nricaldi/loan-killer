<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { DEFAULT_PLAN_PREFERENCES, type PlanPreferences } from '../domain/oneTimePayment'
import type { LoanRecord } from '../domain/portfolio'
import type { ExtraChangeSource } from '../domain/simulatorState'
import { buildSliderSteps, sliderMaxCents } from '../domain/sliderScale'
import { formatLoanName, strategyShortLabel } from '../presenters/actionPlan'
import MoneySliderRow from './MoneySliderRow.vue'
import PayoffDateControl from './PayoffDateControl.vue'
import StrategySheetDialog from './StrategySheetDialog.vue'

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
  loans?: readonly LoanRecord[]
  ordinals?: Record<string, number>
  preferences?: PlanPreferences
  preferenceNotice?: string
  earlyGoalNotice?: string
}>(), {
  hasFullPayoffQuote: false,
  loans: () => [],
  ordinals: () => ({}),
  preferences: () => DEFAULT_PLAN_PREFERENCES,
  preferenceNotice: '',
  earlyGoalNotice: '',
})

const emit = defineEmits<{
  amount: [id: number, value: string, source: ExtraChangeSource]
  dragging: [active: boolean]
  commit: []
  toggle: [id: number]
  goal: [month: string]
  goalError: [message: string]
  applyPreferences: [preferences: PlanPreferences]
  reset: []
  submit: []
}>()

const containerRef = ref<HTMLElement | null>(null)
const moneyRows = ref<InstanceType<typeof MoneySliderRow>[]>([])
const dateControl = ref<InstanceType<typeof PayoffDateControl> | null>(null)
const strategyTriggerRef = ref<HTMLButtonElement | null>(null)
const strategySheetOpen = ref(false)
const suppressingResetBlur = ref(false)

const draggingCards = new Set<number>()
let preparingGoal = false
let goalIntent = 0
let cleanupResetPointerListeners: (() => void) | null = null

const showStrategyRow = computed(() => props.loans.length >= 2)

const strategyLabel = computed(() => strategyShortLabel(props.preferences.strategy))
const rolloverSummary = computed(() => (props.preferences.rollFreedMinimums ? 'Rollover on' : 'Rollover off'))

const strategyAccessibleName = computed(() => {
  const { strategy } = props.preferences
  let strategySpeech = 'Auto'
  if (strategy.kind === 'highest-rate') strategySpeech = 'Highest rate first'
  else if (strategy.kind === 'smallest-balance') strategySpeech = 'Smallest balance first'
  else if (strategy.kind === 'target-loan') {
    const loan = props.loans.find((item) => item.id === strategy.loanId)
    strategySpeech = loan ? `${formatLoanName(loan, props.ordinals)} first` : 'Target loan'
  }
  const rolloverSpeech = props.preferences.rollFreedMinimums ? 'rollover on' : 'rollover off'
  return `Strategy, ${strategySpeech}, ${rolloverSpeech}. Change strategy.`
})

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

async function openStrategySheet() {
  if (props.disabled || !showStrategyRow.value || strategySheetOpen.value) return
  // Trigger-focused blur reconciliation so any focused money input commits cleanly first.
  strategyTriggerRef.value?.focus({ preventScroll: true })
  await nextTick()
  if (props.disabled || !showStrategyRow.value || strategySheetOpen.value) return
  stopMoney()
  strategySheetOpen.value = true
}

function closeStrategySheet(restoreFocus = true) {
  if (!strategySheetOpen.value) return
  strategySheetOpen.value = false
  if (restoreFocus) {
    void nextTick(() => {
      if (strategyTriggerRef.value && !strategyTriggerRef.value.disabled) {
        strategyTriggerRef.value.focus({ preventScroll: true })
      } else {
        const fallback = containerRef.value?.querySelector<HTMLElement>('#payoff-goal-month, #extra-payment-amount')
        fallback?.focus({ preventScroll: true })
      }
    })
  }
}

function handleApplyPreferences(next: PlanPreferences) {
  closeStrategySheet(true)
  goalIntent++
  void dateControl.value?.reset()
  emit('applyPreferences', next)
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
  closeStrategySheet(false)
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
  closeStrategySheet(false)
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

        <template v-if="showStrategyRow">
          <div class="row-divider strategy-divider" aria-hidden="true" />
          <button
            ref="strategyTriggerRef"
            class="strategy-trigger"
            type="button"
            :disabled="disabled"
            :aria-label="strategyAccessibleName"
            aria-haspopup="dialog"
            :aria-expanded="strategySheetOpen"
            data-testid="strategy-trigger"
            @click="openStrategySheet"
          >
            <span class="strategy-trigger-label">Strategy</span>
            <span class="strategy-trigger-summary">
              <span class="strategy-summary-name">{{ strategyLabel }}</span>
              <span class="strategy-summary-sep" aria-hidden="true">·</span>
              <span class="strategy-summary-rollover">{{ rolloverSummary }}</span>
              <svg class="strategy-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </span>
          </button>
        </template>
      </div>

      <div
        v-if="errors.amount || errors.monthly || errors.general || (goalStatus && !goalBusy) || hasInvalidDraft || preferenceNotice || earlyGoalNotice"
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
        <p v-if="earlyGoalNotice && !goalBusy" class="plan-feedback-note" role="status" data-testid="early-goal-notice">
          {{ earlyGoalNotice }}
        </p>
        <p v-if="preferenceNotice" class="plan-feedback-note" role="status" data-testid="preference-notice">
          {{ preferenceNotice }}
        </p>
      </div>
    </form>

    <StrategySheetDialog
      :open="strategySheetOpen"
      :loans="loans"
      :ordinals="ordinals"
      :preferences="preferences"
      @close="closeStrategySheet(true)"
      @apply="handleApplyPreferences"
    />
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

.strategy-divider {
  margin: 12px 0 2px;
}

.goal-control {
  min-width: 0;
}

.strategy-trigger {
  width: calc(100% + 12px);
  margin: 0 -6px -6px;
  padding: 0 6px;
  min-height: var(--size-touch-target);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}

.strategy-trigger:hover:not(:disabled) {
  background: var(--surface-muted);
}

.strategy-trigger:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.strategy-trigger-label {
  font-size: 0.875rem;
  line-height: 1.18;
  font-weight: 650;
  color: var(--text);
  flex-shrink: 0;
}

.strategy-trigger-summary {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
  min-width: 0;
  font-size: 0.84375rem;
  line-height: 1.2;
  font-weight: 600;
  color: var(--text-secondary);
}

.strategy-summary-name {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.strategy-summary-sep,
.strategy-summary-rollover {
  flex-shrink: 0;
  white-space: nowrap;
}

.strategy-chevron {
  width: 14px;
  height: 14px;
  display: block;
  flex-shrink: 0;
  color: var(--text-muted);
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

.date-warning,
.plan-feedback-note {
  margin: 0;
  color: var(--text-secondary);
  font-size: var(--font-xs);
  line-height: 1.45;
}

@container plan (max-width: 21rem) {
  .controls-card {
    --card-pad: 12px;
  }

  .strategy-trigger-label {
    font-size: 0.8125rem;
  }

  .strategy-trigger-summary {
    font-size: 0.78125rem;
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
