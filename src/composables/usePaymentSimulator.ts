import { computed, shallowRef, watch } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { today } from '../domain/dates'
import { oneTimePaymentAvailability } from '../domain/oneTimePayment'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { paymentWarning } from '../domain/paymentWarning'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import {
  createSimulatorState,
  disabledCents,
  effectiveCents,
  goalAnchorDate,
  monthDistance,
  reduceSimulator,
  selectActiveRecommendation,
  selectCanReset,
  selectFullPayoff,
  selectFullPayoffSource,
  selectGoalStatus,
  selectHasInvalidDraft,
  selectIsComparisonUpdating,
  selectIsGoalBusy,
  selectRecommendations,
  selectSelectedScenario,
  type ExtraChangeSource,
  type SimulatorEffect,
  type SimulatorEvent,
  type SimulatorState,
} from '../domain/simulatorState'
import { buildActionPlan } from '../presenters/actionPlan'
import { usePaymentComparison } from './usePaymentComparison'
import { usePayoffGoal } from './usePayoffGoal'

export interface UsePaymentSimulatorOptions {
  onFocusFirstError?: () => void
  freshness?: () => PortfolioFreshnessSummary | null
}

export function usePaymentSimulator(
  loans: () => readonly LoanRecord[],
  allLoans: () => readonly LoanRecord[],
  options: UsePaymentSimulatorOptions = {},
) {
  const state = shallowRef<SimulatorState>(createSimulatorState(loans(), today()))
  const comparison = usePaymentComparison()
  const payoffGoal = usePayoffGoal()

  function runEffects(effects: readonly SimulatorEffect[]) {
    for (const effect of effects) {
      switch (effect.type) {
        case 'schedule-comparison':
          comparison.schedule({
            loans: effect.loans,
            request: effect.request,
            onSuccess: (recommendations) => {
              dispatch({ type: 'ComparisonSettled', generation: effect.generation, recommendations })
            },
            onError: (message) => {
              dispatch({ type: 'ComparisonFailed', generation: effect.generation, message })
            },
          }, effect.scheduleMode)
          break
        case 'flush-comparison':
          comparison.flush()
          break
        case 'cancel-comparison':
          comparison.cancel()
          break
        case 'start-goal-search':
          payoffGoal.start({
            generation: effect.generation,
            loans: effect.loans,
            request: effect.request,
            onResult: (generation, result) => {
              dispatch({ type: 'GoalResolved', generation, result })
            },
            onFailure: (generation, message) => {
              dispatch({ type: 'GoalFailed', generation, message })
            },
          })
          break
        case 'cancel-goal-search':
          payoffGoal.cancel(effect.terminateWorker)
          break
        case 'focus-first-error':
          options.onFocusFirstError?.()
          break
      }
    }
  }

  function dispatch(event: SimulatorEvent) {
    const transition = reduceSimulator(state.value, event, {
      loans: loans(),
      today: today(),
    })
    state.value = transition.state
    runEffects(transition.effects)
  }

  watch(loans, (nextLoans) => {
    dispatch({ type: 'LoansUpdated', loans: nextLoans })
  })

  const cards = computed(() => [...state.value.cards])
  const errors = computed(() => state.value.errors)
  const selected = computed(() => selectSelectedScenario(state.value))
  const recommendations = computed(() => selectRecommendations(state.value))
  const activeRecommendation = computed(() => selectActiveRecommendation(state.value))
  const result = computed(() => activeRecommendation.value?.result ?? null)
  const comparisonResult = computed(() => result.value ? {
    ...result.value,
    scenarios: result.value.scenarios.map((plan) => {
      if (plan.id === 'minimum') return plan
      return recommendations.value?.plans[plan.id]?.result.scenarios.find(candidate => candidate.id === plan.id) ?? plan
    }),
  } : null)

  const fullPayoff = computed(() => selectFullPayoff(state.value))
  const fullPayoffSource = computed(() => selectFullPayoffSource(state.value))
  const unavailable = computed(() => oneTimePaymentAvailability(loans(), state.value.paymentDate))
  const enteredOneTimeCents = computed(() => effectiveCents(state.value.cards, 'one-time'))
  const enteredMonthlyCents = computed(() => effectiveCents(state.value.cards, 'monthly'))
  const hasInvalidDraft = computed(() => selectHasInvalidDraft(state.value))
  const hasInvalidWithSavedChart = computed(() =>
    hasInvalidDraft.value && (fullPayoff.value !== null || result.value !== null),
  )

  const goalBusy = computed(() => selectIsGoalBusy(state.value))
  const goalStatus = computed(() => selectGoalStatus(state.value))
  const hasFullPayoffQuote = computed(() => fullPayoff.value !== null)
  const isUpdating = computed(() =>
    selectIsComparisonUpdating(state.value) || (state.value.isDragging && fullPayoff.value !== null),
  )
  const canReset = computed(() => selectCanReset(state.value))

  const selectedPlan = computed(() => result.value?.scenarios.find(({ id }) => id === selected.value))
  const chartLabel = computed(() => {
    if (selected.value === 'one-time') return 'With one-time payment'
    return selected.value === 'monthly' ? 'With extra monthly payments' : 'With one-time + monthly payments'
  })

  const previewData = computed(() => {
    const portfolio = fullPayoff.value?.portfolio ?? selectedPlan.value?.portfolio ?? null
    const label = fullPayoff.value ? 'With full payoff today' : chartLabel.value
    return portfolio ? { portfolio, label } : null
  })

  const baselinePortfolio = computed(() => projectPortfolio(loans()))
  const warningLoanCount = computed(() =>
    (baselinePortfolio.value?.loans ?? []).filter(({ projection }) => paymentWarning(projection) !== null).length,
  )

  const goalAnchor = computed(() => goalAnchorDate(loans(), state.value.anchorDate))
  const goalMaxMonths = computed(() => {
    const baseline = baselinePortfolio.value?.projection
    return Math.min(1200, Math.max(12, baseline?.status === 'paid-off' ? monthDistance(goalAnchor.value, baseline.payoffDate) : 600))
  })
  const actualPayoff = computed(() =>
    fullPayoff.value?.portfolio.projection ?? selectedPlan.value?.portfolio.projection ?? baselinePortfolio.value?.projection,
  )
  const displayedGoalMonth = computed(() =>
    state.value.goalMonth || (actualPayoff.value?.status === 'paid-off' ? actualPayoff.value.payoffDate.slice(0, 7) : ''),
  )

  // Lazily compute payoffToday quote ONLY for valid settled multi-loan one-time plans with unused remainder
  const oversizedPayoffQuoteTotalCents = computed(() => {
    const currentLoans = loans()
    if (
      fullPayoff.value
      || !activeRecommendation.value
      || selected.value !== 'one-time'
      || currentLoans.length < 2
      || activeRecommendation.value.result.oneTime.unusedCents <= 0
      || hasInvalidDraft.value
      || unavailable.value
    ) {
      return null
    }
    try {
      return payoffToday(currentLoans, state.value.paymentDate).totalCents
    } catch {
      return null
    }
  })

  const actionPlan = computed(() => buildActionPlan({
    allSortedLoans: allLoans(),
    includedLoans: loans(),
    baselinePortfolio: baselinePortfolio.value,
    warningLoanCount: warningLoanCount.value,
    activeRecommendation: activeRecommendation.value,
    selected: selected.value,
    fullPayoff: fullPayoff.value,
    fullPayoffSource: fullPayoffSource.value,
    payoffTodayTotalCents: oversizedPayoffQuoteTotalCents.value,
    hasInvalidDraft: hasInvalidDraft.value,
    invalidMessage: errors.value.amount ?? errors.value.monthly,
    unavailableMessage: errors.value.general ?? ((enteredOneTimeCents.value || enteredMonthlyCents.value) ? (unavailable.value ?? undefined) : undefined),
    goalBusy: goalBusy.value,
    isUpdating: isUpdating.value,
    disabledOneTimeCents: disabledCents(state.value.cards, 'one-time'),
    disabledMonthlyCents: disabledCents(state.value.cards, 'monthly'),
    freshness: options.freshness?.() ?? null,
  }))

  const chartStaleReason = computed(() => {
    if (hasInvalidWithSavedChart.value) return 'Showing last valid chart until payment inputs are fixed.'
    if (isUpdating.value || goalBusy.value) return 'Showing previous chart while recalculating.'
    return undefined
  })

  function updateAmount(cardId: number, value: string, source: ExtraChangeSource) {
    dispatch({ type: 'AmountEdited', cardId, value, source })
  }

  function toggleAmount(cardId: number) {
    dispatch({ type: 'CardToggled', cardId })
  }

  function handleDragging(active: boolean) {
    dispatch({ type: 'DraggingChanged', active })
  }

  function flushComparison() {
    dispatch({ type: 'ComparisonFlushed' })
  }

  function stopMotion() {
    dispatch({ type: 'StopMotion' })
  }

  function submit() {
    dispatch({ type: 'SubmitRequested' })
  }

  function setGoal(month: string) {
    dispatch({ type: 'GoalRequested', month })
  }

  function setGoalError(message: string) {
    dispatch({ type: 'GoalError', message })
  }

  function selectScenario(scenario: ExtraScenarioId) {
    dispatch({ type: 'ScenarioSelected', scenario })
  }

  function previewFullPayoffFromBudget() {
    dispatch({ type: 'PreviewBudgetFullPayoff' })
  }

  function exitBudgetFullPayoff() {
    dispatch({ type: 'ExitBudgetFullPayoff' })
  }

  function resetExtras() {
    dispatch({ type: 'Reset' })
  }

  function dispose() {
    payoffGoal.dispose()
    comparison.dispose()
  }

  return {
    cards,
    errors,
    selected,
    activeRecommendation,
    result,
    comparisonResult,
    unavailable,
    hasInvalidDraft,
    hasInvalidWithSavedChart,
    goalBusy,
    goalStatus,
    hasFullPayoffQuote,
    isUpdating,
    canReset,
    previewData,
    baselinePortfolio,
    goalAnchor,
    goalMaxMonths,
    displayedGoalMonth,
    actionPlan,
    chartStaleReason,
    updateAmount,
    toggleAmount,
    handleDragging,
    flushComparison,
    stopMotion,
    submit,
    setGoal,
    setGoalError,
    selectScenario,
    previewFullPayoffFromBudget,
    exitBudgetFullPayoff,
    resetExtras,
    dispose,
  }
}
