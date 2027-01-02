import { addMonths, parseDate } from './dates'
import { balanceAtDate } from './loan'
import {
  allocateOneTimeSpillover,
  oneTimeAllocationSignature,
  oneTimePaymentAvailability,
  planToTargetedPayments,
  type OneTimePaymentPlan,
  type PlanPreferences,
} from './oneTimePayment'
import { effectivePreferences, recommendPaymentsSearch } from './paymentRecommendations'
import { payoffToday } from './payoffToday'
import { projectPortfolio, type LoanRecord } from './portfolio'
import {
  createPreparedCalendar,
  projectRecurringSummary,
  recurringPolicyKey,
  type RecurringPolicy,
} from './recurringPayments'

const MAX_MONTHLY_EXTRA_CENTS = 1_000_000_000
const DOWNWARD_NEIGHBORHOOD_CENTS = 100
const CAP_RECOVERY_SCAN_CENTS = 64
const COARSE_PROBE_COUNT = 24

export type PayoffGoalKind = 'today' | 'by-month'

export interface PayoffGoalRequest {
  readonly date: string
  readonly goalMonth: string
  readonly goalKind?: PayoffGoalKind
  readonly oneTimeCents: number
  readonly preferences?: PlanPreferences
}

export interface PayoffGoalFound {
  readonly status: 'found'
  readonly extraMonthlyCents: number
  readonly payoffDate: string
  readonly requestedGoalMonth: string
  readonly isCurrentMonthPayoff: boolean
  readonly oneTimeCents?: number
}

export type PayoffGoalOutcome =
  | PayoffGoalFound
  | { readonly status: 'impossible' }
  | { readonly status: 'not-found' }

export function goalMonthEnd(month: string): string {
  const first = parseDate(`${month}-01`)
  if (!first) throw new Error('Choose a valid payoff month.')
  const next = parseDate(addMonths(`${month}-01`, 1))!
  next.setUTCDate(next.getUTCDate() - 1)
  return next.toISOString().slice(0, 10)
}

interface FeasibilityCandidate {
  readonly oneTimePlan: OneTimePaymentPlan | null
  readonly policy: RecurringPolicy
}

function buildFeasibilityCandidates(
  loans: readonly LoanRecord[],
  oneTimeCents: number,
  date: string,
  preferences: PlanPreferences,
): FeasibilityCandidate[] {
  const sortedLoans = [...loans].sort((a, b) => a.id.localeCompare(b.id))
  const list: FeasibilityCandidate[] = []
  const seen = new Set<string>()
  const add = (oneTimePlan: OneTimePaymentPlan | null, policy: RecurringPolicy) => {
    const key = `${oneTimePlan ? oneTimeAllocationSignature(oneTimePlan) : ''}|${recurringPolicyKey(policy)}`
    if (seen.has(key)) return
    seen.add(key)
    list.push({ oneTimePlan, policy })
  }

  const { strategy } = preferences
  if (strategy.kind !== 'auto') {
    const order = strategy.kind === 'smallest-balance'
      ? { kind: 'smallest-balance' as const }
      : strategy.kind === 'target-loan'
        ? { kind: 'target-loan' as const, loanId: strategy.loanId }
        : { kind: 'highest-rate' as const }
    const oneTimePlan = oneTimeCents > 0 ? allocateOneTimeSpillover(loans, oneTimeCents, date, order) : null
    const policy: RecurringPolicy = strategy.kind === 'smallest-balance'
      ? { kind: 'smallest-balance' }
      : strategy.kind === 'target-loan'
        ? { kind: 'target-loan', loanId: strategy.loanId }
        : { kind: 'highest-rate' }
    add(oneTimePlan, policy)
    return list
  }

  // Auto: strict superset matching recommendPayments so meets() and result() agree identically.
  if (oneTimeCents === 0) {
    add(null, { kind: 'highest-rate' })
    if (loans.length >= 2) {
      add(null, { kind: 'smallest-balance' })
      for (const loan of sortedLoans) {
        add(null, { kind: 'target-loan', loanId: loan.id })
      }
    }
    return list
  }

  const highestPlan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'highest-rate' })
  add(highestPlan, { kind: 'highest-rate' })
  if (loans.length >= 2) {
    const smallestPlan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'smallest-balance' })
    add(smallestPlan, { kind: 'smallest-balance' })
    for (const loan of sortedLoans) {
      const plan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'target-loan', loanId: loan.id })
      add(plan, { kind: 'highest-rate' })
      add(plan, { kind: 'smallest-balance' })
      add(plan, { kind: 'target-loan', loanId: loan.id })
    }
  }
  return list
}

// Yield after each schedule evaluation so a worker failure can run the same
// deterministic cold search cooperatively on the main thread.
export function* payoffGoalSearch(
  loans: readonly LoanRecord[],
  request: PayoffGoalRequest,
): Generator<void, PayoffGoalOutcome> {
  if (!loans.length) return { status: 'impossible' }
  const unavailable = oneTimePaymentAvailability(loans, request.date)
  if (unavailable) throw new Error(unavailable)

  // 1. Handle explicit "Pay off today" requests BEFORE calendar deadline checks.
  if (request.goalKind === 'today') {
    const quote = payoffToday(loans, request.date)
    return {
      status: 'found',
      extraMonthlyCents: 0,
      payoffDate: request.date,
      requestedGoalMonth: request.date.slice(0, 7),
      isCurrentMonthPayoff: true,
      oneTimeCents: quote.totalCents,
    }
  }

  const deadline = goalMonthEnd(request.goalMonth)
  if (deadline < request.date) return { status: 'impossible' }

  const effPrefs = effectivePreferences(request.preferences, loans)

  // 2. Compute B directly via per-loan balanceAtDate (never capped by payoffToday's $10M limit).
  let totalBalanceToday = 0
  for (const loan of loans) {
    totalBalanceToday += balanceAtDate(loan, {
      date: loan.balanceDate,
      principalCents: loan.principalCents,
      accruedInterestCents: loan.accruedInterestCents,
    }, request.date)
  }

  // Covering lump sum for a later goal stays in regular mode (isCurrentMonthPayoff: false).
  if (request.oneTimeCents > 0 && request.oneTimeCents >= totalBalanceToday) {
    return {
      status: 'found',
      extraMonthlyCents: 0,
      payoffDate: request.date,
      requestedGoalMonth: request.goalMonth,
      isCurrentMonthPayoff: false,
    }
  }

  const prepared = createPreparedCalendar(loans)
  const candidates = buildFeasibilityCandidates(loans, request.oneTimeCents, request.date, effPrefs)

  // Deadline-truncated feasibility cache kept strictly separate from lifetime ranking.
  const feasibilityCache = new Map<number, boolean>()

  function* meets(cents: number): Generator<void, boolean> {
    const cached = feasibilityCache.get(cents)
    if (cached !== undefined) return cached
    for (const candidate of candidates) {
      const targeted = candidate.oneTimePlan ? planToTargetedPayments(candidate.oneTimePlan) : undefined
      const summary = projectRecurringSummary(loans, {
        extraMonthlyCents: cents,
        extraPayments: targeted?.length ? targeted : undefined,
        policy: candidate.policy,
        rollFreedMinimums: effPrefs.rollFreedMinimums,
        calendar: prepared,
        stopAfterDate: deadline,
      })
      const fits = Boolean(summary && summary.status === 'paid-off' && summary.payoffDate && summary.payoffDate <= deadline)
      yield
      if (fits) {
        feasibilityCache.set(cents, true)
        return true
      }
      // When cents === 0 and rollover is OFF, recurring policies cannot alter the schedule.
      if (cents === 0 && !effPrefs.rollFreedMinimums && request.oneTimeCents === 0) break
    }
    feasibilityCache.set(cents, false)
    return false
  }

  function* verifyAndBuild(cents: number): Generator<void, PayoffGoalOutcome> {
    if (cents === 0 && request.oneTimeCents === 0 && !effPrefs.rollFreedMinimums) {
      const projection = projectPortfolio(loans)?.projection
      if (projection && projection.status === 'paid-off' && projection.payoffDate <= deadline) {
        return {
          status: 'found',
          extraMonthlyCents: 0,
          payoffDate: projection.payoffDate,
          requestedGoalMonth: request.goalMonth,
          isCurrentMonthPayoff: false,
        }
      }
      return { status: 'not-found' }
    }
    const plans = (yield* recommendPaymentsSearch(
      loans,
      {
        date: request.date,
        oneTimeCents: request.oneTimeCents,
        extraMonthlyCents: cents,
        payoffBy: deadline,
        preferences: effPrefs,
      },
      () => prepared,
    )).plans
    const scenarioId = cents > 0
      ? (request.oneTimeCents > 0 ? 'combined' : 'monthly')
      : (request.oneTimeCents > 0 ? 'one-time' : 'monthly')
    const date = plans[scenarioId]?.option.payoffDate
    if (date && date <= deadline) {
      return {
        status: 'found',
        extraMonthlyCents: cents,
        payoffDate: date,
        requestedGoalMonth: request.goalMonth,
        isCurrentMonthPayoff: false,
      }
    }
    return { status: 'not-found' }
  }

  // 3. Count recurring-extra slots (N) and original scheduled minimums (M) through deadline.
  let recurringSlots = 0
  let scheduledMinimumSum = 0
  for (const slot of prepared.slots) {
    if (slot.date > deadline) break
    if (slot.extraMonthly) recurringSlots++
    for (const loanIndex of slot.loans) {
      scheduledMinimumSum += loans[loanIndex]!.monthlyPaymentCents
    }
  }

  // 4. N === 0 requires a zero-extra check without division.
  if (recurringSlots === 0) {
    const ok = yield* meets(0)
    return ok ? (yield* verifyAndBuild(0)) : { status: 'impossible' }
  }

  // 5. Mathematical zero-interest lower bound L_min; check L_min > limit BEFORE clamping.
  const appliedLumpSum = Math.min(request.oneTimeCents, totalBalanceToday)
  const rawLowerBound = Math.max(0, Math.ceil((totalBalanceToday - appliedLumpSum - scheduledMinimumSum) / recurringSlots))
  if (rawLowerBound > MAX_MONTHLY_EXTRA_CENTS) {
    return { status: 'impossible' }
  }
  const lMin = rawLowerBound

  // 6. Test meets(0) and inclusive meets(lMin) explicitly.
  if (yield* meets(0)) return yield* verifyAndBuild(0)
  if (lMin > 0 && (yield* meets(lMin))) return yield* verifyAndBuild(lMin)

  // 7. Clamped exponential bracket from lMin + binary search.
  let low = lMin
  let high = Math.min(MAX_MONTHLY_EXTRA_CENTS, Math.max(lMin + 1, 10_000))
  let bestFeasible: number | null = null

  while (true) {
    const highMeets = yield* meets(high)
    if (highMeets) {
      bestFeasible = high
      break
    }
    if (high === MAX_MONTHLY_EXTRA_CENTS) break
    low = high
    high = Math.min(MAX_MONTHLY_EXTRA_CENTS, high * 2)
  }

  if (bestFeasible !== null) {
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2)
      if (yield* meets(middle)) {
        high = middle
        bestFeasible = middle
      } else {
        low = middle
      }
    }
  } else {
    // Cap-infeasible recovery: check a bounded neighborhood below the cap (catching e.g. $9,999,999.99)
    // and a deterministic coarse grid over [lMin, cap) before declaring not-found / impossible.
    const capScanStart = Math.max(lMin, MAX_MONTHLY_EXTRA_CENTS - CAP_RECOVERY_SCAN_CENTS)
    for (let probe = MAX_MONTHLY_EXTRA_CENTS - 1; probe >= capScanStart; probe--) {
      if (yield* meets(probe)) {
        bestFeasible = probe
      }
    }
    if (bestFeasible === null && capScanStart > lMin) {
      const span = capScanStart - lMin
      for (let step = 1; step <= COARSE_PROBE_COUNT; step++) {
        const probe = lMin + Math.floor((span * step) / (COARSE_PROBE_COUNT + 1))
        if (probe > lMin && probe < capScanStart && (yield* meets(probe))) {
          bestFeasible = probe
          break
        }
      }
    }
    if (bestFeasible === null) {
      const exhaustivelyChecked = MAX_MONTHLY_EXTRA_CENTS - lMin <= CAP_RECOVERY_SCAN_CENTS
      return { status: exhaustivelyChecked ? 'impossible' : 'not-found' }
    }
    // Tighten the recovered feasible amount via one binary search on [lMin, bestFeasible].
    let recLow = lMin
    let recHigh = bestFeasible
    while (recHigh - recLow > 1) {
      const middle = Math.floor((recLow + recHigh) / 2)
      if (yield* meets(middle)) {
        recHigh = middle
        bestFeasible = middle
      } else {
        recLow = middle
      }
    }
  }

  // 8. Bounded downward neighborhood scan for potentially non-monotonic strategies (Snowball / Auto).
  // Uses a fixed deterministic evaluation budget (DOWNWARD_NEIGHBORHOOD_CENTS + COARSE_PROBE_COUNT,
  // plus at most one bounded binary refinement over [lMin, coarseHit] on a coarse hit) and guarantees
  // a verified feasible amount meeting goalMonth; at very large scales with narrow non-monotonic
  // pockets far below the bracket, the verified result may slightly exceed the global minimum.
  const mayBeNonMonotonic = effPrefs.strategy.kind === 'smallest-balance' || effPrefs.strategy.kind === 'auto'
  if (mayBeNonMonotonic && bestFeasible > lMin) {
    const scanFloor = Math.max(lMin, bestFeasible - DOWNWARD_NEIGHBORHOOD_CENTS)
    let smallestFound = bestFeasible
    for (let probe = bestFeasible - 1; probe >= scanFloor; probe--) {
      if (yield* meets(probe)) {
        smallestFound = probe
      }
    }
    bestFeasible = smallestFound

    if (scanFloor > lMin) {
      const span = scanFloor - lMin
      let coarseHit: number | null = null
      for (let step = 1; step <= COARSE_PROBE_COUNT; step++) {
        const probe = lMin + Math.floor((span * step) / (COARSE_PROBE_COUNT + 1))
        if (probe > lMin && probe < scanFloor && (yield* meets(probe))) {
          coarseHit = probe
          break
        }
      }
      if (coarseHit !== null) {
        let lo = lMin
        let hi = coarseHit
        while (hi - lo > 1) {
          const mid = Math.floor((lo + hi) / 2)
          if (yield* meets(mid)) hi = mid
          else lo = mid
        }
        bestFeasible = hi
      }
    }
  }

  return yield* verifyAndBuild(bestFeasible)
}

export function monthlyExtraForGoal(loans: readonly LoanRecord[], request: PayoffGoalRequest): PayoffGoalOutcome {
  const search = payoffGoalSearch(loans, request)
  let step = search.next()
  while (!step.done) step = search.next()
  return step.value
}
