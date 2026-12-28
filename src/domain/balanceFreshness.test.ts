import { describe, expect, it } from 'vitest'
import { evaluateLoanFreshness, formatRelativeAge, summarizePortfolioFreshness } from './balanceFreshness'

describe('balance freshness', () => {
  it('stays quiet under 14 days when next payment date has not passed', () => {
    const result = evaluateLoanFreshness(
      { id: 'a', balanceDate: '2025-01-15', nextPaymentDate: '2025-02-01' },
      '2025-01-28',
    )
    expect(result.ageDays).toBe(13)
    expect(result.dueDatePassed).toBe(false)
    expect(result.needsReview).toBe(false)
    expect(result.ageLabel).toBeNull()
  })

  it('flags balances at 14+ days and formats 28 days as 4 weeks ago', () => {
    const at14 = evaluateLoanFreshness(
      { id: 'a', balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      '2025-01-15',
    )
    expect(at14.needsReview).toBe(true)
    expect(at14.ageLabel).toBe('2 weeks ago')
    expect(at14.shortAgeLabel).toBe('2 wks ago')

    const at28 = evaluateLoanFreshness(
      { id: 'a', balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      '2025-01-29',
    )
    expect(at28.needsReview).toBe(true)
    expect(at28.ageLabel).toBe('4 weeks ago')
    expect(at28.shortAgeLabel).toBe('4 wks ago')
    expect(formatRelativeAge(62, false)).toBe('2 months ago')
    expect(formatRelativeAge(400, true)).toBe('1 yr ago')
  })

  it('flags when a saved due date has passed even before 14 days, but not on the due date itself', () => {
    const onDueDate = evaluateLoanFreshness(
      { id: 'a', balanceDate: '2025-01-25', nextPaymentDate: '2025-02-01' },
      '2025-02-01',
    )
    expect(onDueDate.dueDatePassed).toBe(false)
    expect(onDueDate.needsReview).toBe(false)

    const dayAfter = evaluateLoanFreshness(
      { id: 'a', balanceDate: '2025-01-25', nextPaymentDate: '2025-02-01' },
      '2025-02-02',
    )
    expect(dayAfter.ageDays).toBe(8)
    expect(dayAfter.dueDatePassed).toBe(true)
    expect(dayAfter.needsReview).toBe(true)
  })

  it('scopes summary to included loans and detects uniform vs mixed stale dates', () => {
    const saved = [
      { id: 'hidden-stale', balanceDate: '2024-12-01', nextPaymentDate: '2025-01-01' },
      { id: 'x', balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      { id: 'y', balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
    ]
    const uniform = summarizePortfolioFreshness(saved, ['x', 'y'], '2025-01-29')
    expect(uniform.staleIncludedLoanIds).toEqual(['x', 'y'])
    expect(uniform.firstStaleIncludedLoanId).toBe('x')
    expect(uniform.staleAllLoanIds).toEqual(['hidden-stale', 'x', 'y'])
    expect(uniform.uniformStaleAgeLabel).toBe('4 weeks ago')

    const mixed = summarizePortfolioFreshness(
      [
        { id: 'x', balanceDate: '2025-01-28', nextPaymentDate: '2025-02-15' },
        { id: 'y', balanceDate: '2025-01-01', nextPaymentDate: '2025-02-01' },
      ],
      ['x', 'y'],
      '2025-01-29',
    )
    expect(mixed.staleIncludedLoanIds).toEqual(['y'])
    expect(mixed.firstStaleIncludedLoanId).toBe('y')
    expect(mixed.uniformStaleAgeLabel).toBeNull()
  })
})
