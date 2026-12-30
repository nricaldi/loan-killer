<script setup lang="ts">
import { computed } from 'vue'
import type { ExtraScenarioId, PaymentScenarios } from '../domain/paymentScenarios'
import { formatDate, money } from '../format'

const props = defineProps<{ result: PaymentScenarios; selected: ExtraScenarioId; updating?: boolean }>()
const emit = defineEmits<{ select: [scenario: ExtraScenarioId]; viewAnswer: [] }>()

const hasPureRollover = computed(() =>
  props.result.request.extraMonthlyCents === 0
  && Boolean(props.result.request.rollFreedMinimums)
  && props.result.oneTime.baseline.loans.length >= 2,
)

const collapsesFullPayoff = computed(() =>
  Boolean(props.result.oneTimePlan?.allPaidOffToday)
  && props.result.request.oneTimeCents > 0
  && props.result.request.extraMonthlyCents > 0,
)

const plans = computed(() => {
  if (collapsesFullPayoff.value) {
    return props.result.scenarios
      .filter(({ id }) => id === 'minimum' || id === 'monthly' || id === 'combined')
      .map((plan) => (plan.id === 'combined'
        ? { ...plan, label: `Pay off today (${money(props.result.oneTimePlan!.totalAppliedCents)})` }
        : plan))
  }
  return props.result.scenarios
    .filter(({ id }) => id === 'minimum'
      || (id === 'one-time' && props.result.request.oneTimeCents > 0)
      || (id === 'monthly' && (props.result.request.extraMonthlyCents > 0 || hasPureRollover.value))
      || (id === 'combined' && props.result.request.oneTimeCents > 0 && props.result.request.extraMonthlyCents > 0))
    .map((plan) => {
      if (plan.id === 'monthly' && hasPureRollover.value) {
        return { ...plan, label: 'Rollover only' }
      }
      if (plan.id === 'one-time' && hasPureRollover.value && props.result.oneTimePlan?.allPaidOffToday) {
        return { ...plan, label: `Pay off today (${money(props.result.oneTimePlan.totalAppliedCents)})` }
      }
      return plan
    })
})

function isSelected(id: string): boolean {
  if (collapsesFullPayoff.value && id === 'combined') {
    return props.selected === 'combined' || props.selected === 'one-time'
  }
  return props.selected === id
}
</script>

<template>
  <section class="comparison-results" :class="{ updating }" :aria-busy="updating || undefined" data-testid="extra-payment-results" aria-labelledby="compare-plans-heading">
    <div class="comparison-heading">
      <h3 id="compare-plans-heading">Compare your options</h3>
      <a class="view-answer-link" href="#action-heading" @click.prevent="emit('viewAnswer')">View recommendation ↑</a>
    </div>
    <p v-if="updating" class="updating-note">Updating options…</p>
    <div class="plan-list">
      <article v-for="plan in plans" :key="plan.id" class="plan-row" :class="{ 'selected-plan': isSelected(plan.id) }" :data-scenario-id="plan.id">
        <h4 v-if="plan.id === 'minimum'">Minimum payments</h4>
        <button v-else type="button" :aria-pressed="isSelected(plan.id)" :aria-disabled="updating || undefined" @click="!updating && emit('select', plan.id)">{{ plan.label }}</button>
        <dl>
          <div><dt>Debt-free</dt><dd>{{ plan.portfolio.projection.status === 'paid-off' ? formatDate(plan.portfolio.projection.payoffDate) : 'No payoff estimate' }}</dd></div>
          <div><dt>Future interest</dt><dd>{{ plan.portfolio.projection.status === 'paid-off' ? money(plan.portfolio.projection.futureInterestCents) : 'Not available' }}</dd></div>
          <div><dt>Total to repay</dt><dd>{{ plan.portfolio.projection.status === 'paid-off' ? money(plan.portfolio.projection.totalPaymentsCents) : 'Not available' }}</dd></div>
        </dl>
      </article>
    </div>
  </section>
</template>

<style scoped>
.comparison-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-3); }
h3 { margin: 0; font-size: var(--font-md); font-weight: 600; }
.updating-note { margin: 0 0 var(--space-2); font-size: var(--font-xs); color: var(--text-secondary); }
.updating .plan-list { opacity: 0.65; }
.view-answer-link { min-height: var(--size-touch-target); display: inline-flex; align-items: center; color: var(--text-link); font-size: var(--font-xs); font-weight: 600; text-underline-offset: 0.2em; }
.plan-list { display: grid; gap: var(--space-2); }
.plan-row { display: grid; grid-template-columns: 1fr; align-items: center; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-sm); }
.selected-plan { background: var(--surface-muted); border-color: var(--border-strong); }
h4 { font-size: var(--font-sm); font-weight: 400; margin: 0; }
button { min-height: var(--size-touch-target); padding: var(--space-2); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--surface); color: var(--text-link); font-size: var(--font-sm); text-align: left; }
button[aria-pressed='true'] { border-color: var(--chart-line); font-weight: 650; }
button[aria-disabled='true'] { cursor: default; }
dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin: 0; }
dt { color: var(--text-secondary); font-size: var(--font-xs); }
dd { margin: var(--space-1) 0 0; font-size: var(--font-sm); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
@container plan (min-width: 39rem) { .plan-row { grid-template-columns: minmax(9rem, 1fr) 3fr; gap: var(--space-4); } }
</style>
