import { daysBetween } from './dates'
import type { Projection } from './loan'
import { allocateOneTimeSpillover, planToTargetedPayments } from './oneTimePayment'
import type { StrategyPreference } from './oneTimePayment'
import type { OneTimeEffectSummary, PaymentRecommendation, RecommendedOption } from './paymentRecommendations'
import type { ExtraScenarioId } from './paymentScenarios'
import type { ProjectedLoan } from './portfolio'
import { projectRecurringSummary, recurringPolicyKey, type RecurringPolicy, type RepaymentStrategy } from './recurringPayments'

export type PairwiseRankingOutcome =
  | 'exact-tie'
  | 'complete-over-incomplete'
  | 'meets-goal-date'
  | 'same-interest-earlier-payoff'
  | 'lower-interest'

export type HeroCueKind =
  | 'exact-tie'
  | 'complete-over-incomplete'
  | 'meets-goal-date'
  | 'same-interest-earlier-payoff'
  | 'more-unused-cash'
  | 'unpaid-interest-first'
  | 'faster-baseline-payoff'
  | 'lower-interest'

export interface LoanComparisonFacts {
  loanId: string
  loanName: string
  annualRatePercent: number
  balanceCents: number
  principalCents: number
  accruedInterestCents: number
  monthlyPaymentCents: number
  baselinePayoffDate: string | null
  baselineStatus: Projection['status']
  optionInterestCents: number | null
  optionPayoffDate: string | null
  oneTimeEffect?: OneTimeEffectSummary
}

export interface HigherRateComparisonExplanation {
  kind: 'lower-rate-beats-higher-rate'
  mode: 'one-time' | 'combined'
  rankingOutcome: PairwiseRankingOutcome
  cueKind: HeroCueKind
  winner: LoanComparisonFacts
  comparator: LoanComparisonFacts
  interestDeltaCents: number | null
  payoffDaysDelta: number | null
  payoffBy?: string
  monthlyStrategy?: RepaymentStrategy
  comparatorGetsFirstMonthlyExtra: boolean
  otherHigherRateCount: number
}

export interface MonthlyStrategyExplanation {
  kind: 'monthly-strategy'
  winningStrategy: RepaymentStrategy
  alternativeStrategy: RepaymentStrategy
  winningPolicy: RecurringPolicy
  alternativePolicy: RecurringPolicy
  rankingOutcome: PairwiseRankingOutcome
  winningInterestCents: number | null
  alternativeInterestCents: number | null
  winningPayoffDate: string | null
  alternativePayoffDate: string | null
  interestDeltaCents: number | null
  payoffDaysDelta: number | null
  payoffBy?: string
  firstMonthlyPayments: PaymentRecommendation['firstMonthlyPayments']
}

export interface SameLoanPayoffGain {
  readonly loanId: string
  readonly loanName: string
  readonly chosenPayoffDate: string
  readonly autoPayoffDate: string
  readonly daysEarlier: number
}

export interface ManualStrategyComparisonExplanation {
  readonly kind: 'manual-vs-auto'
  readonly chosenStrategy: StrategyPreference
  readonly chosenInterestCents: number | null
  readonly autoInterestCents: number | null
  readonly chosenPayoffDate: string | null
  readonly autoPayoffDate: string | null
  readonly extraInterestCents: number | null
  readonly overallPayoffDaysDelta: number | null // >0 = chosen finishes earlier, <0 = later
  readonly earliestLoanGain: SameLoanPayoffGain | null
  readonly payoffBy?: string
}

export type RecommendationExplanation =
  | HigherRateComparisonExplanation
  | MonthlyStrategyExplanation
  | ManualStrategyComparisonExplanation

function toLoanFacts(projected: ProjectedLoan, option: RecommendedOption): LoanComparisonFacts {
  const { loan, projection } = projected
  return {
    loanId: loan.id,
    loanName: loan.name,
    annualRatePercent: loan.annualRatePercent,
    balanceCents: loan.principalCents + loan.accruedInterestCents,
    principalCents: loan.principalCents,
    accruedInterestCents: loan.accruedInterestCents,
    monthlyPaymentCents: loan.monthlyPaymentCents,
    baselinePayoffDate: projection.status === 'paid-off' ? projection.payoffDate : null,
    baselineStatus: projection.status,
    optionInterestCents: option.interestCents,
    optionPayoffDate: option.payoffDate,
    oneTimeEffect: option.oneTimeEffect,
  }
}

function classifyPairwiseOutcome(
  winner: RecommendedOption,
  comparator: RecommendedOption,
  payoffBy?: string,
): { rankingOutcome: PairwiseRankingOutcome; interestDeltaCents: number | null; payoffDaysDelta: number | null } {
  const interestDeltaCents = winner.interestCents !== null && comparator.interestCents !== null
    ? comparator.interestCents - winner.interestCents
    : null
  const payoffDaysDelta = winner.payoffDate !== null && comparator.payoffDate !== null
    ? daysBetween(winner.payoffDate, comparator.payoffDate)
    : null

  if (winner.interestCents !== null && comparator.interestCents === null) {
    return { rankingOutcome: 'complete-over-incomplete', interestDeltaCents, payoffDaysDelta }
  }
  if (payoffBy && (!comparator.payoffDate || comparator.payoffDate > payoffBy)) {
    return { rankingOutcome: 'meets-goal-date', interestDeltaCents, payoffDaysDelta }
  }
  if (interestDeltaCents === 0 && payoffDaysDelta === 0) {
    return { rankingOutcome: 'exact-tie', interestDeltaCents, payoffDaysDelta }
  }
  if (interestDeltaCents === 0 && (payoffDaysDelta ?? 0) > 0) {
    return { rankingOutcome: 'same-interest-earlier-payoff', interestDeltaCents, payoffDaysDelta }
  }
  return { rankingOutcome: 'lower-interest', interestDeltaCents, payoffDaysDelta }
}

function selectHeroCueKind(
  rankingOutcome: PairwiseRankingOutcome,
  winner: LoanComparisonFacts,
  comparator: LoanComparisonFacts,
): HeroCueKind {
  // Priorities 1-4: decisive ranking outcomes always outrank supporting facts.
  if (rankingOutcome === 'exact-tie') return 'exact-tie'
  if (rankingOutcome === 'complete-over-incomplete') return 'complete-over-incomplete'
  if (rankingOutcome === 'meets-goal-date') return 'meets-goal-date'
  if (rankingOutcome === 'same-interest-earlier-payoff') return 'same-interest-earlier-payoff'

  // Priority 5: comparator leaves more of the one-time payment unused than winner.
  if ((comparator.oneTimeEffect?.unusedCents ?? 0) > (winner.oneTimeEffect?.unusedCents ?? 0)) {
    return 'more-unused-cash'
  }

  // Priority 6: comparator hits $0 principal (all unpaid interest) while winner reduces principal.
  if (
    (comparator.oneTimeEffect?.principalPaidCents ?? 1) === 0
    && (comparator.oneTimeEffect?.interestPaidCents ?? 0) > 0
    && (winner.oneTimeEffect?.principalPaidCents ?? 0) > 0
  ) {
    return 'unpaid-interest-first'
  }

  // Priority 7: comparator already finishes earlier at its current minimum (different displayed month).
  if (
    comparator.baselinePayoffDate
    && winner.baselinePayoffDate
    && comparator.baselinePayoffDate < winner.baselinePayoffDate
    && comparator.baselinePayoffDate.slice(0, 7) !== winner.baselinePayoffDate.slice(0, 7)
  ) {
    return 'faster-baseline-payoff'
  }

  // Priority 8: measured pairwise interest difference.
  return 'lower-interest'
}

export function explainRecommendationChoice(
  recommendation: PaymentRecommendation,
  selected: ExtraScenarioId,
): RecommendationExplanation | null {
  const baselineLoans = recommendation.result.oneTime.baseline.loans
  if (baselineLoans.length < 2) return null

  // Manual strategy choice: compare chosen plan honestly against Auto benchmark,
  // never emitting winner-centric "Why Loan A over Loan B?" copy.
  if (recommendation.preferences.strategy.kind !== 'auto' && recommendation.autoBenchmark) {
    const chosenScenario = recommendation.result.scenarios.find((s) => s.id === selected)
    const chosenProj = chosenScenario?.portfolio.projection
    const autoProj = recommendation.autoBenchmark.portfolio.projection
    const chosenInterestCents = chosenProj?.status === 'paid-off' ? chosenProj.remainingInterestCents : null
    const autoInterestCents = autoProj.status === 'paid-off' ? autoProj.remainingInterestCents : null
    const chosenPayoffDate = chosenProj?.status === 'paid-off' ? chosenProj.payoffDate : null
    const autoPayoffDate = autoProj.status === 'paid-off' ? autoProj.payoffDate : null

    const extraInterestCents = chosenInterestCents !== null && autoInterestCents !== null
      ? chosenInterestCents - autoInterestCents
      : null
    const overallPayoffDaysDelta = chosenPayoffDate !== null && autoPayoffDate !== null
      ? daysBetween(chosenPayoffDate, autoPayoffDate)
      : null

    // Compare the SAME loan across chosen vs Auto schedules to detect genuine earlier payoffs.
    let earliestLoanGain: SameLoanPayoffGain | null = null
    if (chosenScenario) {
      const autoDates = new Map(
        recommendation.autoBenchmark.portfolio.loans.map(({ loan, projection }) => [
          loan.id,
          projection.status === 'paid-off' ? projection.payoffDate : null,
        ]),
      )
      for (const { loan, projection } of chosenScenario.portfolio.loans) {
        if (projection.status !== 'paid-off') continue
        const autoDate = autoDates.get(loan.id)
        if (!autoDate) continue
        const daysEarlier = daysBetween(projection.payoffDate, autoDate)
        if (daysEarlier > 0) {
          // Prefer the user's pinned target loan if it finishes earlier; otherwise the largest gain.
          const isPinned = recommendation.preferences.strategy.kind === 'target-loan'
            && recommendation.preferences.strategy.loanId === loan.id
          const prevIsPinned = earliestLoanGain !== null
            && recommendation.preferences.strategy.kind === 'target-loan'
            && recommendation.preferences.strategy.loanId === earliestLoanGain.loanId
          if (
            !earliestLoanGain
            || (isPinned && !prevIsPinned)
            || (!prevIsPinned && daysEarlier > earliestLoanGain.daysEarlier)
            || (!prevIsPinned && daysEarlier === earliestLoanGain.daysEarlier && loan.id.localeCompare(earliestLoanGain.loanId) < 0)
          ) {
            earliestLoanGain = {
              loanId: loan.id,
              loanName: loan.name,
              chosenPayoffDate: projection.payoffDate,
              autoPayoffDate: autoDate,
              daysEarlier,
            }
          }
        }
      }
    }

    return {
      kind: 'manual-vs-auto',
      chosenStrategy: recommendation.preferences.strategy,
      chosenInterestCents,
      autoInterestCents,
      chosenPayoffDate,
      autoPayoffDate,
      extraInterestCents,
      overallPayoffDaysDelta,
      earliestLoanGain,
      payoffBy: recommendation.payoffBy,
    }
  }

  if (recommendation.option.payoffDate === null) return null

  if (selected === 'monthly') {
    const winningOption = recommendation.option
    const winningPolicy: RecurringPolicy = winningOption.recurringPolicy ?? { kind: winningOption.strategy }
    const winningKey = recurringPolicyKey(winningPolicy)
    const alternative = (winningPolicy.kind === 'target-loan'
      ? recommendation.alternatives.find((option) =>
          recurringPolicyKey(option.recurringPolicy ?? { kind: option.strategy }) === 'highest-rate',
        )
      : undefined)
      ?? recommendation.alternatives.find((option) =>
        recurringPolicyKey(option.recurringPolicy ?? { kind: option.strategy }) !== winningKey,
      )
    if (!alternative) return null
    const alternativePolicy: RecurringPolicy = alternative.recurringPolicy ?? { kind: alternative.strategy }
    const { rankingOutcome, interestDeltaCents, payoffDaysDelta } = classifyPairwiseOutcome(
      winningOption,
      alternative,
      recommendation.payoffBy,
    )
    return {
      kind: 'monthly-strategy',
      winningStrategy: winningOption.strategy,
      alternativeStrategy: alternative.strategy,
      winningPolicy,
      alternativePolicy,
      rankingOutcome,
      winningInterestCents: winningOption.interestCents,
      alternativeInterestCents: alternative.interestCents,
      winningPayoffDate: winningOption.payoffDate,
      alternativePayoffDate: alternative.payoffDate,
      interestDeltaCents,
      payoffDaysDelta,
      payoffBy: recommendation.payoffBy,
      firstMonthlyPayments: recommendation.firstMonthlyPayments,
    }
  }

  // One-time or Combined Today target comparison (Auto mode).
  if (recommendation.result.request.oneTimeCents <= 0) return null
  if (recommendation.oneTimePlan.allPaidOffToday) return null
  const winnerProjected = baselineLoans.find(({ loan }) => loan.id === recommendation.option.loanId)
  if (!winnerProjected) return null

  const higherRateLoans = baselineLoans
    .filter(({ loan }) => loan.annualRatePercent > winnerProjected.loan.annualRatePercent)
    .sort((left, right) =>
      right.loan.annualRatePercent - left.loan.annualRatePercent
      || left.loan.id.localeCompare(right.loan.id),
    )
  const comparatorProjected = higherRateLoans[0]
  if (!comparatorProjected) return null

  // Hold the winning recurring policy constant in combined mode and whenever rollover is active
  // so pairwise one-time savings isolate today's target choice rather than mixing policy changes.
  const holdsRecurringPolicy = selected === 'combined' || recommendation.preferences.rollFreedMinimums
  const winningPolicy = recommendation.option.recurringPolicy ?? { kind: recommendation.option.strategy }
  const winningPolicyKey = recurringPolicyKey(winningPolicy)
  let comparatorOption = recommendation.alternatives.find((option) =>
    option.loanId === comparatorProjected.loan.id
    && (!holdsRecurringPolicy
      || (option.recurringPolicy ? recurringPolicyKey(option.recurringPolicy) : option.strategy) === winningPolicyKey),
  )
  if (!comparatorOption && holdsRecurringPolicy) {
    const loans = baselineLoans.map(({ loan }) => loan)
    const compPlan = allocateOneTimeSpillover(
      loans,
      recommendation.result.request.oneTimeCents,
      recommendation.result.request.date,
      { kind: 'target-loan', loanId: comparatorProjected.loan.id },
    )
    const summary = projectRecurringSummary(loans, {
      extraMonthlyCents: selected === 'combined' ? recommendation.result.request.extraMonthlyCents : 0,
      extraPayments: planToTargetedPayments(compPlan),
      policy: winningPolicy,
      rollFreedMinimums: recommendation.preferences.rollFreedMinimums,
    })
    if (summary) {
      comparatorOption = {
        loanId: comparatorProjected.loan.id,
        loanName: comparatorProjected.loan.name,
        strategy: recommendation.option.strategy,
        recurringPolicy: winningPolicy,
        interestCents: summary.remainingInterestCents,
        payoffDate: summary.payoffDate,
        oneTimeEffect: {
          appliedCents: compPlan.totalAppliedCents,
          principalPaidCents: compPlan.allocations.reduce((s, a) => s + a.principalPaidCents, 0),
          interestPaidCents: compPlan.allocations.reduce((s, a) => s + a.interestPaidCents, 0),
          unusedCents: compPlan.unusedCents,
          allocationCount: compPlan.allocations.length,
        },
      }
    }
  }
  if (!comparatorOption) return null

  const winner = toLoanFacts(winnerProjected, recommendation.option)
  const comparator = toLoanFacts(comparatorProjected, comparatorOption)
  const { rankingOutcome, interestDeltaCents, payoffDaysDelta } = classifyPairwiseOutcome(
    recommendation.option,
    comparatorOption,
    recommendation.payoffBy,
  )
  // When a synthesized same-policy comparator falls outside Auto's candidate family and actually
  // ranks ahead of the recommendation, suppress the winner-centric explanation rather than invert savings.
  const comparatorBeatsWinner = (
    (comparatorOption.interestCents !== null && recommendation.option.interestCents === null)
    || (rankingOutcome === 'lower-interest' && interestDeltaCents !== null && interestDeltaCents < 0)
    || (rankingOutcome === 'same-interest-earlier-payoff' && payoffDaysDelta !== null && payoffDaysDelta < 0)
    || (recommendation.payoffBy !== undefined
      && comparatorOption.payoffDate !== null
      && comparatorOption.payoffDate <= recommendation.payoffBy
      && (recommendation.option.payoffDate === null || recommendation.option.payoffDate > recommendation.payoffBy))
  )
  if (comparatorBeatsWinner) return null
  const cueKind = selectHeroCueKind(rankingOutcome, winner, comparator)

  return {
    kind: 'lower-rate-beats-higher-rate',
    mode: selected,
    rankingOutcome,
    cueKind,
    winner,
    comparator,
    interestDeltaCents,
    payoffDaysDelta,
    payoffBy: recommendation.payoffBy,
    monthlyStrategy: selected === 'combined' ? recommendation.option.strategy : undefined,
    comparatorGetsFirstMonthlyExtra: recommendation.firstMonthlyPayments.some((item) => item.loanId === comparator.loanId),
    otherHigherRateCount: higherRateLoans.length - 1,
  }
}
