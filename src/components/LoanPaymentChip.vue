<script setup lang="ts">
import { computed } from 'vue'
import type { LoanFreshness } from '../domain/balanceFreshness'
import { projectLoan, type Projection } from '../domain/loan'
import { paymentWarning } from '../domain/paymentWarning'
import type { LoanRecord } from '../domain/portfolio'
import { formatDate, money } from '../format'
import type { CanonicalLoanAllocation } from '../presenters/actionPlan'

const props = defineProps<{
  loan: LoanRecord
  projection?: Projection
  hasActivePlan?: boolean
  ordinal?: number
  highlighted?: boolean
  isTarget?: boolean
  allocation?: CanonicalLoanAllocation
  freshness?: LoanFreshness | null
}>()
const emit = defineEmits<{ edit: [event: MouseEvent] }>()

const resolvedProjection = computed(() => props.projection ?? projectLoan(props.loan))
const minimumWarning = computed(() => paymentWarning(resolvedProjection.value))
const balanceCents = computed(() => props.loan.principalCents + props.loan.accruedInterestCents)
const formattedName = computed(() => props.ordinal ? `${props.loan.name} #${props.ordinal}` : props.loan.name)

const statusSummary = computed(() => {
  if (minimumWarning.value) {
    return resolvedProjection.value.status === 'insufficient-payment' ? 'Minimum won’t pay off' : 'Over 100 yrs'
  }
  if (resolvedProjection.value.status === 'paid-off') {
    const endDate = resolvedProjection.value.payoffDate <= props.loan.balanceDate
      ? 'Today'
      : formatDate(resolvedProjection.value.payoffDate, true)
    return props.hasActivePlan ? `Ends ${endDate}` : `Ends ${endDate} at min`
  }
  return ''
})

const accessibleStatusSummary = computed(() => {
  if (minimumWarning.value) return statusSummary.value
  if (resolvedProjection.value.status === 'paid-off') {
    const endDate = resolvedProjection.value.payoffDate <= props.loan.balanceDate
      ? 'Today'
      : formatDate(resolvedProjection.value.payoffDate, true)
    return props.hasActivePlan ? `Ends ${endDate}` : `Ends ${endDate} at minimum`
  }
  return null
})

const freshnessBadge = computed(() => {
  if (!props.freshness?.needsReview) return null
  return props.freshness.shortAgeLabel ?? 'Check balance'
})

const accessibleLabel = computed(() => {
  const parts = [
    `Edit ${formattedName.value}`,
    `${money(balanceCents.value)} balance`,
    `${props.loan.annualRatePercent}% APR`,
    `${money(props.loan.monthlyPaymentCents)} per month minimum`,
    props.allocation?.oneTimeCents ? `${money(props.allocation.oneTimeCents)} today` : null,
    props.allocation?.monthlyCents ? `+${money(props.allocation.monthlyCents)} first extra` : null,
    freshnessBadge.value ? `Balance needs checking (${freshnessBadge.value})` : null,
    accessibleStatusSummary.value,
  ].filter(Boolean)
  return parts.join(', ')
})
</script>

<template>
  <button
    type="button"
    class="loan-chip"
    :class="{ 'is-target': isTarget, highlighted, 'has-warning': !!minimumWarning }"
    :data-chip-id="loan.id"
    :data-loan-heading="loan.id"
    :aria-label="accessibleLabel"
    @click="emit('edit', $event)"
  >
    <span class="chip-row-top">
      <span class="chip-title">
        <span class="loan-name">{{ loan.name }}<span v-if="ordinal" class="loan-ordinal"> #{{ ordinal }}</span></span>
      </span>
      <span class="chip-balance"><strong>{{ money(balanceCents) }}</strong></span>
    </span>

    <span class="chip-row-bottom">
      <span class="chip-terms">
        <span>{{ loan.annualRatePercent }}%</span>
        <span aria-hidden="true">·</span>
        <span class="chip-min">{{ money(loan.monthlyPaymentCents) }}/mo min</span>
        <template v-if="freshnessBadge">
          <span aria-hidden="true">·</span>
          <span class="freshness-tag" data-testid="loan-freshness-tag">{{ freshnessBadge }}</span>
        </template>
      </span>

      <span class="chip-status">
        <span v-if="allocation?.oneTimeCents" class="allocation-pill one-time">{{ money(allocation.oneTimeCents) }} today</span>
        <span
          v-if="allocation?.monthlyCents"
          class="allocation-pill monthly"
          :title="`First extra monthly allocation${allocation.recurringStartDate ? ` on ${formatDate(allocation.recurringStartDate)}` : ''}: ${money(allocation.monthlyCents)}`"
        >+{{ money(allocation.monthlyCents) }} first extra</span>
        <span v-if="minimumWarning" class="warning-label">{{ statusSummary }}</span>
        <span v-else-if="!allocation?.oneTimeCents && !allocation?.monthlyCents && statusSummary" class="payoff-label">{{ statusSummary }}</span>
        <span class="edit-chevron" aria-hidden="true">›</span>
      </span>
    </span>
    <span v-if="loan.fromExample" class="sr-only">From example</span>
  </button>
</template>

<style scoped>
.loan-chip {
  width: 100%;
  min-width: 0;
  min-height: 4.5rem;
  padding: 14px 15px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  transition: border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
}

@media (hover: hover) and (pointer: fine) {
  .loan-chip:hover {
    border-color: var(--border-strong);
  }
}

.loan-chip.is-target {
  border-color: var(--highlight-background);
  box-shadow: inset 0 0 0 0.5px var(--highlight-background);
}

.loan-chip.highlighted {
  border-color: var(--focus);
  box-shadow: 0 0 0 3px var(--focus);
}

.loan-chip.hidden {
  opacity: 0.78;
}

.loan-chip.hidden:focus-visible {
  opacity: 1;
}

@media (hover: hover) and (pointer: fine) {
  .loan-chip.hidden:hover {
    opacity: 1;
  }
}

.chip-row-top,
.chip-row-bottom {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  min-width: 0;
}

.chip-row-bottom {
  align-items: center;
  flex-wrap: wrap;
  gap: 4px var(--space-3);
}

.chip-title {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
}

.loan-name {
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text-link);
  overflow-wrap: anywhere;
}

.loan-ordinal {
  color: var(--text-muted);
  font-weight: 500;
}

.hidden-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-full);
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1.2;
}

.chip-balance strong {
  font-size: var(--font-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.chip-terms {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.chip-min {
  color: var(--text);
  font-weight: 600;
}

.freshness-tag {
  color: var(--text-muted);
}

.chip-status {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 6px;
  margin-left: auto;
  font-size: var(--font-xs);
  font-variant-numeric: tabular-nums;
}

.payoff-label {
  color: var(--text-muted);
}

.warning-label {
  color: var(--danger);
  font-weight: 650;
}

.edit-chevron {
  color: var(--text-muted);
  font-size: var(--font-sm);
  line-height: 1;
}

.allocation-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-size: 0.71875rem;
  font-weight: 650;
  white-space: nowrap;
}

.allocation-pill.one-time {
  background: var(--savings-surface);
  color: var(--savings-text);
}

.allocation-pill.monthly {
  background: var(--surface-muted);
  color: var(--text);
  border: 1px solid var(--border);
}
</style>
