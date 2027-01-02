import type { PaymentRecommendation, RecommendedOption } from '../domain/paymentRecommendations'
import type { LoanRecord, PortfolioProjection } from '../domain/portfolio'
import type {
  HigherRateComparisonExplanation,
  ManualStrategyComparisonExplanation,
  RecommendationExplanation,
} from '../domain/recommendationExplanation'
import type { FullPayoffQuote } from '../domain/simulatorState'
import { dateDistance, formatDate, money } from '../format'
import { formatLoanName, strategyShortLabel } from './actionPlan'
import { clampInterestSavingsCents } from './repaymentCosts'

export interface HomeWhyComparison {
  readonly heading: string
  readonly winnerName: string
  readonly winnerSavingsCents: number
  readonly comparatorName: string
  readonly comparatorSavingsCents: number
  readonly summary: string
}

export interface HomeWhySplitItem {
  readonly loanId: string
  readonly loanName: string
  readonly amountCents: number
  readonly paidOff: boolean
}

export interface HomeWhySplit {
  readonly heading: string
  readonly items: readonly HomeWhySplitItem[]
  readonly leftoverCents: number
  readonly summary?: string
}

export interface HomeWhyModel {
  readonly title: string
  readonly body: string
  readonly comparison: HomeWhyComparison | null
  readonly split?: HomeWhySplit
  readonly sameDayNotes?: readonly string[]
}

function formatCashLabel(cents: number): string {
  if (cents % 100 === 0) {
    return `$${(cents / 100).toLocaleString('en-US')}`
  }
  return money(cents)
}

function buildSameDayNotes(
  recommendation: PaymentRecommendation,
  loanById: ReadonlyMap<string, LoanRecord>,
  ordinals: Record<string, number>,
): string[] {
  const notices: string[] = []
  for (const item of recommendation.sameDayScheduledPayments) {
    if (item.clearedByOneTime || item.scheduledPaidCents <= 0) continue
    const name = formatLoanName({
      id: item.loanId,
      name: loanById.get(item.loanId)?.name ?? item.loanName,
    }, ordinals)
    if (item.scheduledPaidCents < item.monthlyPaymentCents && item.balanceAfterScheduledCents === 0) {
      notices.push(`Your scheduled payment for ${name} only needs ${money(item.scheduledPaidCents)} today to finish it.`)
    } else {
      notices.push(`Your scheduled ${money(item.monthlyPaymentCents)} payment for ${name} is also due today.`)
    }
  }
  return notices
}

function compareOptionRank(left: RecommendedOption, right: RecommendedOption): number {
  const leftComplete = left.interestCents !== null
  const rightComplete = right.interestCents !== null
  if (leftComplete !== rightComplete) return leftComplete ? -1 : 1
  if (left.interestCents !== null && right.interestCents !== null && left.interestCents !== right.interestCents) {
    return left.interestCents - right.interestCents
  }
  if (left.payoffDate && right.payoffDate && left.payoffDate !== right.payoffDate) {
    return left.payoffDate.localeCompare(right.payoffDate)
  }
  return left.loanId.localeCompare(right.loanId)
}

function optionTargetLoanId(option: RecommendedOption, isMonthlyOnly: boolean): string | null {
  if (!isMonthlyOnly) return option.loanId
  if (option.recurringPolicy?.kind === 'target-loan') return option.recurringPolicy.loanId
  return null
}

function findRunnerUpOption(
  recommendation: PaymentRecommendation,
  winnerLoanId: string,
  isMonthlyOnly: boolean,
): { option: RecommendedOption; comparatorLoanId: string | null; comparatorLabel: string | null } | null {
  const candidates = recommendation.alternatives
    .filter((option) => option.interestCents !== null && option.allocationHash !== recommendation.option.allocationHash)
    .sort(compareOptionRank)

  const winnerPolicyKind = recommendation.option.recurringPolicy?.kind
  for (const candidate of candidates) {
    const targetId = optionTargetLoanId(candidate, isMonthlyOnly)
    if (targetId && targetId !== winnerLoanId) {
      return { option: candidate, comparatorLoanId: targetId, comparatorLabel: null }
    }
    if (isMonthlyOnly && candidate.recurringPolicy?.kind && candidate.recurringPolicy.kind !== winnerPolicyKind) {
      if (candidate.recurringPolicy.kind === 'smallest-balance') {
        return { option: candidate, comparatorLoanId: null, comparatorLabel: 'Smallest balance first' }
      }
      if (candidate.recurringPolicy.kind === 'highest-rate') {
        return { option: candidate, comparatorLoanId: null, comparatorLabel: 'Highest rate first' }
      }
    }
  }
  return null
}

function formatHigherRateWhy(
  explanation: HigherRateComparisonExplanation,
  ordinals: Record<string, number>,
  loanById: ReadonlyMap<string, LoanRecord>,
  baselineInterestCents: number | null,
  amountLabel: string,
  comparisonHeading: string,
): HomeWhyModel {
  const winnerName = formatLoanName({
    id: explanation.winner.loanId,
    name: loanById.get(explanation.winner.loanId)?.name ?? explanation.winner.loanName,
  }, ordinals)
  const comparatorName = formatLoanName({
    id: explanation.comparator.loanId,
    name: loanById.get(explanation.comparator.loanId)?.name ?? explanation.comparator.loanName,
  }, ordinals)
  const qualifiedPrefix = explanation.mode === 'combined' ? 'With your monthly plan, ' : ''

  let body: string
  switch (explanation.cueKind) {
    case 'complete-over-incomplete':
      body = `${qualifiedPrefix}putting ${amountLabel} toward ${winnerName} reaches a complete payoff estimate, while putting it toward ${comparatorName} (${explanation.comparator.annualRatePercent}%) does not.`
      break
    case 'meets-goal-date':
      body = `${qualifiedPrefix}putting ${amountLabel} toward ${winnerName} reaches your ${formatDate(explanation.payoffBy!, true)} goal date, while putting it toward ${comparatorName} (${explanation.comparator.annualRatePercent}%) misses it.`
      break
    case 'same-interest-earlier-payoff':
      body = `${qualifiedPrefix}putting ${amountLabel} toward ${winnerName} or ${comparatorName} costs the same in projected interest, but choosing ${winnerName} makes your overall plan finish ${dateDistance(explanation.winner.optionPayoffDate!, explanation.comparator.optionPayoffDate!)} sooner.`
      break
    case 'faster-baseline-payoff':
      body = `${comparatorName} has a higher rate (${explanation.comparator.annualRatePercent}%), but your ${money(explanation.comparator.monthlyPaymentCents)} monthly payment already pays it off in ${formatDate(explanation.comparator.baselinePayoffDate!, true)}. ${winnerName} keeps collecting interest until ${formatDate(explanation.winner.baselinePayoffDate!, true)}.`
      break
    case 'unpaid-interest-first': {
      const interestCoveredCents = explanation.comparator.oneTimeEffect?.interestPaidCents
        ?? explanation.comparator.accruedInterestCents
      const winnerPrincipalCents = explanation.winner.oneTimeEffect?.principalPaidCents ?? 0
      body = winnerPrincipalCents > 0
        ? `Putting ${amountLabel} on ${comparatorName} would only cover ${money(interestCoveredCents)} of unpaid interest due today without lowering its balance. Putting it on ${winnerName} lowers your balance by ${money(winnerPrincipalCents)} right away and saves more.`
        : `Putting ${amountLabel} on ${comparatorName} would only cover ${money(interestCoveredCents)} of unpaid interest due today without lowering its balance—so ${winnerName} lowers your balance right away and saves more.`
      break
    }
    case 'more-unused-cash':
      body = `${comparatorName} only has ${money(explanation.comparator.balanceCents)} left, so part of ${amountLabel} wouldn’t even be needed there. ${winnerName} puts more of your payment to work reducing interest.`
      break
    case 'exact-tie':
      body = `${qualifiedPrefix}both ${winnerName} and ${comparatorName} save the exact same interest and reach the same payoff date with ${amountLabel} extra today, so either one works equally well.`
      break
    default:
      body = `${qualifiedPrefix}with ${amountLabel} extra today, putting it toward ${winnerName} (${explanation.winner.annualRatePercent}%) saves more total interest than ${comparatorName} (${explanation.comparator.annualRatePercent}%).`
      break
  }

  let comparison: HomeWhyComparison | null = null
  if (
    baselineInterestCents !== null
    && explanation.winner.optionInterestCents !== null
    && explanation.comparator.optionInterestCents !== null
  ) {
    const winnerSavingsCents = clampInterestSavingsCents(baselineInterestCents - explanation.winner.optionInterestCents)
    const comparatorSavingsCents = clampInterestSavingsCents(baselineInterestCents - explanation.comparator.optionInterestCents)
    const diffCents = winnerSavingsCents - comparatorSavingsCents
    let summary: string
    if (explanation.cueKind === 'same-interest-earlier-payoff' && explanation.winner.optionPayoffDate && explanation.comparator.optionPayoffDate) {
      summary = `Same interest — choosing ${winnerName} finishes your overall plan ${dateDistance(explanation.winner.optionPayoffDate, explanation.comparator.optionPayoffDate)} sooner.`
    } else if (explanation.cueKind === 'meets-goal-date' && explanation.payoffBy) {
      summary = diffCents < 0
        ? `Reaches your ${formatDate(explanation.payoffBy, true)} goal (${money(Math.abs(diffCents))} more interest than ${comparatorName}).`
        : diffCents > 0
          ? `Reaches your ${formatDate(explanation.payoffBy, true)} goal and saves another ${money(diffCents)}.`
          : `Reaches your ${formatDate(explanation.payoffBy, true)} goal date.`
    } else if (diffCents > 0) {
      summary = `Choosing ${winnerName} saves another ${money(diffCents)}.`
    } else {
      summary = `Both loans save the exact same amount with ${amountLabel} extra.`
    }
    comparison = {
      heading: comparisonHeading,
      winnerName,
      winnerSavingsCents,
      comparatorName,
      comparatorSavingsCents,
      summary,
    }
  }

  return {
    title: explanation.cueKind === 'exact-tie'
      ? `Why either ${winnerName} or ${comparatorName} works`
      : `Why ${winnerName} over ${comparatorName}?`,
    body,
    comparison,
  }
}

function formatManualWhy(
  explanation: ManualStrategyComparisonExplanation,
  winnerName: string,
  autoName: string | null,
  baselineInterestCents: number | null,
  comparisonHeading: string,
): HomeWhyModel {
  const strategyName = strategyShortLabel(explanation.chosenStrategy)
  const isPinned = explanation.chosenStrategy.kind === 'target-loan'
  const title = isPinned ? `You pinned ${winnerName}` : `Following ${strategyName}`

  let body: string
  if (isPinned) {
    body = `You chose to focus on ${winnerName} in Strategy, so extra money goes here first.`
  } else if (explanation.chosenStrategy.kind === 'smallest-balance') {
    body = `You chose Snowball in Strategy, which puts extra money toward your smallest balance (${winnerName}) first.`
  } else {
    body = `You chose Avalanche in Strategy, which puts extra money toward your highest interest rate (${winnerName}) first.`
  }

  let comparison: HomeWhyComparison | null = null
  if (
    baselineInterestCents !== null
    && explanation.chosenInterestCents !== null
    && explanation.autoInterestCents !== null
    && autoName
    && autoName !== winnerName
  ) {
    const winnerSavingsCents = clampInterestSavingsCents(baselineInterestCents - explanation.chosenInterestCents)
    const autoSavingsCents = clampInterestSavingsCents(baselineInterestCents - explanation.autoInterestCents)
    const extraCost = Math.max(0, explanation.chosenInterestCents - explanation.autoInterestCents)
    comparison = {
      heading: comparisonHeading,
      winnerName,
      winnerSavingsCents,
      comparatorName: `${autoName} (Save the most interest)`,
      comparatorSavingsCents: autoSavingsCents,
      summary: extraCost > 0
        ? `Save the most interest (${autoName}) would save ${money(extraCost)} more in interest.`
        : 'Matches the lowest projected interest.',
    }
  }

  return { title, body, comparison }
}

export function buildPlanWhyModel(params: {
  includedLoans: readonly LoanRecord[]
  baselinePortfolio: PortfolioProjection | null
  recommendation: PaymentRecommendation | null
  fullPayoff?: FullPayoffQuote | null
  ordinals: Record<string, number>
  explanation: RecommendationExplanation | null
}): HomeWhyModel | null {
  const { includedLoans, baselinePortfolio, recommendation, fullPayoff, ordinals, explanation } = params
  if (!baselinePortfolio || includedLoans.length === 0) {
    return null
  }

  const loanById = new Map(includedLoans.map((loan) => [loan.id, loan]))

  // 0. Current-month full-payoff quote (no regular recommendation needed)
  if (fullPayoff) {
    const items = fullPayoff.allocations.map((alloc) => ({
      loanId: alloc.loanId,
      loanName: formatLoanName({ id: alloc.loanId, name: loanById.get(alloc.loanId)?.name ?? alloc.loanName }, ordinals),
      amountCents: alloc.amountCents,
      paidOff: true,
    }))
    const leftoverCents = Math.max(0, fullPayoff.requestedOneTimeCents - fullPayoff.totalCents)
    return {
      title: includedLoans.length === 1 ? 'Pays off your loan today' : 'Pays off all loans today',
      body: `Paying ${money(fullPayoff.totalCents)} today covers every remaining balance and stops future daily interest. Confirm exact payoff figures with your servicer before sending.`,
      comparison: null,
      split: {
        heading: 'Today’s payoff breakdown',
        items,
        leftoverCents,
      },
    }
  }

  if (!recommendation) return null

  const recBaselineProj = recommendation.result.oneTime.baseline.projection
  const baselineInterestCents = recBaselineProj.status === 'paid-off'
    ? recBaselineProj.remainingInterestCents
    : null
  const oneTimeCents = recommendation.result.request.oneTimeCents
  const monthlyCents = recommendation.result.request.extraMonthlyCents
  const rollFreed = recommendation.preferences.rollFreedMinimums
  const sameDayNotes = buildSameDayNotes(recommendation, loanById, ordinals)
  const attachNotes = (model: HomeWhyModel): HomeWhyModel =>
    sameDayNotes.length > 0 ? { ...model, sameDayNotes } : model

  // 1. Multi-loan one-time spillover or full payoff today
  const oneTimeAllocs = recommendation.oneTimePlan.allocations
  if (oneTimeCents > 0 && (recommendation.oneTimePlan.allPaidOffToday || oneTimeAllocs.length > 1)) {
    const items = oneTimeAllocs.map((alloc) => ({
      loanId: alloc.loanId,
      loanName: formatLoanName({ id: alloc.loanId, name: loanById.get(alloc.loanId)?.name ?? alloc.loanName }, ordinals),
      amountCents: alloc.appliedCents,
      paidOff: alloc.paidOff,
    }))
    const leftoverCents = recommendation.oneTimePlan.unusedCents
    return attachNotes({
      title: recommendation.oneTimePlan.allPaidOffToday ? 'Pays off all loans today' : 'How your payment splits',
      body: recommendation.oneTimePlan.allPaidOffToday
        ? `Your ${formatCashLabel(oneTimeCents)} payment covers every remaining balance today so no future interest accrues.`
        : `Your ${formatCashLabel(oneTimeCents)} payment pays off your top priority loan and sends the remainder to the next best loan automatically.`,
      comparison: null,
      split: {
        heading: 'Today’s payment breakdown',
        items,
        leftoverCents,
      },
    })
  }

  // 2. Counter-intuitive lower-rate-beats-higher-rate explanation
  if (explanation?.kind === 'lower-rate-beats-higher-rate') {
    const amountLabel = oneTimeCents > 0
      ? formatCashLabel(oneTimeCents)
      : `${formatCashLabel(monthlyCents)}/mo`
    const heading = oneTimeCents > 0 && monthlyCents > 0
      ? 'With your current plan'
      : oneTimeCents > 0
        ? `With ${formatCashLabel(oneTimeCents)} extra today`
        : `With +${formatCashLabel(monthlyCents)}/mo extra`
    return attachNotes(
      formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, amountLabel, heading),
    )
  }

  const isMonthlyOnly = oneTimeCents === 0 && monthlyCents > 0
  const monthlyTargetId = recommendation.firstMonthlyPayments[0]?.loanId
    ?? (recommendation.option.recurringPolicy?.kind === 'target-loan' ? recommendation.option.recurringPolicy.loanId : undefined)
  const winnerLoan = (isMonthlyOnly && monthlyTargetId ? loanById.get(monthlyTargetId) : undefined)
    ?? loanById.get(recommendation.option.loanId)
    ?? (monthlyTargetId ? loanById.get(monthlyTargetId) : undefined)
    ?? includedLoans[0]!
  const winnerName = formatLoanName(winnerLoan, ordinals)
  const comparisonHeading = oneTimeCents > 0 && monthlyCents > 0
    ? 'With your current plan'
    : oneTimeCents > 0
      ? `With ${formatCashLabel(oneTimeCents)} extra today`
      : monthlyCents > 0
        ? `With +${formatCashLabel(monthlyCents)}/mo extra`
        : 'With rollover enabled'

  // 3. Manual strategy vs Auto
  if (explanation?.kind === 'manual-vs-auto') {
    const autoOpt = recommendation.autoBenchmark?.option
    const autoLoanId = isMonthlyOnly
      ? (recommendation.autoBenchmark?.firstMonthlyPayments[0]?.loanId
          ?? (autoOpt?.recurringPolicy?.kind === 'target-loan' ? autoOpt.recurringPolicy.loanId : autoOpt?.loanId))
      : autoOpt?.loanId
    const autoLoan = autoLoanId ? loanById.get(autoLoanId) : undefined
    const autoName = autoLoan ? formatLoanName(autoLoan, ordinals) : null
    return attachNotes(
      formatManualWhy(explanation, winnerName, autoName, baselineInterestCents, comparisonHeading),
    )
  }

  // 4. Rollover-only (no extra cash or monthly extra)
  if (oneTimeCents === 0 && monthlyCents === 0 && rollFreed) {
    return attachNotes({
      title: 'How rollover works',
      body: 'You keep paying your same monthly total as each loan finishes, automatically redirecting freed minimums toward your remaining loans to cut total interest.',
      comparison: null,
    })
  }

  // 5. Standard Auto winner (highest rate or single loan)
  const runnerUpMatch = findRunnerUpOption(recommendation, winnerLoan.id, isMonthlyOnly)
  const runnerUp = runnerUpMatch?.option ?? null
  const runnerUpLoan = runnerUpMatch?.comparatorLoanId ? loanById.get(runnerUpMatch.comparatorLoanId) : undefined
  const runnerUpName = runnerUpLoan
    ? formatLoanName(runnerUpLoan, ordinals)
    : (runnerUpMatch?.comparatorLabel ?? null)

  let comparison: HomeWhyComparison | null = null
  if (
    baselineInterestCents !== null
    && recommendation.option.interestCents !== null
    && runnerUp?.interestCents != null
    && runnerUpName
  ) {
    const winnerSavingsCents = clampInterestSavingsCents(baselineInterestCents - recommendation.option.interestCents)
    const runnerUpSavingsCents = clampInterestSavingsCents(baselineInterestCents - runnerUp.interestCents)
    const diffCents = Math.max(0, winnerSavingsCents - runnerUpSavingsCents)
    comparison = {
      heading: comparisonHeading,
      winnerName,
      winnerSavingsCents,
      comparatorName: runnerUpName,
      comparatorSavingsCents: runnerUpSavingsCents,
      summary: diffCents > 0
        ? `Choosing ${winnerName} saves another ${money(diffCents)}.`
        : 'Both loans save the exact same amount with this plan.',
    }
  }

  const isHighestRate = includedLoans.every((loan) => winnerLoan.annualRatePercent >= loan.annualRatePercent)
  const body = includedLoans.length === 1
    ? `Every extra dollar reduces ${winnerName}’s ${winnerLoan.annualRatePercent}% balance right away, cutting future daily interest and finishing sooner.`
    : isHighestRate
      ? `${winnerName} has your highest interest rate (${winnerLoan.annualRatePercent}%) and stays open on minimum payments, so every extra dollar reduces the most future interest.`
      : `Putting extra money toward ${winnerName} (${winnerLoan.annualRatePercent}%) saves the most total interest across your loans.`

  return attachNotes({
    title: `Why ${winnerName}?`,
    body,
    comparison,
  })
}
