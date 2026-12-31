import { computed, shallowRef, watch } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { today } from '../domain/dates'
import { oneTimePaymentAvailability, type PlanPreferences } from '../domain/oneTimePayment'
import { effectivePreferences } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { paymentWarning } from '../domain/paymentWarning'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import {
  createSimulatorState,
  disabledCents,
  effectiveCents,
  goalAnchorDate,
  isPlanActive,
  loanTermsKey,
  monthDistance,
  preferencesEqual,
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

export interface TrajectoryComparison {
  readonly portfolio: PortfolioProjection
  readonly label: string
  readonly recurringExtraEvents: readonly RecurringExtraEvent[]
  readonly appliedOneTimeDate: string | null
  readonly rollFreedMinimums: boolean
  readonly isFullPayoff: boolean
}

export function usePaymentSimulator(
  loans: () => readonly LoanRecord[],
  allLoans: () => readonly LoanRecord[],
  options: UsePaymentSimulatorOptions = {},
) {
  const state = shallowRef<SimulatorState>(createSimulatorState(loans(), today()))
  const comparison = usePaymentComparison()
  const noGoalComparison = usePaymentComparison()
  const payoffGoal = usePayoffGoal()
  const noGoalResult = shallowRef<{ key: string; month: string; failed?: boolean } | null>(null)
  let inFlightNoGoalKey: string | null = null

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
      allLoanIds: allLoans().map(loan => loan.id),
      today: today(),
    })
    state.value = transition.state
    runEffects(transition.effects)
  }

  watch(loans, (nextLoans) => {
    dispatch({ type: 'LoansUpdated', loans: nextLoans })
  })

  const cards = computed(() => [...state.value.cards])
  const preferences = computed(() => state.value.preferences)
  const preferenceNotice = computed(() => state.value.preferenceNotice)
  const earlyGoalNotice = computed(() => state.value.earlyGoalNotice)
  const errors = computed(() => state.value.errors)
  const selected = computed(() => selectSelectedScenario(state.value))
  const recommendations = computed(() => selectRecommendations(state.value))
  const activeRecommendation = computed(() => selectActiveRecommendation(state.value))
  const result = computed(() => activeRecommendation.value?.result ?? null)
  const hasMultiplePlans = computed(() => Object.keys(recommendations.value?.plans ?? {}).length > 1)
  const comparisonResult = computed(() => result.value ? {
    ...result.value,
    oneTimePlan: recommendations.value?.plans.combined?.oneTimePlan
      ?? recommendations.value?.plans['one-time']?.oneTimePlan
      ?? result.value.oneTimePlan,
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
  const isRegularFullPayoff = computed(() =>
    selected.value !== 'monthly' && Boolean(activeRecommendation.value?.oneTimePlan.allPaidOffToday),
  )
  const chartLabel = computed(() => {
    if (isRegularFullPayoff.value) return 'With full payoff today'
    if (selected.value === 'one-time') return 'With one-time payment'
    if (selected.value === 'monthly') {
      return (result.value?.request.extraMonthlyCents ?? 0) === 0 && result.value?.request.rollFreedMinimums
        ? 'With rollover plan'
        : 'With extra monthly payments'
    }
    return 'With one-time + monthly payments'
  })

  const previewData = computed(() => {
    const portfolio = fullPayoff.value?.portfolio ?? selectedPlan.value?.portfolio ?? null
    const label = fullPayoff.value ? 'With full payoff today' : chartLabel.value
    return portfolio ? { portfolio, label } : null
  })

  const trajectoryComparison = computed<TrajectoryComparison | null>(() => {
    if (fullPayoff.value) {
      const payoffDate = fullPayoff.value.portfolio.projection.status === 'paid-off'
        ? fullPayoff.value.portfolio.projection.payoffDate
        : state.value.paymentDate
      return {
        portfolio: fullPayoff.value.portfolio,
        label: 'With full payoff today',
        recurringExtraEvents: [],
        appliedOneTimeDate: fullPayoff.value.totalCents > 0 ? payoffDate : null,
        rollFreedMinimums: false,
        isFullPayoff: true,
      }
    }
    if (selectedPlan.value && activeRecommendation.value) {
      const rec = activeRecommendation.value
      const hasAppliedOneTime = selected.value !== 'monthly' && rec.oneTimePlan.totalAppliedCents > 0
      return {
        portfolio: selectedPlan.value.portfolio,
        label: chartLabel.value,
        recurringExtraEvents: rec.recurringExtraEvents,
        appliedOneTimeDate: hasAppliedOneTime ? rec.oneTimePlan.date : null,
        rollFreedMinimums: rec.preferences.rollFreedMinimums,
        isFullPayoff: isRegularFullPayoff.value,
      }
    }
    return null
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
  const goalMonth = computed(() => state.value.goalMonth)
  const actualPayoff = computed(() =>
    fullPayoff.value?.portfolio.projection ?? selectedPlan.value?.portfolio.projection ?? baselinePortfolio.value?.projection,
  )
  const displayedGoalMonth = computed(() => {
    if (state.value.goalSearch.status === 'searching') return state.value.goalSearch.targetMonth
    return state.value.goalMonth || (actualPayoff.value?.status === 'paid-off' ? actualPayoff.value.payoffDate.slice(0, 7) : '')
  })
  const noGoalQuery = computed(() => {
    const currentLoans = loans()
    if (!currentLoans.length || unavailable.value) return null
    const oneTimeCents = enteredOneTimeCents.value ?? 0
    const effPrefs = effectivePreferences(state.value.preferences, currentLoans)
    const needsNoGoalRec = oneTimeCents > 0 || (effPrefs.rollFreedMinimums && currentLoans.length >= 2)
    if (!needsNoGoalRec) return null
    const strategyKey = effPrefs.strategy.kind === 'target-loan'
      ? `target-loan:${effPrefs.strategy.loanId}`
      : effPrefs.strategy.kind
    return {
      key: `${loanTermsKey(currentLoans)}|${state.value.paymentDate}|${oneTimeCents}|${strategyKey}|${effPrefs.rollFreedMinimums ? 1 : 0}`,
      loans: currentLoans,
      oneTimeCents,
      date: state.value.paymentDate,
      preferences: effPrefs,
    }
  })

  watch(
    [noGoalQuery, recommendations] as const,
    ([query, settledRecs]) => {
      if (!query) {
        inFlightNoGoalKey = null
        noGoalComparison.cancel()
        noGoalResult.value = null
        return
      }
      if (noGoalResult.value?.key === query.key && !noGoalResult.value.failed) {
        inFlightNoGoalKey = null
        noGoalComparison.cancel()
        return
      }
      // Reuse the exact matching zero-monthly scenario (one-time or monthly) when already settled without a goal.
      const expectedPlanId = query.oneTimeCents > 0 ? 'one-time' : 'monthly'
      const matchedRec = settledRecs?.plans[expectedPlanId] ?? null
      if (
        matchedRec
        && !matchedRec.payoffBy
        && (query.oneTimeCents > 0 || matchedRec.result.request.extraMonthlyCents === 0)
        && matchedRec.result.request.oneTimeCents === query.oneTimeCents
        && matchedRec.result.request.date === query.date
        && preferencesEqual(matchedRec.preferences, query.preferences)
      ) {
        inFlightNoGoalKey = null
        noGoalComparison.cancel()
        noGoalResult.value = { key: query.key, month: matchedRec.option.payoffDate?.slice(0, 7) ?? '' }
        return
      }
      if (noGoalResult.value?.key === query.key && noGoalResult.value.failed) {
        return
      }
      if (inFlightNoGoalKey === query.key) {
        return
      }
      const queryKey = query.key
      const hasOneTime = query.oneTimeCents > 0
      inFlightNoGoalKey = queryKey
      noGoalComparison.schedule({
        loans: query.loans.map(loan => ({ ...loan })),
        request: {
          oneTimeCents: query.oneTimeCents,
          extraMonthlyCents: 0,
          date: query.date,
          rollFreedMinimums: query.preferences.rollFreedMinimums,
          preferences: query.preferences,
        },
        onSuccess: (recs) => {
          if (inFlightNoGoalKey === queryKey) inFlightNoGoalKey = null
          if (noGoalQuery.value?.key !== queryKey) return
          const plan = hasOneTime ? recs.plans['one-time'] : recs.plans.monthly
          noGoalResult.value = { key: queryKey, month: plan?.option.payoffDate?.slice(0, 7) ?? '' }
        },
        onError: () => {
          if (inFlightNoGoalKey === queryKey) inFlightNoGoalKey = null
          if (noGoalQuery.value?.key !== queryKey) return
          noGoalResult.value = { key: queryKey, month: '', failed: true }
        },
      }, state.value.isDragging ? 'deferred' : 'immediate')
    },
    { immediate: true },
  )

  const noGoalPending = computed(() =>
    Boolean(noGoalQuery.value) && noGoalResult.value?.key !== noGoalQuery.value?.key,
  )

  const noGoalPayoffMonth = computed(() => {
    const query = noGoalQuery.value
    if (query) {
      if (noGoalResult.value?.key === query.key) {
        return noGoalResult.value.month
      }
      return ''
    }
    const baseline = baselinePortfolio.value?.projection
    return baseline?.status === 'paid-off' ? baseline.payoffDate.slice(0, 7) : ''
  })

  const planIsActive = computed(() => {
    const currentLoans = loans()
    const eff = effectivePreferences(state.value.preferences, currentLoans)
    return isPlanActive(enteredOneTimeCents.value ?? 0, enteredMonthlyCents.value ?? 0, eff, currentLoans.length)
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
    payoffTodayTotalCents: null,
    hasInvalidDraft: hasInvalidDraft.value,
    invalidMessage: errors.value.amount ?? errors.value.monthly,
    unavailableMessage: errors.value.general ?? (planIsActive.value ? (unavailable.value ?? undefined) : undefined),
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

  function applyPreferences(next: PlanPreferences) {
    dispatch({ type: 'PlanPreferencesApplied', preferences: next })
  }

  function handleDragging(active: boolean) {
    dispatch({ type: 'DraggingChanged', active })
    if (!active) noGoalComparison.flush()
  }

  function flushComparison() {
    dispatch({ type: 'ComparisonFlushed' })
    noGoalComparison.flush()
  }

  function stopMotion() {
    dispatch({ type: 'StopMotion' })
    noGoalComparison.flush()
  }

  function submit() {
    dispatch({ type: 'SubmitRequested' })
  }

  function setGoal(month: string) {
    dispatch({ type: 'GoalRequested', month })
  }

  function clearGoal() {
    dispatch({ type: 'GoalCleared' })
  }

  function setGoalError(message: string) {
    dispatch({ type: 'GoalError', message })
  }

  function selectScenario(scenario: ExtraScenarioId) {
    dispatch({ type: 'ScenarioSelected', scenario })
  }

  function resetExtras() {
    dispatch({ type: 'Reset' })
  }

  function dispose() {
    inFlightNoGoalKey = null
    payoffGoal.dispose()
    comparison.dispose()
    noGoalComparison.dispose()
  }

  return {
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
    goalMonth,
    displayedGoalMonth,
    noGoalPayoffMonth,
    noGoalPending,
    enteredOneTimeCents,
    enteredMonthlyCents,
    fullPayoff,
    actualPayoff,
    planIsActive,
    actionPlan,
    chartStaleReason,
    updateAmount,
    toggleAmount,
    applyPreferences,
    handleDragging,
    flushComparison,
    stopMotion,
    submit,
    setGoal,
    clearGoal,
    setGoalError,
    selectScenario,
    resetExtras,
    dispose,
  }
}
