import { parseMoney } from './loanForm'
import {
  DEFAULT_PLAN_PREFERENCES,
  oneTimePaymentAvailability,
  type PlanPreferences,
  type StrategyPreference,
} from './oneTimePayment'
import {
  effectivePreferences,
  normalizePlanPreferences,
  type PaymentRecommendation,
  type PaymentRecommendations,
} from './paymentRecommendations'
import type { ExtraScenarioId } from './paymentScenarios'
import { goalMonthEnd, type PayoffGoalFound, type PayoffGoalRequest } from './payoffGoal'
import { payoffToday } from './payoffToday'
import { loanTermsKey, type LoanRecord } from './portfolio'

export type SavingCardKind = 'one-time' | 'monthly'
export type ExtraChangeSource = 'input' | 'nudge' | 'ruler' | 'blur'
export type ComparisonScheduleMode = 'immediate' | 'debounced' | 'deferred'
export type FullPayoffSource = 'goal'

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
  readonly requestedGoalMonth: string
  readonly preferences: PlanPreferences
}

export interface LastValidRequest {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly usedFullPayoffSource: FullPayoffSource | null
  readonly payoffBy?: string
  readonly preferences: PlanPreferences
}

export interface ComparisonRequestSpec {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly date: string
  readonly payoffBy?: string
  readonly rollFreedMinimums: boolean
  readonly preferences: PlanPreferences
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
  readonly preferences: PlanPreferences
  readonly preferenceNotice: string
  readonly earlyGoalNotice: string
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

export type PayoffGoalResult = PayoffGoalFound

export type SimulatorEvent =
  | { readonly type: 'AmountEdited'; readonly cardId: number; readonly value: string; readonly source: ExtraChangeSource }
  | { readonly type: 'CardToggled'; readonly cardId: number }
  | { readonly type: 'PlanPreferencesApplied'; readonly preferences: PlanPreferences }
  | { readonly type: 'DraggingChanged'; readonly active: boolean }
  | { readonly type: 'ComparisonFlushed' }
  | { readonly type: 'StopMotion' }
  | { readonly type: 'SubmitRequested' }
  | { readonly type: 'GoalRequested'; readonly month: string }
  | { readonly type: 'GoalCleared' }
  | { readonly type: 'GoalResolved'; readonly generation: number; readonly result: PayoffGoalResult }
  | { readonly type: 'GoalFailed'; readonly generation: number; readonly message?: string }
  | { readonly type: 'GoalError'; readonly message: string }
  | { readonly type: 'ScenarioSelected'; readonly scenario: ExtraScenarioId }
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
  readonly allLoanIds?: readonly string[]
  readonly today: string
}

export interface SimulatorTransition {
  readonly state: SimulatorState
  readonly effects: readonly SimulatorEffect[]
}

const INVALID_AMOUNT_MESSAGE = 'Enter $0–$10,000,000 with up to two decimal places.'

const LONG_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

function formatLongMonth(ym: string): string {
  const year = ym.slice(0, 4)
  const monthIdx = Number(ym.slice(5, 7)) - 1
  return `${LONG_MONTH_NAMES[monthIdx] ?? ym} ${year}`
}

export function strategiesEqual(left: StrategyPreference, right: StrategyPreference): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'target-loan' && right.kind === 'target-loan') {
    return left.loanId === right.loanId
  }
  return true
}

export function preferencesEqual(left: PlanPreferences, right: PlanPreferences): boolean {
  return left.rollFreedMinimums === right.rollFreedMinimums
    && strategiesEqual(left.strategy, right.strategy)
}

export function isPlanActive(
  oneTimeCents: number,
  extraMonthlyCents: number,
  effectivePrefs: PlanPreferences,
  includedLoanCount: number,
): boolean {
  return oneTimeCents > 0
    || extraMonthlyCents > 0
    || (effectivePrefs.rollFreedMinimums && includedLoanCount >= 2)
}

export function createInitialCards(): SavingCard[] {
  return [
    { id: 1, kind: 'one-time', amount: '0', enabled: true },
    { id: 2, kind: 'monthly', amount: '0', enabled: true },
  ]
}

export { loanTermsKey }

export function createSimulatorState(loans: readonly LoanRecord[], today: string): SimulatorState {
  return {
    cards: createInitialCards(),
    preferences: DEFAULT_PLAN_PREFERENCES,
    preferenceNotice: '',
    earlyGoalNotice: '',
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
  return state.mode.kind === 'full-payoff-goal' ? state.mode.quote : null
}

export function selectFullPayoffSource(state: SimulatorState): FullPayoffSource | null {
  return state.mode.kind === 'full-payoff-goal' ? 'goal' : null
}

export function selectIsFullPayoffMode(state: SimulatorState): boolean {
  return state.mode.kind === 'full-payoff-goal'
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
    || !preferencesEqual(state.preferences, DEFAULT_PLAN_PREFERENCES)
    || !!state.preferenceNotice
    || !!state.earlyGoalNotice
    || !!state.goalMonth
    || selectIsGoalBusy(state)
    || !!selectGoalStatus(state)
    || selectIsFullPayoffMode(state)
    || Object.keys(state.errors).length > 0
}

function cardFor(cards: readonly SavingCard[], kind: SavingCardKind): SavingCard {
  return cards.find(card => card.kind === kind)!
}

function matchesLastSettledRequest(state: SimulatorState, loans: readonly LoanRecord[]): boolean {
  if (state.lastValidRequest === null) return false
  const effPrefs = effectivePreferences(state.preferences, loans)
  const lastEff = effectivePreferences(state.lastValidRequest.preferences, loans)
  return effectiveCents(state.cards, 'one-time') === state.lastValidRequest.oneTimeCents
    && effectiveCents(state.cards, 'monthly') === state.lastValidRequest.extraMonthlyCents
    && preferencesEqual(effPrefs, lastEff)
}

function clearRecommendations(state: SimulatorState): SimulatorState {
  if (state.mode.kind === 'idle') return state
  return { ...state, mode: { ...state.mode, recommendations: null } }
}

function clearQuote(state: SimulatorState): SimulatorState {
  if (state.mode.kind === 'full-payoff-goal') {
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
    earlyGoalNotice: clearMonth ? '' : state.earlyGoalNotice,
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
  rawPreferences: PlanPreferences,
  options: {
    preserveSelection: boolean
    fallback: boolean
    allowedFullPayoffSource?: FullPayoffSource | null
    payoffBy?: string
    scheduleMode: ComparisonScheduleMode
  },
): SimulatorTransition {
  // Always normalize preferences against current included scope on every dispatch path.
  const effPrefs = effectivePreferences(rawPreferences, loans)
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
        const nextMode: SimulatorMode = {
          kind: 'full-payoff-goal',
          quote: fullQuote,
          preFullPayoff: nextState.mode.kind === 'full-payoff-goal' ? nextState.mode.preFullPayoff : null,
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
                  usedFullPayoffSource: 'goal',
                  payoffBy: options.payoffBy,
                  preferences: effPrefs,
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

  if (!isPlanActive(oneTimeCents, extraMonthlyCents, effPrefs, loans.length)) {
    const canceled = cancelComparisonState(nextState)
    nextState = canceled.state
    effects.push(...canceled.effects)
    const nextMode: SimulatorMode =
      nextState.mode.kind === 'full-payoff-goal'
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
              preferences: effPrefs,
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
    rollFreedMinimums: effPrefs.rollFreedMinimums,
    preferences: effPrefs,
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
  const effPrefs = effectivePreferences(state.preferences, loans)
  const unavailable = oneTimePaymentAvailability(loans, paymentDate)

  const errors: { amount?: string; monthly?: string; general?: string } = {}
  if (oneTimeCents === null) errors.amount = INVALID_AMOUNT_MESSAGE
  if (extraMonthlyCents === null) errors.monthly = INVALID_AMOUNT_MESSAGE
  const activeWithValidAmounts = oneTimeCents !== null && extraMonthlyCents !== null
    && isPlanActive(oneTimeCents, extraMonthlyCents, effPrefs, loans.length)
  if ((activeWithValidAmounts || (oneTimeCents ?? 0) > 0 || (extraMonthlyCents ?? 0) > 0) && unavailable) {
    errors.general = unavailable
  }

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
      // Always normalize fallback preferences against the current included scope so excluded targets can never resurrect.
      const fallbackPrefs = normalizePlanPreferences(nextState.preferences, loans)
      const fallback = applyComparisonStep(
        nextState,
        loans,
        paymentDate,
        effectiveOneTime,
        nextState.lastValidRequest.extraMonthlyCents,
        fallbackPrefs,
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
  return applyComparisonStep(nextState, loans, paymentDate, oneTimeCents, extraMonthlyCents, nextState.preferences, {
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

  const sameRequest = matchesLastSettledRequest(state, context.loans)
  const oneTimeCents = effectiveCents(state.cards, 'one-time')
  const monthlyCents = effectiveCents(state.cards, 'monthly')
  const effPrefs = effectivePreferences(state.preferences, context.loans)

  let nextState = state
  if (
    state.acceptedGoal
    && oneTimeCents === state.acceptedGoal.oneTimeCents
    && monthlyCents === state.acceptedGoal.extraMonthlyCents
    && preferencesEqual(effPrefs, effectivePreferences(state.acceptedGoal.preferences, context.loans))
  ) {
    nextState = { ...nextState, goalMonth: state.acceptedGoal.requestedGoalMonth }
  }

  return evaluateComparison(nextState, context.loans, context.today, {
    focusErrors: false,
    preserveSelection: sameRequest,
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
        nextState = { ...nextState, acceptedGoal: null, preferenceNotice: '', earlyGoalNotice: '' }
      }
      if (wasGoalBusy || changed) {
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }
      if (card.kind === 'one-time' && changed && nextState.mode.kind === 'full-payoff-goal') {
        nextState = {
          ...nextState,
          mode: after !== null
            ? { kind: 'regular', recommendations: null, selected: 'one-time' }
            : { ...nextState.mode, preFullPayoff: null },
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
        nextState = { ...nextState, acceptedGoal: null, preferenceNotice: '', earlyGoalNotice: '' }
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

    case 'PlanPreferencesApplied': {
      const normalized = normalizePlanPreferences(event.preferences, context.loans)
      if (preferencesEqual(normalized, state.preferences)) {
        return { state, effects: [] }
      }

      const activeCurrentMonthQuote = state.mode.kind === 'full-payoff-goal' && state.mode.quote !== null
      const hadRegularGoal = !activeCurrentMonthQuote
        && (state.goalSearch.status === 'searching' || state.acceptedGoal !== null || state.goalMonth !== '')

      let nextState: SimulatorState = {
        ...state,
        preferences: normalized,
        isDragging: false,
        preferenceNotice: hadRegularGoal
          ? 'Strategy changed. Your payment amounts stayed the same. Choose a payoff month again to update your goal.'
          : '',
        earlyGoalNotice: '',
      }
      const effects: SimulatorEffect[] = []

      if (activeCurrentMonthQuote) {
        // Preserve current-month full-payoff quote and restoration snapshot across preference changes,
        // while canceling any in-flight goal search started under the previous strategy.
        const canceledGoal = cancelGoalState(nextState, false)
        return { state: canceledGoal.state, effects: [...effects, ...canceledGoal.effects] }
      }

      const canceledGoal = cancelGoalState(nextState, true)
      nextState = {
        ...canceledGoal.state,
        acceptedGoal: null,
        lastValidRequest: canceledGoal.state.lastValidRequest?.payoffBy
          ? { ...canceledGoal.state.lastValidRequest, payoffBy: undefined }
          : canceledGoal.state.lastValidRequest,
      }
      effects.push(...canceledGoal.effects)

      const canceledComp = cancelComparisonState(nextState)
      nextState = canceledComp.state
      effects.push(...canceledComp.effects)

      const compared = evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: true,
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
      let nextState: SimulatorState = { ...canceled.state, preferenceNotice: '' }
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
      const effPrefs = effectivePreferences(nextState.preferences, context.loans)
      const request: PayoffGoalRequest = {
        date,
        goalMonth: event.month,
        goalKind: isCurrentMonth ? 'today' : 'by-month',
        oneTimeCents,
        preferences: effPrefs,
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

    case 'GoalCleared': {
      const wasGoalBusy = state.goalSearch.status === 'searching'
      const hadGoalError = state.goalSearch.status === 'failed'
      const hadGoal = state.goalMonth !== ''
        || state.acceptedGoal !== null
        || state.mode.kind === 'full-payoff-goal'

      if (!hadGoal && !wasGoalBusy && !hadGoalError) {
        return { state, effects: [] }
      }

      const canceled = cancelGoalState(state, true)
      const effects: SimulatorEffect[] = [...canceled.effects]

      // If no goal was accepted, only clear the pending/failed search while preserving manual amounts.
      if (!hadGoal) {
        if (!wasGoalBusy) {
          return { state: canceled.state, effects }
        }
        const restored = restoreComparisonAfterGoalAbort(canceled.state, context)
        return { state: restored.state, effects: [...effects, ...restored.effects] }
      }

      const preFull = state.mode.kind === 'full-payoff-goal' ? state.mode.preFullPayoff : null
      const nextCards: SavingCard[] = state.cards.map((card) => {
        if (card.kind === 'one-time') {
          if (state.mode.kind === 'full-payoff-goal') {
            return {
              ...card,
              amount: preFull ? preFull.oneTimeAmount : '0',
              enabled: preFull ? preFull.oneTimeEnabled : true,
            }
          }
          return card
        }
        return { ...card, amount: '0', enabled: true }
      })

      const nextState: SimulatorState = {
        ...canceled.state,
        cards: nextCards,
        acceptedGoal: null,
        preferenceNotice: '',
        earlyGoalNotice: '',
        mode: state.mode.kind === 'full-payoff-goal'
          ? { kind: 'regular', recommendations: null, selected: 'one-time' }
          : canceled.state.mode,
      }

      const compared = evaluateComparison(nextState, context.loans, context.today, {
        focusErrors: false,
        preserveSelection: false,
        loansChanged: false,
        scheduleMode: 'immediate',
      })
      return { state: compared.state, effects: [...effects, ...compared.effects] }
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
      const enteringFullPayoff = event.result.isCurrentMonthPayoff && event.result.oneTimeCents !== undefined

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
      const requestedMonth = event.result.requestedGoalMonth || targetMonth
      const actualPayoffMonth = event.result.payoffDate.slice(0, 7)
      const effPrefs = effectivePreferences(state.preferences, context.loans)
      const nextAcceptedGoal: AcceptedGoal = {
        oneTimeCents: nextEffectiveLump,
        extraMonthlyCents: event.result.extraMonthlyCents,
        payoffBy: goalMonthEnd(requestedMonth),
        requestedGoalMonth: requestedMonth,
        preferences: effPrefs,
      }

      let earlyGoalNotice = ''
      if (!enteringFullPayoff && actualPayoffMonth < requestedMonth) {
        earlyGoalNotice = event.result.extraMonthlyCents === 0
          ? `Your plan already finishes in ${formatLongMonth(actualPayoffMonth)}. No additional monthly payment is needed for this goal.`
          : `Your projected payoff is ${formatLongMonth(actualPayoffMonth)}, ahead of your ${formatLongMonth(requestedMonth)} goal.`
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
        goalMonth: requestedMonth,
        acceptedGoal: nextAcceptedGoal,
        earlyGoalNotice,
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
        earlyGoalNotice: '',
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

    case 'LoansUpdated': {
      const loans = event.loans
      const nextTermsKey = loanTermsKey(loans)
      const termsChanged = nextTermsKey !== state.lastLoanTermsKey
      let nextState: SimulatorState = { ...state, anchorDate: context.today, lastLoanTermsKey: nextTermsKey }
      const effects: SimulatorEffect[] = []

      // Clear target-loan pin if the pinned loan left included scope (hidden or deleted).
      if (
        nextState.preferences.strategy.kind === 'target-loan'
        && !loans.some((loan) => loan.id === (nextState.preferences.strategy as { kind: 'target-loan'; loanId: string }).loanId)
      ) {
        const missingId = nextState.preferences.strategy.loanId
        const stillSaved = context.allLoanIds?.includes(missingId) ?? false
        nextState = {
          ...nextState,
          preferences: {
            strategy: { kind: 'auto' },
            rollFreedMinimums: nextState.preferences.rollFreedMinimums,
          },
          preferenceNotice: stillSaved
            ? 'Your target loan is excluded. Switched to Auto.'
            : 'Your target loan was removed. Switched to Auto.',
          acceptedGoal: null,
          earlyGoalNotice: '',
        }
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }

      if (termsChanged) {
        nextState = {
          ...nextState,
          acceptedGoal: null,
          earlyGoalNotice: '',
          lastValidRequest: nextState.lastValidRequest?.payoffBy
            ? { ...nextState.lastValidRequest, payoffBy: undefined }
            : nextState.lastValidRequest,
        }
        const canceled = cancelGoalState(nextState, true)
        nextState = canceled.state
        effects.push(...canceled.effects)
      }
      if (!loans.length) {
        nextState = { ...nextState, acceptedGoal: null, earlyGoalNotice: '' }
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

      const preserveOnLoanRefresh = selectHasInvalidDraft(nextState) || matchesLastSettledRequest(nextState, loans)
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
        || !preferencesEqual(state.preferences, DEFAULT_PLAN_PREFERENCES)
      const canceledGoal = cancelGoalState(state, true)
      const canceledComp = cancelComparisonState(canceledGoal.state)
      return {
        state: {
          ...canceledComp.state,
          cards: createInitialCards(),
          preferences: DEFAULT_PLAN_PREFERENCES,
          preferenceNotice: '',
          earlyGoalNotice: '',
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
      const defaultSelected: ExtraScenarioId =
        request.extraMonthlyCents > 0
          ? (request.oneTimeCents > 0 ? 'combined' : 'monthly')
          : request.oneTimeCents > 0
            ? 'one-time'
            : 'monthly'
      const nextSelected: ExtraScenarioId =
        preserveSelection && event.recommendations.plans[prevSelected]
          ? prevSelected
          : defaultSelected

      const nextMode: SimulatorMode =
        state.mode.kind === 'full-payoff-goal'
          ? { ...state.mode, quote: null, recommendations: event.recommendations, selected: nextSelected }
          : { kind: 'regular', recommendations: event.recommendations, selected: nextSelected }

      const nextLastValidRequest: LastValidRequest | null = fallback
        ? state.lastValidRequest
        : {
            oneTimeCents: request.oneTimeCents,
            extraMonthlyCents: request.extraMonthlyCents,
            usedFullPayoffSource: null,
            payoffBy: request.payoffBy,
            preferences: request.preferences,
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
