<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { usePaymentSimulator } from '../composables/usePaymentSimulator'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import type { PlanPreferences } from '../domain/oneTimePayment'
import type { LoanRecord, PortfolioProjection } from '../domain/portfolio'
import type { CanonicalLoanAllocation } from '../presenters/actionPlan'
import { buildExploreWhyModel } from '../presenters/homePlan'
import HomeWhyDialog from './HomeWhyDialog.vue'
import LoanTrajectory from './LoanTrajectory.vue'
import PaymentActionCard from './PaymentActionCard.vue'
import PaymentControls from './PaymentControls.vue'
import PaymentInstructionsCard from './PaymentInstructionsCard.vue'
import PaymentRecommendationDetails from './PaymentRecommendationDetails.vue'
import ScenarioComparison from './ScenarioComparison.vue'

const props = withDefaults(defineProps<{
  loans: readonly LoanRecord[]
  allLoans?: readonly LoanRecord[]
  freshness?: PortfolioFreshnessSummary | null
}>(), { allLoans: undefined, freshness: null })

const emit = defineEmits<{
  preview: [portfolio: PortfolioProjection | null, label: string]
  allocations: [items: CanonicalLoanAllocation[]]
  announcement: [text: string, suppressed: boolean]
  preferences: [prefs: PlanPreferences]
  inspectLoan: [loanId: string]
  editLoan: [loanId: string, event: MouseEvent]
  reviewMinimums: []
  includeAll: []
}>()

const controlsRef = ref<InstanceType<typeof PaymentControls> | null>(null)
const instructionsRef = ref<InstanceType<typeof PaymentInstructionsCard> | null>(null)
const trajectoryRef = ref<InstanceType<typeof LoanTrajectory> | null>(null)
const whyOpen = ref(false)

async function focusFirstError() {
  await nextTick()
  await nextTick()
  const firstError = document.querySelector<HTMLElement>('#extra-payment [aria-invalid="true"]')
    ?? document.querySelector<HTMLElement>('#extra-payment [role="alert"]')
  let details = firstError?.closest('details') ?? null
  while (details) {
    details.open = true
    details = details.parentElement?.closest('details') ?? null
  }
  firstError?.focus()
}

const simulator = usePaymentSimulator(
  () => props.loans,
  () => props.allLoans ?? props.loans,
  {
    onFocusFirstError: () => { void focusFirstError() },
    freshness: () => props.freshness,
  },
)

const {
  cards,
  preferences,
  preferenceNotice,
  earlyGoalNotice,
  errors,
  selected,
  activeRecommendation,
  result,
  comparisonResult,
  hasMultiplePlans,
  unavailable,
  hasInvalidDraft,
  hasInvalidWithSavedChart,
  goalBusy,
  goalStatus,
  hasFullPayoffQuote,
  isUpdating,
  canReset,
  previewData,
  trajectoryComparison,
  baselinePortfolio,
  goalAnchor,
  goalMaxMonths,
  displayedGoalMonth,
  actionPlan,
  chartStaleReason,
} = simulator

watch(previewData, (next) => {
  emit('preview', next?.portfolio ?? null, next?.label ?? '')
}, { immediate: true })

watch(() => actionPlan.value.allocations, (value) => {
  emit('allocations', value)
}, { immediate: true })

watch(preferences, (value) => {
  emit('preferences', value)
}, { immediate: true })

watch(() => [actionPlan.value.announcement, actionPlan.value.hero.kind, Boolean(actionPlan.value.hero.updating)] as const, ([text, kind, updating]) => {
  emit('announcement', text, kind === 'invalid' || updating)
}, { immediate: true })

onBeforeUnmount(() => {
  simulator.dispose()
  emit('preview', null, '')
  emit('allocations', [])
  emit('announcement', '', false)
})

function focusRecommendation() {
  const card = document.querySelector<HTMLElement>('[data-testid="action-card"]')
  const heading = document.getElementById('action-heading')
  ;(card ?? heading)?.scrollIntoView({ behavior: 'auto', block: 'start' })
  heading?.focus({ preventScroll: true })
}

const exploreWhy = computed(() => buildExploreWhyModel({
  includedLoans: props.loans,
  baselinePortfolio: baselinePortfolio.value,
  recommendation: activeRecommendation.value,
  ordinals: actionPlan.value.ordinals,
  explanation: actionPlan.value.explanation,
}))

watch(exploreWhy, (next) => {
  if (!next) whyOpen.value = false
})

function viewPaymentPlan(openWhy: boolean) {
  if (openWhy && exploreWhy.value) {
    whyOpen.value = true
    return
  }
  instructionsRef.value?.focusPlan({ openWhy })
}

async function closeWhy() {
  whyOpen.value = false
  await nextTick()
  document.querySelector<HTMLElement>('[data-testid="action-plan-footer"]')?.focus({ preventScroll: true })
}

function stopMotion() {
  controlsRef.value?.stop()
  trajectoryRef.value?.stopMotion()
  simulator.stopMotion()
}

defineExpose({ stopMotion })
</script>

<template>
  <div class="payment-workspace">
    <PaymentActionCard
      :model="actionPlan.hero"
      @inspect-loan="emit('inspectLoan', $event)"
      @review-minimums="emit('reviewMinimums')"
      @include-all="emit('includeAll')"
      @view-plan="viewPaymentPlan"
    />

    <PaymentControls
      ref="controlsRef"
      :cards="cards"
      :disabled="!loans.length"
      :balance-cents="baselinePortfolio ? baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents : 0"
      :minimum-cents="baselinePortfolio?.monthlyPaymentCents ?? 0"
      :goal-month="displayedGoalMonth"
      :goal-anchor="goalAnchor"
      :goal-max-months="goalMaxMonths"
      :goal-busy="goalBusy"
      :goal-status="goalStatus"
      :goal-disabled="!loans.length || !!unavailable"
      :has-full-payoff-quote="hasFullPayoffQuote"
      :errors="errors"
      :has-invalid-draft="hasInvalidWithSavedChart"
      :can-reset="canReset"
      :loans="loans"
      :ordinals="actionPlan.ordinals"
      :preferences="preferences"
      :preference-notice="preferenceNotice"
      :early-goal-notice="earlyGoalNotice"
      @amount="simulator.updateAmount"
      @dragging="simulator.handleDragging"
      @commit="simulator.flushComparison"
      @toggle="simulator.toggleAmount"
      @goal="simulator.setGoal"
      @goal-error="simulator.setGoalError"
      @apply-preferences="simulator.applyPreferences"
      @reset="simulator.resetExtras"
      @submit="simulator.submit"
    />

    <PaymentInstructionsCard
      v-if="actionPlan.instructions"
      ref="instructionsRef"
      :model="actionPlan.instructions"
      @inspect-loan="emit('inspectLoan', $event)"
      @back-to-combined="simulator.selectScenario(result && result.request.extraMonthlyCents > 0 ? 'combined' : 'one-time')"
    >
      <template #why>
        <PaymentRecommendationDetails
          v-if="activeRecommendation"
          :recommendation="activeRecommendation"
          :selected="selected"
          :ordinals="actionPlan.ordinals"
          :explanation="actionPlan.explanation"
          embedded
          @inspect-loan="emit('inspectLoan', $event)"
          @edit-loan="(id, event) => emit('editLoan', id, event)"
        />
      </template>
    </PaymentInstructionsCard>

    <LoanTrajectory
      v-if="baselinePortfolio"
      ref="trajectoryRef"
      :portfolio="baselinePortfolio"
      :comparison="trajectoryComparison"
      :ordinals="actionPlan.ordinals"
      :stale-reason="chartStaleReason"
    />

    <details
      v-if="result && !hasInvalidDraft && !goalBusy && hasMultiplePlans"
      class="plan-comparison"
    >
      <summary>Compare payment options</summary>
      <ScenarioComparison
        v-if="comparisonResult"
        :result="comparisonResult"
        :selected="selected"
        :updating="isUpdating"
        @select="simulator.selectScenario"
        @view-answer="focusRecommendation"
      />
    </details>

    <HomeWhyDialog
      :open="whyOpen"
      :why="exploreWhy"
      @close="closeWhy"
    />
  </div>
</template>

<style scoped>
.payment-workspace {
  container-name: plan;
  container-type: inline-size;
  min-width: 0;
}

.payment-workspace > :deep(.payment-plan-card) {
  margin-top: var(--space-2);
}

.plan-comparison {
  margin-top: var(--space-3);
}

summary {
  cursor: pointer;
  color: var(--text-link);
  font-size: var(--font-sm);
}

@media (any-pointer: coarse), (max-width: 45.999rem) {
  summary {
    display: flex;
    align-items: center;
    min-height: var(--size-touch-target);
  }
}

.plan-comparison > :deep(section) {
  margin-top: var(--space-4);
}
</style>
