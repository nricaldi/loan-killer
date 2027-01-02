import { addMonths, parseDate } from './dates'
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
export type ExtraChangeSource = 'input' | 'nudge' | 'blur'
export type ComparisonScheduleMode = 'immediate' | 'debounced'

export type PlanGoal =
  | { readonly kind: 'none' }
  | { readonly kind: 'by-month'; readonly month: string }
  | { readonly kind: 'today' }

export interface FieldDraft {
  readonly raw: string
  readonly error?: string
}

export interface PlanDrafts {
  readonly oneTime: FieldDraft
  readonly monthly: FieldDraft
}

export interface PlanIntent {
  readonly userOneTimeCents: number
  readonly userMonthlyCents: number
  readonly goal: PlanGoal
  readonly preferences: PlanPreferences
}

export type GoalFailureKind = 'impossible' | 'not-found' | 'expired' | 'error'

export interface GoalFailure {
  readonly kind: GoalFailureKind
  readonly message: string
}

export type FullPayoffQuote = ReturnType<typeof payoffToday> & {
  readonly requestedOneTimeCents: number
  readonly requestedMonthlyCents: number
}

export interface ComparisonRequestSpec {
  readonly oneTimeCents: number
  readonly extraMonthlyCents: number
  readonly date: string
  readonly payoffBy?: string
  readonly rollFreedMinimums: boolean
  readonly preferences: PlanPreferences
}

export interface VerifiedPlan {
  readonly intent: PlanIntent
  readonly effectiveOneTimeCents: number
  readonly effectiveMonthlyCents: number
  readonly solvedMonthlyCents: number | null
  readonly goalPayoffDate: string | null
  readonly quote: FullPayoffQuote | null
  readonly recommendations: PaymentRecommendations | null
  readonly selected: ExtraScenarioId
}

export type CalculationState =
  | { readonly status: 'idle'; readonly generation: number }
  | {
      readonly status: 'calculating'
      readonly generation: number
      readonly stage: 'goal' | 'comparison'
      readonly scheduleMode: ComparisonScheduleMode
      readonly requestedIntent: PlanIntent
      readonly solvedMonthlyCents: number | null
      readonly goalPayoffDate: string | null
      readonly previousSolvedMonthlyCents: number | null
      readonly request?: ComparisonRequestSpec
      readonly goalRequestDate?: string
    }
  | { readonly status: 'ready'; readonly generation: number }
  | {
      readonly status: 'failed'
      readonly generation: number
      readonly failure: GoalFailure
    }

export interface SimulatorState {
  readonly intent: PlanIntent
  readonly drafts: PlanDrafts
  readonly calculation: CalculationState
  readonly verified: VerifiedPlan | null
  readonly generation: number
  readonly generalError: string | null
  readonly preferenceNotice: string
  readonly goalDeltaNotice: string
  readonly paymentDate: string
  readonly anchorDate: string
  readonly lastLoanTermsKey: string
}

export type PayoffGoalResult = PayoffGoalFound

export type SimulatorEvent =
  | { readonly type: 'OneTimeEdited'; readonly value: string; readonly source: ExtraChangeSource }
  | { readonly type: 'MonthlyEdited'; readonly value: string; readonly source: ExtraChangeSource }
  | { readonly type: 'RowCleared'; readonly field: SavingCardKind }
  | { readonly type: 'AdoptSolvedMonthly' }
  | { readonly type: 'GoalRequested'; readonly goal: Exclude<PlanGoal, { kind: 'none' }> }
  | { readonly type: 'GoalCleared' }
  | { readonly type: 'PlanPreferencesApplied'; readonly preferences: PlanPreferences }
  | { readonly type: 'ComparisonFlushed' }
  | { readonly type: 'GoalResolved'; readonly generation: number; readonly result: PayoffGoalResult }
  | { readonly type: 'GoalFailed'; readonly generation: number; readonly kind: GoalFailureKind; readonly message: string }
  | { readonly type: 'ComparisonSettled'; readonly generation: number; readonly recommendations: PaymentRecommendations }
  | { readonly type: 'ComparisonFailed'; readonly generation: number; readonly message: string }
  | { readonly type: 'LoansUpdated'; readonly loans: readonly LoanRecord[]; readonly replacePortfolio?: boolean }
  | { readonly type: 'DateRolledOver'; readonly loans: readonly LoanRecord[] }
  | { readonly type: 'Reset' }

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

export interface SimulatorContext {
  readonly loans: readonly LoanRecord[]
  readonly today: string
}

export interface SimulatorTransition {
  readonly state: SimulatorState
  readonly effects: readonly SimulatorEffect[]
}

const INVALID_AMOUNT_MESSAGE = 'Enter $0–$10,000,000 with up to two decimal places.'
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

export { loanTermsKey }

function formatShortMonth(ym: string): string {
  const monthIdx = Number(ym.slice(5, 7)) - 1
  return `${SHORT_MONTHS[monthIdx] ?? ym} ${ym.slice(0, 4)}`
}

function formatCompactMoney(cents: number): string {
  if (cents % 100 === 0) return `$${(cents / 100).toLocaleString('en-US')}`
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatCentsForDraft(cents: number): string {
  if (cents <= 0) return '0'
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)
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

export function goalsEqual(left: PlanGoal, right: PlanGoal): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'by-month' && right.kind === 'by-month') {
    return left.month === right.month
  }
  return true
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

export function parseExtraAmount(value: string): number | null {
  return value.trim() === '' ? 0 : parseMoney(value)
}

export function goalAnchorDate(loans: readonly LoanRecord[], today: string): string {
  return loans.reduce((date, loan) => (loan.balanceDate > date ? loan.balanceDate : date), today)
}

export function monthDistance(start: string, end: string): number {
  return (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7))
}

export function createSimulatorState(loans: readonly LoanRecord[], today: string): SimulatorState {
  return {
    intent: {
      userOneTimeCents: 0,
      userMonthlyCents: 0,
      goal: { kind: 'none' },
      preferences: DEFAULT_PLAN_PREFERENCES,
    },
    drafts: {
      oneTime: { raw: '0' },
      monthly: { raw: '0' },
    },
    calculation: { status: 'idle', generation: 0 },
    verified: null,
    generation: 0,
    generalError: null,
    preferenceNotice: '',
    goalDeltaNotice: '',
    paymentDate: today,
    anchorDate: today,
    lastLoanTermsKey: loanTermsKey(loans),
  }
}

// ---------------------------------------------------------------------------
// Selectors
// ---------------------------------------------------------------------------

export function selectSelectedScenario(state: SimulatorState): ExtraScenarioId {
  return state.verified?.selected ?? 'one-time'
}

export function selectRecommendations(state: SimulatorState): PaymentRecommendations | null {
  return state.verified?.recommendations ?? null
}

export function selectActiveRecommendation(state: SimulatorState): PaymentRecommendation | null {
  const recs = state.verified?.recommendations
  if (!recs) return null
  return recs.plans[state.verified!.selected] ?? null
}

export function selectFullPayoff(state: SimulatorState): FullPayoffQuote | null {
  return state.verified?.quote ?? null
}

export function selectIsTodayGoal(state: SimulatorState): boolean {
  return state.intent.goal.kind === 'today'
}

export function selectHasInvalidDraft(state: SimulatorState): boolean {
  return Boolean(state.drafts.oneTime.error || state.drafts.monthly.error)
}

export function selectIsCalculating(state: SimulatorState): boolean {
  return state.calculation.status === 'calculating'
}

export function selectGoalFailure(state: SimulatorState): GoalFailure | null {
  return state.calculation.status === 'failed' ? state.calculation.failure : null
}

export function selectSolvedMonthlyCents(state: SimulatorState): number | null {
  if (state.intent.goal.kind !== 'by-month') return null
  if (
    state.verified
    && state.verified.intent.goal.kind === 'by-month'
    && state.verified.intent.goal.month === state.intent.goal.month
  ) {
    return state.verified.solvedMonthlyCents
  }
  return null
}

export function selectEffectiveMonthlyCents(state: SimulatorState): number {
  if (state.intent.goal.kind === 'today') return 0
  if (state.intent.goal.kind === 'by-month') {
    const solved = selectSolvedMonthlyCents(state)
    if (solved !== null) return solved
    if (state.verified?.solvedMonthlyCents !== null && state.verified?.solvedMonthlyCents !== undefined) {
      return state.verified.solvedMonthlyCents
    }
    return 0
  }
  return state.intent.userMonthlyCents
}

export function selectEffectiveOneTimeCents(state: SimulatorState): number {
  if (state.intent.goal.kind === 'today') {
    return state.verified?.quote?.totalCents ?? 0
  }
  return state.intent.userOneTimeCents
}

export function selectIsCoveredBudget(state: SimulatorState): boolean {
  if (state.intent.goal.kind === 'today') return false
  const rec = selectActiveRecommendation(state)
  return Boolean(rec && state.verified?.selected !== 'monthly' && rec.oneTimePlan.allPaidOffToday)
}

export function selectLeftoverCents(state: SimulatorState): number {
  if (!selectIsCoveredBudget(state)) return 0
  const rec = selectActiveRecommendation(state)
  return rec?.oneTimePlan.unusedCents ?? 0
}

export function selectCanReset(state: SimulatorState, loans: readonly LoanRecord[]): boolean {
  const effPrefs = effectivePreferences(state.intent.preferences, loans)
  return state.intent.userOneTimeCents > 0
    || state.intent.userMonthlyCents > 0
    || state.intent.goal.kind !== 'none'
    || !preferencesEqual(effPrefs, DEFAULT_PLAN_PREFERENCES)
    || selectHasInvalidDraft(state)
    || Boolean(state.generalError)
    || state.calculation.status === 'failed'
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function cancelInFlightEffects(state: SimulatorState): SimulatorEffect[] {
  if (state.calculation.status !== 'calculating') return []
  return state.calculation.stage === 'goal'
    ? [{ type: 'cancel-goal-search', terminateWorker: true }]
    : [{ type: 'cancel-comparison' }]
}

function defaultScenarioFor(oneTimeCents: number, extraMonthlyCents: number): ExtraScenarioId {
  if (extraMonthlyCents > 0) return oneTimeCents > 0 ? 'combined' : 'monthly'
  return oneTimeCents > 0 ? 'one-time' : 'monthly'
}

function buildGoalDeltaNotice(
  month: string,
  previousSolvedMonthlyCents: number | null,
  nextSolvedMonthlyCents: number,
): string {
  if (previousSolvedMonthlyCents === null || previousSolvedMonthlyCents === nextSolvedMonthlyCents) {
    return ''
  }
  const monthLabel = formatShortMonth(month)
  if (nextSolvedMonthlyCents === 0) {
    return `Already on track for ${monthLabel} — no extra monthly payment needed.`
  }
  return `To keep ${monthLabel}, extra monthly changed from ${formatCompactMoney(previousSolvedMonthlyCents)} to ${formatCompactMoney(nextSolvedMonthlyCents)}/mo.`
}

function startCalculation(
  state: SimulatorState,
  loans: readonly LoanRecord[],
  today: string,
  options: {
    scheduleMode: ComparisonScheduleMode
    previousSolvedMonthlyCents?: number | null
  },
): SimulatorTransition {
  const effects: SimulatorEffect[] = cancelInFlightEffects(state)
  const generation = state.generation + 1
  const { intent } = state

  if (!loans.length) {
    return {
      state: {
        ...state,
        generation,
        paymentDate: today,
        anchorDate: today,
        generalError: null,
        verified: null,
        calculation: { status: 'idle', generation },
      },
      effects,
    }
  }

  // Invalid draft holds recalculation without disturbing valid intent or last verified result.
  if (selectHasInvalidDraft(state)) {
    return {
      state: {
        ...state,
        generation,
        paymentDate: today,
        calculation: { status: 'idle', generation },
      },
      effects,
    }
  }

  const effPrefs = effectivePreferences(intent.preferences, loans)
  const unavailable = oneTimePaymentAvailability(loans, today)
  const wantsActivity = intent.goal.kind !== 'none'
    || isPlanActive(intent.userOneTimeCents, intent.userMonthlyCents, effPrefs, loans.length)

  if (unavailable && wantsActivity) {
    return {
      state: {
        ...state,
        generation,
        paymentDate: today,
        generalError: unavailable,
        calculation: { status: 'idle', generation },
      },
      effects,
    }
  }

  const baseState: SimulatorState = {
    ...state,
    generation,
    paymentDate: today,
    generalError: null,
  }

  // Branch A: Explicit "Pay off today" goal (synchronous quote, independent of manual budget)
  if (intent.goal.kind === 'today') {
    try {
      const rawQuote = payoffToday(loans, today)
      const quote: FullPayoffQuote = {
        ...rawQuote,
        requestedOneTimeCents: rawQuote.totalCents,
        requestedMonthlyCents: 0,
      }
      return {
        state: {
          ...baseState,
          goalDeltaNotice: '',
          calculation: { status: 'ready', generation },
          verified: {
            intent,
            effectiveOneTimeCents: quote.totalCents,
            effectiveMonthlyCents: 0,
            solvedMonthlyCents: null,
            goalPayoffDate: today,
            quote,
            recommendations: null,
            selected: 'one-time',
          },
        },
        effects,
      }
    } catch (error) {
      return {
        state: {
          ...baseState,
          verified: null,
          goalDeltaNotice: '',
          calculation: {
            status: 'failed',
            generation,
            failure: {
              kind: 'error',
              message: error instanceof Error ? error.message : 'Full payoff today is unavailable.',
            },
          },
        },
        effects,
      }
    }
  }

  // Branch B: Calendar deadline goal ("by-month")
  if (intent.goal.kind === 'by-month') {
    const targetMonth = intent.goal.month
    try {
      goalMonthEnd(targetMonth)
    } catch {
      return {
        state: {
          ...baseState,
          verified: null,
          calculation: {
            status: 'failed',
            generation,
            failure: { kind: 'error', message: 'Choose a valid payoff month.' },
          },
        },
        effects,
      }
    }

    const anchorMonth = goalAnchorDate(loans, baseState.anchorDate).slice(0, 7)
    if (targetMonth < anchorMonth) {
      return {
        state: {
          ...baseState,
          verified: null,
          calculation: {
            status: 'failed',
            generation,
            failure: { kind: 'expired', message: 'That payoff month has passed. Choose a new date.' },
          },
        },
        effects,
      }
    }

    const request: PayoffGoalRequest = {
      date: today,
      goalMonth: targetMonth,
      goalKind: 'by-month',
      oneTimeCents: intent.userOneTimeCents,
      preferences: effPrefs,
    }
    effects.push({
      type: 'start-goal-search',
      generation,
      loans: loans.map(loan => ({ ...loan })),
      request,
    })
    return {
      state: {
        ...baseState,
        calculation: {
          status: 'calculating',
          generation,
          stage: 'goal',
          scheduleMode: options.scheduleMode,
          requestedIntent: intent,
          solvedMonthlyCents: null,
          goalPayoffDate: null,
          previousSolvedMonthlyCents: options.previousSolvedMonthlyCents ?? null,
          goalRequestDate: today,
        },
      },
      effects,
    }
  }

  // Branch C: Manual / Rollover plan (goal.kind === 'none')
  if (!isPlanActive(intent.userOneTimeCents, intent.userMonthlyCents, effPrefs, loans.length)) {
    return {
      state: {
        ...baseState,
        goalDeltaNotice: '',
        verified: null,
        calculation: { status: 'idle', generation },
      },
      effects,
    }
  }

  const request: ComparisonRequestSpec = {
    oneTimeCents: intent.userOneTimeCents,
    extraMonthlyCents: intent.userMonthlyCents,
    date: today,
    rollFreedMinimums: effPrefs.rollFreedMinimums,
    preferences: effPrefs,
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
      ...baseState,
      goalDeltaNotice: '',
      calculation: {
        status: 'calculating',
        generation,
        stage: 'comparison',
        scheduleMode: options.scheduleMode,
        requestedIntent: intent,
        solvedMonthlyCents: null,
        goalPayoffDate: null,
        previousSolvedMonthlyCents: null,
        request,
      },
    },
    effects,
  }
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

export function reduceSimulator(
  state: SimulatorState,
  event: SimulatorEvent,
  context: SimulatorContext,
): SimulatorTransition {
  switch (event.type) {
    case 'OneTimeEdited': {
      const parsed = parseExtraAmount(event.value)
      if (parsed === null) {
        const effects = cancelInFlightEffects(state)
        const generation = effects.length ? state.generation + 1 : state.generation
        return {
          state: {
            ...state,
            generation,
            drafts: { ...state.drafts, oneTime: { raw: event.value, error: INVALID_AMOUNT_MESSAGE } },
            calculation: effects.length ? { status: 'idle', generation } : state.calculation,
          },
          effects,
        }
      }

      const wasInvalid = Boolean(state.drafts.oneTime.error)
      const wasToday = state.intent.goal.kind === 'today'
      const unchanged = parsed === state.intent.userOneTimeCents

      // Focusing/blurring without changing amount must never alter active goals.
      if (!wasInvalid && unchanged && (!wasToday || event.source === 'blur')) {
        return {
          state: {
            ...state,
            drafts: { ...state.drafts, oneTime: { raw: event.value } },
          },
          effects: [],
        }
      }

      const previousSolved = state.intent.goal.kind === 'by-month'
        ? selectSolvedMonthlyCents(state)
        : null
      const nextGoal: PlanGoal = wasToday ? { kind: 'none' } : state.intent.goal
      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          userOneTimeCents: parsed,
          goal: nextGoal,
        },
        drafts: {
          ...state.drafts,
          oneTime: { raw: event.value },
          ...(wasToday && !state.drafts.monthly.error
            ? { monthly: { raw: formatCentsForDraft(state.intent.userMonthlyCents) } }
            : {}),
        },
        preferenceNotice: '',
        goalDeltaNotice: nextGoal.kind === 'by-month' ? state.goalDeltaNotice : '',
      }
      const scheduleMode: ComparisonScheduleMode = event.source === 'input' ? 'debounced' : 'immediate'
      return startCalculation(nextState, context.loans, context.today, {
        scheduleMode,
        previousSolvedMonthlyCents: previousSolved,
      })
    }

    case 'MonthlyEdited': {
      const parsed = parseExtraAmount(event.value)
      if (parsed === null) {
        const effects = cancelInFlightEffects(state)
        const generation = effects.length ? state.generation + 1 : state.generation
        return {
          state: {
            ...state,
            generation,
            drafts: { ...state.drafts, monthly: { raw: event.value, error: INVALID_AMOUNT_MESSAGE } },
            calculation: effects.length ? { status: 'idle', generation } : state.calculation,
          },
          effects,
        }
      }

      const wasInvalid = Boolean(state.drafts.monthly.error)
      const currentDisplayed = state.intent.goal.kind === 'by-month'
        ? selectEffectiveMonthlyCents(state)
        : state.intent.userMonthlyCents

      // Unchanged focus/blur or re-tapping the already-displayed solved amount never breaks goal ownership.
      if (!wasInvalid && parsed === currentDisplayed) {
        if (state.intent.goal.kind !== 'today' || event.source === 'blur') {
          return {
            state: {
              ...state,
              drafts: { ...state.drafts, monthly: { raw: event.value } },
            },
            effects: [],
          }
        }
      }

      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          userMonthlyCents: parsed,
          goal: { kind: 'none' },
        },
        drafts: {
          ...state.drafts,
          monthly: { raw: event.value },
          ...(state.intent.goal.kind === 'today' && !state.drafts.oneTime.error
            ? { oneTime: { raw: formatCentsForDraft(state.intent.userOneTimeCents) } }
            : {}),
        },
        preferenceNotice: '',
        goalDeltaNotice: '',
      }
      const scheduleMode: ComparisonScheduleMode = event.source === 'input' ? 'debounced' : 'immediate'
      return startCalculation(nextState, context.loans, context.today, { scheduleMode })
    }

    case 'RowCleared': {
      if (event.field === 'one-time') {
        const wasInvalid = Boolean(state.drafts.oneTime.error)
        const wasToday = state.intent.goal.kind === 'today'
        if (!wasInvalid && state.intent.userOneTimeCents === 0 && !wasToday) {
          return { state, effects: [] }
        }
        const previousSolved = state.intent.goal.kind === 'by-month'
          ? selectSolvedMonthlyCents(state)
          : null
        const nextGoal: PlanGoal = wasToday ? { kind: 'none' } : state.intent.goal
        const nextState: SimulatorState = {
          ...state,
          intent: {
            ...state.intent,
            userOneTimeCents: 0,
            goal: nextGoal,
          },
          drafts: {
            ...state.drafts,
            oneTime: { raw: '0' },
          },
          preferenceNotice: '',
          goalDeltaNotice: nextGoal.kind === 'by-month' ? state.goalDeltaNotice : '',
        }
        return startCalculation(nextState, context.loans, context.today, {
          scheduleMode: 'immediate',
          previousSolvedMonthlyCents: previousSolved,
        })
      }

      // Clearing Monthly explicitly sets manual Monthly to $0 and exits any active goal.
      const hadMonthlyOrGoal = Boolean(state.drafts.monthly.error)
        || state.intent.userMonthlyCents > 0
        || state.intent.goal.kind !== 'none'
      if (!hadMonthlyOrGoal) return { state, effects: [] }
      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          userMonthlyCents: 0,
          goal: { kind: 'none' },
        },
        drafts: {
          ...state.drafts,
          monthly: { raw: '0' },
        },
        preferenceNotice: '',
        goalDeltaNotice: '',
      }
      return startCalculation(nextState, context.loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'AdoptSolvedMonthly': {
      if (state.intent.goal.kind !== 'by-month') return { state, effects: [] }
      const solved = selectSolvedMonthlyCents(state)
      if (solved === null || solved <= 0) return { state, effects: [] }
      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          userMonthlyCents: solved,
          goal: { kind: 'none' },
        },
        drafts: {
          ...state.drafts,
          monthly: { raw: formatCentsForDraft(solved) },
        },
        preferenceNotice: '',
        goalDeltaNotice: '',
      }
      return startCalculation(nextState, context.loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'GoalRequested': {
      if (
        goalsEqual(state.intent.goal, event.goal)
        && state.calculation.status === 'ready'
        && !state.generalError
        && !selectHasInvalidDraft(state)
      ) {
        return { state, effects: [] }
      }
      // Picking a goal supersedes any malformed monthly draft so Row 2 errors never block Row 3.
      const nextMonthlyDraft = state.drafts.monthly.error
        ? { raw: formatCentsForDraft(state.intent.userMonthlyCents) }
        : state.drafts.monthly
      const nextOneTimeDraft = event.goal.kind === 'today' && state.drafts.oneTime.error
        ? { raw: formatCentsForDraft(state.intent.userOneTimeCents) }
        : state.drafts.oneTime
      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          goal: event.goal,
        },
        drafts: {
          oneTime: nextOneTimeDraft,
          monthly: nextMonthlyDraft,
        },
        preferenceNotice: '',
        goalDeltaNotice: '',
      }
      return startCalculation(nextState, context.loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'GoalCleared': {
      if (state.intent.goal.kind === 'none' && state.calculation.status !== 'failed') {
        return { state, effects: [] }
      }
      const nextState: SimulatorState = {
        ...state,
        intent: {
          ...state.intent,
          goal: { kind: 'none' },
        },
        drafts: {
          oneTime: state.drafts.oneTime.error
            ? state.drafts.oneTime
            : { raw: formatCentsForDraft(state.intent.userOneTimeCents) },
          monthly: state.drafts.monthly.error
            ? state.drafts.monthly
            : { raw: formatCentsForDraft(state.intent.userMonthlyCents) },
        },
        preferenceNotice: '',
        goalDeltaNotice: '',
      }
      return startCalculation(nextState, context.loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'PlanPreferencesApplied': {
      const normalized = normalizePlanPreferences(event.preferences, context.loans)
      if (preferencesEqual(normalized, state.intent.preferences)) {
        return { state, effects: [] }
      }

      const nextIntent: PlanIntent = { ...state.intent, preferences: normalized }
      // For explicit Pay off today, retain preference without altering the quote.
      if (state.intent.goal.kind === 'today' && state.verified?.quote && !selectHasInvalidDraft(state)) {
        return {
          state: {
            ...state,
            intent: nextIntent,
            preferenceNotice: '',
            verified: { ...state.verified, intent: nextIntent },
          },
          effects: [],
        }
      }

      const previousSolved = state.intent.goal.kind === 'by-month'
        ? selectSolvedMonthlyCents(state)
        : null
      const nextState: SimulatorState = {
        ...state,
        intent: nextIntent,
        preferenceNotice: '',
      }
      return startCalculation(nextState, context.loans, context.today, {
        scheduleMode: 'immediate',
        previousSolvedMonthlyCents: previousSolved,
      })
    }

    case 'ComparisonFlushed': {
      if (
        state.calculation.status !== 'calculating'
        || state.calculation.stage !== 'comparison'
        || state.calculation.scheduleMode !== 'debounced'
      ) {
        return { state, effects: [] }
      }
      return {
        state: {
          ...state,
          calculation: { ...state.calculation, scheduleMode: 'immediate' },
        },
        effects: [{ type: 'flush-comparison' }],
      }
    }

    case 'GoalResolved': {
      if (
        state.calculation.status !== 'calculating'
        || state.calculation.stage !== 'goal'
        || state.calculation.generation !== event.generation
      ) {
        return { state, effects: [] }
      }
      const { requestedIntent, previousSolvedMonthlyCents, goalRequestDate } = state.calculation
      if (requestedIntent.goal.kind !== 'by-month') {
        return { state, effects: [] }
      }

      // Midnight rolled over while the solver was running — restart cleanly with fresh today.
      if (goalRequestDate && goalRequestDate !== context.today) {
        return startCalculation(
          { ...state, anchorDate: context.today, paymentDate: context.today },
          context.loans,
          context.today,
          { scheduleMode: 'immediate', previousSolvedMonthlyCents },
        )
      }

      const solvedMonthlyCents = event.result.extraMonthlyCents
      const targetMonth = requestedIntent.goal.month
      const effPrefs = effectivePreferences(requestedIntent.preferences, context.loans)
      const deltaNotice = buildGoalDeltaNotice(targetMonth, previousSolvedMonthlyCents, solvedMonthlyCents)

      // Minimums alone already meet the goal — valid goal result with no extra-payment recommendation needed.
      if (!isPlanActive(requestedIntent.userOneTimeCents, solvedMonthlyCents, effPrefs, context.loans.length)) {
        return {
          state: {
            ...state,
            goalDeltaNotice: deltaNotice,
            calculation: { status: 'ready', generation: event.generation },
            verified: {
              intent: requestedIntent,
              effectiveOneTimeCents: requestedIntent.userOneTimeCents,
              effectiveMonthlyCents: 0,
              solvedMonthlyCents: 0,
              goalPayoffDate: event.result.payoffDate,
              quote: null,
              recommendations: null,
              selected: 'monthly',
            },
          },
          effects: [],
        }
      }

      // Stage 2: run recommendation comparison under the SAME generation so Hero + Instructions publish atomically.
      const request: ComparisonRequestSpec = {
        oneTimeCents: requestedIntent.userOneTimeCents,
        extraMonthlyCents: solvedMonthlyCents,
        date: context.today,
        payoffBy: goalMonthEnd(targetMonth),
        rollFreedMinimums: effPrefs.rollFreedMinimums,
        preferences: effPrefs,
      }
      return {
        state: {
          ...state,
          calculation: {
            status: 'calculating',
            generation: event.generation,
            stage: 'comparison',
            scheduleMode: 'immediate',
            requestedIntent,
            solvedMonthlyCents,
            goalPayoffDate: event.result.payoffDate,
            previousSolvedMonthlyCents,
            request,
          },
        },
        effects: [
          {
            type: 'schedule-comparison',
            generation: event.generation,
            loans: context.loans.map(loan => ({ ...loan })),
            request,
            scheduleMode: 'immediate',
          },
        ],
      }
    }

    case 'GoalFailed': {
      if (
        state.calculation.status !== 'calculating'
        || state.calculation.stage !== 'goal'
        || state.calculation.generation !== event.generation
      ) {
        return { state, effects: [] }
      }
      return {
        state: {
          ...state,
          verified: null,
          goalDeltaNotice: '',
          calculation: {
            status: 'failed',
            generation: event.generation,
            failure: { kind: event.kind, message: event.message },
          },
        },
        effects: [],
      }
    }

    case 'ComparisonSettled': {
      if (
        state.calculation.status !== 'calculating'
        || state.calculation.stage !== 'comparison'
        || state.calculation.generation !== event.generation
        || !state.calculation.request
      ) {
        return { state, effects: [] }
      }
      const { requestedIntent, solvedMonthlyCents, goalPayoffDate, previousSolvedMonthlyCents, request } = state.calculation
      const selected = defaultScenarioFor(request.oneTimeCents, request.extraMonthlyCents)
      const chosenPlan = event.recommendations.plans[selected]

      // Verify that the settled recommendation actually meets a calendar deadline before publishing.
      if (requestedIntent.goal.kind === 'by-month') {
        const deadline = goalMonthEnd(requestedIntent.goal.month)
        const settledPayoffDate = chosenPlan?.option.payoffDate ?? null
        if (!settledPayoffDate || settledPayoffDate > deadline) {
          return {
            state: {
              ...state,
              verified: null,
              goalDeltaNotice: '',
              calculation: {
                status: 'failed',
                generation: event.generation,
                failure: {
                  kind: 'not-found',
                  message: 'We couldn’t verify a plan that reaches this date. Try a later month or another strategy.',
                },
              },
            },
            effects: [],
          }
        }
      }

      const deltaNotice = requestedIntent.goal.kind === 'by-month' && solvedMonthlyCents !== null
        ? buildGoalDeltaNotice(requestedIntent.goal.month, previousSolvedMonthlyCents, solvedMonthlyCents)
        : ''

      return {
        state: {
          ...state,
          goalDeltaNotice: deltaNotice,
          calculation: { status: 'ready', generation: event.generation },
          verified: {
            intent: requestedIntent,
            effectiveOneTimeCents: request.oneTimeCents,
            effectiveMonthlyCents: request.extraMonthlyCents,
            solvedMonthlyCents: requestedIntent.goal.kind === 'by-month' ? solvedMonthlyCents : null,
            goalPayoffDate: requestedIntent.goal.kind === 'by-month'
              ? (chosenPlan?.option.payoffDate ?? goalPayoffDate)
              : null,
            quote: null,
            recommendations: event.recommendations,
            selected,
          },
        },
        effects: [],
      }
    }

    case 'ComparisonFailed': {
      if (
        state.calculation.status !== 'calculating'
        || state.calculation.stage !== 'comparison'
        || state.calculation.generation !== event.generation
      ) {
        return { state, effects: [] }
      }
      if (state.calculation.requestedIntent.goal.kind === 'by-month') {
        return {
          state: {
            ...state,
            verified: null,
            goalDeltaNotice: '',
            calculation: {
              status: 'failed',
              generation: event.generation,
              failure: { kind: 'error', message: event.message },
            },
          },
          effects: [],
        }
      }
      return {
        state: {
          ...state,
          verified: null,
          generalError: event.message,
          calculation: { status: 'idle', generation: event.generation },
        },
        effects: [],
      }
    }

    case 'LoansUpdated': {
      const loans = event.loans
      if (!loans.length || event.replacePortfolio) {
        const effects = cancelInFlightEffects(state)
        const fresh = createSimulatorState(loans, context.today)
        return {
          state: { ...fresh, generation: state.generation + 1 },
          effects,
        }
      }

      const nextTermsKey = loanTermsKey(loans)
      const termsChanged = nextTermsKey !== state.lastLoanTermsKey
      let nextPrefs = state.intent.preferences
      let preferenceNotice = state.preferenceNotice

      if (
        nextPrefs.strategy.kind === 'target-loan'
        && !loans.some(loan => loan.id === (nextPrefs.strategy as { kind: 'target-loan'; loanId: string }).loanId)
      ) {
        nextPrefs = {
          strategy: { kind: 'auto' },
          rollFreedMinimums: nextPrefs.rollFreedMinimums,
        }
        preferenceNotice = 'Your focused loan was removed. Switched to Save the most interest.'
      }

      // Discard stale verified instructions immediately when loan terms or IDs change so recipient instructions are never wrong.
      const nextState: SimulatorState = {
        ...state,
        intent: { ...state.intent, preferences: nextPrefs },
        preferenceNotice,
        goalDeltaNotice: '',
        verified: termsChanged ? null : state.verified,
        anchorDate: context.today,
        paymentDate: context.today,
        lastLoanTermsKey: nextTermsKey,
      }
      return startCalculation(nextState, loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'DateRolledOver': {
      const loans = event.loans
      if (!loans.length) {
        return {
          state: { ...state, anchorDate: context.today, paymentDate: context.today },
          effects: [],
        }
      }
      // Preserve intent (both by-month and today goals!) across midnight/month-end/year-end using one date snapshot.
      const nextState: SimulatorState = {
        ...state,
        anchorDate: context.today,
        paymentDate: context.today,
        lastLoanTermsKey: loanTermsKey(loans),
      }
      return startCalculation(nextState, loans, context.today, { scheduleMode: 'immediate' })
    }

    case 'Reset': {
      const effects = cancelInFlightEffects(state)
      const fresh = createSimulatorState(context.loans, context.today)
      return {
        state: {
          ...fresh,
          generation: state.generation + 1,
        },
        effects,
      }
    }
  }
}

export function nextMonthFrom(ym: string): string {
  if (!parseDate(`${ym}-01`)) return ym
  return addMonths(`${ym}-01`, 1).slice(0, 7)
}
