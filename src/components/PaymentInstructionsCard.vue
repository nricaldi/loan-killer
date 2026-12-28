<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { money } from '../format'
import type { PaymentInstructionsModel } from '../presenters/actionPlan'

defineProps<{ model: PaymentInstructionsModel }>()
const emit = defineEmits<{
  inspectLoan: [loanId: string]
  previewFullPayoff: []
  exitFullPayoff: []
  backToCombined: []
}>()

const cardRef = ref<HTMLElement | null>(null)
const headingRef = ref<HTMLHeadingElement | null>(null)
const whyDetailsRef = ref<HTMLDetailsElement | null>(null)

function handleBackToCombined() {
  emit('backToCombined')
  void nextTick(() => { headingRef.value?.focus({ preventScroll: true }) })
}

function focusPlan(options: { openWhy?: boolean } = {}) {
  if (options.openWhy && whyDetailsRef.value) {
    whyDetailsRef.value.open = true
  }
  try {
    ;(cardRef.value ?? headingRef.value)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  } catch {
    try { (cardRef.value ?? headingRef.value)?.scrollIntoView({ behavior: 'auto', block: 'start' }) } catch { /* Ignore jsdom. */ }
  }
  headingRef.value?.focus({ preventScroll: true })
}

defineExpose({ focusPlan })
</script>

<template>
  <section
    ref="cardRef"
    class="payment-plan-card"
    :class="[`kind-${model.kind}`, { 'is-updating': model.updating }]"
    :aria-busy="model.updating || undefined"
    aria-labelledby="payment-plan-heading"
    data-testid="payment-plan-card"
  >
    <div class="plan-card-body">
      <div v-if="model.subsetBanner" class="subset-banner">
        <span>{{ model.subsetBanner }}</span>
        <button
          class="subset-back-button"
          type="button"
          @click="handleBackToCombined"
        >
          Back to combined
        </button>
      </div>

      <div class="plan-eyebrow-row">
        <p class="plan-eyebrow">{{ model.eyebrow }}</p>
        <span v-if="model.badge" class="plan-badge" :class="`tone-${model.badge.tone}`">{{ model.badge.text }}</span>
      </div>

      <h3 id="payment-plan-heading" ref="headingRef" tabindex="-1" class="plan-headline">
        {{ model.headline }}
      </h3>

      <p v-if="model.paysOffBadge" class="pays-off-pill">{{ model.paysOffBadge }}</p>

      <div v-if="model.primaryRecipient" class="recipient-meta">
        <span>
          <template v-if="model.primaryRecipient.annualRatePercent !== undefined">{{ model.primaryRecipient.annualRatePercent }}% APR</template>
          <template v-if="model.primaryRecipient.annualRatePercent !== undefined && model.primaryRecipient.balanceCents !== undefined"> · </template>
          <template v-if="model.primaryRecipient.balanceCents !== undefined">{{ money(model.primaryRecipient.balanceCents) }} balance</template>
        </span>
      </div>

      <p v-if="model.subline" class="plan-subline">{{ model.subline }}</p>

      <div v-if="model.steps?.length" class="action-steps">
        <div v-for="step in model.steps" :key="step.label" class="action-step">
          <span class="step-label">{{ step.label }}</span>
          <div class="step-head">
            <strong class="step-headline">{{ step.headline }}</strong>
            <span v-if="step.paysOffBadge" class="pays-off-pill inline-pill">{{ step.paysOffBadge }}</span>
          </div>
          <ul v-if="step.recipients.length > 1" class="split-list">
            <li v-for="recipient in step.recipients" :key="recipient.loanId">
              <span>{{ recipient.loanName }} — <strong>{{ money(recipient.amountCents) }}</strong></span>
              <button class="view-loan-button compact" type="button" @click="emit('inspectLoan', recipient.loanId)">
                View <span aria-hidden="true">›</span>
              </button>
            </li>
          </ul>
          <div v-else-if="step.recipients.length === 1" class="step-recipient-link">
            <button class="view-loan-button compact" type="button" @click="emit('inspectLoan', step.recipients[0]!.loanId)">
              View {{ step.recipients[0]!.loanName }} <span aria-hidden="true">›</span>
            </button>
          </div>
          <p v-if="step.note" class="step-note">{{ step.note }}</p>
        </div>
      </div>

      <ul v-if="model.inlineFullPayoffAllocations?.length" class="inline-payoff-list">
        <li v-for="item in model.inlineFullPayoffAllocations" :key="item.loanId">
          <span>{{ item.loanName }}: <strong>{{ money(item.amountCents) }}</strong></span>
          <button class="view-loan-button compact" type="button" @click="emit('inspectLoan', item.loanId)">
            View <span aria-hidden="true">›</span>
          </button>
        </li>
      </ul>

      <p v-for="note in model.notes" :key="note" class="plan-note">{{ note }}</p>

      <button
        v-if="model.previewFullPayoffCta"
        class="plan-action-button"
        type="button"
        @click="emit('previewFullPayoff')"
      >
        {{ model.previewFullPayoffCta }}
      </button>

      <button
        v-if="model.showExitBudgetFullPayoff"
        class="plan-action-button"
        type="button"
        @click="emit('exitFullPayoff')"
      >
        Back to single-loan preview
      </button>

      <p v-if="model.tieNote" class="plan-note">{{ model.tieNote }}</p>
      <p v-if="model.tradeoffNote" class="plan-tradeoff">{{ model.tradeoffNote }}</p>
    </div>

    <div v-if="model.whyFooter" class="plan-card-footer">
      <details v-if="model.whyFooter.kind === 'why'" ref="whyDetailsRef" class="footer-details impact-details">
        <summary class="footer-summary">
          <span class="footer-summary-text">
            <span class="footer-summary-title">{{ model.whyFooter.label }}</span>
            <span v-if="model.whyFooter.subtitle" class="footer-summary-subtitle" data-testid="why-subtitle">{{ model.whyFooter.subtitle }}</span>
          </span>
        </summary>
        <div class="footer-details-body">
          <slot name="why" />
        </div>
      </details>

      <details v-else-if="model.whyFooter.kind === 'full-payoff-details'" class="footer-details full-payoff-details">
        <summary class="footer-summary">
          <span>{{ model.whyFooter.label }}</span>
        </summary>
        <div class="footer-details-body">
          <ul class="full-payoff-allocation-list">
            <li v-for="item in model.fullPayoffAllocations" :key="item.loanId">
              <span>{{ item.loanName }}: <strong>{{ money(item.amountCents) }}</strong></span>
              <button class="text-button" type="button" @click="emit('inspectLoan', item.loanId)">View loan</button>
            </li>
          </ul>
        </div>
      </details>
    </div>
  </section>
</template>

<style scoped>
.payment-plan-card {
  margin-top: var(--space-3);
  scroll-margin-top: 4.5rem;
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.payment-plan-card.is-updating .plan-card-body,
.payment-plan-card.is-updating .plan-card-footer {
  opacity: 0.62;
  transition: opacity 120ms ease;
}

.plan-card-body {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.subset-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-bottom: var(--space-2);
  margin-bottom: var(--space-1);
  border-bottom: 1px solid var(--border);
  font-size: var(--font-xs);
  color: var(--text-secondary);
}

.subset-back-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-size: var(--font-xs);
  font-weight: 600;
}

.plan-eyebrow-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.plan-eyebrow {
  margin: 0;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--text-muted);
  line-height: 1.4;
}

.plan-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  font-weight: 650;
  line-height: 1.3;
}

.plan-badge.tone-savings {
  background: var(--savings-surface);
  color: var(--savings-text);
}

.plan-badge.tone-warning {
  background: rgba(185, 28, 28, 0.1);
  color: var(--danger);
}

.plan-badge.tone-muted {
  background: var(--surface-muted);
  color: var(--text-secondary);
}

.plan-headline {
  margin: 0;
  font-size: clamp(1.0625rem, 2.8vw, 1.2rem);
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.02em;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}

.pays-off-pill {
  align-self: flex-start;
  margin: 0;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: var(--font-xs);
  font-weight: 650;
}

.inline-pill {
  align-self: center;
}

.recipient-meta {
  font-size: var(--font-sm);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.plan-subline,
.plan-note,
.plan-tradeoff {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.plan-tradeoff {
  color: var(--text);
}

.action-steps {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-top: var(--space-1);
}

.action-step {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-left: var(--space-3);
  border-left: 2px solid var(--border-strong);
}

.step-label {
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.step-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.step-headline {
  font-size: var(--font-sm);
  font-weight: 700;
  color: var(--text);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}

.step-note {
  margin: 2px 0 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.45;
}

.step-recipient-link {
  display: flex;
  align-items: center;
}

.split-list,
.inline-payoff-list {
  list-style: none;
  margin: var(--space-1) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-sm);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.split-list li,
.inline-payoff-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.split-list strong,
.inline-payoff-list strong {
  color: var(--text);
}

.view-loan-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-1);
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 0.2em;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-block: -8px;
}

.view-loan-button.compact {
  margin-block: -6px;
}

.plan-action-button {
  align-self: flex-start;
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-3);
  margin-top: var(--space-1);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-size: var(--font-sm);
  font-weight: 600;
}

.plan-action-button:hover {
  background: #eaeaea;
}

.plan-card-footer {
  background: #fafafa;
  border-top: 1px solid var(--border);
}

.footer-details {
  margin: 0;
}

.footer-summary {
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-4);
  cursor: pointer;
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  list-style: none;
}

.footer-summary::-webkit-details-marker {
  display: none;
}

.footer-summary::after {
  content: '▾';
  font-size: var(--font-sm);
  color: var(--text-secondary);
}

.footer-details[open] > .footer-summary::after {
  content: '▴';
}

.footer-summary:hover {
  background: var(--surface-muted);
}

.footer-summary-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  padding-right: var(--space-2);
}

.footer-summary-title {
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 650;
  line-height: 1.35;
}

.footer-summary-subtitle {
  color: var(--text-secondary);
  font-size: var(--font-xs);
  font-weight: 500;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}

.footer-details-body {
  padding: 0 var(--space-4) var(--space-4);
  border-top: 1px solid var(--surface-muted);
}

.full-payoff-allocation-list {
  list-style: none;
  margin: var(--space-3) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-size: var(--font-sm);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.full-payoff-allocation-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.full-payoff-allocation-list strong {
  color: var(--text);
}
</style>
