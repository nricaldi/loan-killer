<script setup lang="ts">
import { computed } from 'vue'
import type { PortfolioProjection } from '../domain/portfolio'
import { formatDate, money } from '../format'
import type { PaymentInstructionsModel } from '../presenters/actionPlan'

const props = withDefaults(defineProps<{
  model: PaymentInstructionsModel
  canOpenWhy?: boolean
  nextScheduledPayment?: { date: string; amountCents: number } | null
  activePortfolio?: PortfolioProjection | null
}>(), {
  canOpenWhy: false,
  nextScheduledPayment: null,
  activePortfolio: null,
})

const emit = defineEmits<{
  inspectLoan: [loanId: string]
  openWhy: []
}>()

const hasPrimaryStep = computed(() =>
  Boolean(props.model.steps?.some(step =>
    step.label === 'Today' || step.label.startsWith('First monthly extra'),
  )),
)
const isPaidOffToday = computed(() =>
  props.model.kind === 'full-payoff'
  || (props.activePortfolio?.projection.status === 'paid-off'
    && props.activePortfolio.projection.payoffDate <= props.activePortfolio.balanceDate),
)
</script>

<template>
  <section
    class="payment-plan-card"
    :class="{ 'is-updating': model.updating }"
    :aria-busy="model.updating || undefined"
    aria-labelledby="payment-plan-heading"
    data-testid="payment-plan-card"
  >
    <div class="plan-head">
      <h2 id="payment-plan-heading" tabindex="-1">Your payment plan</h2>
      <button
        v-if="canOpenWhy"
        class="why-trigger"
        type="button"
        aria-haspopup="dialog"
        data-testid="payment-plan-why-trigger"
        @click="emit('openWhy')"
      >
        Why? <span aria-hidden="true">›</span>
      </button>
    </div>

    <div class="plan-ledger">
      <div v-if="!hasPrimaryStep" class="ledger-row">
        <span class="ledger-when">{{ isPaidOffToday ? 'Today' : 'Action' }}</span>
        <div class="ledger-move">
          <p class="ledger-headline">
            {{ model.headline }}
            <span v-if="model.paysOffBadge" class="pays-off-pill">{{ model.paysOffBadge }}</span>
          </p>
          <p v-if="model.subline" class="ledger-note">{{ model.subline }}</p>
          <ul v-if="model.inlineFullPayoffAllocations?.length" class="split-list">
            <li v-for="item in model.inlineFullPayoffAllocations" :key="item.loanId">
              <button class="loan-link" type="button" @click="emit('inspectLoan', item.loanId)">
                {{ item.loanName }}
              </button>
              <strong class="split-amount">{{ money(item.amountCents) }}</strong>
            </li>
          </ul>
          <ul v-else-if="model.fullPayoffAllocations?.length" class="split-list">
            <li v-for="item in model.fullPayoffAllocations" :key="item.loanId">
              <button class="loan-link" type="button" @click="emit('inspectLoan', item.loanId)">
                {{ item.loanName }}
              </button>
              <strong class="split-amount">{{ money(item.amountCents) }}</strong>
            </li>
          </ul>
        </div>
      </div>

      <template v-if="model.steps?.length">
        <div v-for="step in model.steps" :key="step.label" class="ledger-row">
          <span class="ledger-when">{{ step.label }}</span>
          <div class="ledger-move">
            <p class="ledger-headline">
              {{ step.headline }}
              <span v-if="step.paysOffBadge" class="pays-off-pill">{{ step.paysOffBadge }}</span>
            </p>
            <ul v-if="step.recipients.length > 1" class="split-list">
              <li v-for="recipient in step.recipients" :key="recipient.loanId">
                <button class="loan-link" type="button" @click="emit('inspectLoan', recipient.loanId)">
                  {{ recipient.loanName }}
                </button>
                <span class="split-amount">
                  <strong>{{ money(recipient.amountCents) }}</strong>
                  <span v-if="recipient.paidOff" class="pays-off-pill">Pays off</span>
                </span>
              </li>
            </ul>
            <p v-if="step.note" class="ledger-note">{{ step.note }}</p>
          </div>
        </div>
      </template>
    </div>

    <p v-for="note in model.notes" :key="note" class="plan-note">{{ note }}</p>
    <p v-if="model.tieNote" class="plan-note">{{ model.tieNote }}</p>
    <p v-if="model.tradeoffNote" class="plan-note tradeoff">{{ model.tradeoffNote }}</p>

    <div class="plan-meta" data-testid="payment-plan-meta">
      <template v-if="isPaidOffToday">
        <span>Remaining balance</span>
        <strong>$0.00</strong>
      </template>
      <template v-else-if="nextScheduledPayment !== null">
        <span>Next scheduled payment · {{ formatDate(nextScheduledPayment.date) }}</span>
        <strong>{{ money(nextScheduledPayment.amountCents) }}</strong>
      </template>
    </div>
  </section>
</template>

<style scoped>
.payment-plan-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 1.25rem;
  box-shadow: var(--shadow-sm);
  padding: var(--space-3) var(--space-4) var(--space-4);
  font-variant-numeric: tabular-nums;
  min-width: 0;
}

.payment-plan-card.is-updating {
  opacity: 0.62;
  transition: opacity 120ms ease;
}

.plan-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 2.25rem;
  margin-bottom: var(--space-1);
}

.plan-head h2 {
  margin: 0;
  font-size: 1.125rem;
  line-height: 1.5rem;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--text);
}

.why-trigger {
  min-height: var(--size-touch-target);
  margin: -0.25rem -0.25rem -0.25rem 0;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--savings-text);
  font-size: var(--font-sm);
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
}

.why-trigger:hover {
  background: var(--savings-surface);
}

.plan-ledger {
  display: grid;
  gap: var(--space-1);
}

.ledger-row {
  display: grid;
  grid-template-columns: 4.5rem minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;
  padding: var(--space-2) 0;
}

.ledger-row + .ledger-row {
  box-shadow: inset 0 1px #f0f0f0;
}

.ledger-when {
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--text-secondary);
  font-weight: 500;
}

.ledger-move {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.ledger-headline {
  margin: 0;
  font-size: 0.9375rem;
  line-height: 1.25rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--text);
  overflow-wrap: break-word;
}

.ledger-note {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--text-secondary);
}

.pays-off-pill {
  display: inline-flex;
  align-items: center;
  margin-left: var(--space-1);
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: var(--font-xs);
  font-weight: 650;
  vertical-align: middle;
}

.split-list {
  list-style: none;
  margin: var(--space-1) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.split-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-sm);
}

.loan-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text-link);
  font-weight: 600;
  text-align: left;
  min-height: 1.75rem;
}

.loan-link:hover {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.split-amount {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
}

.plan-note {
  margin: var(--space-2) 0 0;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--text-secondary);
}

.plan-note.tradeoff {
  color: var(--text);
}

.plan-meta {
  margin-top: var(--space-2);
  padding-top: var(--space-3);
  box-shadow: inset 0 1px var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-sm);
  color: var(--text-secondary);
}

.plan-meta strong {
  color: var(--text);
  font-weight: 700;
}
</style>
