import { describe, expect, it } from 'vitest'
import { computeYAxisScale } from './chartScale'

describe('computeYAxisScale', () => {
  it('uses uniform whole-dollar labels below $10,000 without mixing k and dollar units', () => {
    const scale = computeYAxisScale(120_000)
    expect(scale.maxCents).toBe(120_000)
    expect(scale.ticks.map((tick) => tick.label)).toEqual(['$1,200', '$900', '$600', '$300', '$0'])
  })

  it('uses uniform k labels for five- and six-figure balances', () => {
    const scale = computeYAxisScale(3120_000)
    expect(scale.maxCents).toBe(3200_000)
    expect(scale.ticks.map((tick) => tick.label)).toEqual(['$32k', '$24k', '$16k', '$8k', '$0'])
  })

  it('supports million-dollar portfolios with distinct uniform labels', () => {
    const scale = computeYAxisScale(125_000_000)
    expect(scale.maxCents).toBeGreaterThanOrEqual(125_000_000)
    const labels = scale.ticks.map((tick) => tick.label)
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels[0]).toMatch(/^\$[\d.]+m$/)
    expect(labels.at(-1)).toBe('$0')
  })

  it('uses exact cent labels for small sub-$10 balances without duplicate $1/$0 ticks', () => {
    const scale = computeYAxisScale(240)
    expect(scale.maxCents).toBe(240)
    expect(scale.ticks.map((tick) => tick.label)).toEqual(['$2.40', '$1.80', '$1.20', '$0.60', '$0.00'])
  })

  it('reduces tick count for tiny balances of only a few cents', () => {
    const scale = computeYAxisScale(2)
    expect(scale.maxCents).toBe(2)
    expect(scale.ticks.map((tick) => tick.label)).toEqual(['$0.02', '$0.01', '$0.00'])
  })

  it('handles zero balance cleanly with a non-zero scale', () => {
    const scale = computeYAxisScale(0)
    expect(scale.maxCents).toBeGreaterThan(0)
    expect(scale.ticks.at(-1)?.valueCents).toBe(0)
  })

  it('preserves exact fractional k values at $10,000 and exact cents across the $10 boundary', () => {
    expect(computeYAxisScale(1_000_000).ticks.map((t) => t.label)).toEqual(['$10k', '$7.5k', '$5k', '$2.5k', '$0'])
    expect(computeYAxisScale(950).ticks.map((t) => t.label)).toEqual(['$10.00', '$7.50', '$5.00', '$2.50', '$0.00'])
  })
})
