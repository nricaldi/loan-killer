import { parseMoney } from './loanForm'
import { oneTimePaymentAvailability } from './oneTimePayment'
import type { PaymentRecommendation, PaymentRecommendations } from './paymentRecommendations'
import type { ExtraScenarioId } from './paymentScenarios'
import { goalMonthEnd, type monthlyExtraForGoal, type PayoffGoalRequest } from './payoffGoal'
import { payoffToday } from './payoffToday'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from './portfolio'

export type SavingCardKind = 'one-time' | 'monthly'
export type ExtraChangeSource = 'input' | 'nudge' | 'ruler' | 'blur'
export type ComparisonScheduleMode = 'immediate' | 'debounced' | 'deferred'
export type FullPayoffSource = 'goal' | 'budget'

export interface SavingCard {
  readonly id: number
  readonly kind: SavingCardKind
  readonly amount: string
  readonly enabled: boolean
}

export interface SimulatorErrors {
  readonly amount?: string
  readonly monthly?: string
  readonly general?: string
}

export type FullPayoffQuote = ReturnType<typeof payoffToday> & {
  readonly requestedOneTimeCents: number
  readonly requestedMonthlyCents: number
}

export interface FullPayoffSnapshot {
  readonly oneTimeAmount: string
  readonly oneTimeEnabled: boolean
  readonly monthlyAmount: string
  readonly monthlyEnabled: boolean
}

export interface AcceptedGoal {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly payoffBy: string
}

export interface LastValidRequest {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly usedFullPayoffSource: FullPayoffSource | null
  readonly payoffBy?: string
}

export interface ComparisonRequestSpec {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly date: string
  readonly payoffBy?: string
  readonly rollFreedMinimums: boolean
}

export type SimulatorMode =
  | {
      readonly kind: 'idle'
    }
  | {
      readonly kind: 'regular'
      readonly recommendations: PaymentRecommendations | null
      readonly selected: ExtraScenarioId
    }
  | {
      readonly kind: 'full-payoff-goal'
      readonly quote: FullPayoffQuote | null
      readonly preFullPayoff: FullPayoffSnapshot | null
      readonly recommendations: PaymentRecommendations | null
      readonly selected: ExtraScenarioId
    }
  | {
      readonly kind: 'full-payoff-budget'
      readonly quote: FullPayoffQuote | null
      readonly recommendations: PaymentRecommendations | null
      readonly selected: ExtraScenarioId
    }

export type GoalSearchState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'searching'
      readonly generation: number
      readonly targetMonth: string
      readonly request: PayoffGoalRequest
      readonly exitingSnapshot: FullPayoffSnapshot | null
      readonly isCurrentMonth: boolean
    }
  | {
      readonly status: 'failed'
      readonly message: string
    }

export type ComparisonState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'pending'
      readonly generation: number
      readonly scheduleMode: 'debounced' | 'deferred'
      readonly request: ComparisonRequestSpec
      readonly preserveSelection: boolean
      readonly fallback: boolean
    }
  | {
      readonly status: 'running'
      readonly generation: number
      readonly request: ComparisonRequestSpec
      readonly preserveSelection: boolean
      readonly fallback: boolean
    }

export interface SimulatorState {
  readonly cards: readonly SavingCard[]
  readonly mode: SimulatorMode
  readonly goalSearch: GoalSearchState
  readonly comparison: ComparisonState
  readonly goalMonth: string
  readonly acceptedGoal: AcceptedGoal | null
  readonly lastValidRequest: LastValidRequest | null
  readonly errors: SimulatorErrors
  readonly paymentDate: string
  readonly anchorDate: string
  readonly isDragging: boolean
  readonly goalGeneration: number
  readonly comparisonGeneration: number
  readonly lastLoanTermsKey: string
}

export type PayoffGoalResult = NonNullable<ReturnType<typeof monthlyExtraForGoal>>

export type SimulatorEvent =
  | { readonly type: 'AmountEdited'; readonly cardId: number; readonly value: string; readonly source: ExtraChangeSource }
  | { readonly type: 'CardToggled'; readonly cardId: number }
  | { readonly type: 'DraggingChanged'; readonly active: boolean }
  | { readonly type: 'ComparisonFlushed' }
  | { readonly type: 'StopMotion' }
  | { readonly type: 'SubmitRequested' }
  | { readonly type: 'GoalRequested'; readonly month: string }
  | { readonly type: 'GoalResolved'; readonly generation: number; readonly result: PayoffGoalResult }
  | { readonly type: 'GoalFailed'; readonly generation: number; readonly message?: string }
  | { readonly type: 'GoalError'; readonly message: string }
  | { readonly type: 'ScenarioSelected'; readonly scenario: ExtraScenarioId }
  | { readonly type: 'PreviewBudgetFullPayoff' }
  | { readonly type: 'ExitBudgetFullPayoff' }
  | { readonly type: 'LoansUpdated'; readonly loans: readonly LoanRecord[] }
  | { readonly type: 'Reset' }
  | { readonly type: 'ComparisonSettled'; readonly generation: number; readonly recommendations: PaymentRecommendations }
  | { readonly type: 'ComparisonFailed'; readonly generation: number; readonly message: string }

export type SimulatorEffect =
  | {
      readonly type: 'schedule-comparison'
      readonly generation: number
      readonly loans: LoanRecord[]
      readonly request: ComparisonRequestSpec
      readonly scheduleMode: ComparisonScheduleMode
    }
  | { readonly type: 'flush-comparison' }
  | { readonly type: 'cancel-comparison' }
  | {
      readonly type: 'start-goal-search'
      readonly generation: number
      readonly loans: LoanRecord[]
      readonly request: PayoffGoalRequest
    }
  | { readonly type: 'cancel-goal-search'; readonly terminateWorker: boolean }
  | { readonly type: 'focus-first-error' }

export interface SimulatorContext {
  readonly loans: readonly LoanRecord[]
  readonly today: string
}

export interface SimulatorTransition {
  readonly state: SimulatorState
  readonly effects: readonly SimulatorEffect[]
}

const INVALID_AMOUNT_MESSAGE = 'Enter $0–$10,000,000 with up to two decimal places.'

export function createInitialCards(): SavingCard[] {
  return [
    { id: 1, kind: 'one-time', amount: '0', enabled: true },
    { id: 2, kind: 'monthly', amount: '0', enabled: true },
  ]
}

export function loanTermsKey(list: readonly LoanRecord[]): string {
  return list
    .map(({ id, type, principalCents, accruedInterestCents, annualRatePercent, monthlyPaymentCents, balanceDate, nextPaymentDate }) =>
      `${id}:${type}:${principalCents}:${accruedInterestCents}:${annualRatePercent}:${monthlyPaymentCents}:${balanceDate}:${nextPaymentDate}`)
    .sort()
    .join('|')
}

export function createSimulatorState(loans: readonly LoanRecord[], today: string): SimulatorState {
  return {
    cards: createInitialCards(),
    mode: { kind: 'idle' },
    goalSearch: { status: 'idle' },
    comparison: { status: 'idle' },
    goalMonth: '',
    acceptedGoal: null,
    lastValidRequest: null,
    errors: {},
    paymentDate: today,
    anchorDate: today,
    isDragging: false,
    goalGeneration: 0,
    comparisonGeneration: 0,
    lastLoanTermsKey: loanTermsKey(loans),
  }
}

export function parseExtraAmount(value: string): number | null {
  return value.trim() === '' ? 0 : parseMoney(value)
}

export function effectiveCents(cards: readonly SavingCard[], kind: SavingCardKind): number | null {
  let sum = 0
  for (const card of cards) {
    if (card.kind !== kind || !card.enabled) continue
    const parsed = parseExtraAmount(card.amount)
    if (parsed === null) return null
    sum += parsed
  }
  return parseMoney((sum / 100).toFixed(2))
}

export function disabledCents(cards: readonly SavingCard[], kind: SavingCardKind): number {
  let sum = 0
  for (const card of cards) {
    if (card.kind !== kind || card.enabled) continue
    sum += parseExtraAmount(card.amount) ?? 0
  }
  return sum
}

export function goalAnchorDate(loans: readonly LoanRecord[], today: string): string {
  return loans.reduce((date, loan) => (loan.balanceDate > date ? loan.balanceDate : date), today)
}

export function monthDistance(start: string, end: string): number {
  return (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7))
}

export function selectSelectedScenario(state: SimulatorState): ExtraScenarioId {
  return state.mode.kind === 'idle' ? 'one-time' : state.mode.selected
}

export function selectRecommendations(state: SimulatorState): PaymentRecommendations | null {
  return state.mode.kind === 'idle' ? null : state.mode.recommendations
}

export function selectActiveRecommendation(state: SimulatorState): PaymentRecommendation | null {
  const recommendations = selectRecommendations(state)
  if (!recommendations) return null
  return recommendations.plans[selectSelectedScenario(state)] ?? null
}

export function selectFullPayoff(state: SimulatorState): FullPayoffQuote | null {
  return state.mode.kind === 'full-payoff-goal' || state.mode.kind === 'full-payoff-budget'
    ? state.mode.quote
    : null
}

export function selectFullPayoffSource(state: SimulatorState): FullPayoffSource | null {
  if (state.mode.kind === 'full-payoff-goal') return 'goal'
  if (state.mode.kind === 'full-payoff-budget') return 'budget'
  return null
}

export function selectIsFullPayoffMode(state: SimulatorState): boolean {
  return state.mode.kind === 'full-payoff-goal' || state.mode.kind === 'full-payoff-budget'
}

export function selectHasInvalidDraft(state: SimulatorState): boolean {
  return Object.keys(state.errors).length > 0
    || effectiveCents(state.cards, 'one-time') === null
    || effectiveCents(state.cards, 'monthly') === null
}

export function selectIsGoalBusy(state: SimulatorState): boolean {
  return state.goalSearch.status === 'searching'
}

export function selectGoalStatus(state: SimulatorState): string {
  return state.goalSearch.status === 'failed' ? state.goalSearch.message : ''
}

export function selectIsComparisonUpdating(state: SimulatorState): boolean {
  return state.comparison.status !== 'idle'
}

export function selectCanReset(state: SimulatorState): boolean {
  return state.cards.some(card => !card.enabled || parseExtraAmount(card.amount) !== 0)
    || !!state.goalMonth
    || selectIsGoalBusy(state)
    || !!selectGoalStatus(state)
    || selectIsFullPayoffMode(state)
    || Object.keys(state.errors).length > 0
}

function cardFor(cards: readonly SavingCard[], kind: SavingCardKind): SavingCard {
  return cards.find(card => card.kind === kind)!
}

function matchesLastSettledAmounts(state: SimulatorState): boolean {
  return state.lastValidRequest !== null
    && effectiveCents(state.cards, 'one-time') === state.lastValidRequest.oneTimeCents
    && effectiveCents(state.cards, 'monthly') === state.lastValidRequest.extraMonthlyCents
}

function actualPayoffProjection(state: SimulatorState, loans: readonly LoanRecord[]): PortfolioProjection['projection'] | undefined {
  const quote = selectFullPayoff(state)
  if (quote) return quote.portfolio.projection
  const active = selectActiveRecommendation(state)
  const selectedPlan = active?.result.scenarios.find(scenario => scenario.id === selectSelectedScenario(state))
  if (selectedPlan) return selectedPlan.portfolio.projection
  return projectPortfolio(loans)?.projection
}

function clearRecommendations(state: SimulatorState): SimulatorState {
  if (state.mode.kind === 'idle') return state
  return { ...state, mode: { ...state.mode, recommendations: null } }
}

function clearQuote(state: SimulatorState): SimulatorState {
  if (state.mode.kind === 'full-payoff-goal' || state.mode.kind === 'full-payoff-budget') {
    return { ...state, mode: { ...state.mode, quote: null } }
  }
  return state
}

function setModeSelected(mode: SimulatorMode, scenario: ExtraScenarioId): SimulatorMode {
  if (mode.kind === 'idle') {
    return { kind: 'regular', recommendations: null, selected: scenario }
  }
  return { ...mode, selected: scenario }
}

function cancelGoalState(state: SimulatorState, clearMonth: boolean): SimulatorTransition {
  const wasBusy = state.goalSearch.status === 'searching'
  const nextState: SimulatorState = {
    ...state,
    goalGeneration: state.goalGeneration + 1,
    goalSearch: { status: 'idle' },
    goalMonth: clearMonth ? '' : state.goalMonth,
  }
  return {
    state: nextState,
    effects: wasBusy ? [{ type: 'cancel-goal-search', terminateWorker: true }] : [],
  }
}

function cancelComparisonState(state: SimulatorState): SimulatorTransition {
  if (state.comparison.status === 'idle') {
    return { state, effects: [] }
  }
  return {
    state: {
      ...state,
      comparisonGeneration: state.comparisonGeneration + 1,
      comparison: { status: 'idle' },
    },
    effects: [{ type: 'cancel-comparison' }],
  }
}

function flushComparisonState(state: SimulatorState): SimulatorTransition {
  if (state.comparison.status !== 'pending') {
    return { state, effects: [] }
  }
  return {
    state: {
      ...state,
      comparison: {
        status: 'running',
        generation: state.comparison.generation,
        request: state.comparison.request,
        preserveSelection: state.comparison.preserveSelection,
        fallback: state.comparison.fallback,
      },
    },
    effects: [{ type: 'flush-comparison' }],
  }
}

function applyComparisonStep(
  state: SimulatorState,
  loans: readonly LoanRecord[],
  paymentDate: string,
  oneTimeCents: number,
  extraMonthlyCents: number,
  options: {
    preserveSelection: boolean
    fallback: boolean
    allowedFullPayoffSource?: FullPayoffSource | null
    payoffBy?: string
    scheduleMode: ComparisonScheduleMode
  },
): SimulatorTransition {
  const modeSource = selectFullPayoffSource(state)
  const effectiveSource = options.fallback
    ? (options.allowedFullPayoffSource && modeSource === options.allowedFullPayoffSource ? options.allowedFullPayoffSource : null)
    : (cardFor(state.cards, 'one-time').enabled ? modeSource : null)

  let nextState = state
  const effects: SimulatorEffect[] = []

  if (effectiveSource) {
    try {
      const quote = payoffToday(loans, paymentDate)
      if (oneTimeCents >= quote.totalCents) {
        const canceled = cancelComparisonState(nextState)
        nextState = canceled.state
        effects.push(...canceled.effects)
        const fullQuote: FullPayoffQuote = {
          ...quote,
          requestedOneTimeCents: oneTimeCents,
          requestedMonthlyCents: extraMonthlyCents,
        }
        const nextMode: SimulatorMode = effectiveSource === 'goal'
          ? {
              kind: 'full-payoff-goal',
              quote: fullQuote,
              preFullPayoff: nextState.mode.kind === 'full-payoff-goal' ? nextState.mode.preFullPayoff : null,
              recommendations: null,
              selected: 'one-time',
            }
          : {
              kind: 'full-payoff-budget',
              quote: fullQuote,
              recommendations: null,
              selected: 'one-time',
            }
        return {
          state: {
            ...nextState,
            mode: nextMode,
            lastValidRequest: options.fallback
              ? nextState.lastValidRequest
              : {
                  oneTimeCents,
                  extraMonthlyCents,
                  usedFullPayoffSource: effectiveSource,
                  payoffBy: options.payoffBy,
                },
          },
          effects,
        }
      }
    } catch { /* Fall through to regular recommendations. */ }

    if (!options.fallback) {
      nextState = {
        ...nextState,
        mode: {
          kind: 'regular',
          recommendations: selectRecommendations(nextState),
          selected: selectSelectedScenario(nextState),
        },
      }
    }
  }

  nextState = clearQuote(nextState)

  if (oneTimeCents === 0 && extraMonthlyCents === 0) {
    const canceled = cancelComparisonState(nextState)
    nextState = canceled.state
    effects.push(...canceled.effects)
    const nextMode: SimulatorMode =
      nextState.mode.kind === 'full-payoff-goal'
        ? { ...nextState.mode, quote: null, recommendations: null }
        : nextState.mode.kind === 'full-payoff-budget'
          ? { ...nextState.mode, quote: null, recommendations: null }
          : { kind: 'idle' }
    return {
      state: {
        ...nextState,
        mode: nextMode,
        lastValidRequest: options.fallback
          ? nextState.lastValidRequest
          : {
              oneTimeCents: 0,
              extraMonthlyCents: 0,
              usedFullPayoffSource: null,
              payoffBy: options.payoffBy,
            },
      },
      effects,
    }
  }

  const generation = nextState.comparisonGeneration + 1
  const request: ComparisonRequestSpec = {
    oneTimeCents,
    extraMonthlyCents,
    date: paymentDate,
    payoffBy: options.payoffBy,
    rollFreedMinimums: false,
  }
  const comparison: ComparisonState = options.scheduleMode === 'immediate'
    ? {
        status: 'running',
        generation,
        request,
        preserveSelection: options.preserveSelection,
        fallback: options.fallback,
      }
    : {
        status: 'pending',
        generation,
        scheduleMode: options.scheduleMode,
        request,
        preserveSelection: options.preserveSelection,
        fallback: options.fallback,
      }

  effects.push({
    type: 'schedule-comparison',
    generation,
    loans: loans.map(loan => ({ ...loan })),
    request,
    scheduleMode: options.scheduleMode,
  })

  return {
    state: {
      ...nextState,
      comparisonGeneration: generation,
      comparison,
    },
    effects,
  }
}

function evaluateComparison(
  state: SimulatorState,
  loans: readonly LoanRecord[],
  today: string,
  options: {
    focusErrors: boolean
    preserveSelection: boolean
    loansChanged: boolean
    scheduleMode: ComparisonScheduleMode
  },
): SimulatorTransition {
  if (!loans.length) {
    const canceled = cancelComparisonState(state)
    const cleared = clearQuote(clearRecommendations(canceled.state))
    return {
      state: { ...cleared, errors: {} },
      effects: canceled.effects,
    }
  }

  const paymentDate = today
  const oneTimeCents = effectiveCents(state.cards, 'one-time')
  const extraMonthlyCents = effectiveCents(state.cards, 'monthly')
  const unavailable = oneTimePaymentAvailability(loans, paymentDate)

  const errors: { amount?: string; monthly?: string; general?: string } = {}
  if (oneTimeCents === null) errors.amount = INVALID_AMOUNT_MESSAGE
  if (extraMonthlyCents === null) errors.monthly = INVALID_AMOUNT_MESSAGE
  if ((oneTimeCents || extraMonthlyCents) && unavailable) errors.general = unavailable

  let nextState: SimulatorState = {
    ...state,
    paymentDate,
    errors,
  }

  if (Object.keys(errors).length > 0 || oneTimeCents === null || extraMonthlyCents === null) {
    const canceled = cancelComparisonState(nextState)
    nextState = canceled.state
    const effects: SimulatorEffect[] = [...canceled.effects]

    if (options.loansChanged && !unavailable && nextState.lastValidRequest) {
      const refreshedAutoQuote = nextState.lastValidRequest.usedFullPayoffSource === 'goal'
        && cardFor(nextState.cards, 'one-time').enabled
        && oneTimeCents !== null
        && nextState.mode.kind === 'full-payoff-goal'
        && nextState.mode.preFullPayoff !== null
      const effectiveOneTime = refreshedAutoQuote ? oneTimeCents : nextState.lastValidRequest.oneTimeCents
      const fallback = applyComparisonStep(
        nextState,
        loans,
        paymentDate,
        effectiveOneTime,
        nextState.lastValidRequest.extraMonthlyCents,
        {
          preserveSelection: options.preserveSelection,
          fallback: true,
          allowedFullPayoffSource: nextState.lastValidRequest.usedFullPayoffSource,
          payoffBy: nextState.lastValidRequest.payoffBy,
          scheduleMode: 'immediate',
        },
      )
      nextState = fallback.state
      effects.push(...fallback.effects)
      if (refreshedAutoQuote && selectFullPayoff(nextState) && nextState.lastValidRequest) {
        nextState = {
          ...nextState,
          lastValidRequest: { ...nextState.lastValidRequest, oneTimeCents: effectiveOneTime },
        }
      }
    } else if (options.loansChanged) {
      nextState = clearQuote(nextState)
    }

    if (options.focusErrors) {
      effects.push({ type: 'focus-first-error' })
    }
    return { state: nextState, effects }
  }

  const payoffBy = nextState.goalMonth ? goalMonthEnd(nextState.goalMonth) : undefined
  return applyComparisonStep(nextState, loans, paymentDate, oneTimeCents, extraMonthlyCents, {
    preserveSelection: options.preserveSelection,
    fallback: false,
    payoffBy,
    scheduleMode: options.scheduleMode,
  })
}

function restoreComparisonAfterGoalAbort(state: SimulatorState, context: SimulatorContext): SimulatorTransition {
  if (!context.loans.length) return { state, effects: [] }
  if (selectHasInvalidDraft(state)) return { state, effects: [] }
  if (oneTimePaymentAvailability(context.loans, state.paymentDate)) return { state, effects: [] }

  const sameAmounts = matchesLastSettledAmounts(state)
  const oneTimeCents = effectiveCents(state.cards, 'one-time')
  const monthlyCents = effectiveCents(state.cards, 'monthly')

  let nextState = state
  if (
    state.acceptedGoal
    && oneTimeCents === state.acceptedGoal.oneTimeCents
    && monthlyCents === state.acceptedGoal.extraMonthlyCents
  ) {
    nextState = { ...nextState, goalMonth: state.acceptedGoal.payoffBy.slice(0, 7) }
  }

  return evaluateComparison(nextState, context.loans, context.today, {
    focusErrors: false,
    preserveSelection: sameAmounts,
    loansChanged: false,
    scheduleMode: 'immediate',
  })
}

export function reduceSimulator(
  state: SimulatorState,
  event: SimulatorEvent,
  context: SimulatorContext,
): SimulatorTransition {
  switch (event.type) {
    case 'AmountEdited': {
      const card = state.cards.find(candidate => candidate.id === event.cardId)
      if (!card) return { state, effects: [] }
      const before = effectiveCents(state.cards, card.kind)
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const scheduleMode: ComparisonScheduleMode = state.isDragging || event.source === 'ruler'
        ? 'deferred'
        : event.source === 'input'
          ? 'debounced'
          : 'immediate'

      const nextCards = state.cards.map(candidate =>
        candidate.id === event.cardId ? { ...candidate, amount: event.value } : candidate,
      )
      const after = effectiveCents(nextCards, card.kind)
      const changed = before !== after

      let nextState: SimulatorState = { ...state, cards: nextCards }
      const effects: SimulatorEffect[] = []

      if (changed) {
        nextState = { ...nextState, acceptedGoal: null }
      }
      if (wasGoalBusy || changed) {
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }
      if (card.kind === 'one-time' && changed && nextState.mode.kind === 'full-payoff-goal') {
        nextState = {
          ...nextState,
          mode: { ...nextState.mode, preFullPayoff: null },
        }
      }
      if (wasGoalBusy && !changed) {
        const restored = restoreComparisonAfterGoalAbort(nextState, context)
        return { state: restored.state, effects: [...effects, ...restored.effects] }
      }
      if (!changed) {
        return { state: nextState, effects }
      }

      const compared = evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: false,
        loansChanged: false,
        scheduleMode,
      })
      return { state: compared.state, effects: [...effects, ...compared.effects] }
    }

    case 'CardToggled': {
      const card = state.cards.find(candidate => candidate.id === event.cardId)
      if (!card) return { state, effects: [] }
      const before = effectiveCents(state.cards, card.kind)
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const nextCards = state.cards.map(candidate =>
        candidate.id === event.cardId ? { ...candidate, enabled: !candidate.enabled } : candidate,
      )
      const after = effectiveCents(nextCards, card.kind)
      const changed = before !== after

      let nextState: SimulatorState = { ...state, cards: nextCards }
      const effects: SimulatorEffect[] = []

      if (changed) {
        nextState = { ...nextState, acceptedGoal: null }
      }
      if (wasGoalBusy || changed) {
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }
      if (wasGoalBusy && !changed) {
        const restored = restoreComparisonAfterGoalAbort(nextState, context)
        return { state: restored.state, effects: [...effects, ...restored.effects] }
      }
      if (!changed) {
        return { state: nextState, effects }
      }

      const compared = evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: false,
        loansChanged: false,
        scheduleMode: 'immediate',
      })
      return { state: compared.state, effects: [...effects, ...compared.effects] }
    }

    case 'DraggingChanged': {
      const nextState: SimulatorState = { ...state, isDragging: event.active }
      if (event.active) return { state: nextState, effects: [] }
      return flushComparisonState(nextState)
    }

    case 'ComparisonFlushed': {
      return flushComparisonState(state)
    }

    case 'StopMotion': {
      return flushComparisonState({ ...state, isDragging: false })
    }

    case 'SubmitRequested': {
      return evaluateComparison(state, context.loans, context.today, {
        focusErrors: true,
        preserveSelection: false,
        loansChanged: false,
        scheduleMode: 'immediate',
      })
    }

    case 'GoalRequested': {
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const canceled = cancelGoalState(state, true)
      let nextState = canceled.state
      const effects: SimulatorEffect[] = [...canceled.effects]

      if (!event.month || !context.loans.length) {
        nextState = { ...nextState, acceptedGoal: null }
        if (wasGoalBusy) {
          const restored = restoreComparisonAfterGoalAbort(nextState, context)
          return { state: restored.state, effects: [...effects, ...restored.effects] }
        }
        return { state: nextState, effects }
      }

      try {
        goalMonthEnd(event.month)
      } catch {
        nextState = { ...nextState, goalSearch: { status: 'failed', message: 'Choose a valid payoff month.' } }
        if (wasGoalBusy) {
          const restored = restoreComparisonAfterGoalAbort(nextState, context)
          return { state: restored.state, effects: [...effects, ...restored.effects] }
        }
        return { state: nextState, effects }
      }

      const anchor = goalAnchorDate(context.loans, state.anchorDate)
      if (event.month < anchor.slice(0, 7)) {
        nextState = { ...nextState, goalSearch: { status: 'failed', message: 'Choose this month or later.' } }
        if (wasGoalBusy) {
          const restored = restoreComparisonAfterGoalAbort(nextState, context)
          return { state: restored.state, effects: [...effects, ...restored.effects] }
        }
        return { state: nextState, effects }
      }

      const date = context.today
      const isCurrentMonth = event.month === date.slice(0, 7)
      const oneTimeCard = cardFor(nextState.cards, 'one-time')
      const exitingFullPayoff = nextState.mode.kind === 'full-payoff-goal'
        && oneTimeCard.enabled
        && nextState.mode.preFullPayoff !== null
        && !isCurrentMonth
      const exitingSnapshot = exitingFullPayoff && nextState.mode.kind === 'full-payoff-goal'
        ? nextState.mode.preFullPayoff
        : null
      const oneTimeCents = isCurrentMonth
        ? 0
        : exitingSnapshot
          ? ((exitingSnapshot.oneTimeEnabled ? parseExtraAmount(exitingSnapshot.oneTimeAmount) : 0) ?? 0)
          : effectiveCents(nextState.cards, 'one-time')

      if (oneTimeCents === null) {
        return {
          state: { ...nextState, goalSearch: { status: 'failed', message: 'Check the one-time payment amount first.' } },
          effects,
        }
      }

      const unavailable = oneTimePaymentAvailability(context.loans, state.paymentDate)
      if (unavailable) {
        return {
          state: { ...nextState, goalSearch: { status: 'failed', message: unavailable } },
          effects,
        }
      }

      const cancelComp = cancelComparisonState(nextState)
      nextState = cancelComp.state
      effects.push(...cancelComp.effects)

      const generation = nextState.goalGeneration + 1
      const currentPayoff = actualPayoffProjection(nextState, context.loans)
      const enteredMonthlyCents = effectiveCents(nextState.cards, 'monthly')
      const nearby = !exitingFullPayoff
        && currentPayoff?.status === 'paid-off'
        && Math.abs(monthDistance(currentPayoff.payoffDate, `${event.month}-01`)) <= 2

      const request: PayoffGoalRequest = {
        date,
        goalMonth: event.month,
        oneTimeCents,
        extraMonthlyHintCents: nearby && enteredMonthlyCents !== null ? enteredMonthlyCents : undefined,
      }

      nextState = {
        ...nextState,
        goalGeneration: generation,
        goalSearch: {
          status: 'searching',
          generation,
          targetMonth: event.month,
          request,
          exitingSnapshot,
          isCurrentMonth,
        },
      }
      effects.push({
        type: 'start-goal-search',
        generation,
        loans: context.loans.map(loan => ({ ...loan })),
        request,
      })
      return { state: nextState, effects }
    }

    case 'GoalResolved': {
      if (state.goalSearch.status !== 'searching' || state.goalSearch.generation !== event.generation) {
        return { state, effects: [] }
      }
      const { targetMonth, request, exitingSnapshot, isCurrentMonth } = state.goalSearch

      if (request.date !== context.today) {
        return reduceSimulator(
          { ...state, goalSearch: { status: 'idle' } },
          { type: 'GoalRequested', month: targetMonth },
          context,
        )
      }

      const lump = cardFor(state.cards, 'one-time')
      const monthly = cardFor(state.cards, 'monthly')
      const wasFullPayoff = selectIsFullPayoffMode(state)
      const existingPreFullPayoff = state.mode.kind === 'full-payoff-goal' ? state.mode.preFullPayoff : null
      const enteringFullPayoff = event.result.oneTimeCents !== undefined

      let nextPreFullPayoff: FullPayoffSnapshot | null = existingPreFullPayoff
      if (enteringFullPayoff && isCurrentMonth && (!wasFullPayoff || existingPreFullPayoff === null)) {
        nextPreFullPayoff = {
          oneTimeAmount: parseExtraAmount(lump.amount) !== null ? lump.amount : '0',
          oneTimeEnabled: lump.enabled,
          monthlyAmount: parseExtraAmount(monthly.amount) !== null ? monthly.amount : '0',
          monthlyEnabled: monthly.enabled,
        }
      }

      let nextLumpAmount = lump.amount
      let nextLumpEnabled = lump.enabled
      if (enteringFullPayoff) {
        nextLumpEnabled = true
        nextLumpAmount = (event.result.oneTimeCents! / 100).toFixed(2)
        if (!isCurrentMonth) nextPreFullPayoff = null
      } else if (exitingSnapshot || (wasFullPayoff && existingPreFullPayoff)) {
        const restored = (exitingSnapshot ?? existingPreFullPayoff)!
        if (exitingSnapshot) nextLumpEnabled = restored.oneTimeEnabled
        nextLumpAmount = restored.oneTimeAmount
        nextPreFullPayoff = null
      }

      const nextMonthlyEnabled = true
      const nextMonthlyAmount = (event.result.extraMonthlyCents / 100).toFixed(2)
      const nextCards: SavingCard[] = state.cards.map(card =>
        card.kind === 'one-time'
          ? { ...card, amount: nextLumpAmount, enabled: nextLumpEnabled }
          : { ...card, amount: nextMonthlyAmount, enabled: nextMonthlyEnabled },
      )

      const nextEffectiveLump = nextLumpEnabled ? (parseExtraAmount(nextLumpAmount) ?? 0) : 0
      const nextGoalMonth = event.result.payoffDate.slice(0, 7)
      const nextAcceptedGoal: AcceptedGoal = {
        oneTimeCents: nextEffectiveLump,
        extraMonthlyCents: event.result.extraMonthlyCents,
        payoffBy: goalMonthEnd(nextGoalMonth),
      }

      const nextMode: SimulatorMode = enteringFullPayoff
        ? {
            kind: 'full-payoff-goal',
            quote: state.mode.kind === 'full-payoff-goal' ? state.mode.quote : null,
            preFullPayoff: nextPreFullPayoff,
            recommendations: null,
            selected: 'one-time',
          }
        : {
            kind: 'regular',
            recommendations: selectRecommendations(state),
            selected: selectSelectedScenario(state),
          }

      const nextState: SimulatorState = {
        ...state,
        cards: nextCards,
        mode: nextMode,
        goalSearch: { status: 'idle' },
        goalMonth: nextGoalMonth,
        acceptedGoal: nextAcceptedGoal,
      }

      return evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: false,
        loansChanged: false,
        scheduleMode: 'immediate',
      })
    }

    case 'GoalFailed': {
      if (state.goalSearch.status !== 'searching' || state.goalSearch.generation !== event.generation) {
        return { state, effects: [] }
      }
      const nextState: SimulatorState = {
        ...state,
        goalMonth: '',
        goalSearch: {
          status: 'failed',
          message: event.message ?? 'This date cannot be reached with the entered payment dates. Try a later month.',
        },
      }
      return restoreComparisonAfterGoalAbort(nextState, context)
    }

    case 'GoalError': {
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const canceled = cancelGoalState(state, false)
      const nextState: SimulatorState = {
        ...canceled.state,
        goalSearch: { status: 'failed', message: event.message },
      }
      if (wasGoalBusy) {
        const restored = restoreComparisonAfterGoalAbort(nextState, context)
        return { state: restored.state, effects: [...canceled.effects, ...restored.effects] }
      }
      return { state: nextState, effects: canceled.effects }
    }

    case 'ScenarioSelected': {
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const hadGoal = state.acceptedGoal !== null || state.goalMonth !== ''
      const canceled = cancelGoalState(state, true)
      const nextState: SimulatorState = {
        ...canceled.state,
        acceptedGoal: null,
        lastValidRequest: canceled.state.lastValidRequest?.payoffBy
          ? { ...canceled.state.lastValidRequest, payoffBy: undefined }
          : canceled.state.lastValidRequest,
        mode: setModeSelected(canceled.state.mode, event.scenario),
      }
      if ((wasGoalBusy || hadGoal) && !selectHasInvalidDraft(nextState)) {
        const compared = evaluateComparison(nextState, context.loans, context.today, {
          focusErrors: false,
          preserveSelection: true,
          loansChanged: false,
          scheduleMode: 'immediate',
        })
        return { state: compared.state, effects: [...canceled.effects, ...compared.effects] }
      }
      return { state: nextState, effects: canceled.effects }
    }

    case 'PreviewBudgetFullPayoff': {
      if (!context.loans.length || selectHasInvalidDraft(state)) return { state, effects: [] }
      const unavailable = oneTimePaymentAvailability(context.loans, state.paymentDate)
      if (unavailable) return { state, effects: [] }
      const oneTimeCents = effectiveCents(state.cards, 'one-time')
      const extraMonthlyCents = effectiveCents(state.cards, 'monthly')
      if (oneTimeCents === null || extraMonthlyCents === null) return { state, effects: [] }
      let quote: ReturnType<typeof payoffToday>
      try {
        quote = payoffToday(context.loans, state.paymentDate)
      } catch {
        return { state, effects: [] }
      }
      if (oneTimeCents < quote.totalCents) return { state, effects: [] }

      const canceledGoal = cancelGoalState(state, true)
      const canceledComp = cancelComparisonState(canceledGoal.state)
      return {
        state: {
          ...canceledComp.state,
          acceptedGoal: null,
          mode: {
            kind: 'full-payoff-budget',
            quote: { ...quote, requestedOneTimeCents: oneTimeCents, requestedMonthlyCents: extraMonthlyCents },
            recommendations: null,
            selected: 'one-time',
          },
          lastValidRequest: {
            oneTimeCents,
            extraMonthlyCents,
            usedFullPayoffSource: 'budget',
            payoffBy: undefined,
          },
        },
        effects: [...canceledGoal.effects, ...canceledComp.effects],
      }
    }

    case 'ExitBudgetFullPayoff': {
      if (state.mode.kind !== 'full-payoff-budget') return { state, effects: [] }
      const nextState: SimulatorState = {
        ...state,
        mode: { kind: 'regular', recommendations: null, selected: 'one-time' },
      }
      return evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: true,
        loansChanged: false,
        scheduleMode: 'immediate',
      })
    }

    case 'LoansUpdated': {
      const loans = event.loans
      const nextTermsKey = loanTermsKey(loans)
      const termsChanged = nextTermsKey !== state.lastLoanTermsKey
      let nextState: SimulatorState = { ...state, anchorDate: context.today, lastLoanTermsKey: nextTermsKey }
      const effects: SimulatorEffect[] = []

      if (termsChanged) {
        nextState = {
          ...nextState,
          acceptedGoal: null,
          lastValidRequest: nextState.lastValidRequest?.payoffBy
            ? { ...nextState.lastValidRequest, payoffBy: undefined }
            : nextState.lastValidRequest,
        }
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }
      if (!loans.length) {
        nextState = { ...nextState, acceptedGoal: null }
      }

      const cancelComp = cancelComparisonState(nextState)
      nextState = cancelComp.state
      effects.push(...cancelComp.effects)
      nextState = clearRecommendations(nextState)

      if (!loans.length) {
        nextState = clearQuote(nextState)
      } else if (nextState.mode.kind === 'full-payoff-goal' && nextState.mode.preFullPayoff !== null) {
        const snapshot = nextState.mode.preFullPayoff
        const prevSelected = nextState.mode.selected
        try {
          if (!oneTimePaymentAvailability(loans, context.today)) {
            const quote = payoffToday(loans, context.today)
            const nextAmountValue = (quote.totalCents / 100).toFixed(2)
            const lump = cardFor(nextState.cards, 'one-time')
            if (lump.amount !== nextAmountValue) {
              const beforeOneTime = effectiveCents(nextState.cards, 'one-time')
              const nextCards = nextState.cards.map(card =>
                card.kind === 'one-time' ? { ...card, amount: nextAmountValue } : card,
              )
              nextState = { ...nextState, cards: nextCards }
              if (effectiveCents(nextCards, 'one-time') !== beforeOneTime) {
                nextState = { ...nextState, acceptedGoal: null }
                const canceled = cancelGoalState(nextState, true)
                nextState = canceled.state
                effects.push(...canceled.effects)
              }
            }
          }
        } catch (error) {
          const lump = cardFor(nextState.cards, 'one-time')
          const activeLump = lump.enabled
          nextState = {
            ...nextState,
            mode: { kind: 'regular', recommendations: null, selected: prevSelected },
            cards: nextState.cards.map((card) => {
              if (card.kind === 'one-time') {
                return {
                  ...card,
                  amount: snapshot.oneTimeAmount,
                  enabled: activeLump ? snapshot.oneTimeEnabled : card.enabled,
                }
              }
              if (activeLump) {
                return {
                  ...card,
                  enabled: snapshot.monthlyEnabled,
                  amount: snapshot.monthlyAmount,
                }
              }
              return card
            }),
            goalSearch: {
              status: 'failed',
              message: error instanceof Error ? error.message : 'Full payoff today is unavailable.',
            },
          }
        }
      }

      const preserveOnLoanRefresh = selectHasInvalidDraft(nextState) || matchesLastSettledAmounts(nextState)
      const compared = evaluateComparison(nextState, loans, context.today, {
        focusErrors: false,
        preserveSelection: preserveOnLoanRefresh,
        loansChanged: true,
        scheduleMode: 'immediate',
      })
      return { state: compared.state, effects: [...effects, ...compared.effects] }
    }

    case 'Reset': {
      const changedAmounts = effectiveCents(state.cards, 'one-time') !== 0
        || effectiveCents(state.cards, 'monthly') !== 0
      const canceledGoal = cancelGoalState(state, true)
      const canceledComp = cancelComparisonState(canceledGoal.state)
      return {
        state: {
          ...canceledComp.state,
          cards: createInitialCards(),
          mode: { kind: 'idle' },
          goalSearch: { status: 'idle' },
          comparison: { status: 'idle' },
          goalMonth: '',
          acceptedGoal: null,
          lastValidRequest: null,
          errors: {},
          paymentDate: context.loans.length && changedAmounts ? context.today : canceledComp.state.paymentDate,
          isDragging: false,
        },
        effects: [...canceledGoal.effects, ...canceledComp.effects],
      }
    }

    case 'ComparisonSettled': {
      if (state.comparison.status === 'idle' || state.comparison.generation !== event.generation) {
        return { state, effects: [] }
      }
      const { request, preserveSelection, fallback } = state.comparison
      const prevSelected = selectSelectedScenario(state)
      const nextSelected: ExtraScenarioId =
        preserveSelection && event.recommendations.plans[prevSelected]
          ? prevSelected
          : request.extraMonthlyCents > 0
            ? (request.oneTimeCents > 0 ? 'combined' : 'monthly')
            : 'one-time'

      const nextMode: SimulatorMode =
        state.mode.kind === 'full-payoff-goal'
          ? { ...state.mode, quote: null, recommendations: event.recommendations, selected: nextSelected }
          : state.mode.kind === 'full-payoff-budget'
            ? { ...state.mode, quote: null, recommendations: event.recommendations, selected: nextSelected }
            : { kind: 'regular', recommendations: event.recommendations, selected: nextSelected }

      const nextLastValidRequest: LastValidRequest | null = fallback
        ? state.lastValidRequest
        : {
            oneTimeCents: request.oneTimeCents,
            extraMonthlyCents: request.extraMonthlyCents,
            usedFullPayoffSource: null,
            payoffBy: request.payoffBy,
          }

      return {
        state: {
          ...state,
          mode: nextMode,
          comparison: { status: 'idle' },
          lastValidRequest: nextLastValidRequest,
        },
        effects: [],
      }
    }

    case 'ComparisonFailed': {
      if (state.comparison.status === 'idle' || state.comparison.generation !== event.generation) {
        return { state, effects: [] }
      }
      return {
        state: {
          ...state,
          comparison: { status: 'idle' },
          errors: { ...state.errors, general: event.message },
        },
        effects: [],
      }
    }
  }
}
