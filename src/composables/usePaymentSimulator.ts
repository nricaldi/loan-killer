import { computed, shallowRef, watch } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { today } from '../domain/dates'
import { oneTimePaymentAvailability, type PlanPreferences } from '../domain/oneTimePayment'
import { effectivePreferences } from '../domain/paymentRecommendations'
import { paymentWarning } from '../domain/paymentWarning'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import {
  createSimulatorState,
  formatCentsForDraft,
  goalAnchorDate,
  isPlanActive,
  monthDistance,
  reduceSimulator,
  selectActiveRecommendation,
  selectCanReset,
  selectEffectiveMonthlyCents,
  selectEffectiveOneTimeCents,
  selectFullPayoff,
  selectGoalFailure,
  selectHasInvalidDraft,
  selectIsCalculating,
  selectIsCoveredBudget,
  selectIsTodayGoal,
  selectLeftoverCents,
  selectSelectedScenario,
  selectSolvedMonthlyCents,
  type ExtraChangeSource,
  type PlanGoal,
  type SavingCardKind,
  type SimulatorEffect,
  type SimulatorEvent,
  type SimulatorState,
} from '../domain/simulatorState'
import { buildActionPlan } from '../presenters/actionPlan'
import { usePaymentComparison } from './usePaymentComparison'
import { usePayoffGoal } from './usePayoffGoal'

export interface UsePaymentSimulatorOptions {
  freshness?: () => PortfolioFreshnessSummary | null
  currentDate?: () => string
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
  const getToday = () => options.currentDate?.() ?? today()
  const state = shallowRef<SimulatorState>(createSimulatorState(loans(), getToday()))
  const comparison = usePaymentComparison()
  const payoffGoal = usePayoffGoal()
  let suppressNextLoansWatch = false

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
            onFailure: (generation, message, kind) => {
              dispatch({
                type: 'GoalFailed',
                generation,
                kind: kind ?? 'error',
                message: message ?? 'Could not calculate this goal.',
              })
            },
          })
          break
        case 'cancel-goal-search':
          payoffGoal.cancel(effect.terminateWorker)
          break
      }
    }
  }

  function dispatch(event: SimulatorEvent) {
    const transition = reduceSimulator(state.value, event, {
      loans: loans(),
      today: getToday(),
    })
    state.value = transition.state
    runEffects(transition.effects)
  }

  watch(loans, (nextLoans) => {
    if (suppressNextLoansWatch) {
      suppressNextLoansWatch = false
      return
    }
    dispatch({ type: 'LoansUpdated', loans: nextLoans })
  })

  const intent = computed(() => state.value.intent)
  const goal = computed(() => state.value.intent.goal)
  const drafts = computed(() => state.value.drafts)
  const preferences = computed(() => state.value.intent.preferences)
  const preferenceNotice = computed(() => state.value.preferenceNotice)
  const goalDeltaNotice = computed(() => state.value.goalDeltaNotice)

  const userOneTimeCents = computed(() => state.value.intent.userOneTimeCents)
  const userMonthlyCents = computed(() => state.value.intent.userMonthlyCents)
  const effectiveOneTimeCents = computed(() => selectEffectiveOneTimeCents(state.value))
  const effectiveMonthlyCents = computed(() => selectEffectiveMonthlyCents(state.value))
  const solvedMonthlyCents = computed(() => selectSolvedMonthlyCents(state.value))
  const goalPayoffDate = computed(() => state.value.verified?.goalPayoffDate ?? null)

  const verified = computed(() => state.value.verified)
  const selected = computed(() => selectSelectedScenario(state.value))
  const activeRecommendation = computed(() => selectActiveRecommendation(state.value))
  const result = computed(() => activeRecommendation.value?.result ?? null)
  const fullPayoff = computed(() => selectFullPayoff(state.value))
  const isTodayGoal = computed(() => selectIsTodayGoal(state.value))
  const isCoveredBudget = computed(() => selectIsCoveredBudget(state.value))
  const leftoverCents = computed(() => selectLeftoverCents(state.value))

  const unavailable = computed(() => oneTimePaymentAvailability(loans(), state.value.paymentDate))
  const hasInvalidDraft = computed(() => selectHasInvalidDraft(state.value))
  const hasInvalidWithSavedChart = computed(() =>
    hasInvalidDraft.value && (fullPayoff.value !== null || result.value !== null),
  )

  const isCalculating = computed(() => selectIsCalculating(state.value))
  const goalFailure = computed(() => selectGoalFailure(state.value))
  const canReset = computed(() => selectCanReset(state.value, loans()))

  const errors = computed(() => ({
    ...(state.value.drafts.oneTime.error ? { amount: state.value.drafts.oneTime.error } : {}),
    ...(state.value.drafts.monthly.error ? { monthly: state.value.drafts.monthly.error } : {}),
    ...(state.value.generalError ? { general: state.value.generalError } : {}),
  }))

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
  const baselinePayoffMonth = computed(() => {
    const baseline = baselinePortfolio.value?.projection
    return baseline?.status === 'paid-off' ? baseline.payoffDate.slice(0, 7) : ''
  })
  const goalMaxMonths = computed(() => {
    const baseline = baselinePortfolio.value?.projection
    const baseDist = baseline?.status === 'paid-off' ? monthDistance(goalAnchor.value, baseline.payoffDate) : 600
    const activeGoalDist = state.value.intent.goal.kind === 'by-month'
      ? monthDistance(goalAnchor.value, `${state.value.intent.goal.month}-01`)
      : 0
    return Math.min(1200, Math.max(12, baseDist, activeGoalDist))
  })
  const actualPayoff = computed(() =>
    fullPayoff.value?.portfolio.projection ?? selectedPlan.value?.portfolio.projection ?? baselinePortfolio.value?.projection,
  )
  const currentProjectedPayoffMonth = computed(() =>
    actualPayoff.value?.status === 'paid-off' ? actualPayoff.value.payoffDate.slice(0, 7) : baselinePayoffMonth.value,
  )

  const planIsActive = computed(() => {
    const currentLoans = loans()
    const eff = effectivePreferences(state.value.intent.preferences, currentLoans)
    return state.value.intent.goal.kind !== 'none'
      || isPlanActive(effectiveOneTimeCents.value, effectiveMonthlyCents.value, eff, currentLoans.length)
  })

  // Published verified goal (kept coherent with settled instructions while recalculating)
  const publishedGoal = computed<PlanGoal>(() => state.value.verified?.intent.goal ?? state.value.intent.goal)

  const actionPlan = computed(() => buildActionPlan({
    allSortedLoans: allLoans(),
    includedLoans: loans(),
    baselinePortfolio: baselinePortfolio.value,
    warningLoanCount: warningLoanCount.value,
    activeRecommendation: activeRecommendation.value,
    selected: selected.value,
    fullPayoff: fullPayoff.value,
    goal: publishedGoal.value,
    goalPayoffDate: goalPayoffDate.value,
    goalFailure: goalFailure.value,
    solvedMonthlyCents: solvedMonthlyCents.value,
    hasInvalidDraft: hasInvalidDraft.value,
    invalidMessage: errors.value.amount ?? errors.value.monthly,
    unavailableMessage: errors.value.general ?? (planIsActive.value ? (unavailable.value ?? undefined) : undefined),
    goalBusy: isCalculating.value && state.value.calculation.status === 'calculating' && state.value.calculation.stage === 'goal',
    isUpdating: isCalculating.value,
    freshness: options.freshness?.() ?? null,
  }))

  const chartStaleReason = computed(() => {
    if (hasInvalidWithSavedChart.value) return 'Showing last valid chart until payment inputs are fixed.'
    if (isCalculating.value) return 'Showing previous chart while recalculating.'
    return undefined
  })

  // Temporary compatibility computeds for App.vue/PlanAccordion.vue (removed in next commit)
  const cards = computed(() => [
    {
      id: 1,
      kind: 'one-time' as const,
      amount: state.value.drafts.oneTime.error
        ? state.value.drafts.oneTime.raw
        : formatCentsForDraft(state.value.intent.userOneTimeCents),
      enabled: true,
    },
    {
      id: 2,
      kind: 'monthly' as const,
      amount: state.value.drafts.monthly.error
        ? state.value.drafts.monthly.raw
        : formatCentsForDraft(effectiveMonthlyCents.value),
      enabled: true,
    },
  ])
  const goalMonth = computed(() => {
    const g = state.value.intent.goal
    if (g.kind === 'by-month') return g.month
    if (g.kind === 'today') return state.value.anchorDate.slice(0, 7)
    return ''
  })
  const displayedGoalMonth = computed(() => goalMonth.value || currentProjectedPayoffMonth.value)
  const goalBusy = computed(() => isCalculating.value && state.value.calculation.status === 'calculating' && state.value.calculation.stage === 'goal')
  const goalStatus = computed(() => goalFailure.value?.message ?? '')
  const hasFullPayoffQuote = computed(() => fullPayoff.value !== null)
  const isUpdating = isCalculating
  const noGoalPayoffMonth = baselinePayoffMonth
  const noGoalPending = computed(() => false)

  function editOneTime(value: string, source: ExtraChangeSource) {
    dispatch({ type: 'OneTimeEdited', value, source })
  }

  function editMonthly(value: string, source: ExtraChangeSource) {
    dispatch({ type: 'MonthlyEdited', value, source })
  }

  function clearRow(field: SavingCardKind) {
    dispatch({ type: 'RowCleared', field })
  }

  function adoptSolvedMonthly() {
    dispatch({ type: 'AdoptSolvedMonthly' })
  }

  function setGoal(nextGoal: Exclude<PlanGoal, { kind: 'none' }> | string) {
    const normalized: Exclude<PlanGoal, { kind: 'none' }> = typeof nextGoal === 'string'
      ? { kind: 'by-month', month: nextGoal }
      : nextGoal
    dispatch({ type: 'GoalRequested', goal: normalized })
  }

  function clearGoal() {
    dispatch({ type: 'GoalCleared' })
  }

  function applyPreferences(next: PlanPreferences) {
    dispatch({ type: 'PlanPreferencesApplied', preferences: next })
  }

  function flushComparison() {
    dispatch({ type: 'ComparisonFlushed' })
  }

  function notifyDateRollover() {
    suppressNextLoansWatch = true
    dispatch({ type: 'DateRolledOver', loans: loans() })
  }

  function notifyPortfolioReplaced() {
    suppressNextLoansWatch = true
    dispatch({ type: 'LoansUpdated', loans: loans(), replacePortfolio: true })
  }

  function updateAmount(cardId: number, value: string, source: ExtraChangeSource) {
    if (cardId === 1) editOneTime(value, source)
    else editMonthly(value, source)
  }

  function stopMotion() {
    flushComparison()
  }

  function resetExtras() {
    dispatch({ type: 'Reset' })
  }

  function dispose() {
    payoffGoal.dispose()
    comparison.dispose()
  }

  return {
    intent,
    goal,
    publishedGoal,
    drafts,
    preferences,
    preferenceNotice,
    goalDeltaNotice,
    userOneTimeCents,
    userMonthlyCents,
    effectiveOneTimeCents,
    effectiveMonthlyCents,
    solvedMonthlyCents,
    goalPayoffDate,
    verified,
    selected,
    activeRecommendation,
    result,
    fullPayoff,
    isTodayGoal,
    isCoveredBudget,
    leftoverCents,
    unavailable,
    hasInvalidDraft,
    hasInvalidWithSavedChart,
    isCalculating,
    goalFailure,
    canReset,
    errors,
    previewData,
    trajectoryComparison,
    baselinePortfolio,
    goalAnchor,
    baselinePayoffMonth,
    goalMaxMonths,
    actualPayoff,
    currentProjectedPayoffMonth,
    planIsActive,
    actionPlan,
    chartStaleReason,
    // Compatibility props until Commit 3 UI upgrade
    cards,
    goalMonth,
    displayedGoalMonth,
    goalBusy,
    goalStatus,
    hasFullPayoffQuote,
    isUpdating,
    noGoalPayoffMonth,
    noGoalPending,
    // Actions
    editOneTime,
    editMonthly,
    clearRow,
    adoptSolvedMonthly,
    setGoal,
    clearGoal,
    applyPreferences,
    flushComparison,
    notifyDateRollover,
    notifyPortfolioReplaced,
    updateAmount,
    stopMotion,
    resetExtras,
    dispose,
  }
}
