import { describe, expect, it } from 'vitest'
import { recommendPayments } from './paymentRecommendations'
import { monthlyExtraForGoal } from './payoffGoal'
import type { LoanRecord } from './portfolio'
import {
  createSimulatorState,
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
  selectLeftoverCents,
  selectSolvedMonthlyCents,
  type SimulatorContext,
  type SimulatorEffect,
  type SimulatorEvent,
  type SimulatorState,
} from './simulatorState'

const TODAY = '2026-01-15'

const loanHigh: LoanRecord = {
  id: 'high',
  name: 'Grad PLUS',
  type: 'unsubsidized',
  fromExample: false,
  principalCents: 600_000,
  accruedInterestCents: 0,
  annualRatePercent: 6.8,
  monthlyPaymentCents: 12_000,
  balanceDate: TODAY,
  nextPaymentDate: '2026-02-01',
  dueDay: 1,
}

const loanLow: LoanRecord = {
  id: 'low',
  name: 'Direct Sub',
  type: 'subsidized',
  fromExample: false,
  principalCents: 300_000,
  accruedInterestCents: 0,
  annualRatePercent: 4.2,
  monthlyPaymentCents: 8_000,
  balanceDate: TODAY,
  nextPaymentDate: '2026-02-15',
  dueDay: 15,
}

function runSync(
  initial: SimulatorState,
  event: SimulatorEvent,
  context: SimulatorContext,
): { state: SimulatorState; effects: SimulatorEffect[] } {
  const allEffects: SimulatorEffect[] = []
  let { state, effects } = reduceSimulator(initial, event, context)
  allEffects.push(...effects)

  let guard = 0
  while (guard++ < 10) {
    const startGoal = effects.find(e => e.type === 'start-goal-search')
    if (startGoal && startGoal.type === 'start-goal-search') {
      try {
        const outcome = monthlyExtraForGoal(startGoal.loans, startGoal.request)
        const next = outcome.status === 'found'
          ? reduceSimulator(state, { type: 'GoalResolved', generation: startGoal.generation, result: outcome }, context)
          : reduceSimulator(state, {
              type: 'GoalFailed',
              generation: startGoal.generation,
              kind: outcome.status,
              message: outcome.status === 'impossible' ? 'Cannot reach this date.' : 'Could not find monthly amount.',
            }, context)
        state = next.state
        effects = next.effects
        allEffects.push(...effects)
        continue
      } catch (error) {
        const next = reduceSimulator(state, {
          type: 'GoalFailed',
          generation: startGoal.generation,
          kind: 'error',
          message: error instanceof Error ? error.message : 'Error',
        }, context)
        state = next.state
        effects = next.effects
        allEffects.push(...effects)
        continue
      }
    }

    const schedComp = effects.find(e => e.type === 'schedule-comparison')
    if (schedComp && schedComp.type === 'schedule-comparison') {
      const recs = recommendPayments(schedComp.loans, schedComp.request)
      const next = reduceSimulator(state, {
        type: 'ComparisonSettled',
        generation: schedComp.generation,
        recommendations: recs,
      }, context)
      state = next.state
      effects = next.effects
      allEffects.push(...effects)
      continue
    }
    break
  }

  return { state, effects: allEffects }
}

describe('simulatorState orthogonal state machine', () => {
  it('1. preserves manual $300 today and $75/mo across future goal -> Today -> future goal -> Clear', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, { type: 'OneTimeEdited', value: '300', source: 'nudge' }, ctx).state
    state = runSync(state, { type: 'MonthlyEdited', value: '75', source: 'nudge' }, ctx).state
    expect(state.intent.userOneTimeCents).toBe(30_000)
    expect(state.intent.userMonthlyCents).toBe(7_500)

    // Pick future goal: userMonthlyCents stays preserved while solvedMonthlyCents drives the plan.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-06' } }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2028-06' })
    expect(state.intent.userOneTimeCents).toBe(30_000)
    expect(state.intent.userMonthlyCents).toBe(7_500)
    expect(selectSolvedMonthlyCents(state)).toBeGreaterThan(0)

    // Switch to explicit Today goal: quote is derived, manual amounts untouched.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'today' } }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'today' })
    expect(selectFullPayoff(state)?.totalCents).toBe(900_000)
    expect(state.intent.userOneTimeCents).toBe(30_000)
    expect(state.intent.userMonthlyCents).toBe(7_500)

    // Switch back to future goal: uses manual $300 today, NOT $9,000 payoff quote!
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-06' } }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2028-06' })
    expect(selectEffectiveOneTimeCents(state)).toBe(30_000)
    expect(selectSolvedMonthlyCents(state)).toBeGreaterThan(0)

    // Clear goal: restores exact manual $300 today and $75/mo!
    state = runSync(state, { type: 'GoalCleared' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'none' })
    expect(state.intent.userOneTimeCents).toBe(30_000)
    expect(state.intent.userMonthlyCents).toBe(7_500)
    expect(selectEffectiveOneTimeCents(state)).toBe(30_000)
    expect(selectEffectiveMonthlyCents(state)).toBe(7_500)
  })

  it('2. keeps deadline locked across Today, Strategy, and Rollover edits — including zero-extra on-track and re-solving when Today decreases', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2029-06' } }, ctx).state
    const initialSolved = selectSolvedMonthlyCents(state)!
    expect(initialSolved).toBeGreaterThan(0)

    // Adding $300 today keeps 2029-06 locked and lowers required monthly extra with delta notice.
    state = runSync(state, { type: 'OneTimeEdited', value: '300', source: 'nudge' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2029-06' })
    const afterToday = selectSolvedMonthlyCents(state)!
    expect(afterToday).toBeLessThan(initialSolved)
    expect(state.goalDeltaNotice).toContain('Jun 2029')

    // Toggling Rollover ON keeps 2029-06 locked and re-solves.
    state = runSync(state, {
      type: 'PlanPreferencesApplied',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
    }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2029-06' })
    expect(selectSolvedMonthlyCents(state)!).toBeLessThanOrEqual(afterToday)

    // Increasing Today to $10,000 (covered budget >= $9,000) keeps 2029-06 with $0 extra/mo + $1,000 leftover.
    state = runSync(state, { type: 'OneTimeEdited', value: '10000', source: 'nudge' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2029-06' })
    expect(selectSolvedMonthlyCents(state)).toBe(0)
    expect(selectIsCoveredBudget(state)).toBe(true)
    expect(selectLeftoverCents(state)).toBe(100_000)

    // Decreasing Today back to $300 automatically resumes solving 2029-06!
    state = runSync(state, { type: 'OneTimeEdited', value: '300', source: 'nudge' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2029-06' })
    expect(selectIsCoveredBudget(state)).toBe(false)
    expect(selectSolvedMonthlyCents(state)!).toBeGreaterThan(0)
  })

  it('3. preserves goal ownership on unchanged Monthly focus/blur and supports AdoptSolvedMonthly', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-06' } }, ctx).state
    const solved = selectSolvedMonthlyCents(state)!
    const solvedStr = (solved / 100).toFixed(2)

    // Focusing/blurring the exact solved amount keeps goal ownership intact.
    state = runSync(state, { type: 'MonthlyEdited', value: solvedStr, source: 'blur' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2028-06' })

    // Explicitly adopting the solved amount exits goal and preserves cent-accurate monthly budget.
    state = runSync(state, { type: 'AdoptSolvedMonthly' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'none' })
    expect(state.intent.userMonthlyCents).toBe(solved)
    expect(selectEffectiveMonthlyCents(state)).toBe(solved)
  })

  it('4. retains requested goal and preferences on unreachable solve so reversing preference recovers cleanly', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    // Pick a current-month calendar deadline (2026-01) with no remaining slot -> impossible.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2026-01' } }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2026-01' })
    expect(selectGoalFailure(state)?.kind).toBe('impossible')

    // Adding enough lump sum today to cover balance recovers the SAME 2026-01 deadline without reselecting it!
    state = runSync(state, { type: 'OneTimeEdited', value: '9000', source: 'nudge' }, ctx).state
    expect(selectGoalFailure(state)).toBeNull()
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2026-01' })
    expect(selectSolvedMonthlyCents(state)).toBe(0)
    expect(selectIsCoveredBudget(state)).toBe(true)

    // Reducing Today back to $100 makes 2026-01 fail again and MUST clear stale verified outputs (no stuck covered hero/leftover).
    state = runSync(state, { type: 'OneTimeEdited', value: '100', source: 'nudge' }, ctx).state
    expect(selectGoalFailure(state)?.kind).toBe('impossible')
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2026-01' })
    expect(state.intent.userOneTimeCents).toBe(10_000)
    expect(state.verified).toBeNull()
    expect(selectIsCoveredBudget(state)).toBe(false)
    expect(selectLeftoverCents(state)).toBe(0)
    expect(selectFullPayoff(state)).toBeNull()
  })

  it('5. exits Goal: Today cleanly on either Today or Monthly edits without ever retaining the payoff quote as manual cash', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, { type: 'OneTimeEdited', value: '200', source: 'nudge' }, ctx).state
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'today' } }, ctx).state
    expect(selectFullPayoff(state)?.totalCents).toBe(900_000)

    // Editing Monthly while in Goal: Today exits cleanly and restores $200 manual Today (NOT $9,000!).
    state = runSync(state, { type: 'MonthlyEdited', value: '150', source: 'nudge' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'none' })
    expect(selectFullPayoff(state)).toBeNull()
    expect(state.intent.userOneTimeCents).toBe(20_000)
    expect(state.intent.userMonthlyCents).toBe(15_000)
    expect(selectEffectiveOneTimeCents(state)).toBe(20_000)
    expect(selectActiveRecommendation(state)).not.toBeNull()

    // Re-enter Today, then edit Today -> exits cleanly and restores $150 manual Monthly.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'today' } }, ctx).state
    state = runSync(state, { type: 'OneTimeEdited', value: '500', source: 'nudge' }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'none' })
    expect(state.intent.userOneTimeCents).toBe(50_000)
    expect(state.intent.userMonthlyCents).toBe(15_000)
  })

  it('6. handles midnight, month-end, and year-end rollovers without converting a calendar deadline into Pay off today', () => {
    const loans = [loanHigh]
    let state = createSimulatorState(loans, '2026-12-31')
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2027-01' } }, { loans, today: '2026-12-31' }).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2027-01' })

    // Cross midnight into 2027-01-01: calendar deadline 2027-01 MUST stay by-month (never become today quote!).
    const janLoans: LoanRecord[] = [{ ...loanHigh, balanceDate: '2027-01-01', nextPaymentDate: '2027-01-15' }]
    state = runSync(state, { type: 'DateRolledOver', loans: janLoans }, { loans: janLoans, today: '2027-01-01' }).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2027-01' })
    expect(selectFullPayoff(state)).toBeNull()

    // Cross month-end into 2027-02-01: 2027-01 expires cleanly instead of silently vanishing.
    const febLoans: LoanRecord[] = [{ ...loanHigh, balanceDate: '2027-02-01', nextPaymentDate: '2027-03-01' }]
    state = runSync(state, { type: 'DateRolledOver', loans: febLoans }, { loans: febLoans, today: '2027-02-01' }).state
    expect(selectGoalFailure(state)?.kind).toBe('expired')
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2027-01' })
  })

  it('7. handles deleting a focused loan, reducing to 1 loan (hiding dormant Reset), removing final loan, and replacing portfolio', () => {
    const loans = [loanHigh, loanLow]
    const ctx2: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, {
      type: 'PlanPreferencesApplied',
      preferences: { strategy: { kind: 'target-loan', loanId: 'low' }, rollFreedMinimums: true },
    }, ctx2).state
    expect(selectCanReset(state, loans)).toBe(true)

    // Delete focused loan -> falls back to Save the most interest with plain-English notice;
    // on 1 remaining loan with $0 extra, dormant rollover/strategy must NOT expose Reset!
    const ctx1: SimulatorContext = { loans: [loanHigh], today: TODAY }
    state = runSync(state, { type: 'LoansUpdated', loans: [loanHigh] }, ctx1).state
    expect(state.intent.preferences.strategy).toEqual({ kind: 'auto' })
    expect(state.preferenceNotice).toContain('Save the most interest')
    expect(selectCanReset(state, [loanHigh])).toBe(false)

    // Active goal survives loan edit and re-solves cleanly; replacing portfolio resets everything.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-06' } }, ctx1).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2028-06' })
    state = runSync(state, { type: 'LoansUpdated', loans: [loanLow], replacePortfolio: true }, { loans: [loanLow], today: TODAY }).state
    expect(state.intent.goal).toEqual({ kind: 'none' })
    expect(selectCanReset(state, [loanLow])).toBe(false)

    // Removing final loan resets to clean idle.
    state = runSync(state, { type: 'OneTimeEdited', value: '100', source: 'nudge' }, { loans: [loanLow], today: TODAY }).state
    state = runSync(state, { type: 'LoansUpdated', loans: [] }, { loans: [], today: TODAY }).state
    expect(state.verified).toBeNull()
    expect(selectCanReset(state, [])).toBe(false)
  })

  it('8. isolates invalid drafts from active goals and rejects stale async generations across both stages', () => {
    const loans = [loanHigh, loanLow]
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-06' } }, ctx).state
    const verifiedBefore = state.verified

    // Typing malformed text "abc" into Monthly must NOT destroy the active goal or verified estimate.
    const invalidRes = reduceSimulator(state, { type: 'MonthlyEdited', value: 'abc', source: 'input' }, ctx)
    state = invalidRes.state
    expect(selectHasInvalidDraft(state)).toBe(true)
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2028-06' })
    expect(state.verified).toBe(verifiedBefore)

    // Starting a new goal increments generation; stale GoalResolved / ComparisonSettled are ignored.
    const req1 = reduceSimulator(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2028-01' } }, ctx)
    const gen1 = req1.state.generation
    expect(selectIsCalculating(req1.state)).toBe(true)

    const req2 = reduceSimulator(req1.state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2029-01' } }, ctx)
    const gen2 = req2.state.generation
    expect(gen2).toBeGreaterThan(gen1)

    const staleResolved = reduceSimulator(req2.state, {
      type: 'GoalResolved',
      generation: gen1,
      result: {
        status: 'found',
        extraMonthlyCents: 99_900,
        payoffDate: '2028-01-15',
        requestedGoalMonth: '2028-01',
        isCurrentMonthPayoff: false,
      },
    }, ctx)
    expect(staleResolved.state).toBe(req2.state)

    // Reset during in-flight calculation cancels worker cleanly.
    const resetRes = reduceSimulator(req2.state, { type: 'Reset' }, ctx)
    expect(resetRes.effects.some(e => e.type === 'cancel-goal-search')).toBe(true)
    expect(selectIsCalculating(resetRes.state)).toBe(false)
    expect(resetRes.state.intent.goal).toEqual({ kind: 'none' })
  })

  it('9. supports minimums-only already-on-track goals with zero extra monthly and explicit Today quote suppressing manual surplus', () => {
    const loans = [loanLow] // $3,000 @ 4.2%, $80/mo -> finishes in ~2029
    const ctx: SimulatorContext = { loans, today: TODAY }
    let state = createSimulatorState(loans, TODAY)

    // Picking a far-out date (2032-01) already met by minimums alone settles directly with solvedMonthlyCents = 0.
    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'by-month', month: '2032-01' } }, ctx).state
    expect(state.intent.goal).toEqual({ kind: 'by-month', month: '2032-01' })
    expect(selectSolvedMonthlyCents(state)).toBe(0)
    expect(state.verified?.recommendations).toBeNull()
    expect(state.verified?.goalPayoffDate).not.toBeNull()

    // Manual covering lump sum ($4,000 >= $3,000) shows $1,000 leftover; switching to Goal: Today suppresses surplus;
    // clearing Goal: Today restores $4,000 budget and $1,000 leftover!
    state = runSync(state, { type: 'OneTimeEdited', value: '4000', source: 'nudge' }, ctx).state
    expect(selectIsCoveredBudget(state)).toBe(true)
    expect(selectLeftoverCents(state)).toBe(100_000)

    state = runSync(state, { type: 'GoalRequested', goal: { kind: 'today' } }, ctx).state
    expect(selectFullPayoff(state)?.totalCents).toBe(300_000)
    expect(selectLeftoverCents(state)).toBe(0)

    state = runSync(state, { type: 'GoalCleared' }, ctx).state
    expect(selectIsCoveredBudget(state)).toBe(true)
    expect(selectLeftoverCents(state)).toBe(100_000)
  })
})
