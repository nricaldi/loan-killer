<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { balanceWindow } from '../domain/balanceWindow'
import { addMonths } from '../domain/dates'
import type { PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { money } from '../format'
import { buildPayoffMilestonesView } from '../presenters/payoffMilestonesView'
import BalanceChart from './BalanceChart.vue'
import PayoffMilestones from './PayoffMilestones.vue'

export interface TrajectoryComparisonInput {
  readonly portfolio: PortfolioProjection
  readonly label: string
  readonly recurringExtraEvents?: readonly RecurringExtraEvent[]
  readonly appliedOneTimeDate?: string | null
  readonly rollFreedMinimums?: boolean
  readonly isFullPayoff?: boolean
}

const props = withDefaults(defineProps<{
  portfolio: PortfolioProjection
  comparison?: TrajectoryComparisonInput | null
  ordinals?: Record<string, number>
  staleReason?: string
}>(), {
  comparison: null,
  ordinals: () => ({}),
  staleReason: undefined,
})

const chartPanelRef = ref<HTMLElement | null>(null)
const chartRef = ref<InstanceType<typeof BalanceChart> | null>(null)

const pinnedDate = ref<string | null>(null)

watch(() => [props.portfolio, props.comparison?.portfolio] as const, () => {
  pinnedDate.value = null
})

const paidOffProjection = computed(() => props.portfolio.projection.status === 'paid-off' ? props.portfolio.projection : null)
const comparisonPaid = computed(() => props.comparison?.portfolio.projection.status === 'paid-off' ? props.comparison.portfolio.projection : null)
const effectivePortfolio = computed(() => props.comparison?.portfolio ?? props.portfolio)
const current = computed(() => effectivePortfolio.value.projection)
const currentPaid = computed(() => current.value.status === 'paid-off' ? current.value : null)
const balanceCents = computed(() => props.portfolio.principalCents + props.portfolio.accruedInterestCents)

function monthsSpan(start: string, end: string): number {
  const raw = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12
    + Number(end.slice(5, 7)) - Number(start.slice(5, 7))
  return addMonths(start, raw) < end ? raw + 1 : raw
}

const formatHorizon = (months: number) => ([[Math.floor(months / 12), 'year'], [months % 12, 'month']] as const)
  .filter(([count]) => count > 0)
  .map(([count, unit]) => `${count} ${count === 1 ? unit : `${unit}s`}`)
  .join(', ')

const horizonMonths = computed(() => {
  const baselineUnpaid = props.portfolio.projection.status !== 'paid-off'
  const comparisonUnpaid = !!props.comparison && !comparisonPaid.value
  if (!baselineUnpaid && !comparisonUnpaid) return null
  if (baselineUnpaid && comparisonPaid.value) {
    const payoffMonths = Math.max(0, monthsSpan(props.portfolio.balanceDate, comparisonPaid.value.payoffDate))
    return Math.min(600, Math.max(12, Math.ceil(payoffMonths * 1.2)))
  }
  return 600
})

const horizon = computed(() => horizonMonths.value ? addMonths(props.portfolio.balanceDate, horizonMonths.value) : undefined)
const horizonLabel = computed(() => horizonMonths.value ? formatHorizon(horizonMonths.value) : '')
const baseline = computed(() => balanceWindow(props.portfolio, horizon.value))
const chartComparison = computed(() => props.comparison ? {
  ...balanceWindow(props.comparison.portfolio, horizon.value),
  label: props.comparison.label,
  portfolio: props.comparison.portfolio,
} : undefined)

const chartEndDate = computed(() => {
  const candidates = [
    baseline.value.endPoint?.date,
    baseline.value.projection.schedule.at(-1)?.date,
    chartComparison.value?.endPoint?.date,
    chartComparison.value?.projection.schedule.at(-1)?.date,
  ].filter((date): date is string => Boolean(date))
  return candidates.sort().at(-1) ?? props.portfolio.balanceDate
})

const recurringExtraEvents = computed(() => props.comparison?.recurringExtraEvents ?? [])

const milestonesView = computed(() =>
  buildPayoffMilestonesView({
    effectivePortfolio: effectivePortfolio.value,
    baselinePortfolio: props.portfolio,
    recurringExtraEvents: recurringExtraEvents.value,
    rollFreedMinimums: Boolean(props.comparison?.rollFreedMinimums),
    ordinals: props.ordinals,
    chartEndDate: chartEndDate.value,
  }),
)

const inWindowMilestoneDates = computed(() =>
  (milestonesView.value?.items ?? [])
    .filter((item) => item.inWindow)
    .map((item) => item.date),
)

function findScrollContainer(element: HTMLElement): HTMLElement | null {
  let current = element.parentElement
  while (current && current !== document.body && current !== document.documentElement) {
    if (current.hasAttribute('data-scroll-container')) return current
    const overflowY = typeof window.getComputedStyle === 'function'
      ? window.getComputedStyle(current).overflowY
      : ''
    if (overflowY === 'auto' || overflowY === 'scroll') return current
    current = current.parentElement
  }
  return null
}

function scrollChartIntoViewIfNeeded() {
  const panel = chartPanelRef.value
  if (!panel) return
  const rect = panel.getBoundingClientRect()
  const prefersReduced = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const behavior = prefersReduced ? 'auto' : 'smooth'

  const container = findScrollContainer(panel)
  if (container) {
    const containerRect = container.getBoundingClientRect()
    const clearance = 8
    const topBound = containerRect.top + clearance
    const bottomBound = containerRect.bottom - clearance
    const fitsInContainer = rect.height <= bottomBound - topBound
    if (rect.top >= topBound && rect.bottom <= bottomBound) return
    const delta = !fitsInContainer || rect.top < topBound
      ? rect.top - topBound
      : rect.bottom - bottomBound
    if (typeof container.scrollBy === 'function') {
      container.scrollBy({ top: delta, behavior })
    } else {
      container.scrollTop += delta
    }
    return
  }

  const stickyClearance = 64
  const viewportHeight = window.innerHeight || 0
  if (viewportHeight > 0 && rect.top >= stickyClearance && rect.bottom <= viewportHeight) {
    return
  }
  try {
    panel.scrollIntoView({ behavior, block: 'nearest' })
  } catch {
    /* Ignore unimplemented jsdom scrollIntoView. */
  }
}

async function handleSelectInWindowMilestone(date: string) {
  pinnedDate.value = date
  await nextTick()
  scrollChartIntoViewIfNeeded()
}

function stopMotion() {
  chartRef.value?.stopMotion()
}

defineExpose({ stopMotion })
</script>

<template>
  <section class="journey-visual" aria-labelledby="outlook-heading">
    <div class="sr-only">
      <h2 id="outlook-heading" tabindex="-1">Your payoff outlook</h2>
    </div>
    <p class="sr-only">With <strong data-testid="monthly-minimum">{{ money(portfolio.monthlyPaymentCents) }}</strong> in monthly minimums</p>
    <p v-if="staleReason && comparison" class="stale-chart-note">{{ staleReason }}</p>

    <div ref="chartPanelRef" class="panel chart-panel">
      <div class="chart-panel-body">
        <BalanceChart
          ref="chartRef"
          v-model:pinned-date="pinnedDate"
          :balance-date="portfolio.balanceDate"
          :initial-balance-cents="balanceCents"
          :projection="baseline.projection"
          :end-point="baseline.endPoint"
          :baseline-portfolio="portfolio"
          label="Minimum payments"
          :comparison="chartComparison"
          :payoff-date="currentPaid?.payoffDate"
          :baseline-payoff-date="paidOffProjection?.payoffDate"
          :milestone-dates="inWindowMilestoneDates"
          :applied-one-time-date="comparison?.appliedOneTimeDate ?? null"
        />
        <p v-if="horizon" class="horizon-note">Showing the first {{ horizonLabel }}. A line ending above zero still has a balance.</p>
      </div>
    </div>

    <PayoffMilestones
      v-if="milestonesView"
      :model="milestonesView"
      :pinned-date="pinnedDate"
      :show-rollover-badge="Boolean(comparison && !comparison.isFullPayoff)"
      @select-in-window="handleSelectInWindowMilestone"
    />
  </section>
</template>

<style scoped>
.journey-visual { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; margin-top: var(--space-4); }
.stale-chart-note { margin: 0; font-size: var(--font-xs); color: var(--text-secondary); }
.chart-panel { border: 1px solid var(--border); min-width: 0; padding: 0; overflow: hidden; scroll-margin-top: var(--space-2); }
.chart-panel-body { padding: 14px; }
.chart-panel :deep(.balance-chart) { margin: 0; }
.horizon-note { color: var(--text-muted); font-size: var(--font-xs); margin: var(--space-3) 0 0; }
@container timeline (max-width: 21rem) {
  .chart-panel-body { padding: 12px; }
}
</style>
