import { describe, expect, it } from 'vitest'
import { projectLoan, type Loan } from '../domain/loan'
import { recommendPayments } from '../domain/paymentRecommendations'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import {
  buildChartModel,
  findNearestStopIndex,
  findStopIndexForRatio,
  portfolioBalanceAtDate,
  portfolioCumulativePaidAtDate,
} from './chartInspection'

const baseLoan: LoanRecord = {
  id: 'loan-a',
  fromExample: false,
  name: 'Direct Loan',
  type: 'unsubsidized',
  principalCents: 100_000,
  accruedInterestCents: 0,
  annualRatePercent: 0,
  monthlyPaymentCents: 30_000,
  balanceDate: '2025-01-01',
  nextPaymentDate: '2025-02-01',
}

describe('portfolioBalanceAtDate & chartInspection', () => {
  it('keeps a 0% loan strictly flat between payment dates rather than interpolating linearly', () => {
    const portfolio = projectPortfolio([baseLoan])!
    expect(portfolioBalanceAtDate(portfolio, '2025-01-01')).toBe(100_000)
    expect(portfolioBalanceAtDate(portfolio, '2025-01-16')).toBe(100_000)
    expect(portfolioBalanceAtDate(portfolio, '2025-01-31')).toBe(100_000)
    expect(portfolioBalanceAtDate(portfolio, '2025-02-01')).toBe(70_000)
    expect(portfolioBalanceAtDate(portfolio, '2025-02-15')).toBe(70_000)
  })

  it('rounds daily simple interest identically to loan.ts on tiny balances', () => {
    const tinyLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 100,
      annualRatePercent: 12,
      monthlyPaymentCents: 105,
    }
    const portfolio = projectPortfolio([tinyLoan])!
    expect(portfolioBalanceAtDate(portfolio, '2025-01-01')).toBe(100)
    expect(portfolioBalanceAtDate(portfolio, '2025-01-16')).toBe(100)
    expect(portfolioBalanceAtDate(portfolio, '2025-01-31')).toBe(101)
    expect(portfolioBalanceAtDate(portfolio, '2025-02-01')).toBe(0)
  })

  it('reflects all payments on day zero (one-time + scheduled minimum + recurring extra) at stop zero', () => {
    const sameDayLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 100_000,
      monthlyPaymentCents: 10_000,
      balanceDate: '2025-01-01',
      nextPaymentDate: '2025-01-01',
    }
    const baseline = projectPortfolio([sameDayLoan])!
    const rec = recommendPayments([sameDayLoan], {
      oneTimeCents: 20_000,
      extraMonthlyCents: 1_000,
      date: '2025-01-01',
    })
    const combined = rec.plans.combined!.result.scenarios.find((s) => s.id === 'combined')!.portfolio

    const model = buildChartModel({
      balanceDate: '2025-01-01',
      initialBalanceCents: 100_000,
      baseline: { projection: baseline.projection, portfolio: baseline },
      comparison: { projection: combined.projection, portfolio: combined },
      appliedOneTimeDate: '2025-01-01',
    })

    // Initial $1,000 -> baseline pays $100 minimum = $900; combined pays $200 one-time + $100 min + $10 extra = $690
    expect(model.stops[0]!.date).toBe('2025-01-01')
    expect(model.stops[0]!.baselineBalanceCents).toBe(90_000)
    expect(model.stops[0]!.planBalanceCents).toBe(69_000)
    // Curve begins at initial $1,000 then drops vertically at day 0
    expect(model.comparisonPoints[0]).toEqual({ date: '2025-01-01', balanceCents: 100_000 })
    expect(model.comparisonPoints[1]).toEqual({ date: '2025-01-01', balanceCents: 69_000 })
  })

  it('uses calendar month-ends across leap-year February and March 31', () => {
    const leapLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 500_000,
      monthlyPaymentCents: 100_000,
      balanceDate: '2024-01-15',
      nextPaymentDate: '2024-02-05',
    }
    const baseline = projectPortfolio([leapLoan])!
    const model = buildChartModel({
      balanceDate: '2024-01-15',
      initialBalanceCents: 500_000,
      baseline: { projection: baseline.projection, portfolio: baseline },
    })
    const dates = model.stops.map((s) => s.date)
    expect(dates).toContain('2024-01-31')
    expect(dates).toContain('2024-02-29')
    expect(dates).toContain('2024-03-31')
    expect(dates).toContain('2024-04-30')
  })

  it('stays interactive when plan pays off today against a multi-year baseline and keeps plan at $0', () => {
    const baseline = projectPortfolio([baseLoan])!
    const rec = recommendPayments([baseLoan], {
      oneTimeCents: 100_000,
      extraMonthlyCents: 0,
      date: '2025-01-01',
    })
    const paidToday = rec.plans['one-time']!.result.scenarios.find((s) => s.id === 'one-time')!.portfolio

    const model = buildChartModel({
      balanceDate: '2025-01-01',
      initialBalanceCents: 100_000,
      baseline: { projection: baseline.projection, portfolio: baseline },
      comparison: { projection: paidToday.projection, portfolio: paidToday },
      payoffDate: '2025-01-01',
      baselinePayoffDate: baseline.projection.status === 'paid-off' ? baseline.projection.payoffDate : undefined,
    })

    expect(model.isInteractive).toBe(true)
    expect(model.stops[0]!.planBalanceCents).toBe(0)
    expect(model.stops[0]!.baselineBalanceCents).toBe(100_000)
    expect(model.stops.every((stop) => stop.planBalanceCents === 0)).toBe(true)
  })

  it('disables interaction only when the shared displayed domain has one unique date', () => {
    const oneDayLoan: Loan = { ...baseLoan, monthlyPaymentCents: 100_000, nextPaymentDate: '2025-01-01' }
    const proj = projectLoan(oneDayLoan)
    const model = buildChartModel({
      balanceDate: '2025-01-01',
      initialBalanceCents: 100_000,
      baseline: { projection: proj },
    })
    expect(model.stops).toHaveLength(1)
    expect(model.isInteractive).toBe(false)
  })

  it('inspects incomplete multi-loan portfolios whose combined schedule is empty', () => {
    const unpaidPortfolio = projectPortfolio([
      { ...baseLoan, id: 'u1', principalCents: 100_000, monthlyPaymentCents: 0, annualRatePercent: 0 },
      { ...baseLoan, id: 'u2', principalCents: 50_000, monthlyPaymentCents: 25_000, annualRatePercent: 0 },
    ])!
    expect(unpaidPortfolio.projection.schedule).toHaveLength(0)
    expect(portfolioBalanceAtDate(unpaidPortfolio, '2025-01-01')).toBe(150_000)
    expect(portfolioBalanceAtDate(unpaidPortfolio, '2025-02-01')).toBe(125_000)
    expect(portfolioBalanceAtDate(unpaidPortfolio, '2025-03-01')).toBe(100_000)
  })

  it('conserves principal + interest in cumulative totals without counting zero-dollar pseudo-payments', () => {
    const interestLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 100_000,
      accruedInterestCents: 2_500,
      annualRatePercent: 5.5,
      monthlyPaymentCents: 30_000,
    }
    const portfolio = projectPortfolio([interestLoan])!
    if (portfolio.projection.status !== 'paid-off') throw new Error('Expected paid off')
    const cumulative = portfolioCumulativePaidAtDate(portfolio, portfolio.projection.payoffDate)
    expect(cumulative.totalPaidCents).toBe(portfolio.projection.totalPaymentsCents)
    expect(cumulative.principalPaidCents).toBe(100_000)
    expect(cumulative.interestPaidCents).toBe(portfolio.projection.remainingInterestCents)
    expect(cumulative.principalPaidCents + cumulative.interestPaidCents).toBe(cumulative.totalPaidCents)

    const zeroMin = projectPortfolio([{ ...baseLoan, monthlyPaymentCents: 0 }])!
    const zeroPaid = portfolioCumulativePaidAtDate(zeroMin, '2075-01-01')
    expect(zeroPaid.paymentCount).toBe(0)
    expect(zeroPaid.totalPaidCents).toBe(0)
  })

  it('resolves nearest stop ties in direction of travel and binary-searches ratios accurately', () => {
    const stops = [
      { date: '2025-01-01', dayOffset: 0, xRatio: 0, baselineBalanceCents: 100, planBalanceCents: null },
      { date: '2025-01-11', dayOffset: 10, xRatio: 0.5, baselineBalanceCents: 50, planBalanceCents: null },
      { date: '2025-01-21', dayOffset: 20, xRatio: 1, baselineBalanceCents: 0, planBalanceCents: null },
    ]
    expect(findNearestStopIndex(stops, '2025-01-06', 1)).toBe(1)
    expect(findNearestStopIndex(stops, '2025-01-06', -1)).toBe(0)
    expect(findStopIndexForRatio(stops, 0.49)).toBe(1)
    expect(findStopIndexForRatio(stops, 0.8)).toBe(2)
  })

  it('generates month-end stops across spans exceeding 1,250 months without a gap', () => {
    const deferredLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 1_100_000,
      monthlyPaymentCents: 1_000,
      balanceDate: '2026-01-01',
      nextPaymentDate: '2055-01-01',
    }
    const portfolio = projectPortfolio([deferredLoan])!
    if (portfolio.projection.status !== 'paid-off') throw new Error('Expected payoff')
    const model = buildChartModel({
      balanceDate: '2026-01-01',
      initialBalanceCents: 1_100_000,
      baseline: { projection: portfolio.projection, portfolio },
    })
    const dates = model.stops.map((s) => s.date)
    expect(dates).toContain('2140-12-31')
    expect(dates.at(-1)).toBe(portfolio.projection.payoffDate)
  })

  it('draws smooth post-payment curves on multi-year schedules without per-month staircase vertices', () => {
    const tenYearLoan: LoanRecord = {
      ...baseLoan,
      principalCents: 485_400,
      annualRatePercent: 5.0,
      monthlyPaymentCents: 5_200,
      balanceDate: '2026-12-01',
      nextPaymentDate: '2026-12-29',
    }
    const portfolio = projectPortfolio([tenYearLoan])!
    const model = buildChartModel({
      balanceDate: '2026-12-01',
      initialBalanceCents: 485_400,
      baseline: { projection: portfolio.projection, portfolio },
    })
    // No duplicate same-date stair-step vertices after day 0 when there is no one-time payment
    const postDayZeroDates = model.baselinePoints.slice(1).map((p) => p.date)
    expect(new Set(postDayZeroDates).size).toBe(postDayZeroDates.length)
  })
})
