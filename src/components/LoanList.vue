<script setup lang="ts">
import { computed } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import type { ProjectedLoan } from '../domain/portfolio'
import { money } from '../format'
import type { CanonicalLoanAllocation } from '../presenters/actionPlan'
import LoanPaymentChip from './LoanPaymentChip.vue'

const props = withDefaults(defineProps<{
  loans: ProjectedLoan[]
  editingId: string | null
  hiddenLoanIds: string[]
  allocations: CanonicalLoanAllocation[]
  ordinals?: Record<string, number>
  highlightedLoanId?: string | null
  freshness?: PortfolioFreshnessSummary | null
}>(), { ordinals: () => ({}), highlightedLoanId: null, freshness: null })

const emit = defineEmits<{
  edit: [id: string, event: MouseEvent]
  showAll: []
  shareBackup: [event: MouseEvent]
}>()

const includedLoans = computed(() => props.loans.filter(({ loan }) => !props.hiddenLoanIds.includes(loan.id)))
const includedCount = computed(() => includedLoans.value.length)
const hasHidden = computed(() => includedCount.value < props.loans.length)
const includedMinimumCents = computed(() =>
  includedLoans.value.reduce((sum, { loan }) => sum + loan.monthlyPaymentCents, 0),
)

const freshnessSubtitle = computed(() => {
  const f = props.freshness
  if (!f || f.staleAllLoanIds.length === 0) return null
  if (!hasHidden.value && f.uniformStaleAgeLabel) {
    return `Balances updated ${f.uniformStaleAgeLabel} · Tap any loan to edit`
  }
  const count = f.staleAllLoanIds.length
  return `${count} ${count === 1 ? 'balance needs' : 'balances need'} checking · Tap any loan to edit`
})

function loanAllocation(loanId: string) {
  return props.allocations.find(item => item.loanId === loanId)
}

function prepareToHide() {
  // Preserved hook for LoanOverview tab lifecycle.
}

defineExpose({ prepareToHide })
</script>

<template>
  <section class="loan-list" aria-labelledby="loans-heading">
    <div class="list-heading">
      <div class="list-title">
        <h2 id="loans-heading" tabindex="-1">
          Your loans
          <span>{{ hasHidden ? `${includedCount} of ${loans.length} included` : loans.length }}</span>
        </h2>
        <span class="list-minimum-total" data-testid="loans-minimum-total">
          {{ hasHidden ? `${money(includedMinimumCents)}/mo included` : `${money(includedMinimumCents)}/mo min` }}
        </span>
      </div>
      <div class="list-actions">
        <button v-if="hasHidden" class="text-button show-all-button" type="button" @click="emit('showAll')">Include all</button>
        <button
          class="share-backup-button"
          type="button"
          aria-haspopup="dialog"
          data-testid="open-share-backup"
          @click="emit('shareBackup', $event)"
        >
          Share / backup
        </button>
      </div>
    </div>

    <p v-if="freshnessSubtitle" class="list-freshness-note" data-testid="loans-freshness-note">{{ freshnessSubtitle }}</p>

    <ul>
      <li v-for="{ loan, projection } in loans" :key="loan.id" :data-loan-id="loan.id" class="loan-list-item">
        <LoanPaymentChip
          :loan="loan"
          :projection="projection"
          :hidden="hiddenLoanIds.includes(loan.id)"
          :ordinal="ordinals[loan.id]"
          :highlighted="highlightedLoanId === loan.id"
          :is-target="Boolean(loanAllocation(loan.id))"
          :allocation="loanAllocation(loan.id)"
          :freshness="freshness?.byLoanId[loan.id] ?? null"
          @edit="emit('edit', loan.id, $event)"
        />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.loan-list {
  min-width: 0;
}

.list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
}

.list-heading h2 {
  scroll-margin-top: 4.5rem;
}

.list-heading h2 > span {
  color: var(--text-muted);
  font-size: var(--font-sm);
  margin-left: var(--space-2);
}

.list-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}

.list-minimum-total {
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.list-freshness-note {
  margin: var(--space-1) 0 0;
  font-size: var(--font-xs);
  color: var(--text-muted);
  line-height: 1.45;
}

.list-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  margin-left: auto;
}

.show-all-button {
  min-height: var(--size-touch-target);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-link);
  font-weight: 600;
  line-height: 1;
}

.share-backup-button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.25rem;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 650;
  line-height: 1;
  text-box-trim: trim-both;
  text-box-edge: cap alphabetic;
  white-space: nowrap;
  touch-action: manipulation;
}

.share-backup-button::after {
  content: '';
  position: absolute;
  inset: -4px 0;
}

.share-backup-button:hover {
  background: var(--surface-muted);
}

ul {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  list-style: none;
  padding: 0;
  margin: var(--space-3) 0 0;
}

@container loans (min-width: 40rem) {
  ul {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.loan-list-item {
  min-width: 0;
  scroll-margin-top: 4.5rem;
}
</style>
