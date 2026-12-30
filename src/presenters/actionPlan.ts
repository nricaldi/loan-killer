import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { daysBetween } from '../domain/dates'
import type { StrategyPreference } from '../domain/oneTimePayment'
import type { PaymentRecommendation } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import type { payoffToday } from '../domain/payoffToday'
import type { LoanRecord, PortfolioProjection } from '../domain/portfolio'
import {
  explainRecommendationChoice,
  type HigherRateComparisonExplanation,
  type ManualStrategyComparisonExplanation,
  type RecommendationExplanation,
} from '../domain/recommendationExplanation'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { dateDistance, formatDate, money } from '../format'
import {
  buildRepaymentBreakdown,
  clampInterestSavingsCents,
  type RepaymentBreakdownModel,
} from './repaymentCosts'

export interface CanonicalLoanAllocation {
  loanId: string
  oneTimeCents: number
  monthlyCents: number
  recurringStartDate?: string
}

export interface ActionRecipientItem {
  loanId: string
  loanName: string
  amountCents: number
  annualRatePercent?: number
  balanceCents?: number
  balanceAfterCents?: number
  paidOff?: boolean
}

export interface ActionStepRow {
  label: string
  headline: string
  paysOffBadge?: string
  note?: string
  recipients: ActionRecipientItem[]
}

export interface OutcomeMetricCell {
  label: string
  value: string
  caption?: string
  tone?: 'savings' | 'warning' | 'neutral'
  testId?: string
}

export interface StaleBalanceNotice {
  text: string
  actionLabel: string
  targetLoanId: string
}

export interface ActionCardModel {
  kind: 'empty' | 'all-hidden' | 'invalid' | 'full-payoff' | 'incomplete' | 'active' | 'idle'
  updating?: boolean
  eyebrow: string
  badge?: { text: string; tone: 'savings' | 'warning' | 'muted' }
  headline: string
  subline?: string
  sublineTone?: 'savings' | 'warning' | 'muted'
  sublineTestId?: string
  targetKey?: string
  metrics?: {
    left: OutcomeMetricCell
    right: OutcomeMetricCell
  }
  breakdown?: RepaymentBreakdownModel
  staleNotice?: StaleBalanceNotice
  footer: {
    kind: 'review-minimums' | 'view-plan' | 'include-all' | 'none'
    label: string
    sublabel?: string
    actionText?: string
    openWhy?: boolean
    warningCount?: number
  }
}

export interface PaymentInstructionsModel {
  kind: 'active' | 'full-payoff' | 'incomplete'
  updating?: boolean
  eyebrow: string
  badge?: { text: string; tone: 'savings' | 'warning' | 'muted' }
  subsetBanner?: string
  headline: string
  primaryRecipient?: ActionRecipientItem
  paysOffBadge?: string
  subline?: string
  steps?: ActionStepRow[]
  notes: string[]
  tieNote?: string
  tradeoffNote?: string
  inlineFullPayoffAllocations?: ActionRecipientItem[]
  fullPayoffAllocations?: ActionRecipientItem[]
  whyFooter?: {
    kind: 'why' | 'full-payoff-details'
    label: string
    subtitle?: string
  }
}

export interface ActionPlanInput {
  allSortedLoans: readonly LoanRecord[]
  includedLoans: readonly LoanRecord[]
  baselinePortfolio: PortfolioProjection | null
  warningLoanCount: number
  activeRecommendation: PaymentRecommendation | null
  selected: ExtraScenarioId
  fullPayoff: (ReturnType<typeof payoffToday> & { requestedOneTimeCents: number; requestedMonthlyCents: number }) | null
  fullPayoffSource: 'goal' | null
  payoffTodayTotalCents: number | null
  hasInvalidDraft: boolean
  invalidMessage?: string
  unavailableMessage?: string
  goalBusy: boolean
  isUpdating: boolean
  disabledOneTimeCents: number
  disabledMonthlyCents: number
  freshness?: PortfolioFreshnessSummary | null
}

export interface ActionPlanOutput {
  hero: ActionCardModel
  instructions: PaymentInstructionsModel | null
  allocations: CanonicalLoanAllocation[]
  ordinals: Record<string, number>
  explanation: RecommendationExplanation | null
  announcement: string
}

export function computeDuplicateOrdinals(allSortedLoans: readonly LoanRecord[]): Record<string, number> {
  const counts = new Map<string, number>()
  for (const loan of allSortedLoans) {
    const key = loan.name.trim().toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  const ordinals: Record<string, number> = {}
  for (const loan of allSortedLoans) {
    const key = loan.name.trim().toLowerCase()
    if ((counts.get(key) ?? 0) > 1) {
      const next = (seen.get(key) ?? 0) + 1
      seen.set(key, next)
      ordinals[loan.id] = next
    }
  }
  return ordinals
}

export function formatLoanName(loan: Pick<LoanRecord, 'id' | 'name'>, ordinals: Record<string, number>): string {
  const ordinal = ordinals[loan.id]
  return ordinal ? `${loan.name} #${ordinal}` : loan.name
}

export function strategyShortLabel(strategy: StrategyPreference): string {
  switch (strategy.kind) {
    case 'auto': return 'Auto'
    case 'highest-rate': return 'Avalanche'
    case 'smallest-balance': return 'Snowball'
    case 'target-loan': return 'Target loan'
  }
}

function loanCountScope(includedCount: number, allCount: number): string {
  if (includedCount < allCount) return `${includedCount} of ${allCount} loans included`
  return `${allCount} ${allCount === 1 ? 'loan' : 'loans'}`
}

function payoffHeadline(date: string, hasHidden: boolean): string {
  return `${hasHidden ? 'Paid off' : 'Debt-free'} ${formatDate(date)}`
}

function payoffAnnouncementLabel(hasHidden: boolean): string {
  return hasHidden ? 'Included loans paid off' : 'Debt-free'
}

function describeAllocationScope(count: number, hasHidden: boolean): string {
  if (count === 1) return hasHidden ? 'your included loan' : 'your loan'
  if (count === 2) return hasHidden ? 'both included loans' : 'both loans'
  return hasHidden ? `all ${count} included loans` : `all ${count} loans`
}

function buildStaleNotice(
  freshness: PortfolioFreshnessSummary | null | undefined,
  fullPayoffMode = false,
): StaleBalanceNotice | undefined {
  if (!freshness || !freshness.firstStaleIncludedLoanId || freshness.staleIncludedLoanIds.length === 0) {
    return undefined
  }
  const count = freshness.staleIncludedLoanIds.length
  const text = fullPayoffMode
    ? 'Confirm current balances before paying'
    : `${count} ${count === 1 ? 'balance needs' : 'balances need'} checking`
  return {
    text,
    actionLabel: 'Review',
    targetLoanId: freshness.firstStaleIncludedLoanId,
  }
}

function formatWhySubtitle(
  explanation: HigherRateComparisonExplanation,
  ordinals: Record<string, number>,
): string {
  const winnerName = formatLoanName({ id: explanation.winner.loanId, name: explanation.winner.loanName }, ordinals)
  const comparatorName = formatLoanName({ id: explanation.comparator.loanId, name: explanation.comparator.loanName }, ordinals)
  const rate = explanation.comparator.annualRatePercent
  const qualifiedPrefix = explanation.mode === 'combined' ? 'With this monthly strategy, ' : ''

  switch (explanation.cueKind) {
    case 'exact-tie':
      return `Ties ${comparatorName} (${rate}%) on interest and payoff date`
    case 'complete-over-incomplete':
      return `${qualifiedPrefix}paying ${comparatorName} (${rate}%) has no payoff estimate`
    case 'meets-goal-date':
      return `${qualifiedPrefix}paying ${comparatorName} (${rate}%) misses your ${formatDate(explanation.payoffBy!, true)} goal`
    case 'same-interest-earlier-payoff':
      return `Same interest — ${winnerName} finishes ${dateDistance(explanation.winner.optionPayoffDate!, explanation.comparator.optionPayoffDate!)} earlier`
    case 'more-unused-cash':
      return `${comparatorName} (${rate}%) only owes ${money(explanation.comparator.balanceCents)}, leaving ${money(explanation.comparator.oneTimeEffect!.unusedCents)} unused`
    case 'unpaid-interest-first':
      return `${money(explanation.comparator.oneTimeEffect!.appliedCents)} on ${comparatorName} (${rate}%) covers unpaid interest first`
    case 'faster-baseline-payoff':
      return `${comparatorName} (${rate}%) ends ${formatDate(explanation.comparator.baselinePayoffDate!, true)} at ${money(explanation.comparator.monthlyPaymentCents)}/mo minimum`
    case 'lower-interest':
      return `${qualifiedPrefix}paying ${winnerName} costs ${money(Math.abs(explanation.interestDeltaCents ?? 0))} less in projected interest`
  }
}

function formatManualTradeoff(
  explanation: ManualStrategyComparisonExplanation,
  ordinals: Record<string, number>,
): string | undefined {
  if (explanation.chosenInterestCents === null && explanation.autoInterestCents !== null) {
    return 'Auto reaches a complete payoff estimate with these same amounts, while your selected strategy does not.'
  }
  if (explanation.chosenInterestCents !== null && explanation.autoInterestCents === null) {
    return 'Your plan reaches a complete payoff estimate.'
  }
  if (explanation.extraInterestCents === null) return undefined

  const parts: string[] = []
  if (explanation.extraInterestCents > 0) {
    parts.push(`Your plan costs ${money(explanation.extraInterestCents)} more in projected interest than Auto.`)
  } else if (explanation.extraInterestCents === 0 && (explanation.overallPayoffDaysDelta ?? 0) === 0) {
    parts.push('Matches Auto’s lowest projected interest and payoff date.')
  } else if (explanation.extraInterestCents === 0 && explanation.overallPayoffDaysDelta) {
    const dist = dateDistance(explanation.chosenPayoffDate!, explanation.autoPayoffDate!)
    parts.push(`Matches Auto’s projected interest, finishing ${dist} ${explanation.overallPayoffDaysDelta > 0 ? 'earlier' : 'later'}.`)
  } else {
    parts.push(`Your plan costs ${money(Math.abs(explanation.extraInterestCents))} less in projected interest than Auto’s deadline-compatible plan.`)
  }

  if (explanation.earliestLoanGain) {
    const gainName = formatLoanName({
      id: explanation.earliestLoanGain.loanId,
      name: explanation.earliestLoanGain.loanName,
    }, ordinals)
    const gainDist = dateDistance(
      explanation.earliestLoanGain.chosenPayoffDate,
      explanation.earliestLoanGain.autoPayoffDate,
    )
    parts.push(`${gainName} is paid off ${gainDist} earlier.`)
  }

  if (
    explanation.extraInterestCents > 0
    && explanation.overallPayoffDaysDelta
    && explanation.chosenPayoffDate
    && explanation.autoPayoffDate
  ) {
    const dist = dateDistance(explanation.chosenPayoffDate, explanation.autoPayoffDate)
    parts.push(`Overall payoff is ${dist} ${explanation.overallPayoffDaysDelta > 0 ? 'earlier' : 'later'}.`)
  }

  return parts.join(' ')
}

function formatFirstMonthRolloverNote(
  event: RecurringExtraEvent,
  ordinals: Record<string, number>,
): string {
  const sourceLabel = event.rolloverSources.length === 1
    ? formatLoanName({ id: event.rolloverSources[0]!.loanId, name: event.rolloverSources[0]!.loanName }, ordinals)
    : 'freed minimums'
  if (event.appliedMonthlyExtraCents > 0) {
    return `${money(event.appliedMonthlyExtraCents)} extra + ${money(event.appliedRolloverCents)} redirected from ${sourceLabel}.`
  }
  return `${money(event.appliedRolloverCents)} redirected from ${sourceLabel}.`
}

function buildRolloverRedirectStep(
  events: readonly RecurringExtraEvent[],
  ordinals: Record<string, number>,
  toRecipient: (loanId: string, fallbackName: string, amountCents: number, extra?: Partial<ActionRecipientItem>) => ActionRecipientItem,
  excludeDate?: string,
): ActionStepRow | null {
  const firstRedirect = events.find((ev) => ev.appliedRolloverCents > 0 && ev.date !== excludeDate)
  if (!firstRedirect) return null

  const shortDate = formatDate(firstRedirect.date, true)
  const headline = `${shortDate} — Redirect ${money(firstRedirect.appliedRolloverCents)}`
  const sources = firstRedirect.rolloverSources
  const isMixedWithEnteredMonthly = firstRedirect.appliedMonthlyExtraCents > 0

  // When entered monthly extra and rollover share a date, avoid listing the combined
  // (entered + rollover) dollar total as rollover-only recipient chips.
  let remainingRolloverForChips = firstRedirect.appliedRolloverCents
  const recipients: ActionRecipientItem[] = []
  for (const alloc of firstRedirect.allocations) {
    if (remainingRolloverForChips <= 0) break
    const amountCents = Math.min(alloc.amountCents, remainingRolloverForChips)
    remainingRolloverForChips -= amountCents
    recipients.push(toRecipient(alloc.loanId, alloc.loanName, amountCents, {
      paidOff: alloc.paidOff && amountCents === alloc.amountCents,
    }))
  }

  let note: string
  const appliedRollover = firstRedirect.appliedRolloverCents
  const unusedRollover = firstRedirect.unusedRolloverCents
  if (sources.length === 1 && recipients.length === 1) {
    const src = sources[0]!
    const dest = recipients[0]!
    const srcName = formatLoanName({ id: src.loanId, name: src.loanName }, ordinals)
    if (src.isPartialFinalMonth) {
      note = unusedRollover > 0
        ? `${srcName} needs only ${money(src.scheduledPaidCents)} of its ${money(src.fullMinimumCents)} payment, freeing ${money(src.freedCents)}. Put ${money(appliedRollover)} toward ${dest.loanName} (${money(unusedRollover)} unused).`
        : `${srcName} needs only ${money(src.scheduledPaidCents)} of its ${money(src.fullMinimumCents)} payment. Put the remaining ${money(appliedRollover)} toward ${dest.loanName}.`
      const confirmedNextFull = events.find((ev) =>
        ev.date > firstRedirect.date
        && ev.appliedRolloverCents > 0
        && ev.rolloverSources.some((s) => s.loanId === src.loanId && !s.isPartialFinalMonth),
      )
      if (confirmedNextFull) {
        note += ` Starting ${formatDate(confirmedNextFull.date)}, ${srcName}’s full ${money(src.fullMinimumCents)} payment is available for your remaining loans.`
      }
    } else {
      note = unusedRollover > 0
        ? `${srcName} is paid off, freeing ${money(src.freedCents)}. Redirect ${money(appliedRollover)} toward ${dest.loanName} (${money(unusedRollover)} unused).`
        : `${srcName} is paid off. Redirect its ${money(appliedRollover)} payment toward ${dest.loanName}.`
    }
  } else {
    // Pooled wording for multiple simultaneous sources or multiple recipients.
    note = unusedRollover > 0
      ? `Put ${money(appliedRollover)} of ${money(firstRedirect.rolloverBudgetCents)} in freed minimums toward your remaining loans (${money(unusedRollover)} unused).`
      : `Put ${money(appliedRollover)} in freed minimums toward your remaining loans.`
  }
  if (isMixedWithEnteredMonthly) {
    note += ` (Plus ${money(firstRedirect.appliedMonthlyExtraCents)} entered monthly extra on the same date.)`
  }

  return {
    label: excludeDate ? `Next redirect · ${formatDate(firstRedirect.date)}` : `First redirect · ${formatDate(firstRedirect.date)}`,
    headline,
    note,
    recipients,
  }
}

export function buildActionPlan(input: ActionPlanInput): ActionPlanOutput {
  const {
    allSortedLoans,
    includedLoans,
    baselinePortfolio,
    warningLoanCount,
    activeRecommendation,
    selected,
    fullPayoff,
    hasInvalidDraft,
    invalidMessage,
    unavailableMessage,
    goalBusy,
    isUpdating,
    disabledOneTimeCents,
    disabledMonthlyCents,
    freshness,
  } = input

  const ordinals = computeDuplicateOrdinals(allSortedLoans)
  const loanById = new Map(allSortedLoans.map(loan => [loan.id, loan]))
  const allCount = allSortedLoans.length
  const includedCount = includedLoans.length
  const hasHidden = includedCount < allCount

  const toRecipient = (
    loanId: string,
    fallbackName: string,
    amountCents: number,
    extra: Partial<ActionRecipientItem> = {},
  ): ActionRecipientItem => {
    const loan = loanById.get(loanId)
    return {
      loanId,
      loanName: formatLoanName({ id: loanId, name: loan?.name ?? fallbackName }, ordinals),
      amountCents,
      annualRatePercent: loan?.annualRatePercent,
      balanceCents: loan ? loan.principalCents + loan.accruedInterestCents : undefined,
      ...extra,
    }
  }

  const terminalResult = (hero: ActionCardModel, announcement = ''): ActionPlanOutput => ({
    hero,
    instructions: null,
    allocations: [],
    ordinals,
    explanation: null,
    announcement,
  })

  // Tier 1: No loans
  if (allCount === 0) {
    return terminalResult({
      kind: 'empty',
      eyebrow: 'Your path to zero',
      headline: 'Add a loan to get started',
      footer: { kind: 'none', label: '' },
    })
  }

  // Tier 2: All loans hidden
  if (includedCount === 0 || !baselinePortfolio) {
    const headline = allCount === 1 ? 'Your loan is hidden' : `All ${allCount} loans are hidden`
    const footerLabel = allCount === 1 ? 'Include your loan' : `Include all ${allCount} loans`
    return terminalResult({
      kind: 'all-hidden',
      eyebrow: `0 of ${allCount} ${allCount === 1 ? 'loan' : 'loans'} included`,
      headline,
      subline: 'Include at least one loan to see where extra payments should go.',
      footer: { kind: 'include-all', label: footerLabel },
    }, `${headline}. Include a loan to see your recommendation.`)
  }

  // Tier 3: Invalid draft or unavailable payment date
  if (hasInvalidDraft || unavailableMessage) {
    const headline = unavailableMessage ? 'Update your loan payment dates' : 'Check your payment amounts'
    const detail = unavailableMessage ?? invalidMessage ?? 'Enter valid amounts between $0 and $10,000,000 to update your plan.'
    return terminalResult({
      kind: 'invalid',
      eyebrow: `Action paused · ${loanCountScope(includedCount, allCount)}`,
      badge: { text: 'Needs attention', tone: 'warning' },
      headline,
      subline: detail,
      footer: { kind: 'review-minimums', label: 'Review minimums', warningCount: warningLoanCount },
    })
  }

  const withUpdatingState = (output: ActionPlanOutput): ActionPlanOutput => {
    if (!goalBusy && !isUpdating) return output
    return {
      ...output,
      hero: {
        ...output.hero,
        updating: true,
        badge: { text: goalBusy ? 'Calculating…' : 'Updating…', tone: 'muted' },
      },
      instructions: output.instructions
        ? { ...output.instructions, updating: true }
        : null,
      allocations: [],
      announcement: '',
    }
  }

  function buildFullPayoffOutput(params: {
    portfolio: PortfolioProjection
    totalCents: number
    requestedOneTimeCents: number
    requestedMonthlyCents: number
    recipients: ActionRecipientItem[]
    subsetBanner?: string
  }): ActionPlanOutput {
    const { portfolio, totalCents, requestedOneTimeCents, requestedMonthlyCents, recipients, subsetBanner } = params
    const scopeText = describeAllocationScope(includedCount, hasHidden)
    const directiveHeadline = includedCount === 1
      ? `Pay ${money(totalCents)} to pay off ${recipients[0]!.loanName} today`
      : `Pay ${money(totalCents)} across ${scopeText} today`
    const leftoverCents = Math.max(0, requestedOneTimeCents - totalCents)
    const notes: string[] = ['Estimated payoff · confirm exact payoff with your servicer before paying.']
    if (leftoverCents > 0) {
      notes.push(`${money(leftoverCents)} of your ${money(requestedOneTimeCents)} is left over.`)
    }
    if (requestedMonthlyCents > 0) {
      notes.push('No monthly extra is needed.')
    }
    const allocations: CanonicalLoanAllocation[] = recipients.map(item => ({
      loanId: item.loanId,
      oneTimeCents: item.amountCents,
      monthlyCents: 0,
    }))
    const showInline = recipients.length <= 3
    const footerLabel = includedCount === 1
      ? `Pay ${money(totalCents)} to ${recipients[0]!.loanName}`
      : `Pay ${money(totalCents)} across ${scopeText}`
    const payoffSavingsCents = baselinePortfolio?.projection.status === 'paid-off'
      && portfolio.projection.status === 'paid-off'
      ? clampInterestSavingsCents(
          baselinePortfolio.projection.remainingInterestCents - portfolio.projection.remainingInterestCents,
        )
      : null
    const breakdown = portfolio.projection.status === 'paid-off'
      ? buildRepaymentBreakdown({
          portfolio,
          projection: portfolio.projection,
          savingsCents: payoffSavingsCents,
          appliedOneTimeCents: totalCents,
        })
      : undefined

    return withUpdatingState({
      hero: {
        kind: 'full-payoff',
        eyebrow: hasHidden ? `Estimated payoff today · ${loanCountScope(includedCount, allCount)}` : 'Estimated payoff today',
        headline: hasHidden ? 'Included loans paid off today' : 'Debt-free today',
        subline: 'Estimated · confirm with your servicer',
        sublineTone: 'muted',
        targetKey: `full-payoff:${recipients.map(r => r.loanId).join(',')}`,
        metrics: {
          left: {
            label: 'Estimated payoff',
            value: money(totalCents),
            caption: includedCount === 1 ? 'your loan' : `across ${scopeText}`,
            tone: 'savings',
            testId: 'action-payoff-total',
          },
          right: leftoverCents > 0
            ? {
                label: 'Left over',
                value: money(leftoverCents),
                caption: `from ${money(requestedOneTimeCents)}`,
              }
            : {
                label: 'Remaining balance',
                value: money(0),
                caption: 'after today',
              },
        },
        breakdown,
        staleNotice: buildStaleNotice(freshness, true),
        footer: {
          kind: 'view-plan',
          label: footerLabel,
          actionText: 'Details',
          openWhy: false,
        },
      },
      instructions: {
        kind: 'full-payoff',
        eyebrow: hasHidden ? `Estimated payoff today · ${loanCountScope(includedCount, allCount)}` : 'Estimated payoff today',
        subsetBanner,
        headline: directiveHeadline,
        notes,
        inlineFullPayoffAllocations: showInline ? recipients : undefined,
        fullPayoffAllocations: recipients,
        whyFooter: showInline
          ? undefined
          : { kind: 'full-payoff-details', label: `View all ${recipients.length} payoff amounts` },
      },
      allocations,
      ordinals,
      explanation: null,
      announcement: [directiveHeadline, ...notes].join(' '),
    })
  }

  // Tier 4: Current-month full-payoff goal quote
  if (fullPayoff) {
    const recipients = fullPayoff.allocations.map(item =>
      toRecipient(item.loanId, item.loanName, item.amountCents, { paidOff: true, balanceAfterCents: 0 }),
    )
    return buildFullPayoffOutput({
      portfolio: fullPayoff.portfolio,
      totalCents: fullPayoff.totalCents,
      requestedOneTimeCents: fullPayoff.requestedOneTimeCents,
      requestedMonthlyCents: fullPayoff.requestedMonthlyCents,
      recipients,
    })
  }

  // Tier 5 & 6: Settled recommendation exists
  if (activeRecommendation) {
    const {
      result,
      option,
      fastestAlternative,
      tied,
      payoffBy,
      firstMonthlyPayments,
      preferences,
      oneTimePlan,
      recurringExtraEvents,
      sameDayScheduledPayments,
    } = activeRecommendation
    const plan = result.scenarios.find(scenario => scenario.id === selected)
    if (plan) {
      const projection = plan.portfolio.projection
      const includesOneTime = selected !== 'monthly' && result.request.oneTimeCents > 0
      const monthlyExtraCents = selected === 'one-time' ? 0 : result.request.extraMonthlyCents
      const includesMonthly = monthlyExtraCents > 0
      const isRolloverOn = preferences.rollFreedMinimums && includedCount >= 2
      const isPureRollover = !includesOneTime && !includesMonthly && isRolloverOn
      const isManualStrategy = preferences.strategy.kind !== 'auto'
      const hasBothEntered = result.request.oneTimeCents > 0 && result.request.extraMonthlyCents > 0
      const hasOneTimeAndRollover = result.request.oneTimeCents > 0 && result.request.extraMonthlyCents === 0 && isRolloverOn
      const subsetBanner = hasBothEntered && selected !== 'combined'
        ? (selected === 'one-time'
            ? `Excluding your ${money(result.request.extraMonthlyCents)}/mo extra`
            : `Excluding your ${money(result.request.oneTimeCents)} one-time payment`)
        : hasOneTimeAndRollover && selected === 'monthly'
          ? `Excluding your ${money(result.request.oneTimeCents)} one-time payment`
          : undefined

      // Automatic regular full payoff via lump-sum spillover when covering all included loans today.
      if (includesOneTime && oneTimePlan.allPaidOffToday) {
        const recipients = oneTimePlan.allocations.map((alloc) =>
          toRecipient(alloc.loanId, alloc.loanName, alloc.appliedCents, {
            paidOff: true,
            balanceAfterCents: 0,
          }),
        )
        return buildFullPayoffOutput({
          portfolio: plan.portfolio,
          totalCents: oneTimePlan.totalAppliedCents,
          requestedOneTimeCents: result.request.oneTimeCents,
          requestedMonthlyCents: result.request.extraMonthlyCents,
          recipients,
          subsetBanner,
        })
      }

      // Canonical allocations derived across ALL spillover + monthly recipients.
      const allocationMap = new Map<string, CanonicalLoanAllocation>()
      if (includesMonthly) {
        for (const payment of firstMonthlyPayments) {
          allocationMap.set(payment.loanId, {
            loanId: payment.loanId,
            oneTimeCents: 0,
            monthlyCents: payment.amountCents,
            recurringStartDate: result.recurringStartDate,
          })
        }
      }
      if (includesOneTime) {
        for (const alloc of oneTimePlan.allocations) {
          if (alloc.appliedCents <= 0) continue
          const existing = allocationMap.get(alloc.loanId) ?? { loanId: alloc.loanId, oneTimeCents: 0, monthlyCents: 0 }
          existing.oneTimeCents = alloc.appliedCents
          allocationMap.set(alloc.loanId, existing)
        }
      }
      const allocations = [...allocationMap.values()]

      // Tier 5: Incomplete selected projection
      if (projection.status !== 'paid-off') {
        const isInsufficient = projection.status === 'insufficient-payment'
        const headline = isInsufficient
          ? 'Payments won’t pay down every loan'
          : 'Plan extends past our 100-year estimate'
        const subline = isInsufficient
          ? 'At least one included loan isn’t reducing its balance. Increase your extra monthly payment or review minimums in Loans.'
          : 'A balance remains after 1,200 monthly payments. Increase your monthly payment to reach a payoff date.'
        const explanation = explainRecommendationChoice(activeRecommendation, selected)
        const manualTradeoff = explanation?.kind === 'manual-vs-auto'
          ? formatManualTradeoff(explanation, ordinals)
          : undefined
        const hasExtraInstructions = Boolean(subsetBanner || manualTradeoff)
        return withUpdatingState({
          hero: {
            kind: 'incomplete',
            eyebrow: `Preview only · ${loanCountScope(includedCount, allCount)}`,
            badge: { text: 'No payoff date yet', tone: 'warning' },
            headline,
            subline,
            sublineTone: 'muted',
            staleNotice: buildStaleNotice(freshness, false),
            footer: { kind: 'review-minimums', label: 'Review minimums', warningCount: warningLoanCount },
          },
          instructions: hasExtraInstructions
            ? {
                kind: 'incomplete',
                eyebrow: `Preview only · ${loanCountScope(includedCount, allCount)}`,
                subsetBanner,
                headline,
                notes: [],
                tradeoffNote: manualTradeoff,
              }
            : null,
          allocations,
          ordinals,
          explanation,
          announcement: `${headline}. ${subline}`,
        })
      }

      // Tier 6: Valid active recommendation with complete payoff
      const notes: string[] = []
      const firstDate = formatDate(result.recurringStartDate)
      const firstMonthlyEvent = includesMonthly
        ? recurringExtraEvents.find((ev) => ev.date === result.recurringStartDate)
        : undefined
      const firstMonthlySum = firstMonthlyPayments.reduce((sum, item) => sum + item.amountCents, 0)
      const oneTimeRecipients = includesOneTime
        ? oneTimePlan.allocations.map((alloc) =>
            toRecipient(alloc.loanId, alloc.loanName, alloc.appliedCents, {
              paidOff: alloc.paidOff,
              balanceAfterCents: alloc.balanceAfterExtraCents,
            }),
          )
        : []
      const monthlyRecipients = includesMonthly
        ? firstMonthlyPayments.map(item => toRecipient(item.loanId, item.loanName, item.amountCents))
        : []

      const unusedMonthlyNote = () => {
        if (!firstMonthlyEvent) {
          return `${money(Math.max(0, monthlyExtraCents - firstMonthlySum))} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month.`
        }
        if (firstMonthlyEvent.unusedMonthlyExtraCents > 0) {
          return `${money(firstMonthlyEvent.unusedMonthlyExtraCents)} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month.`
        }
        return undefined
      }

      // Same-day scheduled payment notes (suppressing loans already cleared by lump sum).
      const sameDayNotes: string[] = []
      if (includesOneTime && sameDayScheduledPayments.length) {
        for (const item of sameDayScheduledPayments) {
          if (item.clearedByOneTime || item.scheduledPaidCents <= 0) continue
          const name = formatLoanName({ id: item.loanId, name: item.loanName }, ordinals)
          if (item.scheduledPaidCents < item.monthlyPaymentCents && item.balanceAfterScheduledCents === 0) {
            sameDayNotes.push(`Your scheduled payment for ${name} only needs ${money(item.scheduledPaidCents)} today to finish this loan.`)
          } else {
            sameDayNotes.push(`Your scheduled ${money(item.monthlyPaymentCents)} payment for ${name} is also due today.`)
          }
        }
      }

      const firstMonthIncludesRollover = Boolean(firstMonthlyEvent && firstMonthlyEvent.appliedRolloverCents > 0)
      const hasAnyRolloverTransfer = recurringExtraEvents.some((ev) => ev.appliedRolloverCents > 0)
      const rolloverStep = isRolloverOn
        ? buildRolloverRedirectStep(
            recurringExtraEvents,
            ordinals,
            toRecipient,
            firstMonthIncludesRollover ? firstMonthlyEvent!.date : undefined,
          )
        : null

      const eyebrowParts: string[] = []
      if (isPureRollover) eyebrowParts.push('Rollover plan')
      else if (includesOneTime && !includesMonthly) eyebrowParts.push('One-time extra')
      else if (!includesOneTime && includesMonthly) eyebrowParts.push('Monthly extra')
      else eyebrowParts.push('Combined plan')
      if (isManualStrategy) eyebrowParts.push(strategyShortLabel(preferences.strategy))
      if (isRolloverOn && !isPureRollover) eyebrowParts.push('Rollover')
      if (hasHidden) eyebrowParts.push(loanCountScope(includedCount, allCount))
      const eyebrow = eyebrowParts.join(' · ')

      let directiveHeadline = ''
      let directiveSubline: string | undefined
      let footerPreview = 'View payment plan'
      let primaryRecipient: ActionRecipientItem | undefined
      let paysOffBadge: string | undefined
      let steps: ActionStepRow[] | undefined

      if (isPureRollover) {
        const minBudget = result.oneTime.baseline.monthlyPaymentCents
        directiveHeadline = `Keep paying ${money(minBudget)}/mo as loans finish`
        directiveSubline = rolloverStep
          ? 'Pay your regular minimums until a loan finishes, then redirect freed payments into your remaining loans.'
          : 'Your minimums already finish without any payments needing to be redirected.'
        footerPreview = rolloverStep
          ? `Keep paying ${money(minBudget)}/mo · redirects ${formatDate(recurringExtraEvents.find(e => e.appliedRolloverCents > 0)!.date, true)}`
          : `Keep paying ${money(minBudget)}/mo minimums`
        if (rolloverStep) steps = [rolloverStep]
      } else if (includesOneTime && !includesMonthly && oneTimeRecipients.length > 0) {
        if (oneTimeRecipients.length === 1) {
          const single = oneTimeRecipients[0]!
          directiveHeadline = `Send ${money(single.amountCents)} to ${single.loanName} today`
          footerPreview = `Send ${money(single.amountCents)} to ${single.loanName}`
          primaryRecipient = single
          if (single.paidOff) paysOffBadge = `Pays off ${single.loanName} today`
          if (rolloverStep) steps = [rolloverStep]
        } else {
          directiveHeadline = `Split ${money(oneTimePlan.totalAppliedCents)} across ${oneTimeRecipients.length} loans today`
          footerPreview = `Split ${money(oneTimePlan.totalAppliedCents)} across ${oneTimeRecipients.length} loans`
          steps = [
            {
              label: 'Today',
              headline: `Split ${money(oneTimePlan.totalAppliedCents)} across ${oneTimeRecipients.length} loans`,
              recipients: oneTimeRecipients,
            },
            ...(rolloverStep ? [rolloverStep] : []),
          ]
        }
      } else if (!includesOneTime && includesMonthly) {
        const unusedNote = unusedMonthlyNote()
        const combinedRolloverNote = firstMonthlyEvent && firstMonthlyEvent.appliedRolloverCents > 0
          ? formatFirstMonthRolloverNote(firstMonthlyEvent, ordinals)
          : undefined

        if (monthlyRecipients.length === 0) {
          directiveHeadline = `No extra monthly payment needed on ${firstDate}`
          directiveSubline = 'Your scheduled minimums already finish the remaining balance.'
          footerPreview = 'No extra monthly payment needed'
        } else if (monthlyRecipients.length === 1) {
          const first = monthlyRecipients[0]!
          primaryRecipient = first
          footerPreview = `Send ${money(first.amountCents)} extra to ${first.loanName}`
          if (!unusedNote && !combinedRolloverNote) {
            directiveHeadline = `Send your first ${money(first.amountCents)} extra to ${first.loanName}`
            directiveSubline = `On ${firstDate} · ${money(monthlyExtraCents)}/mo extra budget. Target updates as loans pay off.`
          } else {
            directiveHeadline = `Send ${money(first.amountCents)} extra to ${first.loanName} on ${firstDate}`
            directiveSubline = [combinedRolloverNote, unusedNote].filter(Boolean).join(' ')
          }
          if (rolloverStep) steps = [rolloverStep]
        } else {
          directiveHeadline = `Split your first ${money(firstMonthlySum)} extra on ${firstDate}`
          footerPreview = `Split ${money(firstMonthlySum)} across ${monthlyRecipients.length} loans`
          directiveSubline = [combinedRolloverNote, unusedNote, 'Target updates as loans pay off.'].filter(Boolean).join(' ')
          steps = [
            {
              label: `First monthly extra · ${firstDate}`,
              headline: `Split ${money(firstMonthlySum)} across ${monthlyRecipients.length} loans`,
              recipients: monthlyRecipients,
            },
            ...(rolloverStep ? [rolloverStep] : []),
          ]
        }
      } else if (includesOneTime && includesMonthly && oneTimeRecipients.length > 0) {
        directiveHeadline = 'Your two-part payment plan'
        const singleToday = oneTimeRecipients.length === 1 ? oneTimeRecipients[0]! : null
        if (monthlyRecipients.length === 0) {
          footerPreview = singleToday
            ? `Send ${money(singleToday.amountCents)} to ${singleToday.loanName}`
            : `Split ${money(oneTimePlan.totalAppliedCents)} across ${oneTimeRecipients.length} loans`
        } else if (singleToday && monthlyRecipients.length === 1) {
          const first = monthlyRecipients[0]!
          footerPreview = first.loanId === singleToday.loanId
            ? `2-part plan · ${singleToday.loanName}`
            : `2-part plan · ${singleToday.loanName} + ${first.loanName}`
        } else {
          footerPreview = singleToday
            ? `2-part plan · ${singleToday.loanName} + ${monthlyRecipients.length} loans`
            : `2-part plan · ${oneTimeRecipients.length} loans today + monthly`
        }

        const todayStep: ActionStepRow = singleToday
          ? {
              label: 'Today',
              headline: `Send ${money(singleToday.amountCents)} to ${singleToday.loanName}`,
              paysOffBadge: singleToday.paidOff ? 'Pays off' : undefined,
              recipients: [singleToday],
            }
          : {
              label: 'Today',
              headline: `Split ${money(oneTimePlan.totalAppliedCents)} across ${oneTimeRecipients.length} loans`,
              recipients: oneTimeRecipients,
            }

        const unusedNote = unusedMonthlyNote()
        const combinedRolloverNote = firstMonthlyEvent && firstMonthlyEvent.appliedRolloverCents > 0
          ? formatFirstMonthRolloverNote(firstMonthlyEvent, ordinals)
          : undefined
        const monthlyNote = [
          combinedRolloverNote,
          unusedNote ?? (monthlyRecipients.length === 1 ? `${money(monthlyExtraCents)}/mo extra budget.` : undefined),
          'Target updates as loans pay off.',
        ].filter(Boolean).join(' ')

        const monthlyStep: ActionStepRow = monthlyRecipients.length === 0
          ? {
              label: `First monthly extra · ${firstDate}`,
              headline: 'No monthly extra needed after today’s payment',
              recipients: [],
            }
          : monthlyRecipients.length === 1
            ? {
                label: `First monthly extra · ${firstDate}`,
                headline: `Send ${money(monthlyRecipients[0]!.amountCents)} to ${monthlyRecipients[0]!.loanName}`,
                note: monthlyNote,
                recipients: [monthlyRecipients[0]!],
              }
            : {
                label: `First monthly extra · ${firstDate}`,
                headline: `Split ${money(firstMonthlySum)} across ${monthlyRecipients.length} loans`,
                note: monthlyNote,
                recipients: monthlyRecipients,
              }
        steps = [todayStep, monthlyStep, ...(rolloverStep ? [rolloverStep] : [])]
      }

      notes.push(...sameDayNotes)
      if (isRolloverOn) {
        if (!hasAnyRolloverTransfer) {
          notes.push('No payments need redirecting under this plan.')
        }
        notes.push('Loan-Killer models your plan — update payments with your servicer when a loan finishes.')
      }

      // Outcome summary (fixed 2-column grid — zero height drift)
      const savings = plan.savings
      const before = result.oneTime.baseline.projection
      let outcomeSubline: string
      let outcomeSublineTone: 'savings' | 'warning' | 'muted' = 'muted'
      let outcomeSublineTestId: string | undefined
      let metrics: ActionCardModel['metrics']
      let breakdown: RepaymentBreakdownModel
      let interestSpeech: string
      let timeSpeech = ''

      if (savings && before.status === 'paid-off') {
        const days = daysBetween(projection.payoffDate, before.payoffDate)
        const timeText = days === 0
          ? 'Same payoff date'
          : `${dateDistance(projection.payoffDate, before.payoffDate)} ${days > 0 ? 'sooner' : 'later'}`
        const savedInterestCents = clampInterestSavingsCents(savings.interestCents)
        const interestTone = savedInterestCents > 0 ? 'savings' : 'neutral'
        outcomeSubline = timeText
        outcomeSublineTone = savedInterestCents > 0 && days > 0 ? 'savings' : 'muted'
        outcomeSublineTestId = 'action-time-saved'
        metrics = {
          left: {
            label: 'Interest saved',
            value: money(savedInterestCents),
            caption: 'vs. minimums',
            tone: interestTone,
            testId: 'action-interest-saved',
          },
          right: {
            label: 'Total to repay',
            value: money(projection.totalPaymentsCents),
            caption: 'View breakdown',
            testId: 'action-total-payments',
          },
        }
        const appliedMonthlyEvents = includesMonthly
          ? recurringExtraEvents.filter((event) => event.appliedMonthlyExtraCents > 0)
          : []
        const appliedMonthlyCents = appliedMonthlyEvents.length === 1
          ? appliedMonthlyEvents[0]!.appliedMonthlyExtraCents
          : appliedMonthlyEvents.length > 1
            ? Math.max(...appliedMonthlyEvents.map((event) => event.appliedMonthlyExtraCents))
            : 0
        breakdown = buildRepaymentBreakdown({
          portfolio: plan.portfolio,
          projection,
          savingsCents: savedInterestCents,
          appliedOneTimeCents: includesOneTime ? oneTimePlan.totalAppliedCents : 0,
          appliedMonthlyCount: appliedMonthlyEvents.length,
          appliedMonthlyCents,
          hasRollover: hasAnyRolloverTransfer,
        })
        interestSpeech = `${money(savedInterestCents)} interest saved.`
        timeSpeech = `${timeText}.`
      } else {
        outcomeSubline = isPureRollover
          ? `With ${money(result.oneTime.baseline.monthlyPaymentCents)}/mo steady total`
          : includesMonthly
            ? `With ${money(monthlyExtraCents)}/mo extra`
            : 'With extra payment'
        metrics = {
          left: {
            label: 'Future interest',
            value: money(projection.futureInterestCents),
            caption: 'under this plan',
            testId: 'action-interest-total',
          },
          right: {
            label: 'Total to repay',
            value: money(projection.totalPaymentsCents),
            caption: 'View breakdown',
            testId: 'action-total-payments',
          },
        }
        breakdown = buildRepaymentBreakdown({
          portfolio: plan.portfolio,
          projection,
        })
        interestSpeech = `${money(projection.futureInterestCents)} future interest.`
        notes.push('Minimum payments don’t produce a complete payoff estimate, so savings aren’t available.')
      }

      const explanation = explainRecommendationChoice(activeRecommendation, selected)
      const isSurprise = explanation?.kind === 'lower-rate-beats-higher-rate'
      const isManualComparison = explanation?.kind === 'manual-vs-auto'

      const tieNote = !isManualStrategy && tied
        ? (payoffBy
            ? 'One of the lowest-interest options meeting your goal.'
            : 'One of the lowest-interest options.')
        : undefined

      const tradeoffNote = isManualComparison
        ? formatManualTradeoff(explanation, ordinals)
        : (!isManualStrategy && fastestAlternative && option.payoffDate && fastestAlternative.payoffDate
            ? `An alternative finishes ${dateDistance(option.payoffDate, fastestAlternative.payoffDate)} sooner for ${money(fastestAlternative.interestCents! - option.interestCents!)} more interest.`
            : undefined)

      const recipientIds = allocations.map(item => item.loanId).sort()
      const targetKey = `${selected}:${recipientIds.join(',')}`

      const announcementParts: string[] = []
      const isRedirectStep = (step: ActionStepRow) =>
        step.label.startsWith('First redirect') || step.label.startsWith('Next redirect')
      const hasPrimaryStep = Boolean(steps?.some((step) => !isRedirectStep(step)))
      if (directiveHeadline && !hasPrimaryStep) {
        const monthlyDateSuffix = !includesOneTime
          && includesMonthly
          && monthlyRecipients.length === 1
          && monthlyRecipients[0]!.amountCents === monthlyExtraCents
          && !firstMonthlyEvent?.appliedRolloverCents
          ? ` on ${firstDate}`
          : ''
        announcementParts.push(`${directiveHeadline}${monthlyDateSuffix}.`)
      }
      if (steps?.length) {
        announcementParts.push(...steps.map((step) => {
          const includeRecipients = step.recipients.length > 1 || (isRedirectStep(step) && step.recipients.length > 0)
          const detail = includeRecipients
            ? ` (${step.recipients.map(r => `${money(r.amountCents)} to ${r.loanName}`).join(', ')})`
            : ''
          return `${step.label}: ${step.headline}${detail}.`
        }))
      }
      if (interestSpeech) announcementParts.push(interestSpeech)
      if (timeSpeech) announcementParts.push(timeSpeech)
      announcementParts.push(`${payoffAnnouncementLabel(hasHidden)} ${formatDate(projection.payoffDate)}.`)
      if (hasHidden) announcementParts.push(`${includedCount} of ${allCount} loans included.`)

      const whyFooter = isManualComparison
        ? { kind: 'why' as const, label: 'Compare with Auto' }
        : isSurprise
          ? {
              kind: 'why' as const,
              label: `Why ${formatLoanName({ id: explanation.winner.loanId, name: explanation.winner.loanName }, ordinals)} over ${formatLoanName({ id: explanation.comparator.loanId, name: explanation.comparator.loanName }, ordinals)}?`,
              subtitle: formatWhySubtitle(explanation, ordinals),
            }
          : { kind: 'why' as const, label: 'Why this plan?' }

      return withUpdatingState({
        hero: {
          kind: 'active',
          eyebrow,
          headline: payoffHeadline(projection.payoffDate, hasHidden),
          subline: outcomeSubline,
          sublineTone: outcomeSublineTone,
          sublineTestId: outcomeSublineTestId,
          targetKey,
          metrics,
          breakdown,
          staleNotice: buildStaleNotice(freshness, false),
          footer: {
            kind: 'view-plan',
            label: footerPreview,
            actionText: isSurprise ? 'Why' : 'Details',
            openWhy: isSurprise,
          },
        },
        instructions: {
          kind: 'active',
          eyebrow: 'Payment plan',
          subsetBanner,
          headline: directiveHeadline,
          primaryRecipient,
          paysOffBadge,
          subline: directiveSubline,
          steps,
          notes,
          tieNote,
          tradeoffNote,
          whyFooter,
        },
        allocations,
        ordinals,
        explanation,
        announcement: announcementParts.join(' '),
      })
    }
  }

  // Tier 7: Idle ($0 effective enabled extra and rollover off)
  const balanceCents = baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents
  const baselineProjection = baselinePortfolio.projection

  const switchedOffSubline = disabledOneTimeCents > 0 && disabledMonthlyCents > 0
    ? 'Extra payments are switched off'
    : disabledOneTimeCents > 0
      ? `${money(disabledOneTimeCents)} one-time payment is switched off`
      : disabledMonthlyCents > 0
        ? `${money(disabledMonthlyCents)}/mo extra is switched off`
        : null

  const idleHeadline = baselineProjection.status === 'paid-off'
    ? payoffHeadline(baselineProjection.payoffDate, hasHidden)
    : baselineProjection.status === 'insufficient-payment'
      ? 'Minimums won’t pay down every loan'
      : 'Minimums extend past our 100-year estimate'

  const idleSubline = baselineProjection.status === 'paid-off'
    ? (switchedOffSubline ?? `With ${money(baselinePortfolio.monthlyPaymentCents)}/mo minimums`)
    : (switchedOffSubline
        ? `${switchedOffSubline}. Review minimums in Loans or enter an extra monthly payment below.`
        : 'Review minimums in Loans or enter an extra monthly payment below.')

  const idleMetrics: ActionCardModel['metrics'] = baselineProjection.status === 'paid-off'
    ? {
        left: {
          label: 'Future interest',
          value: money(baselineProjection.futureInterestCents),
          caption: 'on minimums',
          testId: 'action-baseline-interest',
        },
        right: {
          label: 'Total to repay',
          value: money(baselineProjection.totalPaymentsCents),
          caption: 'View breakdown',
          testId: 'action-baseline-total',
        },
      }
    : undefined

  const idleBreakdown = baselineProjection.status === 'paid-off'
    ? buildRepaymentBreakdown({
        portfolio: baselinePortfolio,
        projection: baselineProjection,
      })
    : undefined

  const footerSublabel = warningLoanCount > 0
    ? `${warningLoanCount} ${warningLoanCount === 1 ? 'needs' : 'need'} attention`
    : undefined

  return withUpdatingState({
    hero: {
      kind: 'idle',
      eyebrow: `${loanCountScope(includedCount, allCount)} · ${money(balanceCents)} owed`,
      badge: baselineProjection.status !== 'paid-off' ? { text: 'Needs attention', tone: 'warning' } : undefined,
      headline: idleHeadline,
      subline: idleSubline,
      sublineTone: 'muted',
      metrics: idleMetrics,
      breakdown: idleBreakdown,
      staleNotice: buildStaleNotice(freshness, false),
      footer: {
        kind: 'review-minimums',
        label: 'Review minimums',
        sublabel: footerSublabel,
        warningCount: warningLoanCount,
      },
    },
    instructions: null,
    allocations: [],
    ordinals,
    explanation: null,
    announcement: '',
  })
}
