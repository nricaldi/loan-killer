import type { Payment } from '../domain/loan'
import type { PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { formatDate, money } from '../format'
import { formatLoanName } from './actionPlan'
import { portfolioBalanceAtDate, portfolioCumulativePaidAtDate } from './chartInspection'

export type SchedulePhase = 0 | 1 | 2 | 3

export interface ScheduleEventRow {
  readonly id: string
  readonly date: string
  readonly loanId: string
  readonly loanName: string
  readonly phase: SchedulePhase
  readonly kindLabel: string
  readonly fundingNote: string | null
  readonly paymentCents: number
  readonly principalPaidCents: number
  readonly interestPaidCents: number
  readonly loanBalanceAfterCents: number
  readonly paidOffLoan: boolean
  readonly tone: 'onetime' | 'extra' | 'scheduled'
}

export interface ScheduleMonthGroup {
  readonly key: string // YYYY-MM
  readonly year: number
  readonly label: string // e.g. "May 2027"
  readonly lastPaymentDate: string
  readonly afterDateLabel: string // e.g. "After May 20"
  readonly totalPaidCents: number
  readonly principalPaidCents: number
  readonly interestPaidCents: number
  readonly balanceAfterCents: number
  readonly events: readonly ScheduleEventRow[]
  readonly isSingleEvent: boolean
}

export interface ScheduleYearGroup {
  readonly year: number
  readonly totalPaidCents: number
  readonly principalPaidCents: number
  readonly interestPaidCents: number
  readonly balanceAfterCents: number
  readonly afterDateLabel: string
  readonly months: readonly ScheduleMonthGroup[]
}

export interface ScheduleScopeOption {
  readonly id: string | null // null = all loans, string = loanId
  readonly label: string
}

export interface ScheduleOpenTarget {
  readonly year: number | null
  readonly monthKey: string | null
  readonly postPayoffNotice: string | null
  readonly missingMonthNotice: string | null
}

export interface AmortizationScheduleView {
  readonly scopeLoanId: string | null
  readonly scopeLabel: string
  readonly scopeOptions: readonly ScheduleScopeOption[]
  readonly years: readonly ScheduleYearGroup[]
  readonly totalPaidCents: number
  readonly totalPrincipalCents: number
  readonly totalInterestCents: number
  readonly totalTransactions: number
  readonly payoffDate: string | null
  readonly summaryHeading: string
  readonly summaryPrincipalCents: number
  readonly summaryInterestCents: number
  readonly summaryBalanceCents: number | null
  readonly openTarget: ScheduleOpenTarget
}

export interface BuildAmortizationScheduleInput {
  readonly portfolio: PortfolioProjection
  readonly recurringExtraEvents: readonly RecurringExtraEvent[]
  readonly oneTimeLoanOrder?: readonly string[]
  readonly ordinals: Record<string, number>
  readonly scopeLoanId?: string | null
  readonly pinnedDate?: string | null
  readonly targetDate?: string | null
}

function shortDayLabel(iso: string): string {
  const full = formatDate(iso)
  const comma = full.indexOf(',')
  return comma >= 0 ? full.slice(0, comma) : full
}

function phaseForKind(kind: Payment['kind']): SchedulePhase {
  if (kind === 'extra') return 0
  if (kind === 'scheduled') return 1
  if (kind === 'monthly-extra') return 2
  return 3
}

function describeRecurringFunding(
  event: RecurringExtraEvent | undefined,
  loanId: string,
  ordinals: Record<string, number>,
): { kindLabel: string; fundingNote: string | null } {
  if (!event || event.appliedRolloverCents <= 0) {
    return { kindLabel: 'Extra', fundingNote: null }
  }
  const hasEntered = event.appliedMonthlyExtraCents > 0
  const sources = event.rolloverSources
  const sourceLabel = sources.length === 1
    ? formatLoanName({ id: sources[0]!.loanId, name: sources[0]!.loanName }, ordinals)
    : 'freed minimums'

  // Check if this specific loan received rollover dollars under rollover-first ordering.
  let remainingRollover = event.appliedRolloverCents
  let loanRolloverCents = 0
  let loanExtraCents = 0
  for (const alloc of event.allocations) {
    const fromRollover = Math.min(alloc.amountCents, remainingRollover)
    remainingRollover -= fromRollover
    const fromEntered = alloc.amountCents - fromRollover
    if (alloc.loanId === loanId) {
      loanRolloverCents += fromRollover
      loanExtraCents += fromEntered
    }
  }

  if (loanRolloverCents > 0 && loanExtraCents > 0) {
    return {
      kindLabel: 'Extra + redirected minimum',
      fundingNote: `${money(loanExtraCents)} monthly extra + ${money(loanRolloverCents)} redirected from ${sourceLabel}`,
    }
  }
  if (loanRolloverCents > 0) {
    return {
      kindLabel: 'Redirected minimum',
      fundingNote: `Redirected from ${sourceLabel}`,
    }
  }
  return {
    kindLabel: hasEntered ? 'Extra' : 'Extra',
    fundingNote: null,
  }
}

export function buildAmortizationSchedule(input: BuildAmortizationScheduleInput): AmortizationScheduleView {
  const { portfolio, recurringExtraEvents, ordinals } = input
  const validScopeIds = new Set(portfolio.loans.map(({ loan }) => loan.id))
  const scopeLoanId = input.scopeLoanId !== undefined && input.scopeLoanId !== null && validScopeIds.has(input.scopeLoanId)
    ? input.scopeLoanId
    : null

  const scopeOptions: ScheduleScopeOption[] = portfolio.loans.length > 1
    ? [
        { id: null, label: `All loans (${portfolio.loans.length})` },
        ...portfolio.loans.map(({ loan }) => ({
          id: loan.id,
          label: formatLoanName(loan, ordinals),
        })),
      ]
    : portfolio.loans.map(({ loan }) => ({
        id: loan.id,
        label: formatLoanName(loan, ordinals),
      }))

  const activeScopeLoan = scopeLoanId === null
    ? null
    : portfolio.loans.find(({ loan }) => loan.id === scopeLoanId) ?? null
  const scopeLabel = activeScopeLoan
    ? formatLoanName(activeScopeLoan.loan, ordinals)
    : portfolio.loans.length === 1
      ? formatLoanName(portfolio.loans[0]!.loan, ordinals)
      : `All loans (${portfolio.loans.length})`

  const recurringByDate = new Map<string, RecurringExtraEvent>()
  for (const ev of recurringExtraEvents) {
    recurringByDate.set(ev.date, ev)
  }

  const rawEvents: ScheduleEventRow[] = []
  let eventCounter = 0

  for (const { loan, projection } of portfolio.loans) {
    if (scopeLoanId !== null && loan.id !== scopeLoanId) continue
    const loanName = formatLoanName(loan, ordinals)
    for (const payment of projection.schedule) {
      // Filter out zero-dollar pseudo-payments (e.g. 1,200 $0 rows on zero-minimum loans).
      if (payment.paymentCents <= 0) continue

      const phase = phaseForKind(payment.kind)
      let kindLabel: string
      let fundingNote: string | null = null
      let tone: ScheduleEventRow['tone']

      if (payment.kind === 'extra') {
        kindLabel = payment.balanceCents === 0 ? 'One-time · Paid off' : 'One-time'
        tone = 'onetime'
      } else if (payment.kind === 'monthly-extra') {
        const described = describeRecurringFunding(recurringByDate.get(payment.date), loan.id, ordinals)
        kindLabel = payment.balanceCents === 0 ? `${described.kindLabel} · Paid off` : described.kindLabel
        fundingNote = described.fundingNote
        tone = 'extra'
      } else if (payment.kind === 'scheduled') {
        kindLabel = payment.balanceCents === 0 ? 'Final minimum · Paid off' : 'Minimum'
        tone = 'scheduled'
      } else {
        kindLabel = payment.balanceCents === 0 ? 'Payment · Paid off' : 'Payment'
        tone = 'extra'
      }

      rawEvents.push({
        id: `${payment.date}-${phase}-${loan.id}-${eventCounter++}`,
        date: payment.date,
        loanId: loan.id,
        loanName,
        phase,
        kindLabel,
        fundingNote,
        paymentCents: payment.paymentCents,
        principalPaidCents: payment.principalPaidCents,
        interestPaidCents: payment.interestPaidCents,
        loanBalanceAfterCents: payment.balanceCents,
        paidOffLoan: payment.balanceCents === 0,
        tone,
      })
    }
  }

  // Sort chronologically, preserving engine execution phase order on shared dates:
  // 1. One-time (phase 0, in spillover order) -> 2. Scheduled minimum (phase 1, in portfolio loan order) -> 3. Extra/Redirected (phase 2, in allocation order)
  const portfolioLoanOrder = new Map(portfolio.loans.map(({ loan }, index) => [loan.id, index]))
  const oneTimeOrder = new Map((input.oneTimeLoanOrder ?? []).map((loanId, index) => [loanId, index]))

  rawEvents.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date)
    if (dateCmp !== 0) return dateCmp
    if (a.phase !== b.phase) return a.phase - b.phase
    if (a.phase === 0) {
      const idxA = oneTimeOrder.get(a.loanId) ?? Number.MAX_SAFE_INTEGER
      const idxB = oneTimeOrder.get(b.loanId) ?? Number.MAX_SAFE_INTEGER
      if (idxA !== idxB) return idxA - idxB
    }
    if (a.phase === 1) {
      const idxA = portfolioLoanOrder.get(a.loanId) ?? Number.MAX_SAFE_INTEGER
      const idxB = portfolioLoanOrder.get(b.loanId) ?? Number.MAX_SAFE_INTEGER
      if (idxA !== idxB) return idxA - idxB
    }
    if (a.phase === 2) {
      const recurringEvent = recurringByDate.get(a.date)
      if (recurringEvent) {
        const idxA = recurringEvent.allocations.findIndex((alloc) => alloc.loanId === a.loanId)
        const idxB = recurringEvent.allocations.findIndex((alloc) => alloc.loanId === b.loanId)
        if (idxA !== -1 && idxB !== -1 && idxA !== idxB) return idxA - idxB
      }
    }
    return a.loanId.localeCompare(b.loanId)
  })

  // Group into months -> years
  const monthsMap = new Map<string, ScheduleEventRow[]>()
  for (const event of rawEvents) {
    const key = event.date.slice(0, 7)
    const list = monthsMap.get(key)
    if (list) list.push(event)
    else monthsMap.set(key, [event])
  }

  const monthGroups: ScheduleMonthGroup[] = []
  let totalPaidCents = 0
  let totalPrincipalCents = 0
  let totalInterestCents = 0

  for (const [key, events] of monthsMap) {
    const year = Number(key.slice(0, 4))
    let monthPaid = 0
    let monthPrincipal = 0
    let monthInterest = 0
    for (const ev of events) {
      monthPaid += ev.paymentCents
      monthPrincipal += ev.principalPaidCents
      monthInterest += ev.interestPaidCents
    }
    totalPaidCents += monthPaid
    totalPrincipalCents += monthPrincipal
    totalInterestCents += monthInterest

    const lastEvent = events[events.length - 1]!
    const balanceAfterCents = scopeLoanId === null
      ? portfolioBalanceAtDate(portfolio, lastEvent.date)
      : lastEvent.loanBalanceAfterCents

    monthGroups.push({
      key,
      year,
      label: formatDate(`${key}-01`, true),
      lastPaymentDate: lastEvent.date,
      afterDateLabel: `After ${shortDayLabel(lastEvent.date)}`,
      totalPaidCents: monthPaid,
      principalPaidCents: monthPrincipal,
      interestPaidCents: monthInterest,
      balanceAfterCents,
      events,
      isSingleEvent: events.length === 1,
    })
  }

  const yearsMap = new Map<number, ScheduleMonthGroup[]>()
  for (const month of monthGroups) {
    const list = yearsMap.get(month.year)
    if (list) list.push(month)
    else yearsMap.set(month.year, [month])
  }

  const years: ScheduleYearGroup[] = []
  for (const [year, months] of yearsMap) {
    const lastMonth = months[months.length - 1]!
    years.push({
      year,
      totalPaidCents: months.reduce((sum, month) => sum + month.totalPaidCents, 0),
      principalPaidCents: months.reduce((sum, month) => sum + month.principalPaidCents, 0),
      interestPaidCents: months.reduce((sum, month) => sum + month.interestPaidCents, 0),
      balanceAfterCents: lastMonth.balanceAfterCents,
      afterDateLabel: lastMonth.afterDateLabel,
      months,
    })
  }

  const scopePayoffDate = activeScopeLoan
    ? (activeScopeLoan.projection.status === 'paid-off' ? activeScopeLoan.projection.payoffDate : null)
    : (portfolio.projection.status === 'paid-off' ? portfolio.projection.payoffDate : null)

  // Summary strip: cumulative paid through pinnedDate when opened from inspection, else full totals.
  const effectivePinnedDate = input.pinnedDate ?? null
  let summaryHeading: string
  let summaryPrincipalCents: number
  let summaryInterestCents: number
  let summaryBalanceCents: number | null

  if (effectivePinnedDate) {
    const cumulative = portfolioCumulativePaidAtDate(portfolio, effectivePinnedDate, scopeLoanId)
    summaryHeading = `Through ${formatDate(effectivePinnedDate)}`
    summaryPrincipalCents = cumulative.principalPaidCents
    summaryInterestCents = cumulative.interestPaidCents
    summaryBalanceCents = activeScopeLoan
      ? portfolioBalanceAtDate({ ...portfolio, loans: [activeScopeLoan] }, effectivePinnedDate)
      : portfolioBalanceAtDate(portfolio, effectivePinnedDate)
  } else {
    summaryHeading = scopePayoffDate
      ? `Full projection · Debt-free ${formatDate(scopePayoffDate)}`
      : 'Projected payments in schedule'
    summaryPrincipalCents = totalPrincipalCents
    summaryInterestCents = totalInterestCents
    summaryBalanceCents = null
  }

  // Resolve initial open year & month target.
  const focusDate = input.targetDate ?? effectivePinnedDate
  let openTarget: ScheduleOpenTarget = {
    year: years[0]?.year ?? null,
    monthKey: null,
    postPayoffNotice: null,
    missingMonthNotice: null,
  }

  if (focusDate && years.length > 0) {
    const focusMonthKey = focusDate.slice(0, 7)
    const lastYear = years[years.length - 1]!
    const lastMonth = lastYear.months[lastYear.months.length - 1]!

    if (scopePayoffDate && focusDate > scopePayoffDate) {
      openTarget = {
        year: lastYear.year,
        monthKey: lastMonth.key,
        postPayoffNotice: activeScopeLoan
          ? `${scopeLabel} was paid off on ${formatDate(scopePayoffDate)}.`
          : `Your plan was paid off on ${formatDate(scopePayoffDate)}.`,
        missingMonthNotice: null,
      }
    } else {
      const exactMonth = monthGroups.find((month) => month.key === focusMonthKey)
      if (exactMonth) {
        openTarget = {
          year: exactMonth.year,
          monthKey: exactMonth.key,
          postPayoffNotice: null,
          missingMonthNotice: null,
        }
      } else {
        const nextMonth = monthGroups.find((month) => month.key > focusMonthKey) ?? lastMonth
        openTarget = {
          year: nextMonth.year,
          monthKey: nextMonth.key,
          postPayoffNotice: null,
          missingMonthNotice: `No payment for ${scopeLabel} in ${formatDate(`${focusMonthKey}-01`, true)}. Showing ${nextMonth.label}.`,
        }
      }
    }
  }

  return {
    scopeLoanId,
    scopeLabel,
    scopeOptions,
    years,
    totalPaidCents,
    totalPrincipalCents,
    totalInterestCents,
    totalTransactions: rawEvents.length,
    payoffDate: scopePayoffDate,
    summaryHeading,
    summaryPrincipalCents,
    summaryInterestCents,
    summaryBalanceCents,
    openTarget,
  }
}
