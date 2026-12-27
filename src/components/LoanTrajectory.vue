<script setup lang="ts">
import { computed } from 'vue'
import type { PortfolioProjection } from '../domain/portfolio'
import { balanceWindow } from '../domain/balanceWindow'
import { addMonths } from '../domain/dates'
import { money } from '../format'
import BalanceChart from './BalanceChart.vue'

const props = defineProps<{
  portfolio: PortfolioProjection
  comparison?: { portfolio: PortfolioProjection; label: string } | null
  staleReason?: string
}>()
const paidOffProjection = computed(() => props.portfolio.projection.status === 'paid-off' ? props.portfolio.projection : null)
const comparisonPaid = computed(() => props.comparison?.portfolio.projection.status === 'paid-off' ? props.comparison.portfolio.projection : null)
const current = computed(() => props.comparison?.portfolio.projection ?? props.portfolio.projection)
const currentPaid = computed(() => current.value.status === 'paid-off' ? current.value : null)
const balanceCents = computed(() => props.portfolio.principalCents + props.portfolio.accruedInterestCents)
const interestSaved = computed(() => paidOffProjection.value && currentPaid.value
  ? paidOffProjection.value.totalPaymentsCents - currentPaid.value.totalPaymentsCents : null)
const newInterestCents = computed(() => currentPaid.value ? Math.max(0, currentPaid.value.totalPaymentsCents - balanceCents.value) : 0)
const extraCostCents = computed(() => interestSaved.value !== null && interestSaved.value < 0 ? Math.abs(interestSaved.value) : 0)
const barInterestCents = computed(() => Math.max(0, newInterestCents.value - extraCostCents.value))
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

function formatHorizon(months: number): string {
  const years = Math.floor(months / 12)
  const remainingMonths = months % 12
  const parts: string[] = []
  if (years) parts.push(`${years} ${years === 1 ? 'year' : 'years'}`)
  if (remainingMonths) parts.push(`${remainingMonths} ${remainingMonths === 1 ? 'month' : 'months'}`)
  return parts.join(', ')
}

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
  ...balanceWindow(props.comparison.portfolio, horizon.value), label: props.comparison.label,
} : undefined)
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

    <div class="panel chart-panel">
      <BalanceChart :balance-date="portfolio.balanceDate" :initial-balance-cents="balanceCents" :projection="baseline.projection" :end-point="baseline.endPoint" label="Minimum payments" :comparison="chartComparison" :payoff-date="currentPaid?.payoffDate" :baseline-payoff-date="paidOffProjection?.payoffDate" />
      <p v-if="horizon" class="horizon-note">Showing the first {{ horizonLabel }}. A line ending above zero still has a balance.</p>
    </div>
  </section>
</template>

<style scoped>
.journey-visual { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; margin-top: var(--space-4); }
.stale-chart-note { margin: 0; font-size: var(--font-xs); color: var(--text-secondary); }
.chart-panel { border: 0; min-width: 0; padding: var(--space-4); }
.chart-panel :deep(.balance-chart) { margin: 0; }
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
.horizon-note { color: var(--text-muted); font-size: var(--font-sm); margin: var(--space-3) 0 0; }
</style>
