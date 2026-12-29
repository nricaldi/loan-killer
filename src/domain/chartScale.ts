import { money } from '../format'

export interface YAxisTick {
  readonly valueCents: number
  readonly fraction: number
  readonly label: string
}

export interface YAxisScale {
  readonly maxCents: number
  readonly ticks: readonly YAxisTick[]
}

const NICE_MULTIPLIERS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const

function niceStep(rawStep: number): number {
  const safe = Math.max(1, rawStep)
  const magnitude = Math.pow(10, Math.floor(Math.log10(safe)))
  const normalized = safe / magnitude
  const multiplier = NICE_MULTIPLIERS.find((candidate) => normalized <= candidate) ?? 10
  return Math.max(1, Math.round(multiplier * magnitude))
}

function formatScaledUnit(cents: number, divisor: number, suffix: string, decimals: number): string {
  if (cents === 0) return '$0'
  const scaled = cents / divisor
  const rounded = decimals === 0 ? Math.round(scaled).toString() : Number(scaled.toFixed(decimals)).toString()
  return `$${rounded}${suffix}`
}

function formatTicksUniformly(values: readonly number[], maxCents: number): string[] {
  if (maxCents < 1_000) {
    return values.map((value) => money(value))
  }
  if (maxCents < 1_000_000) {
    const allWholeDollars = values.every((value) => value % 100 === 0)
    if (!allWholeDollars) return values.map((value) => money(value))
    return values.map((value) => value === 0 ? '$0' : `$${Math.round(value / 100).toLocaleString('en-US')}`)
  }

  const isMillions = maxCents >= 100_000_000
  const divisor = isMillions ? 100_000_000 : 100_000
  const suffix = isMillions ? 'm' : 'k'

  // Pick the smallest decimal precision (0, 1, or 2) that represents every tick accurately
  // AND keeps every adjacent label distinct.
  for (const decimals of [0, 1, 2] as const) {
    const exact = values.every((value) => {
      if (value === 0) return true
      const scaled = value / divisor
      return Math.abs(Number(scaled.toFixed(decimals)) - scaled) < 1e-9
    })
    if (!exact) continue
    const labels = values.map((value) => formatScaledUnit(value, divisor, suffix, decimals))
    if (new Set(labels).size === labels.length) {
      return labels
    }
  }
  return values.map((value) => formatScaledUnit(value, divisor, suffix, 2))
}

/**
 * Compute an integer-cent nice-number Y-axis scale with a zero baseline.
 * The returned `maxCents` should drive both tick placement and curve geometry
 * so labels and plotted lines remain strictly aligned.
 */
export function computeYAxisScale(maxBalanceCents: number): YAxisScale {
  const safeMax = Math.max(0, Math.ceil(maxBalanceCents))
  if (safeMax === 0) {
    return {
      maxCents: 100,
      ticks: [
        { valueCents: 100, fraction: 1, label: '$1.00' },
        { valueCents: 0, fraction: 0, label: '$0.00' },
      ],
    }
  }

  // Tiny sub-5-cent balances: emit exact unique 1-cent steps rather than duplicating labels.
  if (safeMax <= 4) {
    const values: number[] = []
    for (let value = safeMax; value >= 0; value--) values.push(value)
    return {
      maxCents: safeMax,
      ticks: values.map((valueCents) => ({
        valueCents,
        fraction: valueCents / safeMax,
        label: money(valueCents),
      })),
    }
  }

  const rawStep = safeMax / 4
  const step = safeMax >= 1_000
    ? Math.max(100, niceStep(Math.ceil(rawStep / 100)) * 100)
    : niceStep(rawStep)
  const maxCents = step * 4
  const rawValues = [4, 3, 2, 1, 0].map((index) => index * step)
  const labels = formatTicksUniformly(rawValues, maxCents)

  const seen = new Set<string>()
  const ticks: YAxisTick[] = []
  for (let index = 0; index < rawValues.length; index++) {
    const valueCents = rawValues[index]!
    const label = labels[index]!
    if (seen.has(label)) continue
    seen.add(label)
    ticks.push({
      valueCents,
      fraction: valueCents / maxCents,
      label,
    })
  }

  return { maxCents, ticks }
}
