<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { ActionCardModel } from '../presenters/actionPlan'
import { money } from '../format'

const props = defineProps<{ model: ActionCardModel }>()
const emit = defineEmits<{
  inspectLoan: [loanId: string]
  reviewMinimums: []
  includeAll: []
  previewFullPayoff: []
  exitFullPayoff: []
  backToCombined: []
}>()

const headlineRef = ref<HTMLHeadingElement | null>(null)
const pulsing = ref(false)
let pulseTimer: ReturnType<typeof setTimeout> | undefined

function handleBackToCombined() {
  emit('backToCombined')
  void nextTick(() => { headlineRef.value?.focus({ preventScroll: true }) })
}

watch(() => props.model.targetKey, (nextKey, prevKey) => {
  if (!nextKey || !prevKey || nextKey === prevKey) return
  pulsing.value = false
  clearTimeout(pulseTimer)
  requestAnimationFrame(() => {
    pulsing.value = true
    pulseTimer = setTimeout(() => { pulsing.value = false }, 220)
  })
})

onBeforeUnmount(() => { clearTimeout(pulseTimer) })
</script>

<template>
  <section
    v-if="model.kind !== 'empty'"
    class="action-card"
    :class="[`kind-${model.kind}`, { 'is-updating': model.updating, 'is-pulsing': pulsing }]"
    :aria-busy="model.updating || undefined"
    aria-labelledby="action-heading"
    data-testid="action-card"
  >
    <div class="action-card-top">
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

      <div class="action-eyebrow-row">
        <p class="action-eyebrow">{{ model.eyebrow }}</p>
        <span v-if="model.badge" class="action-badge" :class="`tone-${model.badge.tone}`">{{ model.badge.text }}</span>
      </div>

      <h2 id="action-heading" ref="headlineRef" tabindex="-1" class="action-headline">
        {{ model.headline }}
      </h2>

      <p v-if="model.paysOffBadge" class="pays-off-pill">{{ model.paysOffBadge }}</p>

      <div v-if="model.primaryRecipient" class="recipient-meta">
        <span>
          <template v-if="model.primaryRecipient.annualRatePercent !== undefined">{{ model.primaryRecipient.annualRatePercent }}% APR</template>
          <template v-if="model.primaryRecipient.annualRatePercent !== undefined && model.primaryRecipient.balanceCents !== undefined"> · </template>
          <template v-if="model.primaryRecipient.balanceCents !== undefined">{{ money(model.primaryRecipient.balanceCents) }} balance</template>
        </span>
      </div>

      <p v-if="model.subline" class="action-subline">{{ model.subline }}</p>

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

      <p v-for="note in model.notes" :key="note" class="action-note">{{ note }}</p>

      <button
        v-if="model.previewFullPayoffCta"
        class="dark-action-button"
        type="button"
        @click="emit('previewFullPayoff')"
      >
        {{ model.previewFullPayoffCta }}
      </button>

      <button
        v-if="model.showExitBudgetFullPayoff"
        class="dark-action-button"
        type="button"
        @click="emit('exitFullPayoff')"
      >
        Back to single-loan preview
      </button>

      <div v-if="model.impact" class="action-metrics">
        <template v-if="model.impact.kind === 'savings'">
          <div class="metric-cell">
            <span class="metric-label">{{ model.impact.interestTone === 'warning' ? 'Extra interest' : 'Save' }}</span>
            <span
              class="metric-value"
              :class="`tone-${model.impact.interestTone}`"
              data-testid="action-interest-saved"
            >
              {{ model.impact.interestTone === 'warning' ? `${model.impact.interestValue} additional interest` : model.impact.interestValue }}
            </span>
            <span v-if="model.impact.interestTone !== 'warning'" class="metric-caption">in interest</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">{{ model.impact.payoffDateLabel }}</span>
            <span class="metric-value" data-testid="action-payoff-date">{{ model.impact.payoffDateValue }}</span>
            <span
              v-if="model.impact.timeText"
              class="metric-caption"
              :class="{ 'tone-savings': model.impact.interestTone === 'savings' && model.impact.timeText.endsWith('sooner') }"
              data-testid="action-time-saved"
            >
              {{ model.impact.timeText }}
            </span>
          </div>
        </template>
        <template v-else-if="model.impact.kind === 'baseline'">
          <div class="metric-cell">
            <span class="metric-label">Future interest</span>
            <span class="metric-value" data-testid="action-baseline-interest">{{ model.impact.planInterestValue }}</span>
            <span class="metric-caption">on minimums</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">Total to repay</span>
            <span class="metric-value" data-testid="action-baseline-total">{{ model.impact.planTotalValue }}</span>
            <span class="metric-caption">at {{ model.impact.baselineMonthlyValue }}</span>
          </div>
        </template>
        <template v-else>
          <div class="metric-cell">
            <span class="metric-label">Plan interest</span>
            <span class="metric-value" data-testid="action-interest-total">{{ model.impact.planInterestValue }}</span>
            <span class="metric-caption" data-testid="action-total-payments">{{ model.impact.planTotalValue }} total</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">{{ model.impact.payoffDateLabel }}</span>
            <span class="metric-value" data-testid="action-payoff-date">{{ model.impact.payoffDateValue }}</span>
          </div>
        </template>
      </div>

      <p v-if="model.impact?.note" class="action-note">{{ model.impact.note }}</p>
      <p v-if="model.tieNote" class="action-note">{{ model.tieNote }}</p>
      <p v-if="model.tradeoffNote" class="action-tradeoff">{{ model.tradeoffNote }}</p>
    </div>

    <div v-if="model.footer.kind !== 'none'" class="action-card-footer">
      <button
        v-if="model.footer.kind === 'review-minimums'"
        class="footer-action-button"
        type="button"
        @click="emit('reviewMinimums')"
      >
        <span class="footer-label-group">
          <span>{{ model.footer.label }}</span>
          <span
            v-if="model.footer.sublabel"
            class="footer-sublabel"
            :class="{ warning: (model.footer.warningCount ?? 0) > 0 }"
          >
            · {{ model.footer.sublabel }}
          </span>
        </span>
        <span aria-hidden="true">→</span>
      </button>

      <button
        v-else-if="model.footer.kind === 'include-all'"
        class="footer-action-button primary-recovery"
        type="button"
        @click="emit('includeAll')"
      >
        <span>{{ model.footer.label }}</span>
        <span aria-hidden="true">→</span>
      </button>

      <details v-else-if="model.footer.kind === 'why'" class="footer-details impact-details">
        <summary class="footer-summary">
          <span class="footer-summary-text">
            <span class="footer-summary-title">{{ model.footer.label }}</span>
            <span v-if="model.footer.subtitle" class="footer-summary-subtitle" data-testid="why-subtitle">{{ model.footer.subtitle }}</span>
          </span>
        </summary>
        <div class="footer-details-body">
          <slot name="why" />
        </div>
      </details>

      <details v-else-if="model.footer.kind === 'full-payoff-details'" class="footer-details full-payoff-details">
        <summary class="footer-summary">
          <span>{{ model.footer.label }}</span>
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
  <p v-if="model.kind !== 'empty' && model.staleNotice" class="stale-notice-row" data-testid="plan-stale-notice">
    <span>{{ model.staleNotice.text }}</span>
    <span aria-hidden="true">·</span>
    <button
      class="stale-review-link"
      type="button"
      @click="emit('inspectLoan', model.staleNotice.targetLoanId)"
    >
      {{ model.staleNotice.actionLabel }} <span aria-hidden="true">›</span>
    </button>
  </p>
</template>

<style scoped>
.action-card {
  scroll-margin-top: 4.5rem;
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.action-card-top {
  background: var(--highlight-background);
  color: var(--highlight-text);
  padding: var(--space-4);
  min-height: 8.25rem;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.kind-idle .action-card-top,
.kind-active .action-card-top,
.kind-incomplete .action-card-top {
  min-height: 14.75rem;
}

.action-card-top :focus-visible {
  outline: 3px solid var(--focus-on-dark);
  outline-offset: 3px;
}

.subset-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-bottom: var(--space-2);
  margin-bottom: var(--space-1);
  border-bottom: 1px solid rgba(255, 255, 255, 0.16);
  font-size: var(--font-xs);
  color: var(--highlight-muted);
}

.subset-back-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-3);
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.1);
  color: var(--highlight-text);
  font-size: var(--font-xs);
  font-weight: 600;
}

.action-eyebrow-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 1.375rem;
}

.action-eyebrow {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #b5b5b5;
  line-height: 1.4;
}

.action-badge {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  font-weight: 650;
  line-height: 1.3;
}

.action-badge.tone-savings {
  background: rgba(108, 212, 172, 0.16);
  color: var(--savings-on-dark);
}

.action-badge.tone-warning {
  background: rgba(255, 156, 156, 0.18);
  color: var(--danger-on-dark);
}

.action-badge.tone-muted {
  background: rgba(255, 255, 255, 0.14);
  color: var(--highlight-muted);
}

.action-headline {
  margin: 0;
  font-size: clamp(1.2rem, 3.2vw, 1.45rem);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: -0.025em;
  color: var(--highlight-text);
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}

.is-pulsing .action-headline,
.is-pulsing .action-steps {
  animation: target-shift 200ms ease-out;
}

@keyframes target-shift {
  0% { opacity: 0.65; transform: translateY(2px); }
  100% { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  .is-pulsing .action-headline,
  .is-pulsing .action-steps {
    animation: none;
  }
}

.pays-off-pill {
  align-self: flex-start;
  margin: 0;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  background: rgba(108, 212, 172, 0.16);
  color: var(--savings-on-dark);
  font-size: var(--font-xs);
  font-weight: 650;
}

.inline-pill {
  align-self: center;
}

.recipient-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  font-size: var(--font-sm);
  color: var(--highlight-muted);
  font-variant-numeric: tabular-nums;
}

.view-loan-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-1);
  border: 0;
  background: transparent;
  color: var(--highlight-text);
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

.action-card.is-updating .action-headline,
.action-card.is-updating .recipient-meta,
.action-card.is-updating .action-subline,
.action-card.is-updating .action-steps,
.action-card.is-updating .action-metrics,
.action-card.is-updating .action-card-footer {
  opacity: 0.62;
  transition: opacity 120ms ease;
}

.action-subline,
.action-note,
.action-tradeoff {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.45;
  color: var(--highlight-muted);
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
  border-left: 2px solid rgba(255, 255, 255, 0.28);
}

.step-label {
  font-size: 0.6875rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: #b5b5b5;
}

.step-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.step-headline {
  font-size: var(--font-md);
  font-weight: 700;
  color: var(--highlight-text);
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}

.step-note {
  margin: 2px 0 0;
  font-size: var(--font-xs);
  color: var(--highlight-muted);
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
  color: var(--highlight-muted);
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
  color: var(--highlight-text);
}

.dark-action-button {
  align-self: flex-start;
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-3);
  margin-top: var(--space-1);
  border: 1px solid rgba(255, 255, 255, 0.35);
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.12);
  color: var(--highlight-text);
  font-size: var(--font-sm);
  font-weight: 600;
}

.dark-action-button:hover {
  background: rgba(255, 255, 255, 0.2);
}

.action-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3) var(--space-4);
  margin-top: auto;
  padding-top: var(--space-3);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  font-variant-numeric: tabular-nums;
}

@container plan (max-width: 19rem) {
  .action-metrics {
    grid-template-columns: minmax(0, 1fr);
  }
}

.metric-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.metric-label {
  font-size: 0.6875rem;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #b5b5b5;
  line-height: 1.3;
  overflow-wrap: break-word;
}

.metric-value {
  font-size: clamp(1.05rem, 3.2vw, 1.25rem);
  font-weight: 700;
  line-height: 1.22;
  color: var(--highlight-text);
  overflow-wrap: break-word;
}

.metric-value.tone-savings {
  color: var(--savings-on-dark);
}

.metric-value.tone-warning {
  color: var(--danger-on-dark);
  font-size: var(--font-sm);
}

.metric-caption {
  font-size: var(--font-xs);
  line-height: 1.35;
  color: var(--highlight-muted);
  overflow-wrap: break-word;
}

.metric-caption.tone-savings {
  color: var(--savings-on-dark);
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

.stale-notice-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 2px 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.4;
}

.stale-review-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: var(--size-touch-target);
  margin-block: -10px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

/* Attached 44px light footer */
.action-card-footer {
  background: var(--surface);
  color: var(--text);
  border-top: 1px solid var(--border);
}

.footer-action-button {
  width: 100%;
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-4);
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
}

.footer-action-button:hover {
  background: var(--surface-muted);
}

.footer-label-group {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
}

.footer-sublabel {
  color: var(--text-muted);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.footer-sublabel.warning {
  color: var(--danger);
  font-weight: 650;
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
