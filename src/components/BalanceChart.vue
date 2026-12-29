<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useHorizontalScrub } from '../composables/useHorizontalScrub'
import { addMonths, daysBetween, parseDate } from '../domain/dates'
import type { Projection } from '../domain/loan'
import type { PortfolioProjection } from '../domain/portfolio'
import { dateDistance, formatDate, money } from '../format'
import {
  buildChartModel,
  findNearestStopIndex,
  findStopIndexForRatio,
  type ChartPoint,
} from '../presenters/chartInspection'

const props = defineProps<{
  balanceDate: string
  initialBalanceCents: number
  projection: Projection
  endPoint?: { date: string; balanceCents: number }
  payoffDate?: string
  baselinePayoffDate?: string
  label?: string
  baselinePortfolio?: PortfolioProjection | null
  milestoneDates?: readonly string[]
  appliedOneTimeDate?: string | null
  pinnedDate?: string | null
  comparison?: {
    projection: Projection
    label: string
    endPoint?: { date: string; balanceCents: number }
    portfolio?: PortfolioProjection | null
  }
}>()

const emit = defineEmits<{
  'update:pinnedDate': [date: string | null]
}>()

const id = useId()
const gradientId = `${id}-balance-fill`
const titleId = `${id}-chart-title`
const descriptionId = `${id}-chart-description`
const width = 720
const height = 220

const figureRef = ref<HTMLElement | null>(null)
const plotRef = ref<HTMLElement | null>(null)
const clearBtnRef = ref<HTMLButtonElement | null>(null)

const containerWidth = ref(0)
const plotWidth = ref(266)
let resizeObserver: ResizeObserver | null = null

const internalPinnedDate = ref<string | null>(props.pinnedDate ?? null)
const hoverIndex = ref<number | null>(null)
const dragIndex = ref<number | null>(null)
let priorPinnedBeforeDrag: string | null = null

watch(() => props.pinnedDate, (next) => {
  if (next !== undefined) {
    internalPinnedDate.value = next
    if (next !== null) hoverIndex.value = null
  }
})

const effective = computed(() => props.comparison?.projection ?? props.projection)
const payoff = computed(() => props.payoffDate ?? (effective.value.status === 'paid-off' ? effective.value.payoffDate : undefined))
const baselinePayoff = computed(() => props.baselinePayoffDate ?? (props.projection.status === 'paid-off' ? props.projection.payoffDate : undefined))

const model = computed(() =>
  buildChartModel({
    balanceDate: props.balanceDate,
    initialBalanceCents: props.initialBalanceCents,
    baseline: {
      projection: props.projection,
      endPoint: props.endPoint,
      portfolio: props.baselinePortfolio,
    },
    comparison: props.comparison
      ? {
          projection: props.comparison.projection,
          endPoint: props.comparison.endPoint,
          portfolio: props.comparison.portfolio,
        }
      : null,
    milestoneDates: props.milestoneDates,
    appliedOneTimeDate: props.appliedOneTimeDate,
    payoffDate: payoff.value,
    baselinePayoffDate: baselinePayoff.value,
  }),
)

const endDate = computed(() => model.value.endDate)
const totalDays = computed(() => model.value.totalDays)
const yMax = computed(() => model.value.scale.maxCents)
const ticks = computed(() => model.value.scale.ticks)

function setPinnedDate(date: string | null) {
  internalPinnedDate.value = date
  emit('update:pinnedDate', date)
}

watch(() => [props.balanceDate, props.projection, props.comparison?.projection] as const, () => {
  priorPinnedBeforeDrag = null
  scrub.reset()
  hoverIndex.value = null
  dragIndex.value = null
  if (props.pinnedDate === undefined) {
    internalPinnedDate.value = null
  }
})

const pinnedStopIndex = computed(() => {
  const target = internalPinnedDate.value
  if (!target || model.value.stops.length === 0) return null
  const exact = model.value.stops.findIndex((stop) => stop.date === target)
  if (exact >= 0) return exact
  return findNearestStopIndex(model.value.stops, target, 1)
})

const activeStopIndex = computed(() => {
  if (model.value.stops.length === 0) return null
  if (model.value.isInteractive) {
    if (dragIndex.value !== null) return dragIndex.value
    if (hoverIndex.value !== null && pinnedStopIndex.value === null) return hoverIndex.value
  }
  return pinnedStopIndex.value
})

const activeStop = computed(() =>
  activeStopIndex.value !== null ? model.value.stops[activeStopIndex.value] ?? null : null,
)

const isInspecting = computed(() => activeStop.value !== null)
const isPinned = computed(() => pinnedStopIndex.value !== null && dragIndex.value === null && hoverIndex.value === null)

// Select header density once per projection + container width so scrubbing never shifts layout.
const stackInspectMetrics = computed(() => {
  if (!props.comparison) return false
  if (containerWidth.value <= 0) return false
  const chars = model.value.widestBalanceText.length
  return (containerWidth.value < 305 && chars >= 10) || (containerWidth.value < 360 && chars >= 13)
})

const stackInspectTop = computed(() =>
  containerWidth.value > 0 && containerWidth.value < 270,
)

function coordinatesFor(data: readonly ChartPoint[]) {
  return data.map((point) => ({
    x: daysBetween(props.balanceDate, point.date) / totalDays.value * width,
    y: (1 - point.balanceCents / yMax.value) * height,
  }))
}

function pathFor(data: readonly { x: number; y: number }[]): string {
  const simplified: { x: number; y: number }[] = []
  for (let index = 0; index < data.length; index++) {
    const point = data[index]!
    const prev = simplified.at(-1)
    const next = data[index + 1]
    if (prev && next) {
      // Skip collinear flat interior points.
      if (prev.y === point.y && point.y === next.y) continue
      // Skip sub-pixel interior micro-steps (e.g. a milestone 1–2 days before month-end)
      // while always preserving vertical drops (prev.x === point.x) and zero-hits.
      if (prev.x !== point.x && point.y < height && Math.abs(point.x - prev.x) < 2 && Math.abs(point.y - prev.y) < 2) {
        continue
      }
    }
    simplified.push(point)
  }
  return simplified.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ')
}

const coordinates = computed(() => coordinatesFor(model.value.baselinePoints))
const comparisonCoordinates = computed(() => coordinatesFor(model.value.comparisonPoints))
const line = computed(() => pathFor(coordinates.value))
const comparisonLine = computed(() => pathFor(comparisonCoordinates.value))
const area = computed(() => {
  const data = props.comparison ? comparisonCoordinates.value : coordinates.value
  return `${pathFor(data)} L${data.at(-1)?.x.toFixed(2) ?? '0.00'},${height} L0,${height} Z`
})

const sameCalendarMonth = computed(() =>
  endDate.value !== props.balanceDate && props.balanceDate.slice(0, 7) === endDate.value.slice(0, 7),
)

const startDateLabel = computed(() => formatDate(props.balanceDate, !sameCalendarMonth.value))
const endDateLabel = computed(() => formatDate(endDate.value, !sameCalendarMonth.value))

const midpointDate = computed(() => {
  if (endDate.value === props.balanceDate || sameCalendarMonth.value) return null
  const mid = new Date(Math.round((parseDate(props.balanceDate)!.getTime() + parseDate(endDate.value)!.getTime()) / 2)).toISOString().slice(0, 10)
  const label = formatDate(mid, true)
  return label !== formatDate(props.balanceDate, true) && label !== formatDate(endDate.value, true) ? mid : null
})

const payoffInView = computed(() => Boolean(payoff.value && payoff.value <= endDate.value))

const timeBenefit = computed(() => {
  if (!props.comparison || !payoff.value || !baselinePayoff.value) return ''
  if (payoff.value === baselinePayoff.value) return 'Same payoff date'
  return `${dateDistance(payoff.value, baselinePayoff.value)} ${payoff.value < baselinePayoff.value ? 'sooner' : 'later'}`
})

const timeBenefitLabel = computed(() => timeBenefit.value.length > 24
  ? timeBenefit.value.replace(/(\d+) years?/g, '$1y').replace(/(\d+) months?/g, '$1mo').replace(/(\d+) days?/g, '$1d').replaceAll(',', '')
  : timeBenefit.value)

// Visual milestone dots along the effective curve, clustered in rendered CSS pixels (>= 10px).
const clusteredMilestoneDots = computed(() => {
  if (!props.milestoneDates || props.milestoneDates.length === 0) return []
  const renderedWidth = Math.max(plotWidth.value, 160)
  const effectiveEndX = props.comparison
    ? (comparisonCoordinates.value.at(-1)?.x ?? width) / width * renderedWidth
    : (coordinates.value.at(-1)?.x ?? width) / width * renderedWidth

  const stopByDate = new Map(model.value.stops.map((stop) => [stop.date, stop]))
  const dots: { date: string; xPct: number; yPct: number }[] = []
  let lastPx = -Infinity

  for (const date of props.milestoneDates) {
    if (date <= props.balanceDate || date > endDate.value) continue
    if (payoff.value && date === payoff.value) continue
    const stop = stopByDate.get(date)
    if (!stop) continue
    const xPx = stop.xRatio * renderedWidth
    if (xPx < 8 || Math.abs(xPx - effectiveEndX) < 8) continue
    if (xPx - lastPx < 10) continue
    lastPx = xPx
    const bal = props.comparison ? (stop.planBalanceCents ?? stop.baselineBalanceCents) : stop.baselineBalanceCents
    dots.push({
      date,
      xPct: stop.xRatio * 100,
      yPct: (1 - bal / yMax.value) * 100,
    })
  }
  return dots
})

const scrub = useHorizontalScrub({
  element: plotRef,
  isDisabled: () => !model.value.isInteractive,
  onHoverRatio: (ratio) => {
    if (pinnedStopIndex.value !== null) return
    hoverIndex.value = findStopIndexForRatio(model.value.stops, ratio)
  },
  onHoverLeave: () => {
    hoverIndex.value = null
  },
  onScrubStart: () => {
    priorPinnedBeforeDrag = internalPinnedDate.value
    hoverIndex.value = null
  },
  onScrubRatio: (ratio) => {
    dragIndex.value = findStopIndexForRatio(model.value.stops, ratio)
  },
  onScrubCommit: (ratio) => {
    const idx = findStopIndexForRatio(model.value.stops, ratio)
    const stop = model.value.stops[idx]
    dragIndex.value = null
    hoverIndex.value = null
    if (stop) setPinnedDate(stop.date)
  },
  onScrubCancel: () => {
    dragIndex.value = null
    hoverIndex.value = null
    setPinnedDate(priorPinnedBeforeDrag)
  },
})

function stepStop(delta: number) {
  if (!model.value.isInteractive) return
  const current = activeStopIndex.value ?? (delta > 0 ? -1 : model.value.stops.length)
  const next = Math.max(0, Math.min(model.value.stops.length - 1, current + delta))
  const stop = model.value.stops[next]
  if (stop) {
    hoverIndex.value = null
    setPinnedDate(stop.date)
  }
}

function jumpMonths(months: number) {
  if (!model.value.isInteractive) return
  const current = activeStopIndex.value ?? 0
  const currentStop = model.value.stops[current]
  if (!currentStop) return
  const target = addMonths(currentStop.date, months, 31)
  const next = findNearestStopIndex(model.value.stops, target, months > 0 ? 1 : -1)
  const stop = model.value.stops[next]
  if (stop) {
    hoverIndex.value = null
    setPinnedDate(stop.date)
  }
}

async function clearInspection(restoreFocus = false) {
  const clearHadFocus = document.activeElement === clearBtnRef.value
  priorPinnedBeforeDrag = null
  scrub.reset()
  hoverIndex.value = null
  dragIndex.value = null
  setPinnedDate(null)
  if (restoreFocus || clearHadFocus) {
    await nextTick()
    plotRef.value?.focus({ preventScroll: true })
  }
}

function handlePlotKeydown(event: KeyboardEvent) {
  if (!model.value.isInteractive) return
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      event.preventDefault()
      stepStop(1)
      break
    case 'ArrowLeft':
    case 'ArrowDown':
      event.preventDefault()
      stepStop(-1)
      break
    case 'PageUp':
      event.preventDefault()
      jumpMonths(12)
      break
    case 'PageDown':
      event.preventDefault()
      jumpMonths(-12)
      break
    case 'Home':
      event.preventDefault()
      hoverIndex.value = null
      setPinnedDate(model.value.stops[0]?.date ?? null)
      break
    case 'End':
      event.preventDefault()
      hoverIndex.value = null
      setPinnedDate(model.value.stops.at(-1)?.date ?? null)
      break
    case 'Escape':
      if (isInspecting.value) {
        event.preventDefault()
        void clearInspection(false)
      }
      break
  }
}

const sliderValueText = computed(() => {
  const stop = activeStop.value ?? model.value.stops[0]
  if (!stop) return ''
  if (props.comparison && stop.planBalanceCents !== null) {
    return `${formatDate(stop.date)}: Your plan ${money(stop.planBalanceCents)}, Minimums ${money(stop.baselineBalanceCents)}`
  }
  return `${formatDate(stop.date)}: ${money(stop.baselineBalanceCents)}`
})

function describe(projection: Projection, label: string, data: readonly ChartPoint[]) {
  if (projection.status === 'paid-off') return `${label} reaches zero on ${formatDate(projection.payoffDate)}.`
  const last = data.at(-1)
  return `${label}: projected balance ${money(last?.balanceCents ?? props.initialBalanceCents)} on ${formatDate(last?.date ?? props.balanceDate)}. No payoff date is estimated in this view.`
}

function stopMotion() {
  scrub.cancel()
  hoverIndex.value = null
}

onMounted(() => {
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => {
      const figWidth = figureRef.value?.getBoundingClientRect().width ?? 0
      const pWidth = plotRef.value?.getBoundingClientRect().width ?? 0
      // Ignore zero-width measurements while the Plan tab is hidden.
      if (figWidth > 0) containerWidth.value = figWidth
      if (pWidth > 0) plotWidth.value = pWidth
    })
    if (figureRef.value) resizeObserver.observe(figureRef.value)
    if (plotRef.value) resizeObserver.observe(plotRef.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

defineExpose({ stopMotion })
</script>

<template>
  <figure ref="figureRef" class="balance-chart" :class="{ unpaid: projection.status !== 'paid-off' }">
    <div class="chart-header-slot">
      <!-- Idle Header Layer -->
      <div
        class="header-layer idle-layer"
        :class="{ 'is-hidden': isInspecting }"
        :aria-hidden="isInspecting ? 'true' : undefined"
        :inert="isInspecting || undefined"
      >
        <div class="chart-heading">
          <h3>Balance over time</h3>
          <span
            v-if="timeBenefit"
            class="time-benefit"
            :title="timeBenefit"
            :aria-label="timeBenefit"
            :class="{ neutral: payoff === baselinePayoff, later: payoff && baselinePayoff && payoff > baselinePayoff }"
            data-testid="plan-time-saved"
          >
            {{ timeBenefitLabel }}
          </span>
        </div>

        <div class="idle-subrow">
          <p class="payoff-summary">
            <template v-if="payoff && payoffInView">
              Debt-free <strong data-testid="payoff-date">{{ formatDate(payoff) }}</strong>
            </template>
            <template v-else-if="payoff && !payoffInView">
              Debt-free <strong data-testid="payoff-date">{{ formatDate(payoff) }}</strong> · beyond this chart
            </template>
            <template v-else>
              No payoff date yet
            </template>
          </p>
          <span v-if="model.isInteractive" class="explore-cue">Drag to explore</span>
        </div>
      </div>

      <!-- Inspecting Header Layer -->
      <div
        class="header-layer inspect-layer"
        :class="{ 'is-hidden': !isInspecting }"
        :aria-hidden="!isInspecting ? 'true' : undefined"
        :inert="!isInspecting || undefined"
        data-testid="chart-inspect-header"
      >
        <div class="inspect-top" :class="{ stacked: stackInspectTop }">
          <span class="inspect-date" data-testid="chart-inspect-date">
            {{ activeStop ? formatDate(activeStop.date) : 'Sep 30, 2027' }}
          </span>
          <div class="inspect-controls" :class="{ 'hover-hidden': !isPinned }">
            <button
              type="button"
              class="inspect-btn"
              aria-label="Previous date"
              :disabled="!isPinned || (activeStopIndex ?? 0) <= 0"
              data-testid="chart-prev-stop"
              @click="stepStop(-1)"
            >
              ‹
            </button>
            <button
              type="button"
              class="inspect-btn"
              aria-label="Next date"
              :disabled="!isPinned || (activeStopIndex ?? 0) >= model.stops.length - 1"
              data-testid="chart-next-stop"
              @click="stepStop(1)"
            >
              ›
            </button>
            <button
              ref="clearBtnRef"
              type="button"
              class="inspect-btn clear-btn"
              aria-label="Clear chart selection"
              :disabled="!isPinned"
              data-testid="chart-clear-selection"
              @click="clearInspection(true)"
            >
              ×
            </button>
          </div>
        </div>

        <div
          class="inspect-metrics"
          :class="{ 'single-col': !comparison, stacked: stackInspectMetrics }"
        >
          <div class="inspect-metric">
            <span class="inspect-metric-label">
              <i class="swatch-solid" aria-hidden="true" />
              {{ comparison ? 'Your plan' : 'Projected balance' }}
            </span>
            <strong
              class="inspect-metric-value"
              :class="{ zero: (comparison ? activeStop?.planBalanceCents : activeStop?.baselineBalanceCents) === 0 }"
              data-testid="chart-inspect-primary"
            >
              {{ activeStop ? money(comparison ? (activeStop.planBalanceCents ?? 0) : activeStop.baselineBalanceCents) : model.widestBalanceText }}
            </strong>
          </div>

          <div v-if="comparison" class="inspect-metric">
            <span class="inspect-metric-label">
              <i class="swatch-dashed" aria-hidden="true" />
              Minimums
            </span>
            <strong
              class="inspect-metric-value secondary"
              data-testid="chart-inspect-baseline"
            >
              {{ activeStop ? money(activeStop.baselineBalanceCents) : model.widestBalanceText }}
            </strong>
          </div>
        </div>
      </div>
    </div>

    <div class="chart-body">
      <div class="y-labels" aria-hidden="true">
        <span v-for="tick in ticks" :key="tick.valueCents">{{ tick.label }}</span>
      </div>
      <div
        ref="plotRef"
        class="plot"
        :class="{ interactive: model.isInteractive }"
        :role="model.isInteractive ? 'slider' : undefined"
        :tabindex="model.isInteractive ? 0 : undefined"
        :aria-label="model.isInteractive ? 'Inspect balance over time' : undefined"
        :aria-valuemin="model.isInteractive ? 0 : undefined"
        :aria-valuemax="model.isInteractive ? model.stops.length - 1 : undefined"
        :aria-valuenow="model.isInteractive ? (activeStopIndex ?? 0) : undefined"
        :aria-valuetext="model.isInteractive ? sliderValueText : undefined"
        data-testid="balance-chart-plot"
        @pointerdown="scrub.handlers.onPointerdown"
        @pointermove="scrub.handlers.onPointermove"
        @pointerleave="scrub.handlers.onPointerleave"
        @click="scrub.handlers.onClick"
        @keydown="handlePlotKeydown"
      >
        <div class="grid-lines" aria-hidden="true">
          <span v-for="tick in ticks" :key="tick.valueCents" />
        </div>
        <svg
          :viewBox="`0 0 ${width} ${height}`"
          preserveAspectRatio="none"
          role="img"
          :aria-labelledby="`${titleId} ${descriptionId}`"
        >
          <title :id="titleId">{{ comparison ? `Projected balances: ${label ?? 'Minimum payments only'} versus ${comparison.label}` : label ?? 'Projected loan balance with minimum payments' }}</title>
          <desc :id="descriptionId">{{ money(initialBalanceCents) }} on {{ formatDate(balanceDate) }}. {{ describe(projection, label ?? 'Minimum payments only', model.baselinePoints) }} {{ comparison ? describe(comparison.projection, comparison.label, model.comparisonPoints) : '' }} This is a projection, not actual payment history.</desc>
          <defs>
            <linearGradient :id="gradientId" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" :stop-color="comparison ? '#b8b8b8' : '#dedede'" stop-opacity="0.55" />
              <stop offset="100%" :stop-color="comparison ? '#b8b8b8' : '#dedede'" stop-opacity="0.05" />
            </linearGradient>
          </defs>
          <path :d="area" :fill="`url(#${gradientId})`" />
          <path :d="line" fill="none" class="projection-line" vector-effect="non-scaling-stroke" />
          <path v-if="comparison" :d="comparisonLine" fill="none" class="comparison-line" vector-effect="non-scaling-stroke" />
        </svg>

        <span
          v-if="activeStop"
          class="inspection-guide"
          aria-hidden="true"
          :style="{ left: `${activeStop.xRatio * 100}%` }"
        />

        <span
          v-if="coordinates[0]"
          class="endpoint"
          aria-hidden="true"
          :style="{ left: '0%', top: `${coordinates[0].y / height * 100}%` }"
        />
        <span
          v-if="coordinates.at(-1)"
          class="endpoint"
          aria-hidden="true"
          :style="{ left: `${(coordinates.at(-1)?.x ?? 0) / width * 100}%`, top: `${(coordinates.at(-1)?.y ?? 0) / height * 100}%` }"
        />
        <span
          v-if="comparisonCoordinates.at(-1)"
          class="endpoint comparison-endpoint"
          aria-hidden="true"
          :style="{ left: `${(payoff && payoffInView ? daysBetween(balanceDate, payoff) / totalDays * 100 : (comparisonCoordinates.at(-1)?.x ?? 0) / width * 100)}%`, top: `${(payoff && payoffInView ? 100 : (comparisonCoordinates.at(-1)?.y ?? 0) / height * 100)}%` }"
        />

        <span
          v-for="dot in clusteredMilestoneDots"
          :key="dot.date"
          class="milestone-dot-marker"
          :class="{ active: activeStop?.date === dot.date }"
          aria-hidden="true"
          :style="{ left: `${dot.xPct}%`, top: `${dot.yPct}%` }"
        />

        <span
          v-if="activeStop"
          class="scrub-marker scrub-marker-baseline"
          aria-hidden="true"
          :style="{ left: `${activeStop.xRatio * 100}%`, top: `${(1 - activeStop.baselineBalanceCents / yMax) * 100}%` }"
        />
        <span
          v-if="activeStop && comparison && activeStop.planBalanceCents !== null"
          class="scrub-marker scrub-marker-plan"
          aria-hidden="true"
          :style="{ left: `${activeStop.xRatio * 100}%`, top: `${(1 - activeStop.planBalanceCents / yMax) * 100}%` }"
        />
      </div>
    </div>

    <div class="date-labels" aria-hidden="true">
      <span>{{ startDateLabel }}</span>
      <span v-if="midpointDate" class="midpoint-label">{{ formatDate(midpointDate, true) }}</span>
      <span v-if="endDate !== balanceDate">{{ endDateLabel }}</span>
    </div>

    <figcaption>
      <span><i class="legend-line" aria-hidden="true" />Minimums</span>
      <span :class="{ 'legend-inactive': !comparison }" :title="comparison?.label"><i class="legend-line comparison-legend" aria-hidden="true" />Your plan</span>
      <span v-if="clusteredMilestoneDots.length > 0"><i class="legend-dot" aria-hidden="true" />Loan payoff</span>
    </figcaption>
  </figure>
</template>

<style scoped>
.balance-chart {
  margin: var(--space-4) 0 0;
}

.chart-header-slot {
  display: grid;
  margin-bottom: 14px;
}

.header-layer {
  grid-area: 1 / 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 5.5rem;
  gap: 4px;
}

.header-layer.is-hidden {
  visibility: hidden;
  pointer-events: none;
}

.chart-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-height: 2.5rem;
}

.chart-heading h3 {
  margin: 0;
  font-size: var(--font-sm);
  font-weight: 650;
}

.time-benefit {
  margin-left: auto;
  max-width: 100%;
  padding: 5px 10px;
  border-radius: 20px;
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: 12px;
  line-height: 1.3;
  font-weight: 650;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.time-benefit.neutral {
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.time-benefit.later {
  color: var(--danger);
  background: var(--surface-muted);
}

.idle-subrow {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 10px;
  min-height: 2.5rem;
  padding-top: 6px;
  border-top: 1px solid var(--surface-muted);
}

.payoff-summary {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--text-secondary);
  line-height: 1.35;
}

.payoff-summary strong {
  color: var(--text);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.explore-cue {
  margin-left: auto;
  font-size: var(--font-xs);
  color: var(--text-muted);
  white-space: nowrap;
}

.inspect-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 2.5rem;
}

.inspect-top.stacked {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.inspect-date {
  font-size: 0.9375rem;
  font-weight: 700;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.015em;
  white-space: nowrap;
}

.inspect-controls {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-right: -6px;
}

.inspect-controls.hover-hidden {
  visibility: hidden;
  pointer-events: none;
}

.inspect-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text);
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  margin: -4px 0;
  border-radius: var(--radius-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 1.125rem;
  font-weight: 600;
  line-height: 1;
}

.inspect-btn:hover:not(:disabled) {
  background: var(--surface-muted);
}

.inspect-btn:disabled {
  color: #c8c8c8;
  cursor: default;
}

.inspect-btn.clear-btn {
  color: var(--text-secondary);
  font-size: 1.25rem;
}

.inspect-metrics {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  min-height: 2.5rem;
  padding-top: 6px;
  border-top: 1px solid var(--surface-muted);
}

.inspect-metrics.single-col,
.inspect-metrics.stacked {
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}

.inspect-metric {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.inspect-metric-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
}

.swatch-solid {
  display: inline-block;
  width: 10px;
  height: 3px;
  border-radius: 2px;
  background: var(--chart-line);
}

.swatch-dashed {
  display: inline-block;
  width: 10px;
  border-top: 2px dashed var(--text-placeholder);
}

.inspect-metric-value {
  font-size: clamp(1rem, 4.4cqi, 1.125rem);
  font-weight: 700;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.inspect-metric-value.secondary {
  color: var(--text-secondary);
  font-weight: 650;
}

.inspect-metric-value.zero {
  color: var(--savings-text);
}

.chart-body {
  display: grid;
  grid-template-columns: minmax(2.75rem, auto) minmax(0, 1fr);
  gap: var(--space-3);
  height: clamp(12.5rem, 34cqi, 18rem);
  padding-right: var(--space-2);
}

.y-labels {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  text-align: right;
  color: var(--text-muted);
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
  line-height: 1;
  margin-block: -0.375rem;
  user-select: none;
}

.plot {
  position: relative;
  min-width: 0;
  min-height: 0;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.plot.interactive {
  touch-action: pan-y pinch-zoom;
  overscroll-behavior-x: contain;
  cursor: crosshair;
}

.grid-lines {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
}

.grid-lines span {
  border-top: 1px dashed var(--border);
}

.grid-lines span:last-child {
  border-top-style: solid;
  border-top-color: #d6d6d6;
}

svg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.projection-line {
  stroke: var(--text-placeholder);
  stroke-width: 2;
  stroke-dasharray: 4 5;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.comparison-line {
  stroke: var(--chart-line);
  stroke-width: 3;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.inspection-guide {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1.5px dashed var(--text-secondary);
  pointer-events: none;
  z-index: 3;
}

.endpoint {
  position: absolute;
  width: 0.5625rem;
  height: 0.5625rem;
  border-radius: 50%;
  border: 2px solid var(--text-placeholder);
  background: var(--surface);
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.comparison-endpoint {
  border-color: var(--surface);
  background: var(--chart-line);
  width: 0.625rem;
  height: 0.625rem;
}

.milestone-dot-marker {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--savings);
  border: 1.5px solid var(--surface);
  box-shadow: 0 0 0 1px rgba(68, 168, 130, 0.25);
  transform: translate(-50%, -50%);
  pointer-events: none;
  z-index: 2;
  transition: transform 120ms ease;
}

.milestone-dot-marker.active {
  transform: translate(-50%, -50%) scale(1.45);
  z-index: 4;
}

.scrub-marker {
  position: absolute;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.scrub-marker-baseline {
  width: 10px;
  height: 10px;
  background: var(--surface);
  border: 2.5px solid var(--text-placeholder);
  z-index: 4;
}

.scrub-marker-plan {
  width: 12px;
  height: 12px;
  background: var(--chart-line);
  border: 2.5px solid var(--surface);
  box-shadow: 0 1px 4px rgba(32, 32, 32, 0.28);
  z-index: 5;
}

.date-labels {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  margin: var(--space-3) var(--space-2) 0 3.5rem;
  font-size: var(--font-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

figcaption {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  margin: 12px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.legend-inactive .legend-line {
  opacity: 0.45;
  border-top-style: dashed;
}

figcaption > span {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.legend-line {
  display: inline-block;
  width: 1.25rem;
  border-top: 2px dotted var(--text-placeholder);
}

.comparison-legend {
  border-top: 3px solid var(--chart-line);
}

.legend-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--savings);
}

@media (max-width: 35rem) {
  .chart-body {
    height: 12rem;
  }

  .midpoint-label {
    display: none;
  }
}
</style>
