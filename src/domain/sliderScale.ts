import type { SavingCardKind } from './simulatorState'

export const ONCE_SLIDER_CAP_CENTS = 10_000_000 // $100,000
export const MONTHLY_SLIDER_CAP_CENTS = 1_000_000 // $10,000
export const MONTHLY_SLIDER_FLOOR_CENTS = 100_000 // $1,000

const SLIDER_TIERS: readonly (readonly [capCents: number, stepCents: number])[] = [
  [10_000, 500], // $0–$100 by $5 (20 intervals)
  [50_000, 2_500], // $100–$500 by $25 (16 intervals)
  [200_000, 10_000], // $500–$2,000 by $100 (15 intervals)
  [1_000_000, 50_000], // $2,000–$10,000 by $500 (16 intervals)
  [2_500_000, 250_000], // $10,000–$25,000 by $2,500 (6 intervals)
  [10_000_000, 500_000], // $25,000–$100,000 by $5,000 (15 intervals)
]

export function sliderMaxCents(kind: SavingCardKind, balanceCents: number, minimumCents: number): number {
  const safeBalance = Math.max(0, Math.round(balanceCents))
  const safeMinimum = Math.max(0, Math.round(minimumCents))
  if (kind === 'one-time') {
    return Math.min(safeBalance, ONCE_SLIDER_CAP_CENTS)
  }
  return Math.min(
    safeBalance,
    MONTHLY_SLIDER_CAP_CENTS,
    Math.max(MONTHLY_SLIDER_FLOOR_CENTS, 2 * safeMinimum),
  )
}

export function buildSliderSteps(maxCents: number): readonly number[] {
  const safeMax = Math.max(0, Math.round(maxCents))
  if (safeMax <= 0) return [0]

  const steps: number[] = [0]
  let current = 0

  for (const [tierCap, increment] of SLIDER_TIERS) {
    const limit = Math.min(tierCap, safeMax)
    while (current + increment < limit) {
      current += increment
      steps.push(current)
    }
    if (limit < safeMax && limit > steps[steps.length - 1]!) {
      current = limit
      steps.push(current)
    }
    if (limit >= safeMax) break
  }

  if (safeMax > steps[steps.length - 1]!) {
    steps.push(safeMax)
  }

  return steps
}

export function centsToSliderFraction(cents: number, steps: readonly number[]): number {
  const lastIndex = steps.length - 1
  if (lastIndex <= 0 || cents <= 0) return 0
  const max = steps[lastIndex]!
  if (cents >= max) return 1

  let low = 0
  let high = lastIndex
  while (low < high - 1) {
    const mid = (low + high) >> 1
    if (steps[mid]! <= cents) low = mid
    else high = mid
  }

  const span = steps[high]! - steps[low]!
  const offset = span > 0 ? (cents - steps[low]!) / span : 0
  return (low + offset) / lastIndex
}

export function fractionToSliderCents(fraction: number, steps: readonly number[]): number {
  const lastIndex = steps.length - 1
  if (lastIndex <= 0) return 0
  const clamped = Math.max(0, Math.min(1, fraction))
  const index = Math.round(clamped * lastIndex)
  return steps[index] ?? 0
}

export function stepSliderAmount(
  currentCents: number,
  steps: readonly number[],
  direction: -1 | 1,
  count = 1,
): number {
  const lastIndex = steps.length - 1
  if (lastIndex <= 0) return currentCents
  const max = steps[lastIndex]!
  const stepCount = Math.max(1, Math.round(count))

  if (direction > 0) {
    if (currentCents >= max) return currentCents
    let nextIndex = lastIndex
    for (let i = 0; i <= lastIndex; i++) {
      if (steps[i]! > currentCents) {
        nextIndex = i
        break
      }
    }
    return steps[Math.min(lastIndex, nextIndex + stepCount - 1)]!
  }

  if (currentCents <= 0) return 0
  if (currentCents > max) {
    return steps[Math.max(0, lastIndex - (stepCount - 1))]!
  }

  let prevIndex = 0
  for (let i = lastIndex; i >= 0; i--) {
    if (steps[i]! < currentCents) {
      prevIndex = i
      break
    }
  }
  return steps[Math.max(0, prevIndex - (stepCount - 1))]!
}

export function formatSliderCents(cents: number): string {
  const safe = Math.max(0, Math.round(cents))
  if (safe % 100 === 0) return String(safe / 100)
  return (safe / 100).toFixed(2)
}
