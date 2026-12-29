import { computeYAxisScale, type YAxisScale } from '../domain/chartScale'
import { addMonths, daysBetween } from '../domain/dates'
import { balanceAtDate, type Payment, type Projection } from '../domain/loan'
import type { PortfolioProjection } from '../domain/portfolio'
import { money } from '../format'

export interface ChartPoint {
  readonly date: string
  readonly balanceCents: number
}

export interface ChartScrubStop {
  readonly date: string
  readonly dayOffset: number
  readonly xRatio: number
  readonly baselineBalanceCents: number
  readonly planBalanceCents: number | null
}

export interface ChartSeriesInput {
  readonly projection: Projection
  readonly endPoint?: { readonly date: string; readonly balanceCents: number }
  readonly portfolio?: PortfolioProjection | null
}

export interface ChartModelInput {
  readonly balanceDate: string
  readonly initialBalanceCents: number
  readonly baseline: ChartSeriesInput
  readonly comparison?: ChartSeriesInput | null
  readonly milestoneDates?: readonly string[]
  readonly appliedOneTimeDate?: string | null
  readonly payoffDate?: string
  readonly baselinePayoffDate?: string
}

export interface ChartModel {
  readonly startDate: string
  readonly endDate: string
  readonly totalDays: number
  readonly scale: YAxisScale
  readonly baselinePoints: readonly ChartPoint[]
  readonly comparisonPoints: readonly ChartPoint[]
  readonly stops: readonly ChartScrubStop[]
  readonly isInteractive: boolean
  readonly widestBalanceText: string
}

/**
 * Find the last schedule entry on or before `date` using binary search.
 * Schedules are chronologically ordered with same-day entries in execution order,
 * so the final entry on `date` represents the exact post-all-payments state.
 */
function findLastPaymentAtOrBefore(schedule: readonly Payment[], date: string): Payment | null {
  let lo = 0
  let hi = schedule.length - 1
  let result = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (schedule[mid]!.date <= date) {
      result = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return result >= 0 ? schedule[result]! : null
}

/**
 * Domain-accurate portfolio balance on any calendar date (post-all-payments on that date).
 * Uses each loan's underlying schedule + `balanceAtDate()` so incomplete multi-loan
 * portfolios (whose top-level `projection.schedule` is empty) remain exact.
 */
export function portfolioBalanceAtDate(portfolio: PortfolioProjection, date: string): number {
  let total = 0
  for (const { loan, projection } of portfolio.loans) {
    const lastPayment = findLastPaymentAtOrBefore(projection.schedule, date)
    if (lastPayment) {
      if (lastPayment.balanceCents === 0) continue
      total += lastPayment.date === date
        ? lastPayment.balanceCents
        : balanceAtDate(loan, lastPayment, date)
    } else if (date <= loan.balanceDate) {
      total += loan.principalCents + loan.accruedInterestCents
    } else {
      total += balanceAtDate(loan, {
        date: loan.balanceDate,
        principalCents: loan.principalCents,
        accruedInterestCents: loan.accruedInterestCents,
      }, date)
    }
  }
  return total
}

export interface CumulativePaidSummary {
  readonly totalPaidCents: number
  readonly principalPaidCents: number
  readonly interestPaidCents: number
  readonly paymentCount: number
}

/**
 * Exact integer-cent cumulative payments through `date` (filtering out $0 pseudo-payments).
 */
export function portfolioCumulativePaidAtDate(
  portfolio: PortfolioProjection,
  date: string,
  loanId?: string | null,
): CumulativePaidSummary {
  let totalPaidCents = 0
  let principalPaidCents = 0
  let interestPaidCents = 0
  let paymentCount = 0

  for (const { loan, projection } of portfolio.loans) {
    if (loanId && loan.id !== loanId) continue
    for (const payment of projection.schedule) {
      if (payment.date > date) break
      if (payment.paymentCents <= 0) continue
      totalPaidCents += payment.paymentCents
      principalPaidCents += payment.principalPaidCents
      interestPaidCents += payment.interestPaidCents
      paymentCount += 1
    }
  }

  return { totalPaidCents, principalPaidCents, interestPaidCents, paymentCount }
}

function seriesLastDate(series: ChartSeriesInput, balanceDate: string): string {
  const scheduleLast = series.projection.schedule.at(-1)?.date
  const endPointDate = series.endPoint?.date
  if (scheduleLast && endPointDate) return scheduleLast > endPointDate ? scheduleLast : endPointDate
  return endPointDate ?? scheduleLast ?? balanceDate
}

function seriesBalanceAtDate(
  series: ChartSeriesInput,
  initialBalanceCents: number,
  date: string,
): number {
  if (series.portfolio) {
    return portfolioBalanceAtDate(series.portfolio, date)
  }
  if (series.endPoint && date >= series.endPoint.date) {
    const lastScheduled = findLastPaymentAtOrBefore(series.projection.schedule, date)
    if (lastScheduled && lastScheduled.date >= series.endPoint.date) {
      return lastScheduled.balanceCents
    }
    return series.endPoint.balanceCents
  }
  const lastPayment = findLastPaymentAtOrBefore(series.projection.schedule, date)
  if (!lastPayment) return initialBalanceCents
  return lastPayment.balanceCents
}

function collectPaymentSumsByDate(series: ChartSeriesInput, maxDate: string): Map<string, number> {
  const sums = new Map<string, number>()
  if (series.portfolio) {
    for (const { projection } of series.portfolio.loans) {
      for (const payment of projection.schedule) {
        if (payment.date > maxDate) break
        if (payment.paymentCents <= 0) continue
        sums.set(payment.date, (sums.get(payment.date) ?? 0) + payment.paymentCents)
      }
    }
    return sums
  }
  for (const payment of series.projection.schedule) {
    if (payment.date > maxDate) break
    if (payment.paymentCents <= 0) continue
    sums.set(payment.date, (sums.get(payment.date) ?? 0) + payment.paymentCents)
  }
  return sums
}

function collectOneTimeSumsByDate(series: ChartSeriesInput, maxDate: string): Map<string, number> {
  const sums = new Map<string, number>()
  const collect = (schedule: readonly Payment[]) => {
    for (const payment of schedule) {
      if (payment.date > maxDate) break
      if (payment.paymentCents <= 0 || payment.kind !== 'extra') continue
      sums.set(payment.date, (sums.get(payment.date) ?? 0) + payment.paymentCents)
    }
  }
  if (series.portfolio) {
    for (const { projection } of series.portfolio.loans) collect(projection.schedule)
  } else {
    collect(series.projection.schedule)
  }
  return sums
}

function buildSeriesCurvePoints(
  series: ChartSeriesInput,
  balanceDate: string,
  initialBalanceCents: number,
  stopDates: readonly string[],
  extendZeroToDate: string | null,
): ChartPoint[] {
  const seriesEnd = seriesLastDate(series, balanceDate)
  const oneTimeSums = collectOneTimeSumsByDate(series, seriesEnd)
  const keyDateSet = new Set<string>([balanceDate, seriesEnd])

  for (const date of stopDates) {
    if (date >= balanceDate && date <= seriesEnd) {
      keyDateSet.add(date)
    }
  }
  for (const date of oneTimeSums.keys()) {
    if (date >= balanceDate && date <= seriesEnd) {
      keyDateSet.add(date)
    }
  }

  const keyDates = [...keyDateSet].sort()
  const points: ChartPoint[] = [{ date: balanceDate, balanceCents: initialBalanceCents }]

  for (const date of keyDates) {
    const postBalance = seriesBalanceAtDate(series, initialBalanceCents, date)

    if (date === balanceDate) {
      if (postBalance !== initialBalanceCents) {
        points.push({ date, balanceCents: postBalance })
      }
      continue
    }

    // Draw vertical drop pairs only for one-time lump-sum payments; keep scheduled
    // multi-month amortization curves smooth so dashed/solid lines don't stair-step.
    const oneTimePaid = oneTimeSums.get(date) ?? 0
    if (oneTimePaid > 0) {
      const preBalance = postBalance + oneTimePaid
      const prev = points.at(-1)
      if (!prev || prev.date !== date || prev.balanceCents !== preBalance) {
        points.push({ date, balanceCents: preBalance })
      }
    }

    const prev = points.at(-1)
    if (!prev || prev.date !== date || prev.balanceCents !== postBalance) {
      points.push({ date, balanceCents: postBalance })
    }
  }

  if (extendZeroToDate && series.projection.status === 'paid-off' && seriesEnd < extendZeroToDate) {
    points.push({ date: extendZeroToDate, balanceCents: 0 })
  }

  return points
}

export function buildChartModel(input: ChartModelInput): ChartModel {
  const { balanceDate, initialBalanceCents, baseline, comparison } = input
  const baseEnd = seriesLastDate(baseline, balanceDate)
  const compEnd = comparison ? seriesLastDate(comparison, balanceDate) : balanceDate
  const endDate = compEnd > baseEnd ? compEnd : baseEnd
  const rawSpanDays = Math.max(0, daysBetween(balanceDate, endDate))
  const totalDays = Math.max(1, rawSpanDays)

  const stopDateSet = new Set<string>([balanceDate, endDate])

  // Calendar month-ends anchored with day 31 via addMonths (handles leap years & Feb->Mar 31).
  if (rawSpanDays > 0) {
    const startYear = Number(balanceDate.slice(0, 4))
    const startMonth = Number(balanceDate.slice(5, 7))
    const endYear = Number(endDate.slice(0, 4))
    const endMonth = Number(endDate.slice(5, 7))
    const monthSpan = Math.max(0, (endYear - startYear) * 12 + (endMonth - startMonth))
    for (let monthIndex = 0; monthIndex <= monthSpan; monthIndex++) {
      const monthEnd = addMonths(balanceDate, monthIndex, 31)
      if (monthEnd > endDate) break
      if (monthEnd >= balanceDate) stopDateSet.add(monthEnd)
    }
  }

  const addIfInRange = (date?: string | null) => {
    if (date && date >= balanceDate && date <= endDate) stopDateSet.add(date)
  }

  addIfInRange(input.payoffDate)
  addIfInRange(input.baselinePayoffDate)
  addIfInRange(input.appliedOneTimeDate)
  if (input.milestoneDates) {
    for (const date of input.milestoneDates) addIfInRange(date)
  }

  // On short horizons (<= 95 days), also include every actual payment date from both series.
  if (rawSpanDays <= 95) {
    for (const date of collectPaymentSumsByDate(baseline, endDate).keys()) addIfInRange(date)
    if (comparison) {
      for (const date of collectPaymentSumsByDate(comparison, endDate).keys()) addIfInRange(date)
    }
  }

  const stopDates = [...stopDateSet].sort()

  const baselinePoints = buildSeriesCurvePoints(baseline, balanceDate, initialBalanceCents, stopDates, null)
  const comparisonPoints = comparison
    ? buildSeriesCurvePoints(comparison, balanceDate, initialBalanceCents, stopDates, endDate)
    : []

  const stops: ChartScrubStop[] = stopDates.map((date) => {
    const dayOffset = Math.max(0, daysBetween(balanceDate, date))
    return {
      date,
      dayOffset,
      xRatio: rawSpanDays > 0 ? dayOffset / rawSpanDays : 0,
      baselineBalanceCents: seriesBalanceAtDate(baseline, initialBalanceCents, date),
      planBalanceCents: comparison
        ? seriesBalanceAtDate(comparison, initialBalanceCents, date)
        : null,
    }
  })

  let maxCents = initialBalanceCents
  for (const point of baselinePoints) {
    if (point.balanceCents > maxCents) maxCents = point.balanceCents
  }
  for (const point of comparisonPoints) {
    if (point.balanceCents > maxCents) maxCents = point.balanceCents
  }
  for (const stop of stops) {
    if (stop.baselineBalanceCents > maxCents) maxCents = stop.baselineBalanceCents
    if (stop.planBalanceCents !== null && stop.planBalanceCents > maxCents) maxCents = stop.planBalanceCents
  }

  const scale = computeYAxisScale(maxCents)

  return {
    startDate: balanceDate,
    endDate,
    totalDays,
    scale,
    baselinePoints,
    comparisonPoints,
    stops,
    isInteractive: stops.length > 1,
    widestBalanceText: money(maxCents),
  }
}

/**
 * Find the stop index closest to `targetDate`, resolving equal-distance ties
 * in `direction` (+1 forward, -1 backward).
 */
export function findNearestStopIndex(
  stops: readonly ChartScrubStop[],
  targetDate: string,
  direction: 1 | -1,
): number {
  if (stops.length <= 1) return 0
  let bestIndex = 0
  let bestDist = Infinity
  for (let index = 0; index < stops.length; index++) {
    const dist = Math.abs(daysBetween(stops[index]!.date, targetDate))
    if (dist < bestDist || (dist === bestDist && ((direction > 0 && index > bestIndex) || (direction < 0 && index < bestIndex)))) {
      bestIndex = index
      bestDist = dist
    }
  }
  return bestIndex
}

/**
 * Find the stop index closest to horizontal ratio [0, 1] via binary search.
 */
export function findStopIndexForRatio(stops: readonly ChartScrubStop[], ratio: number): number {
  if (stops.length <= 1) return 0
  const clamped = Math.max(0, Math.min(1, ratio))
  let lo = 0
  let hi = stops.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (stops[mid]!.xRatio < clamped) lo = mid + 1
    else hi = mid
  }
  if (lo > 0) {
    const prevDist = Math.abs(stops[lo - 1]!.xRatio - clamped)
    const curDist = Math.abs(stops[lo]!.xRatio - clamped)
    if (prevDist < curDist) return lo - 1
  }
  return lo
}
