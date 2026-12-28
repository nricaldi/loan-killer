import { describe, expect, it } from 'vitest'
import {
  buildSliderSteps,
  centsToSliderFraction,
  formatSliderCents,
  fractionToSliderCents,
  sliderMaxCents,
  stepSliderAmount,
} from './sliderScale'

describe('sliderScale', () => {
  it('computes portfolio-aware maximums with exact caps', () => {
    expect(sliderMaxCents('one-time', 0, 0)).toBe(0)
    expect(sliderMaxCents('monthly', 0, 0)).toBe(0)

    expect(sliderMaxCents('one-time', 7_500, 2_500)).toBe(7_500)
    expect(sliderMaxCents('monthly', 7_500, 2_500)).toBe(7_500)

    expect(sliderMaxCents('one-time', 80_000, 5_000)).toBe(80_000)
    expect(sliderMaxCents('monthly', 80_000, 5_000)).toBe(80_000)

    expect(sliderMaxCents('one-time', 2_500_000, 45_000)).toBe(2_500_000)
    expect(sliderMaxCents('monthly', 2_500_000, 45_000)).toBe(100_000)

    expect(sliderMaxCents('one-time', 45_000_000, 300_000)).toBe(10_000_000)
    expect(sliderMaxCents('monthly', 45_000_000, 300_000)).toBe(600_000)

    expect(sliderMaxCents('monthly', 45_000_000, 800_000)).toBe(1_000_000)
  })

  it('builds 88 strictly increasing intervals at $100,000 cap with no duplicate boundaries', () => {
    const steps = buildSliderSteps(10_000_000)
    expect(steps.length - 1).toBe(88)
    expect(steps[0]).toBe(0)
    expect(steps.at(-1)).toBe(10_000_000)
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!).toBeGreaterThan(steps[i - 1]!)
    }
    expect(steps).toContain(500)
    expect(steps).toContain(10_000)
    expect(steps).toContain(50_000)
    expect(steps).toContain(200_000)
    expect(steps).toContain(1_000_000)
    expect(steps).toContain(1_250_000)
    expect(steps).toContain(2_500_000)
    expect(steps).toContain(10_000_000)
  })

  it('handles zero, one-cent, and fractional balance endpoints cleanly', () => {
    expect(buildSliderSteps(0)).toEqual([0])
    expect(buildSliderSteps(1)).toEqual([0, 1])

    const fractional = buildSliderSteps(8_023)
    expect(fractional.slice(-2)).toEqual([8_000, 8_023])
  })

  it('interpolates arbitrary cents and clamps over-cap values without divide-by-zero', () => {
    expect(centsToSliderFraction(0, [0])).toBe(0)
    expect(fractionToSliderCents(0.5, [0])).toBe(0)

    const steps = buildSliderSteps(2_500_000)
    expect(centsToSliderFraction(0, steps)).toBe(0)
    expect(centsToSliderFraction(2_500_000, steps)).toBe(1)
    expect(centsToSliderFraction(50_000_000, steps)).toBe(1)

    const low = centsToSliderFraction(10_000, steps)
    const mid = centsToSliderFraction(12_345, steps)
    const high = centsToSliderFraction(12_500, steps)
    expect(mid).toBeGreaterThan(low)
    expect(mid).toBeLessThan(high)
  })

  it('applies directional predecessor/successor stepping for off-step and above-cap values', () => {
    const steps = buildSliderSteps(10_000_000)
    expect(stepSliderAmount(5_025, steps, 1)).toBe(5_500)
    expect(stepSliderAmount(5_025, steps, -1)).toBe(5_000)
    expect(stepSliderAmount(12_345, steps, 1)).toBe(12_500)
    expect(stepSliderAmount(12_345, steps, -1)).toBe(10_000)

    expect(stepSliderAmount(50_000_000, steps, 1)).toBe(50_000_000)
    expect(stepSliderAmount(50_000_000, steps, -1)).toBe(10_000_000)
    expect(stepSliderAmount(50_000_000, steps, -1, 10)).toBe(steps[steps.length - 10]!)

    expect(stepSliderAmount(0, steps, 1, 10)).toBe(5_000)
    expect(stepSliderAmount(5_000, steps, -1, 10)).toBe(0)
  })

  it('formats whole dollars cleanly and preserves fractional endpoints', () => {
    expect(formatSliderCents(0)).toBe('0')
    expect(formatSliderCents(50_000)).toBe('500')
    expect(formatSliderCents(8_023)).toBe('80.23')
  })
})
