import { daysBetween } from '../domain/dates'
import type { PaymentRecommendation } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import type { payoffToday } from '../domain/payoffToday'
import type { LoanRecord, PortfolioProjection } from '../domain/portfolio'
import { dateDistance, formatDate, money } from '../format'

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
}

export interface ActionStepRow {
  label: string
  headline: string
  paysOffBadge?: string
  note?: string
  recipients: ActionRecipientItem[]
}

export interface ActionImpactSummary {
  kind: 'savings' | 'plan-totals'
  interestLabel?: string
  interestValue?: string
  interestTone?: 'savings' | 'warning' | 'neutral'
  timeText?: string
  payoffDateLabel: string
  payoffDateValue: string
  planInterestValue?: string
  planTotalValue?: string
  note?: string
}

export type ActionFooterKind =
  | 'review-minimums'
  | 'why'
  | 'include-all'
  | 'full-payoff-details'
  | 'none'

export interface ActionCardModel {
  kind: 'empty' | 'all-hidden' | 'invalid' | 'updating' | 'full-payoff' | 'incomplete' | 'active' | 'idle'
  eyebrow: string
  badge?: { text: string; tone: 'savings' | 'warning' | 'muted' }
  subsetBanner?: { text: string; showBackToCombined: boolean }
  headline: string
  targetKey?: string
  primaryRecipient?: ActionRecipientItem
  paysOffBadge?: string
  subline?: string
  steps?: ActionStepRow[]
  notes: string[]
  impact?: ActionImpactSummary
  tieNote?: string
  tradeoffNote?: string
  previousSummary?: string
  inlineFullPayoffAllocations?: ActionRecipientItem[]
  fullPayoffAllocations?: ActionRecipientItem[]
  previewFullPayoffCta?: string
  showExitBudgetFullPayoff?: boolean
  footer: {
    kind: ActionFooterKind
    label: string
    sublabel?: string
    warningCount?: number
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
  fullPayoffSource: 'goal' | 'budget' | null
  payoffTodayTotalCents: number | null
  hasInvalidDraft: boolean
  invalidMessage?: string
  unavailableMessage?: string
  goalBusy: boolean
  isUpdating: boolean
  disabledOneTimeCents: number
  disabledMonthlyCents: number
  lastSettledSummary?: string
}

export interface ActionPlanOutput {
  hero: ActionCardModel
  allocations: CanonicalLoanAllocation[]
  ordinals: Record<string, number>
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

function loanCountScope(includedCount: number, allCount: number): string {
  if (includedCount < allCount) return `${includedCount} OF ${allCount} LOANS INCLUDED`
  return `${allCount} ${allCount === 1 ? 'LOAN' : 'LOANS'}`
}

function payoffLabel(hasHidden: boolean): string {
  return hasHidden ? 'Included loans paid off' : 'Debt-free'
}

function describeAllocationScope(count: number, hasHidden: boolean): string {
  if (count === 1) return hasHidden ? 'your included loan' : 'your loan'
  if (count === 2) return hasHidden ? 'both included loans' : 'both loans'
  return hasHidden ? `all ${count} included loans` : `all ${count} loans`
}

function summarizePrevious(
  recommendation: PaymentRecommendation | null,
  selected: ExtraScenarioId,
  fullPayoff: ActionPlanInput['fullPayoff'],
  includedCount: number,
  hasHidden: boolean,
  ordinals: Record<string, number>,
): string | undefined {
  if (fullPayoff) {
    return `Previous estimate · ${money(fullPayoff.totalCents)} full payoff across ${describeAllocationScope(includedCount, hasHidden)}`
  }
  if (!recommendation) return undefined
  const { result, firstMonthlyPayments } = recommendation
  const includesOneTime = selected !== 'monthly' && result.request.oneTimeCents > 0 && result.oneTime.appliedCents > 0
  const includesMonthly = selected !== 'one-time' && result.request.extraMonthlyCents > 0
  const parts: string[] = []
  if (includesOneTime) {
    const target = result.oneTime.targetBaseline.loan
    parts.push(`${money(result.oneTime.appliedCents)} toward ${formatLoanName(target, ordinals)}`)
  }
  if (includesMonthly) {
    if (firstMonthlyPayments.length === 1) {
      const first = firstMonthlyPayments[0]!
      parts.push(`${money(first.amountCents)} first extra toward ${formatLoanName({ id: first.loanId, name: first.loanName }, ordinals)}`)
    } else if (firstMonthlyPayments.length > 1) {
      const total = firstMonthlyPayments.reduce((sum, item) => sum + item.amountCents, 0)
      parts.push(`${money(total)} first extra split across ${firstMonthlyPayments.length} loans`)
    }
  }
  return parts.length ? `Previous estimate · ${parts.join(' + ')}` : undefined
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
    fullPayoffSource,
    payoffTodayTotalCents,
    hasInvalidDraft,
    invalidMessage,
    unavailableMessage,
    goalBusy,
    isUpdating,
    disabledOneTimeCents,
    disabledMonthlyCents,
  } = input

  const ordinals = computeDuplicateOrdinals(allSortedLoans)
  const loanById = new Map(allSortedLoans.map(loan => [loan.id, loan]))
  const allCount = allSortedLoans.length
  const includedCount = includedLoans.length
  const hasHidden = includedCount < allCount

  const toRecipient = (loanId: string, fallbackName: string, amountCents: number): ActionRecipientItem => {
    const loan = loanById.get(loanId)
    return {
      loanId,
      loanName: formatLoanName({ id: loanId, name: loan?.name ?? fallbackName }, ordinals),
      amountCents,
      annualRatePercent: loan?.annualRatePercent,
      balanceCents: loan ? loan.principalCents + loan.accruedInterestCents : undefined,
    }
  }

  // Tier 1: No loans
  if (allCount === 0) {
    return {
      hero: {
        kind: 'empty',
        eyebrow: 'YOUR PATH TO ZERO',
        headline: 'Add a loan to get started',
        notes: [],
        footer: { kind: 'none', label: '' },
      },
      allocations: [],
      ordinals,
      announcement: '',
    }
  }

  // Tier 2: All loans hidden
  if (includedCount === 0 || !baselinePortfolio) {
    const headline = allCount === 1 ? 'Your loan is hidden' : `All ${allCount} loans are hidden`
    const footerLabel = allCount === 1 ? 'Include your loan' : `Include all ${allCount} loans`
    return {
      hero: {
        kind: 'all-hidden',
        eyebrow: `0 OF ${allCount} ${allCount === 1 ? 'LOAN' : 'LOANS'} INCLUDED`,
        headline,
        subline: 'Include at least one loan to see where extra payments should go.',
        notes: [],
        footer: { kind: 'include-all', label: footerLabel },
      },
      allocations: [],
      ordinals,
      announcement: `${headline}. Include a loan to see your recommendation.`,
    }
  }

  // Tier 3: Invalid draft or unavailable payment date
  if (hasInvalidDraft || unavailableMessage) {
    const headline = unavailableMessage ? 'Update your loan payment dates' : 'Check your payment amounts'
    const detail = unavailableMessage ?? invalidMessage ?? 'Enter valid amounts between $0 and $10,000,000 to update your plan.'
    return {
      hero: {
        kind: 'invalid',
        eyebrow: `ACTION PAUSED · ${loanCountScope(includedCount, allCount)}`,
        badge: { text: 'Needs attention', tone: 'warning' },
        headline,
        subline: detail,
        notes: [],
        footer: { kind: 'review-minimums', label: 'Review minimums', warningCount: warningLoanCount },
      },
      allocations: [],
      ordinals,
      announcement: '',
    }
  }

  // Tier 4: Goal calculation or worker comparison in flight
  if (goalBusy || isUpdating) {
    const headline = goalBusy ? 'Calculating your plan…' : 'Updating your recommendation…'
    const previousSummary = input.lastSettledSummary
      ?? summarizePrevious(activeRecommendation, selected, fullPayoff, includedCount, hasHidden, ordinals)
    return {
      hero: {
        kind: 'updating',
        eyebrow: `UPDATING PLAN · ${loanCountScope(includedCount, allCount)}`,
        badge: { text: goalBusy ? 'Calculating…' : 'Recalculating…', tone: 'muted' },
        headline,
        previousSummary,
        notes: [],
        footer: { kind: 'none', label: '' },
      },
      allocations: [],
      ordinals,
      announcement: '',
    }
  }

  // Tier 5: Valid full-payoff quote (current-month goal OR budget-driven preview)
  if (fullPayoff) {
    const scopeText = describeAllocationScope(includedCount, hasHidden)
    const recipients = fullPayoff.allocations.map(item => toRecipient(item.loanId, item.loanName, item.amountCents))
    const headline = includedCount === 1
      ? `Pay ${money(fullPayoff.totalCents)} to pay off ${recipients[0]!.loanName} today`
      : `Pay ${money(fullPayoff.totalCents)} across ${scopeText} today`
    const notes: string[] = []
    if (fullPayoff.requestedOneTimeCents > fullPayoff.totalCents) {
      notes.push(`${money(fullPayoff.requestedOneTimeCents - fullPayoff.totalCents)} of your ${money(fullPayoff.requestedOneTimeCents)} is left over.`)
    }
    if (fullPayoff.requestedMonthlyCents > 0) {
      notes.push('No monthly extra is needed.')
    }
    const allocations: CanonicalLoanAllocation[] = fullPayoff.allocations.map(item => ({
      loanId: item.loanId,
      oneTimeCents: item.amountCents,
      monthlyCents: 0,
    }))
    const showInline = recipients.length <= 3
    return {
      hero: {
        kind: 'full-payoff',
        eyebrow: hasHidden ? `INCLUDED LOANS PAID OFF TODAY · ${loanCountScope(includedCount, allCount)}` : 'DEBT-FREE TODAY',
        badge: fullPayoffSource === 'budget' ? { text: 'Budget preview', tone: 'savings' } : undefined,
        headline,
        targetKey: `full-payoff:${recipients.map(r => r.loanId).join(',')}`,
        notes,
        inlineFullPayoffAllocations: showInline ? recipients : undefined,
        fullPayoffAllocations: recipients,
        showExitBudgetFullPayoff: fullPayoffSource === 'budget',
        footer: showInline
          ? { kind: 'none', label: '' }
          : { kind: 'full-payoff-details', label: `View all ${recipients.length} payoff amounts` },
      },
      allocations,
      ordinals,
      announcement: [headline, ...notes].join(' '),
    }
  }

  // Tier 6 & 7: Settled recommendation exists
  if (activeRecommendation) {
    const { result, option, fastestAlternative, tied, payoffBy, firstMonthlyPayments } = activeRecommendation
    const plan = result.scenarios.find(scenario => scenario.id === selected)
    if (plan) {
      const projection = plan.portfolio.projection
      const includesOneTime = selected !== 'monthly' && result.request.oneTimeCents > 0
      const monthlyExtraCents = selected === 'one-time' ? 0 : result.request.extraMonthlyCents
      const includesMonthly = monthlyExtraCents > 0
      const hasBothEntered = result.request.oneTimeCents > 0 && result.request.extraMonthlyCents > 0
      const subsetBanner = hasBothEntered && selected !== 'combined'
        ? {
            text: selected === 'one-time'
              ? `Excluding your ${money(result.request.extraMonthlyCents)}/mo extra`
              : `Excluding your ${money(result.request.oneTimeCents)} one-time payment`,
            showBackToCombined: true,
          }
        : undefined

      // Canonical allocations derived once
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
      if (includesOneTime && result.oneTime.appliedCents > 0) {
        const loanId = result.request.loanId
        const existing = allocationMap.get(loanId) ?? { loanId, oneTimeCents: 0, monthlyCents: 0 }
        existing.oneTimeCents = result.oneTime.appliedCents
        allocationMap.set(loanId, existing)
      }
      const allocations = [...allocationMap.values()]

      // Tier 6: Incomplete selected projection
      if (projection.status !== 'paid-off') {
        const isInsufficient = projection.status === 'insufficient-payment'
        const headline = isInsufficient
          ? 'Payments won’t pay down every loan'
          : 'Plan extends past our 100-year estimate'
        const subline = isInsufficient
          ? 'At least one included loan isn’t reducing its balance. Increase your extra monthly payment or review minimums in Loans.'
          : 'A balance remains after 1,200 monthly payments. Increase your monthly payment to reach a payoff date.'
        const incompleteNotes: string[] = []
        let incompletePreviewCta: string | undefined
        if (includesOneTime && !includesMonthly && result.oneTime.unusedCents > 0) {
          incompleteNotes.push(`${money(result.oneTime.unusedCents)} left over — single-loan preview doesn’t split leftovers.`)
          if (
            includedCount > 1
            && payoffTodayTotalCents !== null
            && result.request.oneTimeCents >= payoffTodayTotalCents
          ) {
            incompletePreviewCta = `Preview paying off ${describeAllocationScope(includedCount, hasHidden)} today`
          }
        }
        return {
          hero: {
            kind: 'incomplete',
            eyebrow: `PREVIEW ONLY · ${loanCountScope(includedCount, allCount)}`,
            badge: { text: 'No payoff date yet', tone: 'warning' },
            subsetBanner,
            headline,
            subline,
            notes: incompleteNotes,
            previewFullPayoffCta: incompletePreviewCta,
            footer: { kind: 'review-minimums', label: 'Review minimums', warningCount: warningLoanCount },
          },
          allocations,
          ordinals,
          announcement: `${headline}. ${subline}`,
        }
      }

      // Tier 7: Valid active recommendation with complete payoff
      const notes: string[] = []
      const firstDate = formatDate(result.recurringStartDate)
      const firstMonthlySum = firstMonthlyPayments.reduce((sum, item) => sum + item.amountCents, 0)
      const oneTimeLoan = result.oneTime.targetBaseline.loan
      const oneTimeRecipient = includesOneTime
        ? toRecipient(oneTimeLoan.id, oneTimeLoan.name, result.oneTime.appliedCents)
        : undefined
      const monthlyRecipients = includesMonthly
        ? firstMonthlyPayments.map(item => toRecipient(item.loanId, item.loanName, item.amountCents))
        : []

      let eyebrow = 'RECOMMENDED PLAN'
      let headline = ''
      let subline: string | undefined
      let primaryRecipient: ActionRecipientItem | undefined
      let paysOffBadge: string | undefined
      let steps: ActionStepRow[] | undefined
      let previewFullPayoffCta: string | undefined

      if (includesOneTime && !includesMonthly && oneTimeRecipient) {
        eyebrow = hasHidden ? `ONE-TIME EXTRA · ${loanCountScope(includedCount, allCount)}` : 'ONE-TIME EXTRA'
        headline = `Send ${money(result.oneTime.appliedCents)} to ${oneTimeRecipient.loanName} today`
        primaryRecipient = oneTimeRecipient
        if (result.oneTime.balanceAfterExtraCents === 0) {
          paysOffBadge = `Pays off ${oneTimeRecipient.loanName} today`
        }
        if (result.oneTime.unusedCents > 0) {
          notes.push(`${money(result.oneTime.unusedCents)} left over — single-loan preview doesn’t split leftovers.`)
          if (
            includedCount > 1
            && payoffTodayTotalCents !== null
            && result.request.oneTimeCents >= payoffTodayTotalCents
          ) {
            previewFullPayoffCta = `Preview paying off ${describeAllocationScope(includedCount, hasHidden)} today`
          }
        }
      } else if (!includesOneTime && includesMonthly) {
        eyebrow = hasHidden ? `MONTHLY EXTRA · ${loanCountScope(includedCount, allCount)}` : 'MONTHLY EXTRA'
        if (monthlyRecipients.length === 0) {
          headline = `No extra monthly payment needed on ${firstDate}`
          subline = 'Your scheduled minimums already finish the remaining balance.'
        } else if (monthlyRecipients.length === 1) {
          const first = monthlyRecipients[0]!
          primaryRecipient = first
          if (first.amountCents === monthlyExtraCents) {
            headline = `Send your first ${money(first.amountCents)} extra to ${first.loanName}`
            subline = `On ${firstDate} · ${money(monthlyExtraCents)}/mo extra budget. Target updates as loans pay off.`
          } else {
            headline = `Send ${money(first.amountCents)} extra to ${first.loanName} on ${firstDate}`
            subline = `${money(monthlyExtraCents - first.amountCents)} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month.`
          }
        } else {
          headline = `Split your first ${money(firstMonthlySum)} extra on ${firstDate}`
          subline = firstMonthlySum < monthlyExtraCents
            ? `${money(monthlyExtraCents - firstMonthlySum)} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month. Target updates as loans pay off.`
            : 'Target updates as loans pay off.'
          steps = [{
            label: `First monthly extra · ${firstDate}`,
            headline: `Split ${money(firstMonthlySum)} across ${monthlyRecipients.length} loans`,
            recipients: monthlyRecipients,
          }]
        }
      } else if (includesOneTime && includesMonthly && oneTimeRecipient) {
        eyebrow = hasHidden ? `COMBINED PLAN · ${loanCountScope(includedCount, allCount)}` : 'COMBINED PLAN'
        headline = 'Your two-part payment plan'
        const todayNote = result.oneTime.unusedCents > 0
          ? `${money(result.oneTime.unusedCents)} left over — single-loan preview doesn’t split leftovers.`
          : undefined
        const todayStep: ActionStepRow = {
          label: 'Today',
          headline: `Send ${money(result.oneTime.appliedCents)} to ${oneTimeRecipient.loanName}`,
          paysOffBadge: result.oneTime.balanceAfterExtraCents === 0 ? 'Pays off' : undefined,
          note: todayNote,
          recipients: [oneTimeRecipient],
        }
        let monthlyStep: ActionStepRow
        if (monthlyRecipients.length === 0) {
          monthlyStep = {
            label: `First monthly extra · ${firstDate}`,
            headline: 'No monthly extra needed after today’s payment',
            recipients: [],
          }
        } else if (monthlyRecipients.length === 1) {
          const first = monthlyRecipients[0]!
          const partialNote = first.amountCents < monthlyExtraCents
            ? `${money(monthlyExtraCents - first.amountCents)} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month.`
            : `${money(monthlyExtraCents)}/mo extra budget. Target updates as loans pay off.`
          monthlyStep = {
            label: `First monthly extra · ${firstDate}`,
            headline: `Send ${money(first.amountCents)} to ${first.loanName}`,
            note: partialNote,
            recipients: [first],
          }
        } else {
          const partialNote = firstMonthlySum < monthlyExtraCents
            ? `${money(monthlyExtraCents - firstMonthlySum)} of your ${money(monthlyExtraCents)}/mo budget isn’t needed this month. Target updates as loans pay off.`
            : 'Target updates as loans pay off.'
          monthlyStep = {
            label: `First monthly extra · ${firstDate}`,
            headline: `Split ${money(firstMonthlySum)} across ${monthlyRecipients.length} loans`,
            note: partialNote,
            recipients: monthlyRecipients,
          }
        }
        steps = [todayStep, monthlyStep]
      }

      // Impact summary
      const savings = plan.savings
      const before = result.oneTime.baseline.projection
      let impact: ActionImpactSummary
      if (savings && before.status === 'paid-off') {
        const days = daysBetween(projection.payoffDate, before.payoffDate)
        const timeText = days === 0
          ? 'Same payoff date'
          : `${dateDistance(projection.payoffDate, before.payoffDate)} ${days > 0 ? 'sooner' : 'later'}`
        const isAdditional = savings.interestCents < 0
        impact = {
          kind: 'savings',
          interestLabel: isAdditional ? 'Additional interest' : 'Interest saved',
          interestValue: money(Math.abs(savings.interestCents)),
          interestTone: savings.interestCents > 0 ? 'savings' : isAdditional ? 'warning' : 'neutral',
          timeText,
          payoffDateLabel: payoffLabel(hasHidden),
          payoffDateValue: formatDate(projection.payoffDate),
        }
      } else {
        impact = {
          kind: 'plan-totals',
          payoffDateLabel: payoffLabel(hasHidden),
          payoffDateValue: formatDate(projection.payoffDate),
          planInterestValue: money(projection.remainingInterestCents),
          planTotalValue: money(projection.totalPaymentsCents),
          note: 'Minimum payments don’t produce a complete payoff estimate, so savings aren’t available.',
        }
      }

      const tieNote = tied
        ? (payoffBy
            ? 'One of the lowest-interest options meeting your goal.'
            : 'One of the lowest-interest options.')
        : undefined

      const tradeoffNote = fastestAlternative && option.payoffDate && fastestAlternative.payoffDate
        ? `An alternative finishes ${dateDistance(option.payoffDate, fastestAlternative.payoffDate)} sooner for ${money(fastestAlternative.interestCents! - option.interestCents!)} more interest.`
        : undefined

      const recipientIds = allocations.map(item => item.loanId).sort()
      const targetKey = `${selected}:${recipientIds.join(',')}`

      const announcementParts: string[] = []
      if (steps?.length) {
        announcementParts.push(...steps.map(step => `${step.label}: ${step.headline}.`))
      } else if (headline) {
        announcementParts.push(`${headline}.`)
      }
      if (impact.kind === 'savings') {
        const interestSpeech = impact.interestTone === 'warning'
          ? `${impact.interestValue} additional interest.`
          : `${impact.interestValue} interest saved.`
        announcementParts.push(interestSpeech, `${impact.timeText}.`, `${impact.payoffDateLabel} ${impact.payoffDateValue}.`)
      } else {
        announcementParts.push(`${impact.payoffDateLabel} ${impact.payoffDateValue}.`)
      }
      if (hasHidden) announcementParts.push(`${includedCount} of ${allCount} loans included.`)

      return {
        hero: {
          kind: 'active',
          eyebrow,
          subsetBanner,
          headline,
          targetKey,
          primaryRecipient,
          paysOffBadge,
          subline,
          steps,
          notes,
          impact,
          tieNote,
          tradeoffNote,
          previewFullPayoffCta,
          footer: { kind: 'why', label: 'Why this plan?' },
        },
        allocations,
        ordinals,
        announcement: announcementParts.join(' '),
      }
    }
  }

  // Tier 8: Idle ($0 effective enabled extra)
  const balanceCents = baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents
  const baselineProjection = baselinePortfolio.projection
  const idleNotes: string[] = []
  if (disabledOneTimeCents > 0) {
    idleNotes.push(`${money(disabledOneTimeCents)} one-time payment is switched off.`)
  }
  if (disabledMonthlyCents > 0) {
    idleNotes.push(`${money(disabledMonthlyCents)}/mo extra is switched off.`)
  }

  const idleHeadline = baselineProjection.status === 'paid-off'
    ? `${payoffLabel(hasHidden)} ${formatDate(baselineProjection.payoffDate)}`
    : baselineProjection.status === 'insufficient-payment'
      ? 'Minimums won’t pay down every loan'
      : 'Minimums extend past our 100-year estimate'

  const idleSubline = baselineProjection.status === 'paid-off'
    ? 'Enter an extra payment below to see where it goes.'
    : 'Review minimums in Loans or enter an extra monthly payment below.'

  const footerSublabel = warningLoanCount > 0
    ? `${warningLoanCount} ${warningLoanCount === 1 ? 'needs' : 'need'} attention`
    : `${money(baselinePortfolio.monthlyPaymentCents)}/mo`

  return {
    hero: {
      kind: 'idle',
      eyebrow: `${loanCountScope(includedCount, allCount)} · ${money(balanceCents)} OWED`,
      badge: baselineProjection.status !== 'paid-off' ? { text: 'Needs attention', tone: 'warning' } : undefined,
      headline: idleHeadline,
      subline: idleSubline,
      notes: idleNotes,
      footer: {
        kind: 'review-minimums',
        label: 'Review minimums',
        sublabel: footerSublabel,
        warningCount: warningLoanCount,
      },
    },
    allocations: [],
    ordinals,
    announcement: '',
  }
}
