import { daysBetween } from './dates'
import { balanceAtDate } from './loan'
import {
  allocateOneTimeSpillover,
  oneTimeAllocationSignature,
  oneTimePaymentAvailability,
  planToTargetedPayments,
  type OneTimePaymentComparison,
  type OneTimePaymentPlan,
  type OneTimeSpilloverOrder,
  type PlanPreferences,
  type StrategyPreference,
} from './oneTimePayment'
import {
  buildPaymentScenario,
  type ExtraScenarioId,
  type PaymentScenarios,
  type StrategyProjection,
} from './paymentScenarios'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from './portfolio'
import {
  createPreparedCalendar,
  materializeRecurringProjection,
  projectRecurringSummary,
  recurringPolicyKey,
  recurringStartDate,
  strategyNames,
  type PreparedCalendar,
  type ProjectionSummary,
  type RecurringExtraEvent,
  type RecurringPolicy,
  type RepaymentStrategy,
  type SameDayScheduledPayment,
} from './recurringPayments'

export interface OneTimeEffectSummary {
  appliedCents: number
  principalPaidCents: number
  interestPaidCents: number
  unusedCents: number
}

export interface RecommendedOption {
  loanId: string
  loanName: string
  strategy: RepaymentStrategy
  recurringPolicy?: RecurringPolicy
  oneTimeOrder?: OneTimeSpilloverOrder
  interestCents: number | null
  payoffDate: string | null
  allocationHash?: string
  oneTimeEffect?: OneTimeEffectSummary
}

export interface AutoBenchmark {
  readonly option: RecommendedOption
  readonly portfolio: PortfolioProjection
  readonly oneTimePlan: OneTimePaymentPlan
  readonly recurringExtraEvents: readonly RecurringExtraEvent[]
  readonly firstMonthlyPayments: readonly { loanId: string; loanName: string; amountCents: number }[]
}

export interface PaymentRecommendation {
  result: PaymentScenarios
  option: RecommendedOption
  alternatives: RecommendedOption[]
  fastestAlternative: RecommendedOption | null
  tied: boolean
  payoffBy?: string
  firstMonthlyPayments: { loanId: string; loanName: string; amountCents: number }[]
  preferences: PlanPreferences
  oneTimePlan: OneTimePaymentPlan
  recurringExtraEvents: readonly RecurringExtraEvent[]
  sameDayScheduledPayments: readonly SameDayScheduledPayment[]
  autoBenchmark: AutoBenchmark | null
}

export interface PaymentRecommendations {
  plans: Partial<Record<ExtraScenarioId, PaymentRecommendation>>
}

export interface RecommendationRequest {
  oneTimeCents: number
  extraMonthlyCents: number
  date: string
  payoffBy?: string
  rollFreedMinimums?: boolean
  preferences?: PlanPreferences
}

export function normalizePlanPreferences(
  preferences: PlanPreferences | undefined,
  includedLoans: readonly LoanRecord[],
): PlanPreferences {
  const base = preferences ?? { strategy: { kind: 'auto' } as StrategyPreference, rollFreedMinimums: false }
  if (base.strategy.kind === 'target-loan') {
    const targetId = base.strategy.loanId
    if (!includedLoans.some((loan) => loan.id === targetId)) {
      return { strategy: { kind: 'auto' }, rollFreedMinimums: base.rollFreedMinimums }
    }
  }
  return base
}

export function effectivePreferences(
  preferences: PlanPreferences | undefined,
  includedLoans: readonly LoanRecord[],
): PlanPreferences {
  const normalized = normalizePlanPreferences(preferences, includedLoans)
  if (includedLoans.length < 2) {
    return { strategy: { kind: 'auto' }, rollFreedMinimums: false }
  }
  return normalized
}

export function compareRecommendedOptions(left: RecommendedOption, right: RecommendedOption): number {
  if (left.interestCents !== null && right.interestCents === null) return -1
  if (left.interestCents === null && right.interestCents !== null) return 1
  return (left.interestCents !== null && right.interestCents !== null
    ? left.interestCents - right.interestCents || (left.payoffDate ?? '').localeCompare(right.payoffDate ?? '')
    : 0)
    || left.loanId.localeCompare(right.loanId)
    || (left.strategy === right.strategy ? 0 : left.strategy === 'highest-rate' ? -1 : 1)
}

interface CandidateSpec {
  readonly oneTimeOrder: OneTimeSpilloverOrder
  readonly oneTimePlan: OneTimePaymentPlan
  readonly recurringPolicy: RecurringPolicy
  readonly primaryLoanId: string
  readonly primaryLoanName: string
  readonly labelPriority: number // 0: highest-rate, 1: smallest-balance, 2: target-loan
}

interface EvaluatedCandidate {
  readonly spec: CandidateSpec
  readonly option: RecommendedOption
  readonly summary: ProjectionSummary
}

function emptyOneTimePlan(date: string): OneTimePaymentPlan {
  return {
    date,
    requestedCents: 0,
    allocations: [],
    totalAppliedCents: 0,
    unusedCents: 0,
    allPaidOffToday: false,
  }
}

function legacyStrategyFor(policy: RecurringPolicy): RepaymentStrategy {
  return policy.kind === 'smallest-balance' ? 'smallest-balance' : 'highest-rate'
}

function summarizeOneTimeEffect(plan: OneTimePaymentPlan): OneTimeEffectSummary {
  return {
    appliedCents: plan.totalAppliedCents,
    principalPaidCents: plan.allocations.reduce((sum, item) => sum + item.principalPaidCents, 0),
    interestPaidCents: plan.allocations.reduce((sum, item) => sum + item.interestPaidCents, 0),
    unusedCents: plan.unusedCents,
  }
}

function oneTimeOrderFromStrategy(strategy: StrategyPreference): OneTimeSpilloverOrder {
  if (strategy.kind === 'smallest-balance') return { kind: 'smallest-balance' }
  if (strategy.kind === 'target-loan') return { kind: 'target-loan', loanId: strategy.loanId }
  return { kind: 'highest-rate' }
}

function recurringPolicyFromStrategy(strategy: StrategyPreference): RecurringPolicy {
  if (strategy.kind === 'smallest-balance') return { kind: 'smallest-balance' }
  if (strategy.kind === 'target-loan') return { kind: 'target-loan', loanId: strategy.loanId }
  return { kind: 'highest-rate' }
}

function buildAutoCandidates(
  loans: readonly LoanRecord[],
  scenarioId: ExtraScenarioId,
  oneTimeCents: number,
  extraMonthlyCents: number,
  rollFreedMinimums: boolean,
  date: string,
): CandidateSpec[] {
  const sortedLoans = [...loans].sort((left, right) => left.id.localeCompare(right.id))
  const firstLoan = sortedLoans[0]!
  const hasOneTime = scenarioId !== 'monthly' && oneTimeCents > 0
  const hasRecurringDiscretion = (scenarioId !== 'one-time' && extraMonthlyCents > 0) || (rollFreedMinimums && loans.length >= 2)
  const noOneTime = emptyOneTimePlan(date)

  const list: CandidateSpec[] = []
  const seenKeys = new Set<string>()

  const pushCandidate = (
    oneTimeOrder: OneTimeSpilloverOrder,
    oneTimePlan: OneTimePaymentPlan,
    recurringPolicy: RecurringPolicy,
    labelPriority: number,
  ) => {
    // Canonicalize inactive policies so duplicate work and artificial ties never arise.
    const effectivePolicy: RecurringPolicy = !hasRecurringDiscretion || oneTimePlan.allPaidOffToday
      ? { kind: 'highest-rate' }
      : (recurringPolicy.kind === 'target-loan'
          && oneTimePlan.allocations.some((a) => a.loanId === recurringPolicy.loanId && a.paidOff))
          ? { kind: 'highest-rate' }
          : recurringPolicy
    const sig = hasOneTime ? oneTimeAllocationSignature(oneTimePlan) : ''
    const key = `${sig}::${recurringPolicyKey(effectivePolicy)}`
    if (seenKeys.has(key)) return
    seenKeys.add(key)
    const primaryAlloc = oneTimePlan.allocations[0]
    const primaryLoanId = primaryAlloc?.loanId
      ?? (oneTimeOrder.kind === 'target-loan' ? oneTimeOrder.loanId : firstLoan.id)
    const primaryLoanName = primaryAlloc?.loanName
      ?? loans.find((l) => l.id === primaryLoanId)?.name
      ?? firstLoan.name
    list.push({
      oneTimeOrder,
      oneTimePlan,
      recurringPolicy: effectivePolicy,
      primaryLoanId,
      primaryLoanName,
      labelPriority,
    })
  }

  if (!hasOneTime) {
    // Monthly-only or pure $0-extra rollover
    const policies: { policy: RecurringPolicy; priority: number }[] = [
      { policy: { kind: 'highest-rate' }, priority: 0 },
      ...(loans.length >= 2 ? [{ policy: { kind: 'smallest-balance' as const }, priority: 1 }] : []),
      ...(loans.length >= 2 ? sortedLoans.map((loan) => ({ policy: { kind: 'target-loan' as const, loanId: loan.id }, priority: 2 })) : []),
    ]
    for (const { policy, priority } of policies) {
      pushCandidate({ kind: 'highest-rate' }, noOneTime, policy, priority)
    }
    return list
  }

  // Has positive one-time lump sum
  const highestPlan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'highest-rate' })
  const smallestPlan = loans.length >= 2
    ? allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'smallest-balance' })
    : highestPlan

  if (!hasRecurringDiscretion) {
    // One-time only without rollover
    pushCandidate({ kind: 'highest-rate' }, highestPlan, { kind: 'highest-rate' }, 0)
    if (loans.length >= 2) {
      pushCandidate({ kind: 'smallest-balance' }, smallestPlan, { kind: 'highest-rate' }, 1)
      for (const loan of sortedLoans) {
        const plan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'target-loan', loanId: loan.id })
        pushCandidate({ kind: 'target-loan', loanId: loan.id }, plan, { kind: 'highest-rate' }, 2)
      }
    }
    return list
  }

  // Combined OR one-time + rollover ON: strict superset of Avalanche, Snowball, all Target Loans,
  // and (Target Loan today + Avalanche/Snowball recurring) so Auto can never be beaten by any manual mode.
  pushCandidate({ kind: 'highest-rate' }, highestPlan, { kind: 'highest-rate' }, 0)
  if (loans.length >= 2) {
    pushCandidate({ kind: 'smallest-balance' }, smallestPlan, { kind: 'smallest-balance' }, 1)
    for (const loan of sortedLoans) {
      const plan = allocateOneTimeSpillover(loans, oneTimeCents, date, { kind: 'target-loan', loanId: loan.id })
      const order: OneTimeSpilloverOrder = { kind: 'target-loan', loanId: loan.id }
      pushCandidate(order, plan, { kind: 'highest-rate' }, 0)
      pushCandidate(order, plan, { kind: 'smallest-balance' }, 1)
      pushCandidate(order, plan, { kind: 'target-loan', loanId: loan.id }, 2)
    }
  }
  return list
}

function buildManualCandidate(
  loans: readonly LoanRecord[],
  scenarioId: ExtraScenarioId,
  oneTimeCents: number,
  date: string,
  strategy: StrategyPreference,
): CandidateSpec {
  const sortedLoans = [...loans].sort((left, right) => left.id.localeCompare(right.id))
  const firstLoan = sortedLoans[0]!
  const hasOneTime = scenarioId !== 'monthly' && oneTimeCents > 0
  const oneTimeOrder = oneTimeOrderFromStrategy(strategy)
  const oneTimePlan = hasOneTime
    ? allocateOneTimeSpillover(loans, oneTimeCents, date, oneTimeOrder)
    : emptyOneTimePlan(date)
  const recurringPolicy = recurringPolicyFromStrategy(strategy)
  const primaryAlloc = oneTimePlan.allocations[0]
  const primaryLoanId = primaryAlloc?.loanId
    ?? (strategy.kind === 'target-loan' ? strategy.loanId : firstLoan.id)
  const primaryLoanName = primaryAlloc?.loanName
    ?? loans.find((l) => l.id === primaryLoanId)?.name
    ?? firstLoan.name
  return {
    oneTimeOrder,
    oneTimePlan,
    recurringPolicy,
    primaryLoanId,
    primaryLoanName,
    labelPriority: strategy.kind === 'highest-rate' ? 0 : strategy.kind === 'smallest-balance' ? 1 : 2,
  }
}

function buildOneTimeComparison(
  baseline: PortfolioProjection,
  oneTimeScenario: PortfolioProjection,
  oneTimePlan: OneTimePaymentPlan,
  fallbackLoanId: string,
): OneTimePaymentComparison {
  const primaryAlloc = oneTimePlan.allocations[0]
  const loanId = primaryAlloc?.loanId ?? fallbackLoanId
  const targetBaseline = baseline.loans.find(({ loan }) => loan.id === loanId) ?? baseline.loans[0]!
  const targetScenario = oneTimeScenario.loans.find(({ loan }) => loan.id === loanId) ?? oneTimeScenario.loans[0]!
  const { loan } = targetBaseline
  const balanceToday = balanceAtDate(loan, {
    date: loan.balanceDate,
    principalCents: loan.principalCents,
    accruedInterestCents: loan.accruedInterestCents,
  }, oneTimePlan.date)

  const totalInterestPaid = oneTimePlan.allocations.reduce((sum, a) => sum + a.interestPaidCents, 0)
  const totalPrincipalPaid = oneTimePlan.allocations.reduce((sum, a) => sum + a.principalPaidCents, 0)

  return {
    baseline,
    scenario: oneTimeScenario,
    targetBaseline,
    targetScenario,
    payment: { loanId: targetBaseline.loan.id, date: oneTimePlan.date, amountCents: oneTimePlan.requestedCents },
    appliedCents: oneTimePlan.totalAppliedCents,
    unusedCents: oneTimePlan.unusedCents,
    interestPaidCents: totalInterestPaid,
    principalPaidCents: totalPrincipalPaid,
    balanceAfterExtraCents: primaryAlloc ? primaryAlloc.balanceAfterExtraCents : balanceToday,
    savings: baseline.projection.status === 'paid-off' && oneTimeScenario.projection.status === 'paid-off'
      ? {
          interestCents: baseline.projection.remainingInterestCents - oneTimeScenario.projection.remainingInterestCents,
          days: daysBetween(oneTimeScenario.projection.payoffDate, baseline.projection.payoffDate),
        }
      : null,
  }
}

function extractFirstMonthlyPayments(
  events: readonly RecurringExtraEvent[],
  startDate: string,
  extraMonthlyCents: number,
): { loanId: string; loanName: string; amountCents: number }[] {
  if (extraMonthlyCents <= 0) return []
  const firstEvent = events.find((event) => event.date === startDate)
  if (!firstEvent) return []
  return firstEvent.allocations.map((item) => ({
    loanId: item.loanId,
    loanName: item.loanName,
    amountCents: item.amountCents,
  }))
}

// Cooperative generator so main-thread fallback yields between candidate evaluations
// without freezing mobile interactions on 20-loan portfolios.
export function* recommendPaymentsSearch(
  loans: readonly LoanRecord[],
  request: RecommendationRequest,
  calendar?: () => PreparedCalendar,
): Generator<void, PaymentRecommendations> {
  if (!loans.length) throw new Error('Add a loan before comparing payments.')
  const unavailable = oneTimePaymentAvailability(loans, request.date)
  if (unavailable) throw new Error(unavailable)
  const start = recurringStartDate(loans)
  if (!start) throw new Error('Add a loan before comparing payments.')

  const rawPreferences: PlanPreferences = request.preferences
    ?? { strategy: { kind: 'auto' }, rollFreedMinimums: request.rollFreedMinimums ?? false }
  const effPrefs = effectivePreferences(rawPreferences, loans)

  const baseline = projectPortfolio(loans)!
  const prepared = calendar ? calendar() : createPreparedCalendar(loans)
  const summaryCache = new Map<string, ProjectionSummary>()

  function evaluateSummary(
    extraMonthlyCents: number,
    oneTimePlan: OneTimePaymentPlan,
    recurringPolicy: RecurringPolicy,
    rollFreedMinimums: boolean,
  ): ProjectionSummary {
    const key = `${extraMonthlyCents}|${oneTimeAllocationSignature(oneTimePlan)}|${recurringPolicyKey(recurringPolicy)}|${rollFreedMinimums ? 1 : 0}`
    const cached = summaryCache.get(key)
    if (cached) return cached
    const targeted = planToTargetedPayments(oneTimePlan)
    const summary = projectRecurringSummary(loans, {
      extraMonthlyCents,
      extraPayments: targeted.length ? targeted : undefined,
      policy: recurringPolicy,
      rollFreedMinimums,
      calendar: prepared,
    })!
    summaryCache.set(key, summary)
    return summary
  }

  function rank(left: RecommendedOption, right: RecommendedOption): number {
    const meets = (option: RecommendedOption) =>
      !!option.payoffDate && (!request.payoffBy || option.payoffDate <= request.payoffBy)
    return Number(meets(right)) - Number(meets(left)) || compareRecommendedOptions(left, right)
  }

  function toOption(spec: CandidateSpec, scenarioId: ExtraScenarioId, summary: ProjectionSummary): RecommendedOption {
    return {
      loanId: spec.primaryLoanId,
      loanName: spec.primaryLoanName,
      strategy: legacyStrategyFor(spec.recurringPolicy),
      recurringPolicy: spec.recurringPolicy,
      oneTimeOrder: spec.oneTimeOrder,
      interestCents: summary.remainingInterestCents,
      payoffDate: summary.payoffDate,
      allocationHash: summary.allocationHash,
      ...(scenarioId === 'one-time' || scenarioId === 'combined'
        ? { oneTimeEffect: summarizeOneTimeEffect(spec.oneTimePlan) }
        : {}),
    }
  }

  const wantOneTime = request.oneTimeCents > 0
  const wantMonthly = request.extraMonthlyCents > 0 || (effPrefs.rollFreedMinimums && loans.length >= 2)
  const wantCombined = request.oneTimeCents > 0 && request.extraMonthlyCents > 0
  const scenarioIds: ExtraScenarioId[] = [
    ...(wantOneTime ? ['one-time' as const] : []),
    ...(wantMonthly ? ['monthly' as const] : []),
    ...(wantCombined ? ['combined' as const] : []),
  ]

  const isManual = effPrefs.strategy.kind !== 'auto'
  const plans: PaymentRecommendations['plans'] = {}

  for (const id of scenarioIds) {
    const scenarioOneTimeCents = id === 'monthly' ? 0 : request.oneTimeCents
    const scenarioMonthlyCents = id === 'one-time' ? 0 : request.extraMonthlyCents

    // Evaluate Auto candidate family using fast summary kernel (needed for Auto mode AND manual benchmark).
    const autoSpecs = buildAutoCandidates(
      loans,
      id,
      scenarioOneTimeCents,
      scenarioMonthlyCents,
      effPrefs.rollFreedMinimums,
      request.date,
    )
    const evaluatedAuto: EvaluatedCandidate[] = []
    for (const spec of autoSpecs) {
      const summary = evaluateSummary(scenarioMonthlyCents, spec.oneTimePlan, spec.recurringPolicy, effPrefs.rollFreedMinimums)
      evaluatedAuto.push({ spec, option: toOption(spec, id, summary), summary })
      yield
    }

    // Deduplicate identical allocations while preserving distinct primary-loan options
    // so pairwise comparisons can always inspect higher-rate alternatives.
    const byAllocation = new Map<string, EvaluatedCandidate>()
    for (const entry of evaluatedAuto) {
      const dedupKey = id === 'one-time' && !effPrefs.rollFreedMinimums
        ? `${entry.summary.allocationHash}:${entry.spec.primaryLoanId}`
        : `${entry.summary.allocationHash}:${id === 'combined' ? entry.spec.primaryLoanId : ''}`
      const existing = byAllocation.get(dedupKey)
      if (
        !existing
        || entry.spec.labelPriority < existing.spec.labelPriority
        || (entry.spec.labelPriority === existing.spec.labelPriority && rank(entry.option, existing.option) < 0)
      ) {
        byAllocation.set(dedupKey, entry)
      }
    }
    const dedupedAuto = [...byAllocation.values()].sort((left, right) => rank(left.option, right.option))
    const autoBest = dedupedAuto[0]!

    // Determine the displayed winner: either Auto's best or the user's explicit manual strategy.
    let chosenEntry: EvaluatedCandidate
    if (isManual) {
      const manualSpec = buildManualCandidate(loans, id, scenarioOneTimeCents, request.date, effPrefs.strategy)
      const manualSummary = evaluateSummary(
        scenarioMonthlyCents,
        manualSpec.oneTimePlan,
        manualSpec.recurringPolicy,
        effPrefs.rollFreedMinimums,
      )
      chosenEntry = { spec: manualSpec, option: toOption(manualSpec, id, manualSummary), summary: manualSummary }
      yield
    } else {
      chosenEntry = autoBest
    }

    // Materialize ONLY the displayed winner (plus Auto benchmark if manual).
    const chosenTargeted = planToTargetedPayments(chosenEntry.spec.oneTimePlan)
    const chosenMaterialized = materializeRecurringProjection(loans, {
      extraMonthlyCents: scenarioMonthlyCents,
      extraPayments: chosenTargeted.length ? chosenTargeted : undefined,
      policy: chosenEntry.spec.recurringPolicy,
      rollFreedMinimums: effPrefs.rollFreedMinimums,
      calendar: prepared,
    })!

    // Materialize companion portfolios needed by PaymentScenarios (shared baseline, zero redundant baseline runs).
    const oneTimeScenarioPortfolio = id === 'one-time'
      ? chosenMaterialized.portfolio
      : request.oneTimeCents > 0
        ? materializeRecurringProjection(loans, {
            extraMonthlyCents: 0,
            extraPayments: planToTargetedPayments(
              id === 'combined'
                ? chosenEntry.spec.oneTimePlan
                : allocateOneTimeSpillover(loans, request.oneTimeCents, request.date, chosenEntry.spec.oneTimeOrder),
            ),
            policy: chosenEntry.spec.recurringPolicy,
            rollFreedMinimums: effPrefs.rollFreedMinimums,
            calendar: prepared,
          })!.portfolio
        : baseline

    const monthlyScenarioPortfolio = id === 'monthly'
      ? chosenMaterialized.portfolio
      : (request.extraMonthlyCents > 0 || effPrefs.rollFreedMinimums)
        ? materializeRecurringProjection(loans, {
            extraMonthlyCents: request.extraMonthlyCents,
            policy: chosenEntry.spec.recurringPolicy,
            rollFreedMinimums: effPrefs.rollFreedMinimums,
            calendar: prepared,
          })!.portfolio
        : baseline

    const combinedScenarioPortfolio = id === 'combined'
      ? chosenMaterialized.portfolio
      : request.oneTimeCents === 0
        ? monthlyScenarioPortfolio
        : request.extraMonthlyCents === 0
          ? oneTimeScenarioPortfolio
          : materializeRecurringProjection(loans, {
              extraMonthlyCents: request.extraMonthlyCents,
              extraPayments: chosenTargeted.length ? chosenTargeted : undefined,
              policy: chosenEntry.spec.recurringPolicy,
              rollFreedMinimums: effPrefs.rollFreedMinimums,
              calendar: prepared,
            })!.portfolio

    const chosenOneTimePlan = id === 'monthly'
      ? emptyOneTimePlan(request.date)
      : chosenEntry.spec.oneTimePlan

    const oneTimeComparison = buildOneTimeComparison(
      baseline,
      oneTimeScenarioPortfolio,
      chosenOneTimePlan,
      chosenEntry.spec.primaryLoanId,
    )

    const chosenStrategy = legacyStrategyFor(chosenEntry.spec.recurringPolicy)
    const monthlyScenario = buildPaymentScenario('monthly', 'Extra monthly only', monthlyScenarioPortfolio, baseline)
    const combinedScenario = buildPaymentScenario('combined', 'One-time + monthly', combinedScenarioPortfolio, baseline)
    const strategies: StrategyProjection[] = [
      {
        strategy: chosenStrategy,
        label: strategyNames[chosenStrategy],
        monthly: monthlyScenario,
        combined: combinedScenario,
      },
    ]

    const result: PaymentScenarios = {
      request: {
        loanId: chosenEntry.spec.primaryLoanId,
        oneTimeCents: request.oneTimeCents,
        extraMonthlyCents: request.extraMonthlyCents,
        date: request.date,
        rollFreedMinimums: effPrefs.rollFreedMinimums,
        strategy: chosenStrategy,
        recurringPolicy: chosenEntry.spec.recurringPolicy,
      },
      oneTime: oneTimeComparison,
      oneTimePlan: chosenOneTimePlan,
      monthlyBudgetCents: baseline.monthlyPaymentCents + request.extraMonthlyCents,
      recurringStartDate: start,
      strategies,
      scenarios: [
        buildPaymentScenario('minimum', 'Minimum only', baseline, baseline),
        buildPaymentScenario('one-time', 'One-time only', oneTimeScenarioPortfolio, baseline),
        monthlyScenario,
        combinedScenario,
      ],
    }

    let autoBenchmark: AutoBenchmark | null = null
    if (isManual) {
      const autoTargeted = planToTargetedPayments(autoBest.spec.oneTimePlan)
      const autoMaterialized = materializeRecurringProjection(loans, {
        extraMonthlyCents: scenarioMonthlyCents,
        extraPayments: autoTargeted.length ? autoTargeted : undefined,
        policy: autoBest.spec.recurringPolicy,
        rollFreedMinimums: effPrefs.rollFreedMinimums,
        calendar: prepared,
      })!
      autoBenchmark = {
        option: autoBest.option,
        portfolio: autoMaterialized.portfolio,
        oneTimePlan: autoBest.spec.oneTimePlan,
        recurringExtraEvents: autoMaterialized.recurringExtraEvents,
        firstMonthlyPayments: extractFirstMonthlyPayments(
          autoMaterialized.recurringExtraEvents,
          start,
          scenarioMonthlyCents,
        ),
      }
    }

    const alternatives = isManual
      ? [chosenEntry.option, ...(autoBest.summary.allocationHash !== chosenEntry.summary.allocationHash ? [autoBest.option] : [])]
      : dedupedAuto.map((entry) => entry.option)

    const complete = alternatives.filter((option) => option.payoffDate !== null)
    const fastest = [...complete].sort((left, right) =>
      left.payoffDate!.localeCompare(right.payoffDate!) || compareRecommendedOptions(left, right),
    )[0]

    plans[id] = {
      payoffBy: request.payoffBy && chosenEntry.option.payoffDate && chosenEntry.option.payoffDate <= request.payoffBy
        ? request.payoffBy
        : undefined,
      result,
      option: chosenEntry.option,
      alternatives,
      fastestAlternative: !isManual && fastest && chosenEntry.option.payoffDate && fastest.payoffDate! < chosenEntry.option.payoffDate
        ? fastest
        : null,
      tied: !isManual && complete.filter((option) =>
        option.interestCents === chosenEntry.option.interestCents
        && option.payoffDate === chosenEntry.option.payoffDate,
      ).length > 1,
      firstMonthlyPayments: extractFirstMonthlyPayments(
        chosenMaterialized.recurringExtraEvents,
        start,
        scenarioMonthlyCents,
      ),
      preferences: effPrefs,
      oneTimePlan: chosenOneTimePlan,
      recurringExtraEvents: chosenMaterialized.recurringExtraEvents,
      sameDayScheduledPayments: chosenMaterialized.sameDayScheduledPayments,
      autoBenchmark,
    }
  }

  return { plans }
}

export function recommendPayments(
  loans: readonly LoanRecord[],
  request: RecommendationRequest,
  calendar?: () => PreparedCalendar,
): PaymentRecommendations {
  const generator = recommendPaymentsSearch(loans, request, calendar)
  let step = generator.next()
  while (!step.done) step = generator.next()
  return step.value
}
