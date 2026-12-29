<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { balanceWindow } from '../domain/balanceWindow'
import { addMonths } from '../domain/dates'
import type { PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { formatDate, money } from '../format'
import { buildPayoffMilestonesView } from '../presenters/payoffMilestonesView'
import AmortizationSheetDialog from './AmortizationSheetDialog.vue'
import BalanceChart from './BalanceChart.vue'
import PayoffMilestones from './PayoffMilestones.vue'

export interface TrajectoryComparisonInput {
  readonly portfolio: PortfolioProjection
  readonly label: string
  readonly recurringExtraEvents?: readonly RecurringExtraEvent[]
  readonly oneTimeLoanOrder?: readonly string[]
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
const scheduleTriggerRef = ref<HTMLButtonElement | null>(null)

const pinnedDate = ref<string | null>(null)
const scheduleOpen = ref(false)
const scheduleTargetDate = ref<string | null>(null)
let returnFocusEl: HTMLElement | null = null

watch(() => [props.portfolio, props.comparison?.portfolio] as const, () => {
  pinnedDate.value = null
})

const paidOffProjection = computed(() => props.portfolio.projection.status === 'paid-off' ? props.portfolio.projection : null)
const comparisonPaid = computed(() => props.comparison?.portfolio.projection.status === 'paid-off' ? props.comparison.portfolio.projection : null)
const effectivePortfolio = computed(() => props.comparison?.portfolio ?? props.portfolio)
const current = computed(() => effectivePortfolio.value.projection)
const currentPaid = computed(() => current.value.status === 'paid-off' ? current.value : null)
const balanceCents = computed(() => props.portfolio.principalCents + props.portfolio.accruedInterestCents)
const interestSaved = computed(() => paidOffProjection.value && currentPaid.value
  ? paidOffProjection.value.totalPaymentsCents - currentPaid.value.totalPaymentsCents : null)
const extraCostCents = computed(() => interestSaved.value !== null && interestSaved.value < 0 ? Math.abs(interestSaved.value) : 0)
const barInterestCents = computed(() => currentPaid.value ? Math.max(0, currentPaid.value.totalPaymentsCents - balanceCents.value - extraCostCents.value) : 0)
const scaleCents = computed(() => Math.max(paidOffProjection.value?.totalPaymentsCents ?? 0, currentPaid.value?.totalPaymentsCents ?? 0, balanceCents.value, 1))
const debtPercent = computed(() => balanceCents.value / scaleCents.value * 100)
const interestPercent = computed(() => barInterestCents.value / scaleCents.value * 100)
const extraCostPercent = computed(() => extraCostCents.value / scaleCents.value * 100)
const savedPercent = computed(() => Math.max(0, interestSaved.value ?? 0) / scaleCents.value * 100)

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
const oneTimeLoanOrder = computed(() => props.comparison?.oneTimeLoanOrder ?? [])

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

const scheduleTriggerCue = computed(() =>
  pinnedDate.value ? `Jump to ${formatDate(pinnedDate.value, true)}` : '',
)

function scrollChartIntoViewIfNeeded() {
  const panel = chartPanelRef.value
  if (!panel) return
  const rect = panel.getBoundingClientRect()
  const stickyClearance = 64
  const viewportHeight = window.innerHeight || 0
  if (viewportHeight > 0 && rect.top >= stickyClearance && rect.bottom <= viewportHeight) {
    return
  }
  try {
    const prefersReduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    panel.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'nearest' })
  } catch {
    /* Ignore unimplemented jsdom scrollIntoView. */
  }
}

function handleSelectInWindowMilestone(date: string) {
  pinnedDate.value = date
  scrollChartIntoViewIfNeeded()
}

function openSchedule(targetDate: string | null = null, triggerEl: HTMLElement | null = null) {
  returnFocusEl = triggerEl ?? scheduleTriggerRef.value
  scheduleTargetDate.value = targetDate
  scheduleOpen.value = true
}

async function closeSchedule() {
  scheduleOpen.value = false
  scheduleTargetDate.value = null
  await nextTick()
  returnFocusEl?.focus({ preventScroll: true })
  returnFocusEl = null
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
    <div class="visual-outlook">
      <section class="repayment-visual" aria-labelledby="repayment-heading">
        <div class="metric-heading">
          <h3 id="repayment-heading" tabindex="-1">Total to repay</h3>
          <div class="metric-total">
            <strong v-if="currentPaid" data-testid="total-payments">{{ money(currentPaid.totalPaymentsCents) }}</strong>
            <strong v-else>No complete estimate</strong>
            <span v-if="comparison && paidOffProjection && currentPaid" class="baseline-total" data-testid="baseline-total">vs {{ money(paidOffProjection.totalPaymentsCents) }} on minimums</span>
          </div>
        </div>

        <div class="repayment-track" :class="{ incomplete: !currentPaid }" role="img" :aria-label="currentPaid ? `Amount owed ${money(balanceCents)} including ${money(portfolio.accruedInterestCents)} accrued interest, ${extraCostCents ? 'baseline future interest' : 'future interest'} ${money(barInterestCents)}${interestSaved !== null ? `, ${money(Math.abs(interestSaved))} ${interestSaved >= 0 ? 'saved' : 'more to repay'} compared with minimums (${money(paidOffProjection!.totalPaymentsCents)} total)` : '. Baseline savings unavailable'}` : 'No complete repayment estimate. Try increasing the monthly payment.'">
          <template v-if="currentPaid"><span class="debt-segment" :style="{ width: `${debtPercent}%` }" /><span class="interest-segment" :class="{ empty: !barInterestCents }" :style="{ width: `${interestPercent}%` }" /><span v-if="extraCostCents" class="extra-cost-segment" :style="{ width: `${extraCostPercent}%` }" /><span class="saved-segment" :class="{ empty: !savedPercent }" :style="{ width: `${savedPercent}%` }" /></template>
        </div>
        <div class="segment-labels" :style="{ '--metric-width': `${Math.max(money(balanceCents).length, money(barInterestCents).length, money(Math.abs(interestSaved ?? 0)).length) + 2}ch` }">
          <div><span><i class="debt-key" />Amount owed</span><b data-testid="starting-balance">{{ money(balanceCents) }}</b></div>
          <div><span><i class="interest-key" />{{ extraCostCents ? 'Baseline future interest' : 'Future interest' }}</span><b v-if="currentPaid" data-testid="remaining-interest">{{ money(barInterestCents) }}</b><b v-else>Not available</b></div>
          <div :class="{ 'extra-cost': interestSaved !== null && interestSaved < 0, unavailable: interestSaved === null, idle: !comparison }"><span><i class="saved-key" />{{ interestSaved !== null && interestSaved < 0 ? 'Extra cost' : 'Saved' }}</span><b v-if="interestSaved !== null" data-testid="plan-interest-saved">{{ money(Math.abs(interestSaved)) }}<span class="sr-only"> {{ interestSaved >= 0 ? 'saved' : 'more interest' }}</span></b><b v-else>Not available</b></div>
        </div>
      </section>
    </div>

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

      <div class="chart-panel-footer">
        <button
          ref="scheduleTriggerRef"
          type="button"
          class="schedule-trigger"
          data-testid="open-schedule-button"
          @click="openSchedule(null, scheduleTriggerRef)"
        >
          <span>View payment schedule</span>
          <span class="schedule-trigger-right">
            <span v-if="scheduleTriggerCue" class="schedule-trigger-cue">{{ scheduleTriggerCue }}</span>
            <span aria-hidden="true">›</span>
          </span>
        </button>
      </div>
    </div>

    <PayoffMilestones
      v-if="milestonesView"
      :model="milestonesView"
      :pinned-date="pinnedDate"
      :show-rollover-badge="Boolean(comparison && !comparison.isFullPayoff)"
      @select-in-window="handleSelectInWindowMilestone"
      @select-out-of-window="(date, el) => openSchedule(date, el)"
    />

    <AmortizationSheetDialog
      v-if="scheduleOpen"
      :open="scheduleOpen"
      :portfolio="effectivePortfolio"
      :recurring-extra-events="recurringExtraEvents"
      :one-time-loan-order="oneTimeLoanOrder"
      :ordinals="ordinals"
      :pinned-date="pinnedDate"
      :target-date="scheduleTargetDate"
      @close="closeSchedule"
    />
  </section>
</template>

<style scoped>
.journey-visual { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; margin-top: var(--space-4); }
.stale-chart-note { margin: 0; font-size: var(--font-xs); color: var(--text-secondary); }
.chart-panel { border: 1px solid var(--border); min-width: 0; padding: 0; overflow: hidden; scroll-margin-top: 4.5rem; }
.chart-panel-body { padding: 14px; }
.chart-panel :deep(.balance-chart) { margin: 0; }
.chart-panel-footer { border-top: 1px solid var(--border); background: #fafafa; }
.schedule-trigger {
  appearance: none;
  width: 100%;
  min-height: var(--size-touch-target);
  padding: 10px 14px;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 650;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
}
.schedule-trigger:hover { background: var(--surface-muted); }
.schedule-trigger-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--text-secondary);
}
.schedule-trigger-cue {
  font-variant-numeric: tabular-nums;
}
.visual-outlook { min-width: 0; }
h3 { font-size: var(--font-sm); margin: 0; font-weight: 650; }
.metric-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; min-height: 3rem; }
.metric-total { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
.metric-total > strong { font-size: var(--font-lg); font-variant-numeric: tabular-nums; }
.baseline-total { font-size: var(--font-xs); color: var(--text-muted); font-variant-numeric: tabular-nums; }
.repayment-track { height: 24px; display: flex; gap: 4px; margin-top: 8px; }
.repayment-track.incomplete { background: var(--border); border-radius: 5px; }
.repayment-track > span { height: 100%; flex: 0 1 auto; min-width: 0; border-radius: 5px; transition: width 180ms ease-out; }
.repayment-track > .empty { display: none; }
.debt-segment, .debt-key { background: var(--highlight-background); }
.interest-segment, .interest-key { background: var(--chart-interest); }
.extra-cost-segment { background: var(--danger); }
.saved-segment, .saved-key { background: var(--savings); }
.segment-labels > :last-child b { color: var(--savings-text); }
.segment-labels > .extra-cost b { color: var(--danger); }
.extra-cost .saved-key { background: var(--danger); }
.segment-labels > .idle b { color: var(--text-secondary); }
.idle .saved-key { background: var(--text-placeholder); }
.segment-labels { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(8rem, var(--metric-width))), 1fr)); gap: 10px; margin-top: 12px; }
.segment-labels > div { min-width: 0; }
.segment-labels span { font-size: 12px; color: var(--text-secondary); }
.segment-labels i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; }
.segment-labels b { display: block; margin-top: 5px; font-size: var(--font-sm); font-variant-numeric: tabular-nums; overflow-wrap: normal; min-height: 1.4em; line-height: 1.4; }
.segment-labels b[data-testid] { white-space: nowrap; }
.segment-labels > .unavailable b { color: var(--text-secondary); }
.unavailable .saved-key { background: var(--text-placeholder); }
@media (prefers-reduced-motion: reduce) { .repayment-track > span { transition: none; } }
.horizon-note { color: var(--text-muted); font-size: var(--font-xs); margin: var(--space-3) 0 0; }
@container plan (max-width: 21rem) {
  .chart-panel-body { padding: 12px; }
  .schedule-trigger { padding-inline: 12px; }
}
</style>
