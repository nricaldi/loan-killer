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
  readonly captionTone?: 'savings' | 'neutral'
}

export interface HomeHeroFooter {
  readonly kind: 'why' | 'review-loan' | 'review-minimums' | 'include-all' | 'placeholder' | 'none'
  readonly label: string
  readonly loanId?: string
  readonly warningCount?: number
}

export interface HomeHeroModel {
  readonly kind: 'empty' | 'all-hidden' | 'unavailable' | 'incomplete' | 'payoff-today' | 'single' | 'ready' | 'active'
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
  readonly activeAmountCents?: number
  readonly payoffTodayTotalCents: number | null
  readonly unavailableMessage?: string | null
  readonly isUpdating?: boolean
  readonly preferences: PlanPreferences
  readonly freshness?: PortfolioFreshnessSummary | null
}

interface ComparisonBaseline {
  readonly remainingInterestCents: number | null
  readonly payoffDate: string | null
  readonly isRolloverBaseline: boolean
}

export function formatHomeCashLabel(cents: number): string {
  if (cents % 100 === 0) {
    return `$${(cents / 100).toLocaleString('en-US')}`
  }
  return money(cents)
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

// Compare Home's extra cash against a zero-cash plan with the same rollover setting
// so rollover savings are never misattributed to a small lump-sum payment.
function baselineForHomeCash(
  recommendation: PaymentRecommendation,
): ComparisonBaseline {
  const recBaseline = recommendation.result.oneTime.baseline
  const recBaselineProj = recBaseline.projection
  const baselineLoans = recBaseline.loans.map((entry) => entry.loan)

  if (recommendation.preferences.rollFreedMinimums && baselineLoans.length >= 2) {
    const policy: RecurringPolicy = recommendation.option.recurringPolicy ?? { kind: recommendation.option.strategy }
    const rolloverBaseline = projectRecurringSummary(baselineLoans, {
      extraMonthlyCents: 0,
      extraPayments: [],
      policy,
      rollFreedMinimums: true,
    })
    if (rolloverBaseline) {
      return {
        remainingInterestCents: rolloverBaseline.remainingInterestCents,
        payoffDate: rolloverBaseline.payoffDate,
        isRolloverBaseline: true,
      }
    }
  }

  return {
    remainingInterestCents: recBaselineProj.status === 'paid-off' ? recBaselineProj.remainingInterestCents : null,
    payoffDate: recBaselineProj.status === 'paid-off' ? recBaselineProj.payoffDate : null,
    isRolloverBaseline: false,
  }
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

export function buildPlanWhyModel(params: {
  includedLoans: readonly LoanRecord[]
  baselinePortfolio: PortfolioProjection | null
  recommendation: PaymentRecommendation | null
  ordinals: Record<string, number>
  explanation: ReturnType<typeof explainRecommendationChoice>
}): HomeWhyModel | null {
  const { includedLoans, baselinePortfolio, recommendation, ordinals, explanation } = params
  if (!baselinePortfolio || !recommendation || includedLoans.length === 0) {
    return null
  }

  const loanById = new Map(includedLoans.map((loan) => [loan.id, loan]))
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
        ? `Your ${formatHomeCashLabel(oneTimeCents)} payment covers every remaining balance today so no future interest accrues.`
        : `Your ${formatHomeCashLabel(oneTimeCents)} payment pays off your top priority loan and sends the remainder to the next best loan automatically.`,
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
      ? formatHomeCashLabel(oneTimeCents)
      : `${formatHomeCashLabel(monthlyCents)}/mo`
    const heading = oneTimeCents > 0 && monthlyCents > 0
      ? 'With your current plan'
      : oneTimeCents > 0
        ? `With ${formatHomeCashLabel(oneTimeCents)} extra today`
        : `With +${formatHomeCashLabel(monthlyCents)}/mo extra`
    return attachNotes(
      formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, amountLabel, heading),
    )
  }

  const winnerLoan = loanById.get(recommendation.option.loanId)
    ?? (recommendation.firstMonthlyPayments[0] ? loanById.get(recommendation.firstMonthlyPayments[0].loanId) : undefined)
    ?? includedLoans[0]!
  const winnerName = formatLoanName(winnerLoan, ordinals)
  const comparisonHeading = oneTimeCents > 0 && monthlyCents > 0
    ? 'With your current plan'
    : oneTimeCents > 0
      ? `With ${formatHomeCashLabel(oneTimeCents)} extra today`
      : monthlyCents > 0
        ? `With +${formatHomeCashLabel(monthlyCents)}/mo extra`
        : 'With rollover enabled'

  // 3. Manual strategy vs Auto
  if (explanation?.kind === 'manual-vs-auto') {
    const autoLoanId = recommendation.autoBenchmark?.option.loanId
    const autoLoan = autoLoanId ? loanById.get(autoLoanId) : undefined
    const autoName = autoLoan ? formatLoanName(autoLoan, ordinals) : null
    const manual = formatManualWhy(explanation, winnerName, autoName, baselineInterestCents, comparisonHeading)
    return attachNotes({
      ...manual,
      body: manual.body.replaceAll(' in Explore', ' in Strategy'),
    })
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
  const amountLabel = formatHomeCashLabel(amountCents)
  const heading = explanation.mode === 'combined' ? 'With your current plan' : `With ${amountLabel} extra today`
  return formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, amountLabel, heading)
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
      heading: comparisonHeading,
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

function buildComparativeWhy(params: {
  includedLoans: readonly LoanRecord[]
  recommendation: PaymentRecommendation
  comparisonBaseline: ComparisonBaseline
  ordinals: Record<string, number>
  loanById: ReadonlyMap<string, LoanRecord>
  winnerLoan: LoanRecord
  winnerName: string
  preferences: PlanPreferences
  amountCents: number
  isActiveCash: boolean
  sameDayNotes?: readonly string[]
}): { why: HomeWhyModel; footerLabel: string; isTrueTie: boolean; secondTieName: string | null } {
  const {
    includedLoans,
    recommendation,
    comparisonBaseline,
    ordinals,
    loanById,
    winnerLoan,
    winnerName,
    preferences,
    amountCents,
    isActiveCash,
    sameDayNotes,
  } = params

  const amountLabel = formatHomeCashLabel(amountCents)
  const rolloverSuffix = comparisonBaseline.isRolloverBaseline ? ' (vs. rollover plan)' : ''
  const comparisonHeading = isActiveCash
    ? `With ${amountLabel} extra today${rolloverSuffix}`
    : `Example: with ${amountLabel} extra today${rolloverSuffix}`
  const baselineInterestCents = comparisonBaseline.remainingInterestCents
  const explanation = explainRecommendationChoice(recommendation, 'one-time')
  const distinctTied = recommendation.tied ? findDistinctTiedOptions(recommendation) : []
  const isTrueTie = preferences.strategy.kind === 'auto' && distinctTied.length >= 2
  const attachNotes = (model: HomeWhyModel): HomeWhyModel =>
    sameDayNotes && sameDayNotes.length > 0 ? { ...model, sameDayNotes } : model

  if (explanation?.kind === 'manual-vs-auto') {
    const autoLoanId = recommendation.autoBenchmark?.option.loanId
    const autoLoan = autoLoanId ? loanById.get(autoLoanId) : undefined
    const autoName = autoLoan ? formatLoanName(autoLoan, ordinals) : null
    return {
      why: attachNotes(formatManualWhy(explanation, winnerName, autoName, baselineInterestCents, comparisonHeading)),
      footerLabel: `Why ${winnerName}?`,
      isTrueTie: false,
      secondTieName: null,
    }
  }

  if (isTrueTie) {
    const secondOpt = distinctTied[1]!
    const secondLoan = loanById.get(secondOpt.loanId)
    const secondName = secondLoan ? formatLoanName(secondLoan, ordinals) : secondOpt.loanName
    const winnerSavingsCents = baselineInterestCents !== null && recommendation.option.interestCents !== null
      ? clampInterestSavingsCents(baselineInterestCents - recommendation.option.interestCents)
      : null
    return {
      why: attachNotes({
        title: 'Why either loan works',
        body: `With ${amountLabel} extra today, putting it toward ${winnerName} or ${secondName} saves the exact same interest and reaches the same payoff date.`,
        comparison: winnerSavingsCents !== null
          ? {
              heading: comparisonHeading,
              winnerName,
              winnerSavingsCents,
              comparatorName: secondName,
              comparatorSavingsCents: winnerSavingsCents,
              summary: 'Both loans save the exact same amount.',
            }
          : null,
      }),
      footerLabel: 'Why either loan works',
      isTrueTie: true,
      secondTieName: secondName,
    }
  }

  if (explanation?.kind === 'lower-rate-beats-higher-rate') {
    const comparatorName = formatLoanName({
      id: explanation.comparator.loanId,
      name: loanById.get(explanation.comparator.loanId)?.name ?? explanation.comparator.loanName,
    }, ordinals)
    return {
      why: attachNotes(formatHigherRateWhy(explanation, ordinals, loanById, baselineInterestCents, amountLabel, comparisonHeading)),
      footerLabel: `Why ${winnerName} over ${comparatorName}?`,
      isTrueTie: false,
      secondTieName: null,
    }
  }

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
      heading: comparisonHeading,
      winnerName,
      winnerSavingsCents,
      comparatorName: runnerUpName,
      comparatorSavingsCents: runnerUpSavingsCents,
      summary: diffCents > 0
        ? `Choosing ${winnerName} saves another ${money(diffCents)}.`
        : `Both loans save the exact same amount with ${amountLabel} extra.`,
    }
  }

  const isHighestRate = includedLoans.every((loan) => winnerLoan.annualRatePercent >= loan.annualRatePercent)
  const primaryAlloc = recommendation.oneTimePlan.allocations.find((a) => a.loanId === winnerLoan.id)
  const clearedUnpaidInterest = isActiveCash
    && primaryAlloc !== undefined
    && primaryAlloc.interestPaidCents > 0
    && primaryAlloc.principalPaidCents > 0
    && runnerUpName !== null

  let body: string
  if (clearedUnpaidInterest) {
    body = `${winnerName} has ${money(primaryAlloc.interestPaidCents)} of unpaid interest due today. At ${amountLabel}, your payment clears that unpaid interest and lowers its ${winnerLoan.annualRatePercent}% balance by ${money(primaryAlloc.principalPaidCents)}—saving more overall than ${runnerUpName}.`
  } else if (isHighestRate) {
    body = `${winnerName} has your highest interest rate (${winnerLoan.annualRatePercent}%) and stays open on minimum payments, so every extra dollar reduces the most future interest.`
  } else {
    body = `Putting extra money toward ${winnerName} (${winnerLoan.annualRatePercent}%) saves the most total interest across your loans.`
  }

  return {
    why: attachNotes({
      title: isActiveCash ? `Why ${winnerName} for ${amountLabel}?` : `Why ${winnerName} first?`,
      body,
      comparison,
    }),
    footerLabel: `Why ${winnerName}?`,
    isTrueTie: false,
    secondTieName: null,
  }
}

function describeLoanScope(count: number, hasHidden: boolean): string {
  if (count === 1) return hasHidden ? 'your included loan' : 'your loan'
  if (count === 2) return hasHidden ? 'both included loans' : 'both loans'
  return hasHidden ? `all ${count} included loans` : `all ${count} loans`
}

export function buildHomePlan(input: HomePlanInput): HomePlanModel {
  const {
    allSortedLoans,
    includedLoans,
    baselinePortfolio,
    warningLoanCount,
    recommendation,
    activeAmountCents = 0,
    payoffTodayTotalCents,
    unavailableMessage,
    isUpdating = false,
    preferences,
    freshness,
  } = input

  const ordinals = computeDuplicateOrdinals(allSortedLoans)
  const allCount = allSortedLoans.length
  const includedCount = includedLoans.length
  const hasHidden = includedCount < allCount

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

  const loanById = new Map(includedLoans.map((loan) => [loan.id, loan]))
  const recScenario = recommendation?.result.scenarios.find((s) => s.id === 'one-time') ?? null
  const isActiveCash = activeAmountCents > 0

  // Active cash mode: render exact-amount instructions, spillover, or full payoff today.
  if (isActiveCash && recommendation && recScenario) {
    const amountCents = recommendation.result.request.oneTimeCents
    const amountLabel = formatHomeCashLabel(amountCents)
    const { oneTimePlan } = recommendation
    const comparisonBaseline = baselineForHomeCash(recommendation)
    const planPortfolio = recScenario.portfolio
    const planProj = planPortfolio.projection
    const debtFreeLabel = hasHidden ? 'Paid off' : 'Debt-free'
    const splitItems: HomeWhySplitItem[] = oneTimePlan.allocations
      .filter((alloc) => alloc.appliedCents > 0)
      .map((alloc) => ({
        loanId: alloc.loanId,
        loanName: formatLoanName({
          id: alloc.loanId,
          name: loanById.get(alloc.loanId)?.name ?? alloc.loanName,
        }, ordinals),
        amountCents: alloc.appliedCents,
        paidOff: alloc.paidOff,
      }))

    // Case A: Full payoff today via entered cash (both 1 loan and 2+ loans get the payoff sheet)
    if (oneTimePlan.allPaidOffToday && splitItems.length > 0) {
      const totalNeeded = oneTimePlan.totalAppliedCents
      const leftoverCents = Math.max(0, amountCents - totalNeeded)
      const savedInterestCents = comparisonBaseline.remainingInterestCents !== null && planProj.status === 'paid-off'
        ? clampInterestSavingsCents(comparisonBaseline.remainingInterestCents - planProj.remainingInterestCents)
        : null
      const timeSooner = comparisonBaseline.payoffDate && planProj.status === 'paid-off'
        && planProj.payoffDate < comparisonBaseline.payoffDate
        ? `${dateDistance(planProj.payoffDate, comparisonBaseline.payoffDate)} sooner`
        : describeLoanScope(includedCount, hasHidden)
      const breakdown = planProj.status === 'paid-off'
        ? buildRepaymentBreakdown({
            portfolio: planPortfolio,
            projection: planProj,
            savingsCents: savedInterestCents,
            appliedOneTimeCents: totalNeeded,
          })
        : undefined
      const headline = splitItems.length === 1
        ? `Pay ${money(totalNeeded)} to pay off ${splitItems[0]!.loanName} today`
        : `Pay ${money(totalNeeded)} to pay off ${describeLoanScope(includedCount, hasHidden)} today`
      const subline = savedInterestCents !== null && savedInterestCents > 0
        ? (leftoverCents > 0
            ? `Saves ${money(savedInterestCents)} in interest · ${money(leftoverCents)} left over`
            : `Saves ${money(savedInterestCents)} in interest`)
        : (leftoverCents > 0
            ? `${money(leftoverCents)} left over · Confirm payoff with servicer`
            : 'Confirm exact payoff with your servicer before paying')

      const payoffWhy: HomeWhyModel = {
        title: splitItems.length === 1
          ? `Pay off ${splitItems[0]!.loanName} today`
          : `Pay off ${describeLoanScope(includedCount, hasHidden)} today`,
        body: leftoverCents > 0
          ? `Your ${amountLabel} covers ${describeLoanScope(includedCount, hasHidden)} today with ${money(leftoverCents)} left over. Confirm exact payoff quotes with your servicer before paying.`
          : `Your ${amountLabel} covers ${describeLoanScope(includedCount, hasHidden)} today. Confirm exact payoff quotes with your servicer before paying.`,
        comparison: null,
        split: {
          heading: `Exact payoff breakdown (${money(totalNeeded)})`,
          items: splitItems,
          leftoverCents,
          summary: savedInterestCents !== null && savedInterestCents > 0
            ? `Saves ${money(savedInterestCents)} in future interest${comparisonBaseline.isRolloverBaseline ? ' vs. your rollover plan' : ' overall'}.`
            : undefined,
        },
      }

      return {
        hero: {
          kind: 'payoff-today',
          updating: isUpdating,
          headline,
          subline,
          sublineTone: 'savings',
          metrics: {
            debtFree: {
              label: debtFreeLabel,
              value: 'Today',
              caption: timeSooner,
              tone: 'savings',
              captionTone: 'savings',
            },
            totalToRepay: {
              label: 'Total to repay',
              value: money(totalNeeded),
              caption: 'View breakdown',
            },
          },
          breakdown,
          staleNotice: buildStaleNotice(freshness, true),
          footer: {
            kind: 'why',
            label: splitItems.length === 1 ? 'Payoff details today' : `How to split ${money(totalNeeded)}`,
          },
        },
        why: payoffWhy,
        ordinals,
      }
    }

    // Case B: Entered cash still leaves an incomplete projection (e.g. $0 minimum on another loan)
    if (planProj.status !== 'paid-off') {
      const isInsufficient = planProj.status === 'insufficient-payment'
      return {
        hero: {
          kind: 'incomplete',
          updating: isUpdating,
          headline: isInsufficient
            ? 'Minimums won’t pay off every loan'
            : 'Payoff extends past 100 years',
          subline: isInsufficient
            ? `Even with ${amountLabel} today, a monthly minimum doesn’t cover interest.`
            : 'Increase a monthly payment to reach a payoff date.',
          sublineTone: 'muted',
          staleNotice: buildStaleNotice(freshness, false),
          footer: { kind: 'review-minimums', label: 'Review minimums', warningCount: warningLoanCount },
        },
        why: null,
        ordinals,
      }
    }

    // Case C: Active paid-off plan (single loan OR multi-loan spillover)
    const savedInterestCents = comparisonBaseline.remainingInterestCents !== null
      ? clampInterestSavingsCents(comparisonBaseline.remainingInterestCents - planProj.remainingInterestCents)
      : null
    const isEarlier = comparisonBaseline.payoffDate !== null && planProj.payoffDate < comparisonBaseline.payoffDate
    const debtFreeCaption = isEarlier
      ? `${dateDistance(planProj.payoffDate, comparisonBaseline.payoffDate!)} sooner`
      : comparisonBaseline.payoffDate !== null
        ? 'Same payoff date'
        : `With ${amountLabel} today`
    const breakdown = buildRepaymentBreakdown({
      portfolio: planPortfolio,
      projection: planProj,
      savingsCents: savedInterestCents,
      appliedOneTimeCents: oneTimePlan.totalAppliedCents,
    })
    const activeMetrics = {
      debtFree: {
        label: debtFreeLabel,
        value: formatDate(planProj.payoffDate, true),
        caption: debtFreeCaption,
        tone: isEarlier ? 'savings' as const : 'neutral' as const,
        captionTone: isEarlier ? 'savings' as const : 'neutral' as const,
      },
      totalToRepay: {
        label: 'Total to repay',
        value: money(planProj.totalPaymentsCents),
        caption: 'View breakdown',
      },
    }
    const sameDayNotes = buildSameDayNotes(recommendation, loanById, ordinals)

    // Multi-loan spillover (2+ destinations)
    if (splitItems.length >= 2) {
      const first = splitItems[0]!
      const second = splitItems[1]!
      const headline = `Split ${amountLabel} across ${splitItems.length} loans`
      const subline = savedInterestCents !== null && savedInterestCents > 0
        ? (first.paidOff
            ? `Saves ${money(savedInterestCents)} in interest · Pays off ${first.loanName}`
            : `Saves ${money(savedInterestCents)} in interest`)
        : (splitItems.length === 2
            ? `${first.loanName} ${money(first.amountCents)}${first.paidOff ? ' (paid off)' : ''} · ${second.loanName} ${money(second.amountCents)}`
            : `${first.loanName} ${money(first.amountCents)} + ${splitItems.length - 1} more`)
      const leftoverCents = oneTimePlan.unusedCents
      const splitBody = splitItems.length === 2 && first.paidOff
        ? `${first.loanName} only needs ${money(first.amountCents)} to pay off completely today. Putting the remaining ${money(second.amountCents)} on ${second.loanName} reduces its ongoing interest right away.`
        : `Your ${amountLabel} finishes your top priority loan and sends the rest straight to the next best loan.`
      const splitWhy: HomeWhyModel = {
        title: `How to split ${amountLabel}`,
        body: splitBody,
        comparison: null,
        split: {
          heading: `Exact split for ${amountLabel} today`,
          items: splitItems,
          leftoverCents,
          summary: savedInterestCents !== null && savedInterestCents > 0
            ? `Saves ${money(savedInterestCents)} in interest${comparisonBaseline.isRolloverBaseline ? ' vs. your rollover plan' : ' overall'}.`
            : undefined,
        },
        sameDayNotes: sameDayNotes.length > 0 ? sameDayNotes : undefined,
      }

      return {
        hero: {
          kind: 'active',
          updating: isUpdating,
          headline,
          subline,
          sublineTone: savedInterestCents !== null && savedInterestCents > 0 ? 'savings' : 'neutral',
          metrics: activeMetrics,
          breakdown,
          staleNotice: buildStaleNotice(freshness, false),
          footer: { kind: 'why', label: `How to split ${amountLabel}` },
        },
        why: splitWhy,
        ordinals,
      }
    }

    // Single destination active payment
    const primary = splitItems[0]
    const winnerLoan = (primary ? loanById.get(primary.loanId) : undefined)
      ?? loanById.get(recommendation.option.loanId)
      ?? includedLoans[0]!
    const winnerName = primary?.loanName ?? formatLoanName(winnerLoan, ordinals)
    const winnerBalanceCents = winnerLoan.principalCents + winnerLoan.accruedInterestCents
    const headline = `Send ${amountLabel} to ${winnerName}`
    const subline = savedInterestCents !== null && savedInterestCents > 0
      ? `Saves ${money(savedInterestCents)} in interest`
      : primary?.paidOff
        ? `Pays off ${winnerName} today`
        : `${winnerLoan.annualRatePercent}% APR · ${money(winnerBalanceCents)} balance`
    const sublineTone = (savedInterestCents !== null && savedInterestCents > 0) || primary?.paidOff
      ? 'savings'
      : 'neutral'

    if (includedCount === 1) {
      const soloDetailsBody = savedInterestCents !== null && savedInterestCents > 0
        ? `Send ${amountLabel} extra toward ${winnerName} today to save ${money(savedInterestCents)} in interest compared with minimum payments.`
        : `Send ${amountLabel} extra toward ${winnerName} today.`
      const soloWhy: HomeWhyModel = {
        title: `Payment details for ${winnerName}`,
        body: soloDetailsBody,
        comparison: null,
        sameDayNotes: sameDayNotes.length > 0 ? sameDayNotes : undefined,
      }
      return {
        hero: {
          kind: 'active',
          updating: isUpdating,
          headline,
          subline,
          sublineTone,
          metrics: activeMetrics,
          breakdown,
          staleNotice: buildStaleNotice(freshness, false),
          footer: { kind: 'why', label: 'Payment details today' },
        },
        why: soloWhy,
        ordinals,
      }
    }

    const { why, footerLabel } = buildComparativeWhy({
      includedLoans,
      recommendation,
      comparisonBaseline,
      ordinals,
      loanById,
      winnerLoan,
      winnerName,
      preferences,
      amountCents,
      isActiveCash: true,
      sameDayNotes,
    })

    return {
      hero: {
        kind: 'active',
        updating: isUpdating,
        headline,
        subline,
        sublineTone,
        metrics: activeMetrics,
        breakdown,
        staleNotice: buildStaleNotice(freshness, false),
        footer: { kind: 'why', label: footerLabel },
      },
      why,
      ordinals,
    }
  }

  // Idle mode below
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
      label: hasHidden ? 'Paid off' : 'Debt-free',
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
        updating: isUpdating,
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

  // 2+ loans while initial calculation settles (reserve footer height so Quick Cash never jumps)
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
        footer: { kind: 'placeholder', label: 'Checking best loan…' },
      },
      why: null,
      ordinals,
    }
  }

  const winnerLoan = loanById.get(recommendation.option.loanId) ?? includedLoans[0]!
  const winnerName = formatLoanName(winnerLoan, ordinals)
  const winnerBalanceCents = winnerLoan.principalCents + winnerLoan.accruedInterestCents
  const comparisonBaseline = baselineForHomeCash(recommendation)
  const { why, footerLabel, isTrueTie, secondTieName } = buildComparativeWhy({
    includedLoans,
    recommendation,
    comparisonBaseline,
    ordinals,
    loanById,
    winnerLoan,
    winnerName,
    preferences,
    amountCents: IDLE_HOME_PROBE_CENTS,
    isActiveCash: false,
  })

  const distinctTieCount = isTrueTie ? findDistinctTiedOptions(recommendation).length : 0
  const headline = isTrueTie
    ? (distinctTieCount === 2 && secondTieName
        ? `Either ${winnerName} or ${secondTieName} works`
        : 'Either top loan works')
    : `Focus on ${winnerName} first`
  const subline = isTrueTie
    ? 'Same interest saved and same payoff date'
    : `${winnerLoan.annualRatePercent}% APR · ${money(winnerBalanceCents)} balance`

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
