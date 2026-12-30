import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import type { PlanPreferences } from '../domain/oneTimePayment'
import type { PaymentRecommendation, RecommendedOption } from '../domain/paymentRecommendations'
import type { LoanRecord, PortfolioProjection } from '../domain/portfolio'
import {
  explainRecommendationChoice,
  type HigherRateComparisonExplanation,
  type ManualStrategyComparisonExplanation,
} from '../domain/recommendationExplanation'
import { projectRecurringSummary, type RecurringPolicy } from '../domain/recurringPayments'
import { dateDistance, formatDate, money } from '../format'
import {
  computeDuplicateOrdinals,
  formatLoanName,
  strategyShortLabel,
  type StaleBalanceNotice,
} from './actionPlan'
import {
  buildRepaymentBreakdown,
  clampInterestSavingsCents,
  type RepaymentBreakdownModel,
} from './repaymentCosts'

export const IDLE_HOME_PROBE_CENTS = 10_000

export interface HomeMetricCell {
  readonly label: string
  readonly value: string
  readonly caption: string
  readonly tone?: 'savings' | 'neutral'
}

export interface HomeHeroFooter {
  readonly kind: 'why' | 'review-loan' | 'review-minimums' | 'include-all' | 'none'
  readonly label: string
  readonly loanId?: string
  readonly warningCount?: number
}

export interface HomeHeroModel {
  readonly kind: 'empty' | 'all-hidden' | 'unavailable' | 'incomplete' | 'payoff-today' | 'single' | 'ready'
  readonly updating?: boolean
  readonly headline: string
  readonly subline: string
  readonly sublineTone?: 'savings' | 'muted' | 'neutral'
  readonly metrics?: {
    readonly debtFree: HomeMetricCell
    readonly totalToRepay: HomeMetricCell
  }
  readonly breakdown?: RepaymentBreakdownModel
  readonly staleNotice?: StaleBalanceNotice
  readonly footer: HomeHeroFooter
}

export interface HomeWhyComparison {
  readonly heading: string
  readonly winnerName: string
  readonly winnerSavingsCents: number
  readonly comparatorName: string
  readonly comparatorSavingsCents: number
  readonly summary: string
}

export interface HomeWhyModel {
  readonly title: string
  readonly body: string
  readonly comparison: HomeWhyComparison | null
}

export interface HomePlanModel {
  readonly hero: HomeHeroModel
  readonly why: HomeWhyModel | null
  readonly ordinals: Record<string, number>
}

export interface HomePlanInput {
  readonly allSortedLoans: readonly LoanRecord[]
  readonly includedLoans: readonly LoanRecord[]
  readonly baselinePortfolio: PortfolioProjection | null
  readonly warningLoanCount: number
  readonly recommendation: PaymentRecommendation | null
  readonly payoffTodayTotalCents: number | null
  readonly unavailableMessage?: string | null
  readonly isUpdating?: boolean
  readonly preferences: PlanPreferences
  readonly freshness?: PortfolioFreshnessSummary | null
}

function buildStaleNotice(
  freshness: PortfolioFreshnessSummary | null | undefined,
  payoffTodayMode = false,
): StaleBalanceNotice | undefined {
  if (!freshness || !freshness.firstStaleIncludedLoanId || freshness.staleIncludedLoanIds.length === 0) {
    return undefined
  }
  const count = freshness.staleIncludedLoanIds.length
  return {
    text: payoffTodayMode
      ? 'Confirm current balances before paying'
      : `${count} ${count === 1 ? 'balance needs' : 'balances need'} checking`,
    actionLabel: 'Review',
    targetLoanId: freshness.firstStaleIncludedLoanId,
  }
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

function findRunnerUpOption(recommendation: PaymentRecommendation): RecommendedOption | null {
  const winnerId = recommendation.option.loanId
  const candidates = recommendation.alternatives
    .filter((option) => option.loanId !== winnerId && option.interestCents !== null)
    .sort(compareOptionRank)
  return candidates[0] ?? null
}

function findDistinctTiedOptions(recommendation: PaymentRecommendation): RecommendedOption[] {
  const winner = recommendation.option
  if (winner.interestCents === null || winner.payoffDate === null) return []
  const byLoan = new Map<string, RecommendedOption>([[winner.loanId, winner]])
  for (const option of recommendation.alternatives) {
    if (
      option.interestCents === winner.interestCents
      && option.payoffDate === winner.payoffDate
      && !byLoan.has(option.loanId)
    ) {
      byLoan.set(option.loanId, option)
    }
  }
  return [...byLoan.values()]
}

function baselineInterestForComparison(
  includedLoans: readonly LoanRecord[],
  baselinePortfolio: PortfolioProjection,
  recommendation: PaymentRecommendation,
): number | null {
  if (baselinePortfolio.projection.status !== 'paid-off') return null
  if (!recommendation.preferences.rollFreedMinimums || includedLoans.length < 2) {
    return baselinePortfolio.projection.remainingInterestCents
  }
  const policy: RecurringPolicy = recommendation.option.recurringPolicy ?? { kind: recommendation.option.strategy }
  const rolloverBaseline = projectRecurringSummary(includedLoans, {
    extraMonthlyCents: 0,
    extraPayments: [],
    policy,
    rollFreedMinimums: true,
  })
  return rolloverBaseline?.remainingInterestCents ?? baselinePortfolio.projection.remainingInterestCents
}

function formatHigherRateWhy(
  explanation: HigherRateComparisonExplanation,
  ordinals: Record<string, number>,
  loanById: ReadonlyMap<string, LoanRecord>,
  baselineInterestCents: number | null,
  probeLabel: string,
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
      body = `${qualifiedPrefix}putting ${probeLabel} toward ${winnerName} reaches a complete payoff estimate, while putting it toward ${comparatorName} (${explanation.comparator.annualRatePercent}%) does not.`
      break
    case 'meets-goal-date':
      body = `${qualifiedPrefix}putting ${probeLabel} toward ${winnerName} reaches your ${formatDate(explanation.payoffBy!, true)} goal date, while putting it toward ${comparatorName} (${explanation.comparator.annualRatePercent}%) misses it.`
      break
    case 'same-interest-earlier-payoff':
      body = `${qualifiedPrefix}putting ${probeLabel} toward ${winnerName} or ${comparatorName} costs the same in projected interest, but choosing ${winnerName} makes your overall plan finish ${dateDistance(explanation.winner.optionPayoffDate!, explanation.comparator.optionPayoffDate!)} sooner.`
      break
    case 'faster-baseline-payoff':
      body = `${comparatorName} has a higher rate (${explanation.comparator.annualRatePercent}%), but your ${money(explanation.comparator.monthlyPaymentCents)} monthly payment already pays it off in ${formatDate(explanation.comparator.baselinePayoffDate!, true)}. ${winnerName} keeps collecting interest until ${formatDate(explanation.winner.baselinePayoffDate!, true)}.`
      break
    case 'unpaid-interest-first':
      body = `${comparatorName} has ${money(explanation.comparator.accruedInterestCents)} of unpaid interest sitting on it right now. A ${probeLabel} payment would only cover that unpaid interest without lowering the loan balance—so ${winnerName} lowers your balance right away and saves more.`
      break
    case 'more-unused-cash':
      body = `${comparatorName} only has ${money(explanation.comparator.balanceCents)} left, so part of ${probeLabel} wouldn’t even be needed there. ${winnerName} puts more of your payment to work reducing interest.`
      break
    case 'exact-tie':
      body = `${qualifiedPrefix}both ${winnerName} and ${comparatorName} save the exact same interest and reach the same payoff date with ${probeLabel} extra today, so either one works equally well.`
      break
    default:
      body = `${qualifiedPrefix}with ${probeLabel} extra today, putting it toward ${winnerName} (${explanation.winner.annualRatePercent}%) saves more total interest than ${comparatorName} (${explanation.comparator.annualRatePercent}%).`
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
      summary = `Both loans save the exact same amount with ${probeLabel} extra.`
    }
    comparison = {
      heading: `Example: with ${probeLabel} extra today`,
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

export function buildExploreWhyModel(params: {
  includedLoans: readonly LoanRecord[]
  baselinePortfolio: PortfolioProjection | null
  recommendation: PaymentRecommendation | null
  ordinals: Record<string, number>
  explanation: ReturnType<typeof explainRecommendationChoice>
}): HomeWhyModel | null {
  const { includedLoans, baselinePortfolio, recommendation, ordinals, explanation } = params
  if (!baselinePortfolio || !recommendation || explanation?.kind !== 'lower-rate-beats-higher-rate') {
    return null
  }
  const amountCents = recommendation.result.request.oneTimeCents
  if (amountCents <= 0) return null
  const loanById = new Map(includedLoans.map((loan) => [loan.id, loan]))
  // Match Explore's PaymentActionCard baseline (the recommendation's own minimums baseline) so savings never diverge mid-recalculation.
  const recBaselineProj = recommendation.result.oneTime.baseline.projection
  const baselineInterestCents = recBaselineProj.status === 'paid-off'
    ? recBaselineProj.remainingInterestCents
    : null
  const amountLabel = amountCents % 100 === 0 ? `$${(amountCents / 100).toLocaleString('en-US')}` : money(amountCents)
  const model = formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, amountLabel)
  if (!model.comparison) return model
  return {
    ...model,
    comparison: {
      ...model.comparison,
      heading: explanation.mode === 'combined' ? 'With your current plan' : `With ${amountLabel} extra today`,
    },
  }
}

function formatManualWhy(
  explanation: ManualStrategyComparisonExplanation,
  winnerName: string,
  autoName: string | null,
  baselineInterestCents: number | null,
  probeLabel: string,
): HomeWhyModel {
  const strategyName = strategyShortLabel(explanation.chosenStrategy)
  const isPinned = explanation.chosenStrategy.kind === 'target-loan'
  const title = isPinned ? `You pinned ${winnerName}` : `Following ${strategyName}`

  let body: string
  if (isPinned) {
    body = `You chose to focus on ${winnerName} in Explore, so extra money goes here first.`
  } else if (explanation.chosenStrategy.kind === 'smallest-balance') {
    body = `You chose Snowball in Explore, which puts extra money toward your smallest balance (${winnerName}) first.`
  } else {
    body = `You chose Avalanche in Explore, which puts extra money toward your highest interest rate (${winnerName}) first.`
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
      heading: `Example: with ${probeLabel} extra today`,
      winnerName,
      winnerSavingsCents,
      comparatorName: `${autoName} (Auto)`,
      comparatorSavingsCents: autoSavingsCents,
      summary: extraCost > 0
        ? `Auto (${autoName}) would save ${money(extraCost)} more in interest.`
        : `Matches Auto’s lowest projected interest.`,
    }
  }

  return { title, body, comparison }
}

export function buildHomePlan(input: HomePlanInput): HomePlanModel {
  const {
    allSortedLoans,
    includedLoans,
    baselinePortfolio,
    warningLoanCount,
    recommendation,
    payoffTodayTotalCents,
    unavailableMessage,
    isUpdating = false,
    preferences,
    freshness,
  } = input

  const ordinals = computeDuplicateOrdinals(allSortedLoans)
  const allCount = allSortedLoans.length
  const includedCount = includedLoans.length

  if (allCount === 0) {
    return {
      hero: {
        kind: 'empty',
        headline: 'Add a loan to get started',
        subline: 'See which loan to focus on first.',
        footer: { kind: 'none', label: '' },
      },
      why: null,
      ordinals,
    }
  }

  if (includedCount === 0 || !baselinePortfolio) {
    const headline = allCount === 1 ? 'Your loan is hidden' : `All ${allCount} loans are hidden`
    return {
      hero: {
        kind: 'all-hidden',
        headline,
        subline: 'Include a loan to see where extra money goes first.',
        sublineTone: 'muted',
        footer: {
          kind: 'include-all',
          label: allCount === 1 ? 'Include your loan' : `Include all ${allCount} loans`,
        },
      },
      why: null,
      ordinals,
    }
  }

  if (unavailableMessage) {
    return {
      hero: {
        kind: 'unavailable',
        headline: 'Update your loan payment dates',
        subline: unavailableMessage,
        sublineTone: 'muted',
        staleNotice: buildStaleNotice(freshness, false),
        footer: {
          kind: 'review-minimums',
          label: 'Review loans',
          warningCount: warningLoanCount,
        },
      },
      why: null,
      ordinals,
    }
  }

  if (baselinePortfolio.projection.status !== 'paid-off') {
    const isInsufficient = baselinePortfolio.projection.status === 'insufficient-payment'
    return {
      hero: {
        kind: 'incomplete',
        headline: isInsufficient
          ? 'Minimums won’t pay off every loan'
          : 'Payoff extends past 100 years',
        subline: isInsufficient
          ? 'At least one loan’s minimum doesn’t cover interest yet.'
          : 'Increase a monthly payment to reach a payoff date.',
        sublineTone: 'muted',
        staleNotice: buildStaleNotice(freshness, false),
        footer: {
          kind: 'review-minimums',
          label: 'Review minimums',
          warningCount: warningLoanCount,
        },
      },
      why: null,
      ordinals,
    }
  }

  const paidOff = baselinePortfolio.projection
  const breakdown = buildRepaymentBreakdown({
    portfolio: baselinePortfolio,
    projection: paidOff,
  })
  const baseMetrics = {
    debtFree: {
      label: includedCount < allCount ? 'Paid off' : 'Debt-free',
      value: formatDate(paidOff.payoffDate, true),
      caption: `${money(baselinePortfolio.monthlyPaymentCents)}/mo minimums`,
    },
    totalToRepay: {
      label: 'Total to repay',
      value: money(paidOff.totalPaymentsCents),
      caption: 'View breakdown',
    },
  }

  // Total payoff today <= $100: show exact payoff amount instead of inventing priority.
  if (payoffTodayTotalCents !== null && payoffTodayTotalCents > 0 && payoffTodayTotalCents <= IDLE_HOME_PROBE_CENTS) {
    const loanWord = includedCount === 1 ? 'your loan' : 'your loans'
    return {
      hero: {
        kind: 'payoff-today',
        headline: `${money(payoffTodayTotalCents)} pays off ${loanWord} today`,
        subline: 'Confirm exact payoff with your servicer before paying',
        sublineTone: 'savings',
        metrics: baseMetrics,
        breakdown,
        staleNotice: buildStaleNotice(freshness, true),
        footer: { kind: 'review-minimums', label: 'Review balances' },
      },
      why: null,
      ordinals,
    }
  }

  // Single included loan: name it directly and skip comparative Why.
  if (includedCount === 1) {
    const only = includedLoans[0]!
    const onlyName = formatLoanName(only, ordinals)
    const balanceCents = only.principalCents + only.accruedInterestCents
    return {
      hero: {
        kind: 'single',
        headline: `Focus on ${onlyName}`,
        subline: `${only.annualRatePercent}% APR · ${money(balanceCents)} balance`,
        metrics: baseMetrics,
        breakdown,
        staleNotice: buildStaleNotice(freshness, false),
        footer: { kind: 'review-loan', label: `Review ${onlyName}`, loanId: only.id },
      },
      why: null,
      ordinals,
    }
  }

  // 2+ loans while initial calculation settles
  if (!recommendation) {
    return {
      hero: {
        kind: 'ready',
        updating: true,
        headline: 'Finding your priority loan…',
        subline: `${includedCount} loans · ${money(baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents)} owed`,
        metrics: baseMetrics,
        breakdown,
        staleNotice: buildStaleNotice(freshness, false),
        footer: { kind: 'none', label: '' },
      },
      why: null,
      ordinals,
    }
  }

  const loanById = new Map(includedLoans.map((loan) => [loan.id, loan]))
  const winnerLoan = loanById.get(recommendation.option.loanId) ?? includedLoans[0]!
  const winnerName = formatLoanName(winnerLoan, ordinals)
  const winnerBalanceCents = winnerLoan.principalCents + winnerLoan.accruedInterestCents
  const probeLabel = '$100'
  const baselineInterestCents = baselineInterestForComparison(includedLoans, baselinePortfolio, recommendation)
  const explanation = explainRecommendationChoice(recommendation, 'one-time')
  const distinctTied = recommendation.tied ? findDistinctTiedOptions(recommendation) : []
  const isTrueTie = preferences.strategy.kind === 'auto' && distinctTied.length >= 2

  let headline = `Focus on ${winnerName} first`
  let subline = `${winnerLoan.annualRatePercent}% APR · ${money(winnerBalanceCents)} balance`
  let footerLabel = `Why ${winnerName}?`
  let why: HomeWhyModel | null

  if (explanation?.kind === 'manual-vs-auto') {
    const autoLoanId = recommendation.autoBenchmark?.option.loanId
    const autoLoan = autoLoanId ? loanById.get(autoLoanId) : undefined
    const autoName = autoLoan ? formatLoanName(autoLoan, ordinals) : null
    why = formatManualWhy(explanation, winnerName, autoName, baselineInterestCents, probeLabel)
    footerLabel = `Why ${winnerName}?`
  } else if (isTrueTie) {
    const secondOpt = distinctTied[1]!
    const secondLoan = loanById.get(secondOpt.loanId)
    const secondName = secondLoan ? formatLoanName(secondLoan, ordinals) : secondOpt.loanName
    headline = distinctTied.length === 2
      ? `Either ${winnerName} or ${secondName} works`
      : 'Either top loan works'
    subline = 'Same interest saved and same payoff date'
    footerLabel = 'Why either loan works'

    const winnerSavingsCents = baselineInterestCents !== null && recommendation.option.interestCents !== null
      ? clampInterestSavingsCents(baselineInterestCents - recommendation.option.interestCents)
      : null
    why = {
      title: 'Why either loan works',
      body: `With ${probeLabel} extra today, putting it toward ${winnerName} or ${secondName} saves the exact same interest and reaches the same payoff date.`,
      comparison: winnerSavingsCents !== null
        ? {
            heading: `Example: with ${probeLabel} extra today`,
            winnerName,
            winnerSavingsCents,
            comparatorName: secondName,
            comparatorSavingsCents: winnerSavingsCents,
            summary: 'Both loans save the exact same amount.',
          }
        : null,
    }
  } else if (explanation?.kind === 'lower-rate-beats-higher-rate') {
    const comparatorName = formatLoanName({
      id: explanation.comparator.loanId,
      name: loanById.get(explanation.comparator.loanId)?.name ?? explanation.comparator.loanName,
    }, ordinals)
    footerLabel = `Why ${winnerName} over ${comparatorName}?`
    why = formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, probeLabel)
  } else {
    const runnerUp = findRunnerUpOption(recommendation)
    const runnerUpLoan = runnerUp ? loanById.get(runnerUp.loanId) : undefined
    const runnerUpName = runnerUpLoan ? formatLoanName(runnerUpLoan, ordinals) : (runnerUp?.loanName ?? null)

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
        heading: `Example: with ${probeLabel} extra today`,
        winnerName,
        winnerSavingsCents,
        comparatorName: runnerUpName,
        comparatorSavingsCents: runnerUpSavingsCents,
        summary: diffCents > 0
          ? `Choosing ${winnerName} saves another ${money(diffCents)}.`
          : `Both loans save the exact same amount with ${probeLabel} extra.`,
      }
    }

    const isHighestRate = includedLoans.every((loan) => winnerLoan.annualRatePercent >= loan.annualRatePercent)
    why = {
      title: `Why ${winnerName} first?`,
      body: isHighestRate
        ? `${winnerName} has your highest interest rate (${winnerLoan.annualRatePercent}%) and stays open on minimum payments, so every extra dollar reduces the most future interest.`
        : `Putting extra money toward ${winnerName} (${winnerLoan.annualRatePercent}%) saves the most total interest across your loans.`,
      comparison,
    }
  }

  return {
    hero: {
      kind: 'ready',
      updating: isUpdating,
      headline,
      subline,
      metrics: baseMetrics,
      breakdown,
      staleNotice: buildStaleNotice(freshness, false),
      footer: { kind: 'why', label: footerLabel },
    },
    why,
    ordinals,
  }
}
