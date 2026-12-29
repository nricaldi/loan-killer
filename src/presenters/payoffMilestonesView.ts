import { buildPayoffTimeline, type PayoffMilestone } from '../domain/payoffMilestones'
import type { PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { dateDistance, formatDate, money } from '../format'
import { formatLoanName } from './actionPlan'

export interface MilestoneRowView {
  readonly date: string
  readonly title: string
  readonly accessibleTitle: string
  readonly loanIds: readonly string[]
  readonly summaryText: string
  readonly timingText: string | null
  readonly timingTone: 'sooner' | 'later' | 'neutral' | null
  readonly rolloverHighlight: string | null
  readonly isFinal: boolean
  readonly inWindow: boolean
}

export interface PayoffMilestonesViewModel {
  readonly items: readonly MilestoneRowView[]
  readonly unresolvedNames: readonly string[]
  readonly rolloverEnabled: boolean
  readonly hasActiveRollover: boolean
  readonly hiddenCountWhenCollapsed: number
}

export interface BuildPayoffMilestonesInput {
  readonly effectivePortfolio: PortfolioProjection
  readonly baselinePortfolio: PortfolioProjection
  readonly recurringExtraEvents: readonly RecurringExtraEvent[]
  readonly rollFreedMinimums: boolean
  readonly ordinals: Record<string, number>
  readonly chartEndDate?: string
}

function shortDateNoYear(iso: string): string {
  const full = formatDate(iso)
  const commaIndex = full.indexOf(',')
  return commaIndex >= 0 ? full.slice(0, commaIndex) : full
}

function compactDistance(first: string, second: string): string {
  const raw = dateDistance(first, second)
  return raw.length > 20
    ? raw.replace(/(\d+) years?/g, '$1y').replace(/(\d+) months?/g, '$1mo').replace(/(\d+) days?/g, '$1d').replaceAll(',', '')
    : raw
}

function resolveRolloverHighlight(
  milestone: PayoffMilestone,
  events: readonly RecurringExtraEvent[],
  ordinals: Record<string, number>,
): string | null {
  if (milestone.remainingLoans === 0) return null
  const milestoneLoanIds = new Set(milestone.loans.map((loan) => loan.id))

  // Find the first recurring event where at least one loan from this milestone feeds applied rollover.
  const firstRedirect = events.find((event) =>
    event.appliedRolloverCents > 0
    && event.rolloverSources.some((source) => milestoneLoanIds.has(source.loanId)),
  )
  if (!firstRedirect) return null

  const matchingSources = firstRedirect.rolloverSources.filter((source) => milestoneLoanIds.has(source.loanId))
  const totalSourcesCount = firstRedirect.rolloverSources.length
  const appliedRollover = firstRedirect.appliedRolloverCents

  // Replicate actionPlan.ts rollover-first recipient attribution (never invent recipients from pooled funds).
  let remainingRollover = appliedRollover
  const recipients: { loanId: string; loanName: string; amountCents: number }[] = []
  for (const alloc of firstRedirect.allocations) {
    if (remainingRollover <= 0) break
    const amountCents = Math.min(alloc.amountCents, remainingRollover)
    remainingRollover -= amountCents
    recipients.push({
      loanId: alloc.loanId,
      loanName: formatLoanName({ id: alloc.loanId, name: alloc.loanName }, ordinals),
      amountCents,
    })
  }

  if (recipients.length === 0) return null

  if (totalSourcesCount === 1 && matchingSources.length === 1 && recipients.length === 1) {
    const src = matchingSources[0]!
    const dest = recipients[0]!
    if (src.isPartialFinalMonth) {
      return `${money(appliedRollover)} redirected this month`
    }
    return `${money(appliedRollover)} redirected to ${dest.loanName} on ${shortDateNoYear(firstRedirect.date)}`
  }

  const isPooledAcrossOtherLoans = totalSourcesCount > matchingSources.length
  const prefix = isPooledAcrossOtherLoans
    ? `${money(appliedRollover)} in pooled freed minimums redirected`
    : `${money(appliedRollover)} redirected`

  if (recipients.length > 1) {
    return `${prefix} across ${recipients.length} loans`
  }

  return `${prefix} to ${recipients[0]!.loanName} on ${shortDateNoYear(firstRedirect.date)}`
}

export function buildPayoffMilestonesView(input: BuildPayoffMilestonesInput): PayoffMilestonesViewModel | null {
  const {
    effectivePortfolio,
    baselinePortfolio,
    recurringExtraEvents,
    rollFreedMinimums,
    ordinals,
    chartEndDate,
  } = input

  // Single-loan portfolios need no milestone list (redundant with chart payoff date).
  if (effectivePortfolio.loans.length < 2) return null

  const timeline = buildPayoffTimeline(effectivePortfolio, baselinePortfolio)
  const hasActiveRollover = rollFreedMinimums && recurringExtraEvents.some((event) => event.appliedRolloverCents > 0)

  const items: MilestoneRowView[] = timeline.milestones.map((milestone) => {
    const formattedNames = milestone.loans.map((loan) => formatLoanName(loan, ordinals))
    const accessibleTitle = formattedNames.join(', ')
    const title = formattedNames.length === 1
      ? formattedNames[0]!
      : formattedNames.length === 2
        ? `${formattedNames[0]} & ${formattedNames[1]}`
        : `${formattedNames.length} loans paid off`

    const isFinal = milestone.remainingLoans === 0
    const inWindow = !chartEndDate || milestone.date <= chartEndDate

    let rolloverHighlight: string | null = null
    let summaryText: string

    if (isFinal) {
      summaryText = 'All included loans paid off'
    } else if (rollFreedMinimums) {
      rolloverHighlight = resolveRolloverHighlight(milestone, recurringExtraEvents, ordinals)
      if (rolloverHighlight) {
        summaryText = rolloverHighlight
      } else {
        const totalMin = milestone.loans.reduce((sum, loan) => sum + loan.originalMinimumCents, 0)
        summaryText = totalMin > 0
          ? milestone.loans.length === 1
            ? `${money(totalMin)} monthly minimum ends`
            : `${money(totalMin)} in monthly minimums end`
          : `${milestone.remainingLoans} ${milestone.remainingLoans === 1 ? 'loan' : 'loans'} remaining`
      }
    } else {
      const totalMin = milestone.loans.reduce((sum, loan) => sum + loan.originalMinimumCents, 0)
      summaryText = totalMin > 0
        ? milestone.loans.length === 1
          ? `${money(totalMin)} monthly minimum ends`
          : `${money(totalMin)} in monthly minimums end`
        : `${milestone.remainingLoans} ${milestone.remainingLoans === 1 ? 'loan' : 'loans'} remaining`
    }

    // Timing comparison: only show when unambiguous (single loan with known baseline date,
    // or final debt-free milestone comparing against complete baseline payoff).
    let timingText: string | null = null
    let timingTone: MilestoneRowView['timingTone'] = null

    if (isFinal && baselinePortfolio.projection.status === 'paid-off') {
      const baseDate = baselinePortfolio.projection.payoffDate
      if (milestone.date < baseDate) {
        timingText = `${compactDistance(milestone.date, baseDate)} sooner`
        timingTone = 'sooner'
      } else if (milestone.date > baseDate) {
        timingText = `${compactDistance(milestone.date, baseDate)} later`
        timingTone = 'later'
      }
    } else if (milestone.loans.length === 1) {
      const onlyLoan = milestone.loans[0]!
      if (onlyLoan.baselinePayoffDate && onlyLoan.daysSaved !== null) {
        if (onlyLoan.daysSaved > 0) {
          timingText = `${compactDistance(milestone.date, onlyLoan.baselinePayoffDate)} sooner`
          timingTone = 'sooner'
        } else if (onlyLoan.daysSaved < 0) {
          timingText = `${compactDistance(milestone.date, onlyLoan.baselinePayoffDate)} later`
          timingTone = 'later'
        }
      }
    }

    return {
      date: milestone.date,
      title,
      accessibleTitle,
      loanIds: milestone.loans.map((loan) => loan.id),
      summaryText,
      timingText,
      timingTone,
      rolloverHighlight,
      isFinal,
      inWindow,
    }
  })

  const unresolvedNames = timeline.unresolved.map((loan) => formatLoanName(loan, ordinals))

  return {
    items,
    unresolvedNames,
    rolloverEnabled: rollFreedMinimums,
    hasActiveRollover,
    hiddenCountWhenCollapsed: items.length >= 5 ? items.length - 4 : 0,
  }
}
