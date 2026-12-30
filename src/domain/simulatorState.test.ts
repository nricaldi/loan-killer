import { describe, expect, it } from 'vitest'
import { recommendPayments } from './paymentRecommendations'
import type { LoanRecord } from './portfolio'
import {
  createSimulatorState,
  effectiveCents,
  loanTermsKey,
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
  type SimulatorContext,
  type SimulatorEffect,
  type SimulatorEvent,
  type SimulatorState,
} from './simulatorState'

const loanA: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Undergraduate loan',
  type: 'unsubsidized',
  principalCents: 100000,
  accruedInterestCents: 2500,
  annualRatePercent: 0,
  monthlyPaymentCents: 30000,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-02-01',
}

const loanB: LoanRecord = {
  ...loanA,
  id: 'loan-b',
  name: 'Graduate loan',
  principalCents: 50000,
  accruedInterestCents: 0,
  monthlyPaymentCents: 25000,
  nextPaymentDate: '2025-02-15',
}

const TODAY = '2025-01-01'

function goalFound(
  extraMonthlyCents: number,
  payoffDate: string,
  opts: { requestedGoalMonth?: string; isCurrentMonthPayoff?: boolean; oneTimeCents?: number } = {},
) {
  return {
    status: 'found' as const,
    extraMonthlyCents,
    payoffDate,
    requestedGoalMonth: opts.requestedGoalMonth ?? payoffDate.slice(0, 7),
    isCurrentMonthPayoff: opts.isCurrentMonthPayoff ?? (opts.oneTimeCents !== undefined),
    ...(opts.oneTimeCents !== undefined ? { oneTimeCents: opts.oneTimeCents } : {}),
  }
}

function step(
  state: SimulatorState,
  event: SimulatorEvent,
  loans: readonly LoanRecord[] = [loanA, loanB],
  today = TODAY,
  allLoanIds?: readonly string[],
) {
  const ctx: SimulatorContext = { loans, allLoanIds: allLoanIds ?? loans.map(l => l.id), today }
  return reduceSimulator(state, event, ctx)
}

function settleComparison(
  state: SimulatorState,
  effects: readonly SimulatorEffect[],
  loans: readonly LoanRecord[] = [loanA, loanB],
  today = TODAY,
) {
  const scheduled = effects.find(effect => effect.type === 'schedule-comparison')
  if (!scheduled) return state
  const recommendations = recommendPayments(scheduled.loans, scheduled.request)
  return step(state, { type: 'ComparisonSettled', generation: scheduled.generation, recommendations }, loans, today).state
}

describe('simulatorState reducer', () => {
  it('starts idle and distinguishes debounced typing, immediate nudge/toggle, and deferred dragging', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)
    expect(state.mode.kind).toBe('idle')
    expect(selectCanReset(state)).toBe(false)

    // Typing schedules debounced comparison
    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '250', source: 'input' }, loans)
    state = t.state
    expect(state.comparison).toMatchObject({ status: 'pending', scheduleMode: 'debounced' })
    expect(selectIsComparisonUpdating(state)).toBe(true)
    expect(t.effects).toContainEqual(expect.objectContaining({ type: 'schedule-comparison', scheduleMode: 'debounced' }))

    // Blur/commit flushes pending comparison to running
    t = step(state, { type: 'ComparisonFlushed' }, loans)
    state = t.state
    expect(state.comparison.status).toBe('running')
    expect(t.effects).toEqual([{ type: 'flush-comparison' }])

    // Settle comparison
    const rec = recommendPayments(loans, { oneTimeCents: 25000, extraMonthlyCents: 0, date: TODAY, rollFreedMinimums: false })
    t = step(state, { type: 'ComparisonSettled', generation: state.comparisonGeneration, recommendations: rec }, loans)
    state = t.state
    expect(state.comparison.status).toBe('idle')
    expect(state.mode.kind).toBe('regular')
    expect(selectSelectedScenario(state)).toBe('one-time')

    // Dragging defers ruler updates until DraggingChanged(false) or StopMotion
    t = step(state, { type: 'DraggingChanged', active: true }, loans)
    state = t.state
    expect(state.isDragging).toBe(true)

    t = step(state, { type: 'AmountEdited', cardId: 2, value: '100', source: 'ruler' }, loans)
    state = t.state
    expect(state.comparison).toMatchObject({ status: 'pending', scheduleMode: 'deferred' })
    expect(t.effects).toContainEqual(expect.objectContaining({ type: 'schedule-comparison', scheduleMode: 'deferred' }))

    t = step(state, { type: 'StopMotion' }, loans)
    state = t.state
    expect(state.isDragging).toBe(false)
    expect(state.comparison.status).toBe('running')
    expect(t.effects).toEqual([{ type: 'flush-comparison' }])

    // Nudge and card toggle schedule immediately
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '300', source: 'nudge' }, loans)
    state = t.state
    expect(state.comparison.status).toBe('running')
    expect(t.effects).toContainEqual(expect.objectContaining({ type: 'schedule-comparison', scheduleMode: 'immediate' }))

    t = step(state, { type: 'CardToggled', cardId: 2 }, loans)
    state = t.state
    expect(state.comparison.status).toBe('running')
    expect(t.effects).toContainEqual(expect.objectContaining({ type: 'schedule-comparison', scheduleMode: 'immediate' }))
  })

  it('ignores stale raced worker completions for both comparison and goal workers', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // Schedule comparison gen 1, then supersede with gen 2
    const t1 = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    const gen1 = t1.state.comparisonGeneration
    const t2 = step(t1.state, { type: 'AmountEdited', cardId: 1, value: '200', source: 'nudge' }, loans)
    const gen2 = t2.state.comparisonGeneration
    state = t2.state
    expect(gen2).toBeGreaterThan(gen1)

    // Stale comparison response from gen1 is ignored
    const rec1 = recommendPayments(loans, { oneTimeCents: 10000, extraMonthlyCents: 0, date: TODAY, rollFreedMinimums: false })
    const staleComp = step(state, { type: 'ComparisonSettled', generation: gen1, recommendations: rec1 }, loans)
    expect(staleComp.state).toBe(state)
    expect(staleComp.state.comparison.status).toBe('running')

    // Stale error from gen1 is ignored
    const staleErr = step(state, { type: 'ComparisonFailed', generation: gen1, message: 'Old error' }, loans)
    expect(staleErr.state).toBe(state)
    expect(staleErr.state.errors).toEqual({})

    // Matching gen2 settles
    const rec2 = recommendPayments(loans, { oneTimeCents: 20000, extraMonthlyCents: 0, date: TODAY, rollFreedMinimums: false })
    state = step(state, { type: 'ComparisonSettled', generation: gen2, recommendations: rec2 }, loans).state
    expect(state.comparison.status).toBe('idle')
    expect(state.lastValidRequest?.oneTimeCents).toBe(20000)

    // Start goal search, then cancel it by editing amount; late GoalResolved/GoalFailed must be ignored
    const goalStart = step(state, { type: 'GoalRequested', month: '2025-03' }, loans)
    const goalGen = goalStart.state.goalGeneration
    expect(selectIsGoalBusy(goalStart.state)).toBe(true)

    const canceled = step(goalStart.state, { type: 'AmountEdited', cardId: 1, value: '0', source: 'nudge' }, loans)
    expect(canceled.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    expect(selectIsGoalBusy(canceled.state)).toBe(false)

    const lateResolve = step(canceled.state, {
      type: 'GoalResolved',
      generation: goalGen,
      result: goalFound(99900, '2025-03-01'),
    }, loans)
    expect(lateResolve.state).toBe(canceled.state)

    const lateFail = step(canceled.state, {
      type: 'GoalFailed',
      generation: goalGen,
      message: 'Too late',
    }, loans)
    expect(lateFail.state).toBe(canceled.state)
  })

  it('preserves accepted goal deadline when a replacement goal fails before the first recommendation settles', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // Goal A requested & resolved; comparison stays running (unsettled)
    const g1 = step(state, { type: 'GoalRequested', month: '2025-03' }, loans)
    const g1Resolved = step(g1.state, {
      type: 'GoalResolved',
      generation: g1.state.goalGeneration,
      result: goalFound(10000, '2025-03-15'),
    }, loans)
    state = g1Resolved.state
    expect(state.comparison.status).toBe('running')
    expect(state.acceptedGoal).toEqual({
      oneTimeCents: 0,
      extraMonthlyCents: 10000,
      payoffBy: '2025-03-31',
      requestedGoalMonth: '2025-03',
      preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
    })
    expect(g1Resolved.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: '2025-03-31' }),
    }))

    // Before comparison settles, user requests Goal B, which fails
    const g2 = step(state, { type: 'GoalRequested', month: '2025-02' }, loans)
    expect(g2.effects).toContainEqual({ type: 'cancel-comparison' })
    expect(g2.effects).not.toContainEqual(expect.objectContaining({ type: 'cancel-goal-search' }))

    const g2Failed = step(g2.state, {
      type: 'GoalFailed',
      generation: g2.state.goalGeneration,
      message: 'This date cannot be reached.',
    }, loans)
    expect(selectGoalStatus(g2Failed.state)).toBe('This date cannot be reached.')
    expect(g2Failed.state.goalMonth).toBe('2025-03')
    expect(g2Failed.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: '2025-03-31' }),
    }))
  })

  it('clears accepted goal on ScenarioSelected while keeping recommendations mounted during recalculation', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)

    t = step(state, { type: 'GoalRequested', month: '2025-03' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(10000, '2025-03-15'),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.lastValidRequest?.payoffBy).toBe('2025-03-31')
    expect(selectActiveRecommendation(state)).not.toBeNull()

    // Select 'monthly': clears goal & payoffBy, keeps existing recommendations mounted while running
    t = step(state, { type: 'ScenarioSelected', scenario: 'monthly' }, loans)
    state = t.state
    expect(state.acceptedGoal).toBeNull()
    expect(state.goalMonth).toBe('')
    expect(state.lastValidRequest?.payoffBy).toBeUndefined()
    expect(selectSelectedScenario(state)).toBe('monthly')
    expect(selectActiveRecommendation(state)).not.toBeNull()
    expect(selectIsComparisonUpdating(state)).toBe(true)
    expect(selectIsGoalBusy(state)).toBe(false)
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: undefined }),
    }))

    // Subsequent failed goal must NOT restore the cleared deadline
    state = settleComparison(state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-02' }, loans)
    t = step(t.state, { type: 'GoalFailed', generation: t.state.goalGeneration }, loans)
    expect(t.state.goalMonth).toBe('')
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: undefined }),
    }))
  })

  it('restarts goal search when midnight rolls over before GoalResolved arrives', () => {
    const loans = [loanA]
    let state = createSimulatorState(loans, '2025-01-01')
    const g1 = step(state, { type: 'GoalRequested', month: '2025-03' }, loans, '2025-01-01')
    state = g1.state

    const rollover = step(state, {
      type: 'GoalResolved',
      generation: state.goalGeneration,
      result: goalFound(5000, '2025-03-01'),
    }, loans, '2025-01-02')

    expect(selectIsGoalBusy(rollover.state)).toBe(true)
    expect(rollover.effects).toContainEqual(expect.objectContaining({
      type: 'start-goal-search',
      request: expect.objectContaining({ date: '2025-01-02', goalMonth: '2025-03' }),
    }))
  })

  it('preserves goal deadline on loan rename and zero-change toggle, but clears it on loan term edits', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-04' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, '2025-04-01'),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('2025-04')

    // Zero-change toggle (monthly is 0.00) keeps goal
    t = step(state, { type: 'CardToggled', cardId: 2 }, loans)
    state = t.state
    expect(state.goalMonth).toBe('2025-04')
    expect(state.acceptedGoal?.payoffBy).toBe('2025-04-30')

    // Loan rename (same terms) preserves goal and payoffBy
    const renamed = [{ ...loanA, name: 'Renamed' }, loanB]
    t = step(state, { type: 'LoansUpdated', loans: renamed }, renamed)
    state = settleComparison(t.state, t.effects, renamed)
    expect(state.goalMonth).toBe('2025-04')
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: '2025-04-30' }),
    }))

    // Loan term edit clears accepted goal and payoffBy
    const edited = [{ ...loanA, principalCents: 110000 }, loanB]
    t = step(state, { type: 'LoansUpdated', loans: edited }, edited)
    expect(t.state.goalMonth).toBe('')
    expect(t.state.acceptedGoal).toBeNull()
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ payoffBy: undefined }),
    }))
  })

  it('handles full-payoff-goal lifecycle: snapshot, toggle suspend/restore, invalid monthly auto-refresh, hide/show loans, $10M overflow, and escape', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)

    // Current-month goal enters full-payoff-goal and snapshots $100
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    state = t.state
    expect(state.mode.kind).toBe('full-payoff-goal')
    expect(selectFullPayoffSource(state)).toBe('goal')
    expect(selectFullPayoff(state)?.totalCents).toBe(152500)
    expect(effectiveCents(state.cards, 'one-time')).toBe(152500)

    // Toggling one-time OFF suspends quote while keeping full-payoff-goal & snapshot
    t = step(state, { type: 'CardToggled', cardId: 1 }, loans)
    state = t.state
    expect(state.mode.kind).toBe('full-payoff-goal')
    expect(selectFullPayoff(state)).toBeNull()

    // Toggling one-time back ON restores quote
    t = step(state, { type: 'CardToggled', cardId: 1 }, loans)
    state = t.state
    expect(selectFullPayoff(state)?.totalCents).toBe(152500)

    // Invalid monthly draft + loan edit refreshes auto quote while keeping invalid state
    t = step(state, { type: 'AmountEdited', cardId: 2, value: 'bad', source: 'input' }, loans)
    state = t.state
    expect(selectHasInvalidDraft(state)).toBe(true)

    const biggerLoans = [{ ...loanA, principalCents: 120000 }, loanB]
    t = step(state, { type: 'LoansUpdated', loans: biggerLoans }, biggerLoans)
    state = t.state
    expect(selectHasInvalidDraft(state)).toBe(true)
    expect(effectiveCents(state.cards, 'one-time')).toBe(172500)
    expect(selectFullPayoff(state)?.totalCents).toBe(172500)

    // Fix monthly back to 0
    t = step(state, { type: 'AmountEdited', cardId: 2, value: '0', source: 'nudge' }, biggerLoans)
    state = t.state
    expect(selectHasInvalidDraft(state)).toBe(false)
    expect(selectFullPayoff(state)?.totalCents).toBe(172500)

    // Hiding all loans clears quote but keeps preFullPayoff snapshot; showing loans restores quote
    t = step(state, { type: 'LoansUpdated', loans: [] }, [])
    state = t.state
    expect(state.mode.kind).toBe('full-payoff-goal')
    expect(selectFullPayoff(state)).toBeNull()

    t = step(state, { type: 'LoansUpdated', loans: biggerLoans }, biggerLoans)
    state = t.state
    expect(selectFullPayoff(state)?.totalCents).toBe(172500)

    // Escaping to a later month restores preFullPayoff snapshot ($100)
    t = step(state, { type: 'GoalRequested', month: '2025-04' }, biggerLoans)
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'start-goal-search',
      request: expect.objectContaining({ oneTimeCents: 10000 }),
    }))
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(5000, '2025-04-01'),
    }, biggerLoans)
    state = settleComparison(t.state, t.effects, biggerLoans)
    expect(state.mode.kind).toBe('regular')
    expect(effectiveCents(state.cards, 'one-time')).toBe(10000)

    // Re-enter full payoff, then trigger >$10M loan edit to verify snapshot restore and error message
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, biggerLoans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 172500 }),
    }, biggerLoans)
    state = t.state
    const hugeLoans = [{ ...loanA, principalCents: 1_000_000_000 }, { ...loanB, principalCents: 100_000 }]
    t = step(state, { type: 'LoansUpdated', loans: hugeLoans }, hugeLoans)
    state = t.state
    expect(state.mode.kind).toBe('regular')
    expect(effectiveCents(state.cards, 'one-time')).toBe(10000)
    expect(effectiveCents(state.cards, 'monthly')).toBe(5000)
    expect(selectGoalStatus(state)).toContain('supported one-time payment limit')
  })

  it('handles plan preferences: $0-extra rollover, strategy notices, single-loan retention, hidden/deleted target fallback, invalid-draft normalization, and early-goal copy', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // 1. Applying unchanged default preferences is a strict no-op
    let t = step(state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false } }, loans)
    expect(t.state).toBe(state)
    expect(t.effects).toEqual([])

    // 2. Enabling rollover at $0/$0 activates a regular monthly (pure rollover) plan and enables Reset
    t = step(state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true } }, loans)
    expect(selectCanReset(t.state)).toBe(true)
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 0, extraMonthlyCents: 0, rollFreedMinimums: true }),
    }))
    state = settleComparison(t.state, t.effects, loans)
    expect(state.mode.kind).toBe('regular')
    expect(selectSelectedScenario(state)).toBe('monthly')

    // 3. Goal already satisfied earlier at $0 extra preserves requestedGoalMonth and sets $0 early-goal notice
    t = step(state, { type: 'GoalRequested', month: '2025-08' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, '2025-04-01', { requestedGoalMonth: '2025-08', isCurrentMonthPayoff: false }),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('2025-08')
    expect(state.earlyGoalNotice).toBe('Your plan already finishes in April 2025. No additional monthly payment is needed for this goal.')

    // 4. Positive-extra earlier payoff uses separate copy without claiming $0 needed
    t = step(state, { type: 'GoalRequested', month: '2025-05' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(5000, '2025-04-01', { requestedGoalMonth: '2025-05', isCurrentMonthPayoff: false }),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('2025-05')
    expect(state.earlyGoalNotice).toBe('Your projected payoff is April 2025, ahead of your May 2025 goal.')

    // 5. Changing strategy while an accepted goal exists clears goal and explains amounts stayed the same
    t = step(state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true } }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('')
    expect(state.acceptedGoal).toBeNull()
    expect(state.earlyGoalNotice).toBe('')
    expect(state.preferenceNotice).toContain('Strategy changed. Your payment amounts stayed the same.')

    // 6. Hiding down to 1 loan retains stored Snowball + rollover preference while making effective prefs Auto/OFF;
    //    re-including the 2nd loan reactivates them!
    t = step(state, { type: 'LoansUpdated', loans: [loanA] }, [loanA], TODAY, [loanA.id, loanB.id])
    expect(t.state.preferences).toEqual({ strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true })
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({
        rollFreedMinimums: false,
        preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: false },
      }),
    }))
    state = settleComparison(t.state, t.effects, [loanA])

    t = step(state, { type: 'LoansUpdated', loans }, loans, TODAY, [loanA.id, loanB.id])
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({
        rollFreedMinimums: true,
        preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true },
      }),
    }))
    state = settleComparison(t.state, t.effects, loans)

    // 7. Pinning a target loan, then hiding it while a draft is invalid -> switches to Auto with excluded notice
    //    and invalid-draft fallback MUST NOT resurrect the excluded target!
    t = step(state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'target-loan', loanId: 'loan-b' }, rollFreedMinimums: true } }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'AmountEdited', cardId: 1, value: 'bad', source: 'input' }, loans)
    state = t.state

    const loanC: LoanRecord = { ...loanB, id: 'loan-c', name: 'Loan C' }
    t = step(state, { type: 'LoansUpdated', loans: [loanA, loanC] }, [loanA, loanC], TODAY, [loanA.id, loanB.id, loanC.id])
    expect(t.state.preferences.strategy).toEqual({ kind: 'auto' })
    expect(t.state.preferenceNotice).toBe('Your target loan is excluded. Switched to Auto.')
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({
        preferences: { strategy: { kind: 'auto' }, rollFreedMinimums: true },
      }),
    }))

    // 8. Deleting a pinned target loan produces the removal notice
    state = createSimulatorState([loanA, loanB, loanC], TODAY)
    t = step(state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'target-loan', loanId: 'loan-b' }, rollFreedMinimums: false } }, [loanA, loanB, loanC])
    state = t.state
    t = step(state, { type: 'LoansUpdated', loans: [loanA, loanC] }, [loanA, loanC], TODAY, [loanA.id, loanC.id])
    expect(t.state.preferences.strategy).toEqual({ kind: 'auto' })
    expect(t.state.preferenceNotice).toBe('Your target loan was removed. Switched to Auto.')

    // 9. Changing preferences while an active current-month full-payoff quote is displayed preserves quote & snapshot,
    //    suppresses the generic notice, AND cancels any in-flight goal search started under the old strategy (S2).
    state = createSimulatorState(loans, TODAY)
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    state = t.state
    expect(state.mode.kind).toBe('full-payoff-goal')

    // Start a later goal search while the current-month quote is active, then change strategy before it settles
    t = step(state, { type: 'GoalRequested', month: '2025-04' }, loans)
    const oldGoalGen = t.state.goalGeneration
    expect(selectIsGoalBusy(t.state)).toBe(true)
    t = step(t.state, { type: 'PlanPreferencesApplied', preferences: { strategy: { kind: 'smallest-balance' }, rollFreedMinimums: true } }, loans)
    expect(t.state.mode.kind).toBe('full-payoff-goal')
    expect(selectFullPayoff(t.state)?.totalCents).toBe(152500)
    expect(t.state.preferenceNotice).toBe('')
    expect(selectIsGoalBusy(t.state)).toBe(false)
    expect(t.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    if (t.state.mode.kind === 'full-payoff-goal') {
      expect(t.state.mode.preFullPayoff?.oneTimeAmount).toBe('100')
    }
    // Stale GoalResolved from oldGoalGen must be ignored
    const staleAfterPref = step(t.state, {
      type: 'GoalResolved',
      generation: oldGoalGen,
      result: goalFound(5000, '2025-04-01', { requestedGoalMonth: '2025-04', isCurrentMonthPayoff: false }),
    }, loans)
    expect(staleAfterPref.state).toBe(t.state)

    // 10. Reset restores Auto, rollover OFF, clears notices, and returns to idle
    t = step(t.state, { type: 'Reset' }, loans)
    expect(t.state.mode.kind).toBe('idle')
    expect(t.state.preferences).toEqual({ strategy: { kind: 'auto' }, rollFreedMinimums: false })
    expect(t.state.preferenceNotice).toBe('')
    expect(t.state.earlyGoalNotice).toBe('')
    expect(selectCanReset(t.state)).toBe(false)
  })

  it('retains lastValidRequest amounts and selected scenario on loan edit when a draft is invalid', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'AmountEdited', cardId: 2, value: '50', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'ScenarioSelected', scenario: 'monthly' }, loans)
    state = t.state

    // Invalid monthly + unsettled pending one-time edit
    t = step(state, { type: 'AmountEdited', cardId: 2, value: 'bad', source: 'input' }, loans)
    t = step(t.state, { type: 'AmountEdited', cardId: 1, value: '400', source: 'input' }, loans)
    state = t.state

    // Loan edit falls back to lastValidRequest (100/50) and preserves 'monthly'
    const renamed = [{ ...loanA, name: 'Renamed' }, loanB]
    t = step(state, { type: 'LoansUpdated', loans: renamed }, renamed)
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 10000, extraMonthlyCents: 5000 }),
    }))
    state = settleComparison(t.state, t.effects, renamed)
    expect(selectSelectedScenario(state)).toBe('monthly')
    expect(state.lastValidRequest?.oneTimeCents).toBe(10000)
  })

  it('cancels in-flight workers and resets all simulator state on Reset', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)
    state = step(state, { type: 'AmountEdited', cardId: 1, value: '300', source: 'input' }, loans).state
    state = step(state, { type: 'GoalRequested', month: '2025-03' }, loans).state
    expect(selectIsGoalBusy(state)).toBe(true)

    const reset = step(state, { type: 'Reset' }, loans)
    expect(reset.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    expect(reset.state.mode.kind).toBe('idle')
    expect(reset.state.goalSearch.status).toBe('idle')
    expect(reset.state.comparison.status).toBe('idle')
    expect(reset.state.cards.every(card => card.enabled && card.amount === '0')).toBe(true)
    expect(selectCanReset(reset.state)).toBe(false)
  })

  it('handles GoalError, invalid replacement goal while busy, unchanged amount during/outside goal, and SubmitRequested', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // Set up an active goal first
    let t = step(state, { type: 'GoalRequested', month: '2025-03' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(10000, '2025-03-15'),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('2025-03')

    // Zero-focus empty string edit ('0' -> '') does not cancel active goal or schedule comparison
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '', source: 'input' }, loans)
    expect(t.effects).toEqual([])
    expect(t.state.goalMonth).toBe('2025-03')
    state = t.state

    // GoalError while idle preserves goalMonth and records status
    t = step(state, { type: 'GoalError', message: 'Choose this month or later.' }, loans)
    expect(t.state.goalMonth).toBe('2025-03')
    expect(selectGoalStatus(t.state)).toBe('Choose this month or later.')
    expect(t.effects).toEqual([])

    // Pending amount + active goal + out-of-range replacement goal restores comparison for pending amount
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '300', source: 'input' }, loans)
    t = step(t.state, { type: 'GoalRequested', month: '2025-03' }, loans)
    const outOfRange = step(t.state, { type: 'GoalRequested', month: '2024-12' }, loans)
    expect(outOfRange.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    expect(selectGoalStatus(outOfRange.state)).toBe('Choose this month or later.')
    expect(outOfRange.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 30000 }),
    }))

    // Re-entering same effective amount while goal is busy cancels goal and restores comparison
    t = step(outOfRange.state, { type: 'GoalRequested', month: '2025-03' }, loans)
    const sameAmountCancel = step(t.state, { type: 'AmountEdited', cardId: 1, value: '300', source: 'input' }, loans)
    expect(sameAmountCancel.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    expect(sameAmountCancel.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 30000 }),
    }))

    // GoalError while busy terminates worker and restores comparison
    t = step(sameAmountCancel.state, { type: 'GoalRequested', month: '2025-03' }, loans)
    const busyError = step(t.state, { type: 'GoalError', message: 'Out of range.' }, loans)
    expect(busyError.effects).toContainEqual({ type: 'cancel-goal-search', terminateWorker: true })
    expect(busyError.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 30000 }),
    }))

    // SubmitRequested focuses first error on invalid draft and runs immediately on valid draft
    const invalidState = step(busyError.state, { type: 'AmountEdited', cardId: 1, value: '-5', source: 'input' }, loans).state
    const submitInvalid = step(invalidState, { type: 'SubmitRequested' }, loans)
    expect(submitInvalid.effects).toContainEqual({ type: 'focus-first-error' })
    expect(selectHasInvalidDraft(submitInvalid.state)).toBe(true)

    const validPending = step(submitInvalid.state, { type: 'AmountEdited', cardId: 1, value: '200', source: 'input' }, loans).state
    const submitValid = step(validPending, { type: 'SubmitRequested' }, loans)
    expect(submitValid.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      scheduleMode: 'immediate',
      request: expect.objectContaining({ oneTimeCents: 20000 }),
    }))
  })

  it('keeps excluded lump sum disabled when escaping suspended full-payoff-goal and clears preFullPayoff on non-current covering goal', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // Enter current-month full payoff from $100, disable one-time, then solve a later month
    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    state = t.state
    state = step(state, { type: 'CardToggled', cardId: 1 }, loans).state

    t = step(state, { type: 'GoalRequested', month: '2025-04' }, loans)
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'start-goal-search',
      request: expect.objectContaining({ oneTimeCents: 0 }),
    }))
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(5000, '2025-04-01'),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.mode.kind).toBe('regular')
    expect(state.cards.find(c => c.kind === 'one-time')).toEqual({ id: 1, kind: 'one-time', amount: '100', enabled: false })

    // Covering lump sum ($2000) -> current month -> later month clears preFullPayoff so loan rename preserves 2000.00
    state = createSimulatorState(loans, TODAY)
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '2000', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    state = t.state
    t = step(state, { type: 'GoalRequested', month: '2025-04' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { requestedGoalMonth: '2025-04', isCurrentMonthPayoff: false }),
    }, loans)
    state = t.state
    expect(state.mode.kind).toBe('regular')
    expect(state.cards.find(c => c.kind === 'one-time')?.amount).toBe('2000')

    const renamed = [{ ...loanA, name: 'Renamed' }, loanB]
    state = step(state, { type: 'LoansUpdated', loans: renamed }, renamed).state
    expect(state.cards.find(c => c.kind === 'one-time')?.amount).toBe('2000')
  })

  it('refreshes overdue payment dates cleanly after midnight on goal abort, goal request with pending comparison, and Reset', () => {
    const loans = [loanA]
    const overdueDay = '2025-03-01' // past loanA.nextPaymentDate ('2025-02-01')

    // S2: Aborting a goal after midnight runs evaluateComparison, refreshing paymentDate and surfacing overdue error
    let state = createSimulatorState(loans, TODAY)
    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans, TODAY)
    state = settleComparison(t.state, t.effects, loans, TODAY)
    t = step(state, { type: 'GoalRequested', month: '2025-03' }, loans, TODAY)
    t = step(t.state, { type: 'GoalFailed', generation: t.state.goalGeneration, message: 'Unavailable' }, loans, overdueDay)
    expect(t.state.paymentDate).toBe(overdueDay)
    expect(t.state.errors.general).toContain('next payment date is in the past')

    // S3: Goal requested after midnight with a pending previous-day comparison cancels the pending comparison and dates the search today
    state = createSimulatorState(loans, TODAY)
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '200', source: 'input' }, loans, TODAY)
    expect(t.state.comparison.status).toBe('pending')
    t = step(t.state, { type: 'GoalRequested', month: '2025-04' }, loans, overdueDay)
    expect(t.effects).toContainEqual({ type: 'cancel-comparison' })
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'start-goal-search',
      request: expect.objectContaining({ date: overdueDay }),
    }))
    // When that search fails, restoreComparisonAfterGoalAbort reports the overdue date
    t = step(t.state, { type: 'GoalFailed', generation: t.state.goalGeneration, message: 'Overdue' }, loans, overdueDay)
    expect(t.state.paymentDate).toBe(overdueDay)
    expect(t.state.errors.general).toContain('next payment date is in the past')

    // S4: Reset after midnight refreshes paymentDate when loans exist and effective amounts changed,
    // but leaves paymentDate unchanged when both effective amounts were already zero
    state = createSimulatorState(loans, TODAY)
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, loans, TODAY)
    state = settleComparison(t.state, t.effects, loans, TODAY)
    t = step(state, { type: 'Reset' }, loans, overdueDay)
    expect(t.state.paymentDate).toBe(overdueDay)

    state = createSimulatorState(loans, TODAY)
    t = step(state, { type: 'CardToggled', cardId: 1 }, loans, TODAY)
    t = step(t.state, { type: 'Reset' }, loans, overdueDay)
    expect(t.state.paymentDate).toBe(TODAY)

    // S5 & S6: Anchor date stays stable across amount edits (preventing mid-drag DateRuler resets after midnight)
    // and refreshes on LoansUpdated; requesting the previous month still shown by DateRuler cancels a pending comparison
    const laterLoan = { ...loanA, nextPaymentDate: '2025-05-01' }
    state = createSimulatorState([laterLoan], '2025-01-31')
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '200', source: 'input' }, [laterLoan], '2025-01-31')
    expect(t.state.comparison.status).toBe('pending')
    t = step(t.state, { type: 'AmountEdited', cardId: 1, value: '250', source: 'ruler' }, [laterLoan], '2025-02-01')
    expect(t.state.paymentDate).toBe('2025-02-01')
    expect(t.state.anchorDate).toBe('2025-01-31')
    t = step(t.state, { type: 'GoalRequested', month: '2025-01' }, [laterLoan], '2025-02-01')
    expect(t.effects).toContainEqual({ type: 'cancel-comparison' })
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'start-goal-search',
      request: expect.objectContaining({ date: '2025-02-01', goalMonth: '2025-01' }),
    }))
    t = step(t.state, { type: 'LoansUpdated', loans: [laterLoan] }, [laterLoan], '2025-02-01')
    expect(t.state.anchorDate).toBe('2025-02-01')

    // S7: Name-only loan update after month rollover that changes an auto-payoff amount clears the stale goalMonth while keeping preFullPayoff
    const interestLoan = { ...loanA, annualRatePercent: 12, nextPaymentDate: '2025-05-01' }
    state = createSimulatorState([interestLoan], '2025-01-31')
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '100', source: 'nudge' }, [interestLoan], '2025-01-31')
    state = settleComparison(t.state, t.effects, [interestLoan], '2025-01-31')
    t = step(state, { type: 'GoalRequested', month: '2025-01' }, [interestLoan], '2025-01-31')
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, '2025-01-31', { oneTimeCents: 103486 }),
    }, [interestLoan], '2025-01-31')
    state = t.state
    expect(state.goalMonth).toBe('2025-01')
    const renamedInterestLoan = { ...interestLoan, name: 'Renamed' }
    t = step(state, { type: 'LoansUpdated', loans: [renamedInterestLoan] }, [renamedInterestLoan], '2025-02-01')
    expect(t.state.goalMonth).toBe('')
    expect(t.state.mode.kind).toBe('full-payoff-goal')
    if (t.state.mode.kind === 'full-payoff-goal') {
      expect(t.state.mode.preFullPayoff?.oneTimeAmount).toBe('100')
    }
  })

  it('invalidates accepted goal when only nominal dueDay changes on a clamped date', () => {
    const clamped31 = { ...loanA, balanceDate: '2025-02-15', nextPaymentDate: '2025-02-28', dueDay: 31 }
    const clamped28 = { ...clamped31, dueDay: 28 }
    expect(loanTermsKey([clamped31])).not.toBe(loanTermsKey([clamped28]))
    let state = createSimulatorState([clamped31], '2025-02-15')
    let t = step(state, { type: 'GoalRequested', month: '2026-06' }, [clamped31], '2025-02-15')
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(15_000, '2026-05-31', { requestedGoalMonth: '2026-06' }),
    }, [clamped31], '2025-02-15')
    state = t.state
    expect(state.acceptedGoal).not.toBeNull()
    t = step(state, { type: 'LoansUpdated', loans: [clamped28] }, [clamped28], '2025-02-15')
    expect(t.state.acceptedGoal).toBeNull()
  })

  it('exits full-payoff-goal on a valid manual lump-sum edit so later monthly extra restores comparison options (S9)', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)
    let t = step(state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    state = t.state
    expect(state.mode.kind).toBe('full-payoff-goal')

    // Editing lump sum upward exits goal mode into regular spillover recommendations
    t = step(state, { type: 'AmountEdited', cardId: 1, value: '1600', source: 'input' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.mode.kind).toBe('regular')
    expect(selectRecommendations(state)?.plans['one-time']?.oneTimePlan.allPaidOffToday).toBe(true)

    // Adding $100/mo produces combined + monthly recommendations for Compare payment options
    t = step(state, { type: 'AmountEdited', cardId: 2, value: '100', source: 'input' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.mode.kind).toBe('regular')
    expect(selectRecommendations(state)?.plans.combined).toBeDefined()
    expect(selectRecommendations(state)?.plans.monthly).toBeDefined()
  })

  it('clears a payoff date goal while preserving one-time extra and restoring pre-full-payoff state', () => {
    const loans = [loanA, loanB]
    let state = createSimulatorState(loans, TODAY)

    // Set $200 one-time, then apply a regular target-date goal
    let t = step(state, { type: 'AmountEdited', cardId: 1, value: '200', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    t = step(state, { type: 'GoalRequested', month: '2025-04' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(12_000, '2025-04-15', { requestedGoalMonth: '2025-04' }),
    }, loans)
    state = settleComparison(t.state, t.effects, loans)
    expect(state.goalMonth).toBe('2025-04')

    // Clearing the goal resets the date-driven monthly amount to 0 while preserving $200 one-time
    t = step(state, { type: 'GoalCleared' }, loans)
    expect(t.state.goalMonth).toBe('')
    expect(t.state.acceptedGoal).toBeNull()
    expect(t.state.cards.find(c => c.kind === 'one-time')?.amount).toBe('200')
    expect(t.state.cards.find(c => c.kind === 'monthly')?.amount).toBe('0')
    expect(t.effects).toContainEqual(expect.objectContaining({
      type: 'schedule-comparison',
      request: expect.objectContaining({ oneTimeCents: 20_000, extraMonthlyCents: 0 }),
    }))

    // Clearing a current-month full-payoff goal restores the prior one-time amount
    t = step(t.state, { type: 'GoalRequested', month: '2025-01' }, loans)
    t = step(t.state, {
      type: 'GoalResolved',
      generation: t.state.goalGeneration,
      result: goalFound(0, TODAY, { oneTimeCents: 152500 }),
    }, loans)
    expect(t.state.mode.kind).toBe('full-payoff-goal')

    const clearedFull = step(t.state, { type: 'GoalCleared' }, loans)
    expect(clearedFull.state.mode.kind).toBe('regular')
    expect(clearedFull.state.goalMonth).toBe('')
    expect(clearedFull.state.cards.find(c => c.kind === 'one-time')?.amount).toBe('200')
    expect(clearedFull.state.cards.find(c => c.kind === 'monthly')?.amount).toBe('0')

    // GoalCleared without an active goal preserves manual monthly amounts and clears failed goal errors (S2, S7)
    t = step(clearedFull.state, { type: 'AmountEdited', cardId: 2, value: '75', source: 'nudge' }, loans)
    state = settleComparison(t.state, t.effects, loans)
    const noopClear = step(state, { type: 'GoalCleared' }, loans)
    expect(noopClear.state.cards.find(c => c.kind === 'monthly')?.amount).toBe('75')
    expect(noopClear.effects).toEqual([])

    const failed = step(state, { type: 'GoalError', message: 'Try a later month.' }, loans)
    expect(selectGoalStatus(failed.state)).toBe('Try a later month.')
    const clearedErr = step(failed.state, { type: 'GoalCleared' }, loans)
    expect(selectGoalStatus(clearedErr.state)).toBe('')
    expect(clearedErr.state.cards.find(c => c.kind === 'monthly')?.amount).toBe('75')
  })
})
