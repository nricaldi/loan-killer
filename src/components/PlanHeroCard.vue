<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { balanceWindow } from '../domain/balanceWindow'
import { addMonths, daysBetween } from '../domain/dates'
import type { PortfolioProjection } from '../domain/portfolio'
import { dateDistance, formatDate, money } from '../format'
import type { RepaymentBreakdownModel } from '../presenters/repaymentCosts'
import RepaymentBreakdownDialog from './RepaymentBreakdownDialog.vue'
import SlotValue from './SlotValue.vue'

const props = withDefaults(defineProps<{
  baseline: PortfolioProjection | null
  activePortfolio: PortfolioProjection | null
  isActivePlan: boolean
  updating?: boolean
  invalidDraft?: boolean
  leftoverCents?: number
  breakdown: RepaymentBreakdownModel | null
  warningLoanCount?: number
  unavailableMessage?: string
  invalidMessage?: string
}>(), {
  updating: false,
  invalidDraft: false,
  leftoverCents: 0,
  warningLoanCount: 0,
  unavailableMessage: undefined,
  invalidMessage: undefined,
})

const emit = defineEmits<{
  openTimeline: []
  reviewMinimums: []
}>()

const breakdownOpen = ref(false)
const breakdownTriggerRef = ref<HTMLButtonElement | null>(null)

const displayPortfolio = computed(() => props.activePortfolio ?? props.baseline)
const displayProjection = computed(() => displayPortfolio.value?.projection ?? null)
const baselineProjection = computed(() => props.baseline?.projection ?? null)

const isComplete = computed(() => displayProjection.value?.status === 'paid-off')
const isLive = computed(() => props.isActivePlan && isComplete.value)

function formatShortCurrency(cents: number): string {
  if (cents % 100 === 0) {
    return `$${(cents / 100).toLocaleString('en-US')}`
  }
  return money(cents)
}

const isFullPayoffToday = computed(() =>
  Boolean(
    displayPortfolio.value
    && displayProjection.value?.status === 'paid-off'
    && displayProjection.value.payoffDate <= displayPortfolio.value.balanceDate,
  ),
)

const heroKicker = computed(() => (isFullPayoffToday.value ? 'Estimated payoff' : 'Debt-free by'))

const finishDateLabel = computed(() => {
  if (!displayPortfolio.value || !displayProjection.value) return '—'
  if (displayProjection.value.status !== 'paid-off') return 'No payoff date'
  if (isFullPayoffToday.value) return 'Debt-free today'
  return formatDate(displayProjection.value.payoffDate, true)
})

const timeDeltaLabel = computed(() => {
  if (!props.baseline || !displayProjection.value) return ''
  if (displayProjection.value.status === 'projection-limit') {
    return 'Balance remains after 100 years'
  }
  if (displayProjection.value.status !== 'paid-off') {
    const count = props.warningLoanCount
    return count > 0
      ? `${count} ${count === 1 ? 'loan needs' : 'loans need'} a higher minimum`
      : 'Minimums don’t pay off all loans'
  }
  if (!props.isActivePlan) {
    return `${formatShortCurrency(props.baseline.monthlyPaymentCents)}/mo in minimums`
  }
  if (baselineProjection.value?.status !== 'paid-off') {
    return 'Reaches a full payoff plan'
  }
  const savedDays = daysBetween(displayProjection.value.payoffDate, baselineProjection.value.payoffDate)
  if (savedDays > 0) {
    return `${dateDistance(displayProjection.value.payoffDate, baselineProjection.value.payoffDate)} sooner`
  }
  if (savedDays < 0) {
    return `${dateDistance(baselineProjection.value.payoffDate, displayProjection.value.payoffDate)} later`
  }
  return 'Same month'
})

const interestSavingsCents = computed<number | null>(() => {
  if (!props.isActivePlan || !isComplete.value) return null
  if (!baselineProjection.value || baselineProjection.value.status !== 'paid-off') return null
  if (!displayProjection.value || displayProjection.value.status !== 'paid-off') return null
  return baselineProjection.value.totalPaymentsCents - displayProjection.value.totalPaymentsCents
})

const interestSavingsLabel = computed(() => {
  const diff = interestSavingsCents.value
  if (diff === null || diff === 0) return ''
  if (diff > 0) return `Saves ${money(diff)}`
  return `${money(Math.abs(diff))} more`
})

const interestCostsMore = computed(() => (interestSavingsCents.value ?? 0) < 0)

const totalInterestValue = computed(() => {
  if (!displayProjection.value || displayProjection.value.status !== 'paid-off') return '—'
  return money(displayProjection.value.futureInterestCents)
})

const totalRepayValue = computed(() => {
  if (!displayProjection.value || displayProjection.value.status !== 'paid-off') return '—'
  return money(displayProjection.value.totalPaymentsCents)
})

// Mini balance sparkline matching v3's calm vector curve
const sparkline = computed(() => {
  if (!props.baseline || !displayPortfolio.value) return null
  const balanceCents = props.baseline.principalCents + props.baseline.accruedInterestCents
  if (balanceCents <= 0) return null

  const horizon = props.baseline.projection.status !== 'paid-off'
    ? addMonths(props.baseline.balanceDate, 600)
    : undefined

  const baseWin = balanceWindow(props.baseline, horizon)
  const activeWin = balanceWindow(displayPortfolio.value, horizon)

  const startDate = props.baseline.balanceDate
  const endCandidates = [
    baseWin.endPoint?.date,
    baseWin.projection.schedule.at(-1)?.date,
    activeWin.endPoint?.date,
    activeWin.projection.schedule.at(-1)?.date,
  ].filter((d): d is string => Boolean(d))
  const maxDate = endCandidates.sort().at(-1) ?? startDate
  const totalDays = Math.max(1, daysBetween(startDate, maxDate))

  const w = 112
  const h = 44
  const pad = 4

  const toX = (date: string) => pad + ((w - 2 * pad) * Math.max(0, daysBetween(startDate, date))) / totalDays
  const toY = (cents: number) => pad + ((h - 2 * pad) * Math.max(0, balanceCents - cents)) / balanceCents

  function buildPoints(win: ReturnType<typeof balanceWindow>): Array<[number, number]> {
    const pts: Array<[number, number]> = [[toX(startDate), toY(balanceCents)]]
    const sched = win.projection.schedule
    const step = sched.length > 60 ? Math.ceil(sched.length / 60) : 1
    for (let i = 0; i < sched.length; i += step) {
      const p = sched[i]!
      pts.push([toX(p.date), toY(p.balanceCents)])
    }
    const lastSched = sched.at(-1)
    if (lastSched) {
      const lx = toX(lastSched.date)
      const ly = toY(lastSched.balanceCents)
      const prev = pts.at(-1)
      if (!prev || Math.abs(prev[0] - lx) > 0.1 || Math.abs(prev[1] - ly) > 0.1) {
        pts.push([lx, ly])
      }
    }
    if (win.endPoint) {
      pts.push([toX(win.endPoint.date), toY(win.endPoint.balanceCents)])
    }
    return pts
  }

  const fmt = (pts: Array<[number, number]>) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const basePts = buildPoints(baseWin)
  const activePts = buildPoints(activeWin)
  const last = activePts.at(-1) ?? [pad, h - pad]
  const areaPoints = `${fmt(activePts)} ${last[0].toFixed(1)},${(h - pad).toFixed(1)} ${pad.toFixed(1)},${(h - pad).toFixed(1)}`

  return {
    basePolyline: fmt(basePts),
    activePolyline: fmt(activePts),
    areaPoints,
    endX: last[0].toFixed(1),
    endY: last[1].toFixed(1),
    strokeColor: isLive.value ? '#6cd4ac' : '#f5f5f5',
    showBaselineComparison: props.isActivePlan && Boolean(props.activePortfolio),
  }
})

watch(() => [Boolean(props.breakdown), Boolean(props.updating)] as const, ([hasBreakdown, isUpdating]) => {
  if (!hasBreakdown || isUpdating) breakdownOpen.value = false
})

function openBreakdown() {
  if (!props.breakdown || props.updating) return
  breakdownOpen.value = true
}

async function closeBreakdown() {
  breakdownOpen.value = false
  await nextTick()
  breakdownTriggerRef.value?.focus({ preventScroll: true })
}
</script>

<template>
  <div
    class="plan-hero"
    :class="{ live: isLive, 'is-updating': updating || invalidDraft, 'is-incomplete': !isComplete }"
    :aria-busy="updating || undefined"
    data-testid="plan-hero-card"
  >
    <div class="hero-kicker-row">
      <p class="hero-kicker">{{ heroKicker }}</p>
      <span v-if="updating" class="hero-status-pill" data-testid="hero-updating-badge">Updating…</span>
      <span v-else-if="invalidDraft" class="hero-status-pill is-warning" data-testid="hero-stale-badge">Last valid estimate</span>
    </div>

    <div class="hero-finish-row">
      <h2 id="plan-heading" tabindex="-1" class="hero-date" data-testid="hero-finish-date">
        <SlotValue :text="finishDateLabel" />
      </h2>
      <button
        v-if="sparkline"
        class="hero-sparkline"
        type="button"
        aria-label="Open payoff timeline"
        aria-haspopup="dialog"
        data-testid="hero-sparkline-trigger"
        @click="emit('openTimeline')"
      >
        <svg viewBox="0 0 112 44" width="112" height="44" aria-hidden="true">
          <defs>
            <linearGradient id="heroSparkShade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" :stop-color="sparkline.strokeColor" stop-opacity="0.22" />
              <stop offset="100%" :stop-color="sparkline.strokeColor" stop-opacity="0" />
            </linearGradient>
          </defs>
          <polyline
            v-if="sparkline.showBaselineComparison"
            :points="sparkline.basePolyline"
            stroke="#8c8c8c"
            stroke-dasharray="4 4"
            stroke-width="1.6"
            fill="none"
          />
          <polygon :points="sparkline.areaPoints" fill="url(#heroSparkShade)" />
          <polyline
            :points="sparkline.activePolyline"
            :stroke="sparkline.strokeColor"
            stroke-width="2"
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <circle :cx="sparkline.endX" :cy="sparkline.endY" r="3.5" :fill="sparkline.strokeColor" />
        </svg>
      </button>
    </div>

    <div class="hero-impact" data-testid="hero-impact">
      <span v-if="invalidMessage" class="impact-error">{{ invalidMessage }}</span>
      <span v-else-if="unavailableMessage" class="impact-error">{{ unavailableMessage }}</span>
      <template v-else-if="!isComplete">
        <span class="impact-warning">{{ timeDeltaLabel }}</span>
        <button class="review-min-inline" type="button" @click="emit('reviewMinimums')">
          Review minimums <span aria-hidden="true">›</span>
        </button>
      </template>
      <template v-else>
        <SlotValue :text="timeDeltaLabel" />
        <span v-if="isFullPayoffToday && leftoverCents > 0" class="hero-leftover" data-testid="hero-leftover">
          · Left over {{ money(leftoverCents) }}
        </span>
      </template>
    </div>

    <div class="hero-metrics">
      <div class="metric-col">
        <span class="metric-caption">Total interest</span>
        <strong class="metric-value" data-testid="hero-total-interest">
          <SlotValue :text="totalInterestValue" />
        </strong>
        <span
          class="metric-subline savings-subline"
          :class="{ 'is-more': interestCostsMore }"
          data-testid="hero-interest-savings"
        >
          <SlotValue v-if="interestSavingsLabel" :text="interestSavingsLabel" />
        </span>
      </div>

      <button
        v-if="breakdown"
        ref="breakdownTriggerRef"
        class="metric-btn"
        type="button"
        :disabled="updating"
        aria-haspopup="dialog"
        data-testid="action-breakdown-trigger"
        @click="openBreakdown"
      >
        <span class="metric-caption">Total to repay</span>
        <strong class="metric-value" data-testid="hero-total-repay">
          <SlotValue :text="totalRepayValue" />
        </strong>
        <span class="metric-subline breakdown-cta">
          View breakdown <span aria-hidden="true">›</span>
        </span>
      </button>
      <div v-else class="metric-col">
        <span class="metric-caption">Total to repay</span>
        <strong class="metric-value" data-testid="hero-total-repay">
          <SlotValue :text="totalRepayValue" />
        </strong>
        <span class="metric-subline" aria-hidden="true" />
      </div>
    </div>

    <RepaymentBreakdownDialog
      :open="breakdownOpen"
      :breakdown="breakdown"
      @close="closeBreakdown"
    />
  </div>
</template>

<style scoped>
.plan-hero {
  position: relative;
  z-index: 1;
  width: 100%;
  background: var(--highlight-background);
  color: var(--highlight-text);
  border-radius: var(--radius-xl);
  padding: var(--space-4);
  overflow: hidden;
  scroll-margin-top: 4.5rem;
  font-variant-numeric: tabular-nums;
}

.plan-hero > :not(dialog) {
  --focus: var(--focus-on-dark);
}

.plan-hero > :not(dialog):focus-visible,
.plan-hero > :not(dialog) :focus-visible {
  outline-offset: 2px;
}

.plan-hero.is-updating .hero-date,
.plan-hero.is-updating .hero-impact,
.plan-hero.is-updating .hero-metrics {
  opacity: 0.62;
  transition: opacity 120ms ease;
}

.hero-kicker-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0 0 var(--space-1);
}

.hero-kicker {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.25rem;
  font-weight: 600;
  color: #cfcfcf;
  letter-spacing: -0.01em;
}

.hero-status-pill {
  font-size: 0.6875rem;
  line-height: 1rem;
  font-weight: 650;
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: rgba(255, 255, 255, 0.14);
  color: var(--highlight-text);
  white-space: nowrap;
}

.hero-status-pill.is-warning {
  background: rgba(244, 180, 74, 0.22);
  color: #ffd791;
}

.hero-leftover {
  color: #e5e5e5;
  font-weight: 600;
}

.hero-finish-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 2.75rem;
}

.hero-date {
  margin: 0;
  font-size: clamp(1.85rem, 8.2vw, 2.125rem);
  line-height: 2.5rem;
  font-weight: 700;
  letter-spacing: -0.035em;
  color: var(--highlight-text);
  white-space: nowrap;
  min-width: 0;
}

.plan-hero.is-incomplete .hero-date {
  font-size: clamp(1.375rem, 5.5vw, 1.75rem);
}

.hero-sparkline {
  width: 7rem;
  height: 2.75rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.hero-sparkline svg {
  width: 100%;
  height: 2.75rem;
  display: block;
  overflow: visible;
}

.hero-impact {
  margin-top: var(--space-1);
  min-height: 1.75rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-sm);
  line-height: 1.25rem;
  color: #d7d7d7;
}

.plan-hero.live .hero-impact {
  color: var(--savings-on-dark);
  font-weight: 600;
}

.impact-warning,
.impact-error {
  color: var(--danger-on-dark);
  font-weight: 600;
}

.review-min-inline {
  min-height: var(--size-touch-target);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--highlight-text);
  font-size: var(--font-xs);
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.hero-metrics {
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  box-shadow: inset 0 1px rgba(255, 255, 255, 0.16);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: var(--space-3);
}

.metric-col,
.metric-btn {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--highlight-text);
  text-align: left;
  border-radius: var(--radius-sm);
}

.metric-btn {
  min-height: var(--size-touch-target);
  cursor: pointer;
}

.metric-btn:disabled {
  cursor: default;
}

.metric-caption {
  display: block;
  color: #c8c8c8;
  font-size: 0.8125rem;
  line-height: 1rem;
  font-weight: 500;
  margin-bottom: var(--space-1);
}

.metric-value {
  display: flex;
  font-size: clamp(1.0625rem, 4.6vw, 1.375rem);
  line-height: 1.75rem;
  font-weight: 700;
  letter-spacing: -0.025em;
  white-space: nowrap;
  color: var(--highlight-text);
}

.metric-subline {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-top: var(--space-1);
  min-height: 1rem;
  font-size: var(--font-xs);
  line-height: 1.25;
  font-weight: 600;
  color: #cfcfcf;
}

.savings-subline {
  color: var(--savings-on-dark);
}

.savings-subline.is-more {
  color: var(--danger-on-dark);
}

.breakdown-cta {
  text-decoration: none;
}

@media (hover: hover) and (pointer: fine) {
  .metric-btn:hover:not(:disabled) .breakdown-cta {
    color: var(--highlight-text);
  }
}

@media (min-width: 64rem) {
  .hero-date {
    font-size: 2.375rem;
    line-height: 2.75rem;
  }

  .metric-value {
    font-size: 1.5rem;
  }
}
</style>
