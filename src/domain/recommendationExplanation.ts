import { daysBetween } from './dates'
import type { Projection } from './loan'
import type { OneTimeEffectSummary, PaymentRecommendation, RecommendedOption } from './paymentRecommendations'
import type { ExtraScenarioId } from './paymentScenarios'
import type { ProjectedLoan } from './portfolio'
import type { RepaymentStrategy } from './recurringPayments'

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

export type RecommendationExplanation = HigherRateComparisonExplanation | MonthlyStrategyExplanation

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
  if (recommendation.option.payoffDate === null || baselineLoans.length < 2) return null

  if (selected === 'monthly') {
    const winningOption = recommendation.option
    const alternative = recommendation.alternatives.find((option) => option.strategy !== winningOption.strategy)
    if (!alternative) return null
    const { rankingOutcome, interestDeltaCents, payoffDaysDelta } = classifyPairwiseOutcome(
      winningOption,
      alternative,
      recommendation.payoffBy,
    )
    return {
      kind: 'monthly-strategy',
      winningStrategy: winningOption.strategy,
      alternativeStrategy: alternative.strategy,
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

  // One-time or Combined Today target comparison.
  if (recommendation.result.request.oneTimeCents <= 0) return null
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

  // In combined mode, hold the winning monthly strategy constant to isolate today's choice.
  const comparatorOption = recommendation.alternatives.find((option) =>
    option.loanId === comparatorProjected.loan.id
    && (selected === 'one-time' || option.strategy === recommendation.option.strategy),
  )
  if (!comparatorOption) return null

  const winner = toLoanFacts(winnerProjected, recommendation.option)
  const comparator = toLoanFacts(comparatorProjected, comparatorOption)
  const { rankingOutcome, interestDeltaCents, payoffDaysDelta } = classifyPairwiseOutcome(
    recommendation.option,
    comparatorOption,
    recommendation.payoffBy,
  )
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
