<script setup lang="ts">
import { shortMoney } from '../format'
import type { ActionRecipientItem, ActionStepRow, PaymentInstructionsModel } from '../presenters/actionPlan'

withDefaults(defineProps<{
  model: PaymentInstructionsModel
  canOpenWhy?: boolean
  goalTitle?: string
  highlighted?: boolean
}>(), {
  canOpenWhy: false,
  goalTitle: undefined,
  highlighted: false,
})

const emit = defineEmits<{
  inspectLoan: [loanId: string]
  openWhy: []
}>()

function singleRecipient(step: ActionStepRow): ActionRecipientItem | null {
  return step.recipients.length === 1 ? step.recipients[0]! : null
}

function iconKind(step: ActionStepRow): 'repeat' | 'redirect' | 'calendar' {
  if (step.kind === 'redirect') return 'redirect'
  if (step.kind === 'monthly' || step.kind === 'minimums') return 'repeat'
  if (step.kind === 'status' && step.label === 'Monthly') return 'repeat'
  return 'calendar'
}

function keepOrdinalTogether(name: string): string {
  return name.replace(/ #(\d+)$/, '\u00A0#$1')
}
</script>

<template>
  <section
    class="payment-plan-card"
    :class="{
      'is-updating': model.updating,
      'is-highlighted': highlighted,
      'is-invalid': model.kind === 'invalid',
    }"
    :aria-busy="model.updating || undefined"
    aria-labelledby="payment-plan-heading"
    data-testid="payment-plan-card"
  >
    <div class="plan-lip">
      <h2 id="payment-plan-heading" tabindex="-1">{{ goalTitle || 'Payment plan' }}</h2>
      <div class="plan-lip-actions">
        <span v-if="model.updating" class="plan-updating-pill" data-testid="payment-plan-updating">Updating…</span>
        <button
          v-if="canOpenWhy"
          class="why-trigger"
          type="button"
          aria-label="Why this payment plan?"
          aria-haspopup="dialog"
          data-testid="payment-plan-why-trigger"
          @click="emit('openWhy')"
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M12 11v5.5M12 7.5h.01" />
          </svg>
        </button>
      </div>
    </div>

    <div class="plan-body">
      <p v-if="model.subsetBanner" class="plan-banner" data-testid="payment-plan-subset">{{ model.subsetBanner }}</p>
      <p v-if="model.subline && model.kind === 'full-payoff'" class="plan-banner" data-testid="payment-plan-surplus">{{ model.subline }}</p>
      <ol class="plan-list">
        <li
          v-for="(step, idx) in model.steps"
          :key="`${step.kind}-${step.label}-${idx}`"
          class="plan-step"
        >
          <h3 class="step-when" :class="{ 'is-muted': step.kind === 'scheduled' || step.kind === 'status' }">
            <svg
              v-if="iconKind(step) === 'repeat'"
              viewBox="0 0 20 20"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M3 9a7 7 0 0 1 12-4l2 2m0-4v4h-4M17 11a7 7 0 0 1-12 4l-2-2m0 4v-4h4" />
            </svg>
            <svg
              v-else-if="iconKind(step) === 'redirect'"
              viewBox="0 0 20 20"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M4 15V9a4 4 0 0 1 4-4h8m0 0-3-3m3 3-3 3" />
            </svg>
            <svg
              v-else
              viewBox="0 0 20 20"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="14" height="13" rx="3" />
              <path d="M6.5 2v4m7-4v4M3 8.5h14m-10.5 4H9" />
            </svg>
            <span>{{ step.label }}</span>
            <span v-if="step.paysOffBadge" class="pays-off-pill">{{ step.paysOffBadge }}</span>
            <span v-else-if="step.dateLabel" class="step-date">{{ step.dateLabel }}</span>
          </h3>

          <p class="step-line">
            <template v-if="step.verb === 'send-extra' && step.amountCents !== undefined && singleRecipient(step)">
              Send
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}<small v-if="step.amountPerMonth">/mo</small></strong>
              extra to
              <button
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', singleRecipient(step)!.loanId)"
              >
                {{ keepOrdinalTogether(singleRecipient(step)!.loanName) }}
              </button>{{ step.isFirstTarget ? ' first' : '' }}
            </template>

            <template v-else-if="step.verb === 'send' && step.amountCents !== undefined && singleRecipient(step)">
              Send
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}<small v-if="step.amountPerMonth">/mo</small></strong>
              to
              <button
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', singleRecipient(step)!.loanId)"
              >
                {{ keepOrdinalTogether(singleRecipient(step)!.loanName) }}
              </button>
            </template>

            <template v-else-if="step.verb === 'redirect' && step.amountCents !== undefined && singleRecipient(step)">
              Redirect
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}</strong>
              to
              <button
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', singleRecipient(step)!.loanId)"
              >
                {{ keepOrdinalTogether(singleRecipient(step)!.loanName) }}
              </button>
            </template>

            <template v-else-if="step.verb === 'pay' && step.amountCents !== undefined && singleRecipient(step)">
              Pay
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}</strong>
              to
              <button
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', singleRecipient(step)!.loanId)"
              >
                {{ keepOrdinalTogether(singleRecipient(step)!.loanName) }}
              </button>
            </template>

            <template v-else-if="step.verb === 'pay-off' && step.amountCents !== undefined">
              <template v-if="singleRecipient(step)">
                Pay off
                <button
                  class="loan-link"
                  type="button"
                  @click="emit('inspectLoan', singleRecipient(step)!.loanId)"
                >
                  {{ keepOrdinalTogether(singleRecipient(step)!.loanName) }}
                </button>
                for
                <strong class="step-amount">{{ shortMoney(step.amountCents) }}</strong>
              </template>
              <template v-else>
                Pay off {{ step.scopeLabel }} for
                <strong class="step-amount">{{ shortMoney(step.amountCents) }}</strong>
              </template>
            </template>

            <template v-else-if="step.verb === 'split' && step.amountCents !== undefined && step.scopeLabel">
              Split
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}</strong>
              across {{ step.scopeLabel }}
            </template>

            <template v-else-if="step.verb === 'keep-paying' && step.amountCents !== undefined">
              Keep paying
              <strong class="step-amount">{{ shortMoney(step.amountCents) }}<small v-if="step.amountPerMonth">/mo</small></strong>
            </template>

            <template v-else>
              {{ step.headline }}
            </template>
          </p>

          <ul v-if="step.recipients.length > 1" class="split-list">
            <li v-for="recipient in step.recipients" :key="recipient.loanId">
              <button
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', recipient.loanId)"
              >
                {{ keepOrdinalTogether(recipient.loanName) }}
              </button>
              <span class="split-value">
                <strong>{{ shortMoney(recipient.amountCents) }}</strong>
                <span v-if="recipient.paidOff" class="pays-off-pill">Pays off</span>
              </span>
            </li>
          </ul>

          <div v-if="step.breakdown" class="step-parts">
            <template v-if="step.breakdown.extraCents > 0">
              <span>{{ shortMoney(step.breakdown.extraCents) }} extra</span>
              <b aria-hidden="true">+</b>
            </template>
            <span>
              {{ shortMoney(step.breakdown.rolloverCents) }} from
              <button
                v-if="step.breakdown.sourceLoanId && step.breakdown.sourceLoanName"
                class="loan-link"
                type="button"
                @click="emit('inspectLoan', step.breakdown.sourceLoanId)"
              >{{ keepOrdinalTogether(step.breakdown.sourceLoanName) }}</button>
              <template v-else>freed minimums</template>
            </span>
          </div>
        </li>
      </ol>
      <p v-if="model.tradeoffNote" class="plan-note" data-testid="payment-plan-tradeoff">{{ model.tradeoffNote }}</p>
    </div>
  </section>
</template>

<style scoped>
.payment-plan-card {
  --frame: 2px;
  --outer-radius: var(--radius-xl);
  --inner-radius: calc(var(--outer-radius) - var(--frame));
  --content-inset: calc(var(--space-4) - var(--frame));
  background: var(--savings-text);
  border-radius: var(--outer-radius);
  padding: 0 var(--frame) var(--frame);
  box-shadow: var(--shadow-sm);
  font-variant-numeric: tabular-nums;
  min-width: 0;
  overflow: hidden;
  transition: box-shadow 250ms ease, opacity 120ms ease;
}

.payment-plan-card.is-updating {
  opacity: 0.62;
}

.payment-plan-card.is-invalid {
  background: var(--text-secondary);
}

.payment-plan-card.is-highlighted {
  box-shadow: 0 0 0 4px rgba(35, 116, 82, 0.3), var(--shadow-sm);
}

.plan-lip-actions {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
}

.plan-updating-pill {
  font-size: 0.6875rem;
  line-height: 1rem;
  font-weight: 650;
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: rgba(255, 255, 255, 0.18);
  color: var(--highlight-text);
  white-space: nowrap;
}

.plan-banner,
.plan-note {
  margin: 0;
  padding: var(--space-2) var(--content-inset);
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
  background: var(--surface-muted);
}

.plan-banner {
  border-bottom: 1px solid var(--border);
  font-weight: 600;
}

.plan-note {
  border-top: 1px solid var(--border);
}

@media (prefers-reduced-motion: reduce) {
  .payment-plan-card {
    transition: none;
  }
}

.plan-lip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 2.875rem;
  padding: 0.375rem 0.375rem 0.375rem var(--content-inset);
  color: var(--highlight-text);
}

.plan-lip :focus-visible {
  outline: 3px solid var(--focus-on-dark);
  outline-offset: 2px;
}

.plan-lip h2 {
  margin: 0;
  font-size: 0.96875rem;
  line-height: 1.375rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--highlight-text);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 34px circular icon button with 44px+ touch target via ::after */
.why-trigger {
  position: relative;
  width: 2.125rem;
  height: 2.125rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--savings-surface);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 140ms ease, color 140ms ease;
}

.why-trigger::after {
  content: '';
  position: absolute;
  inset: -0.3125rem;
}

@media (hover: hover) and (pointer: fine) {
  .why-trigger:hover {
    background: rgba(255, 255, 255, 0.16);
    color: var(--highlight-text);
  }
}

.plan-body {
  background: var(--surface);
  border-radius: var(--inner-radius);
  overflow: hidden;
}

.plan-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.plan-step {
  padding: var(--space-4) var(--content-inset);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.plan-step + .plan-step {
  border-top: 1px solid var(--border);
  background: #fafafa;
}

.step-when {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
  min-height: 1.25rem;
  color: var(--savings-text);
  font-size: var(--font-xs);
  line-height: 1rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.055em;
}

.step-when.is-muted {
  color: var(--text-secondary);
}

.step-when svg {
  flex-shrink: 0;
}

.step-date {
  margin-left: auto;
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--text-muted);
  text-transform: none;
  letter-spacing: 0;
  white-space: nowrap;
}

.pays-off-pill {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: 0.71875rem;
  line-height: 1rem;
  font-weight: 700;
  text-transform: none;
  letter-spacing: 0;
  white-space: nowrap;
}

.step-line {
  margin: 0;
  font-size: var(--font-md);
  line-height: 1.5rem;
  font-weight: 500;
  letter-spacing: -0.015em;
  color: var(--text);
  overflow-wrap: break-word;
}

.step-amount {
  font-size: 1.125rem;
  font-weight: 700;
  letter-spacing: -0.025em;
  white-space: nowrap;
  color: var(--text);
}

.step-amount small {
  font-size: var(--font-sm);
  font-weight: 700;
  letter-spacing: 0;
}

.loan-link {
  border: 0;
  padding: 0.625rem 0;
  margin: -0.625rem 0;
  min-height: var(--size-touch-target);
  background: transparent;
  color: var(--text-link);
  font: inherit;
  font-weight: 600;
  text-align: left;
  text-decoration: underline;
  text-decoration-color: var(--border-strong);
  text-underline-offset: 0.25em;
  overflow-wrap: anywhere;
  vertical-align: baseline;
}

@media (hover: hover) and (pointer: fine) {
  .loan-link:hover {
    text-decoration-color: currentColor;
  }
}

.split-list {
  list-style: none;
  margin: var(--space-1) 0 calc(-1 * var(--space-1));
  padding: 0;
}

.split-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: center;
  gap: var(--space-3);
  border-top: 1px solid var(--border);
  padding: var(--space-1) 0;
  font-size: 0.9375rem;
  line-height: 1.25rem;
}

.split-list .loan-link {
  padding: 0.625rem 0;
  margin: calc(-1 * var(--space-1)) 0;
  display: inline-flex;
  align-items: center;
}

.split-value {
  display: grid;
  justify-items: end;
  gap: 3px;
  white-space: nowrap;
}

.split-value strong {
  font-weight: 700;
  color: var(--text);
}

.split-value .pays-off-pill {
  margin-left: 0;
  padding: 1px 7px;
  font-size: 0.6875rem;
}

.step-parts {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4375rem;
  margin-top: 2px;
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
  font-size: 0.84375rem;
  line-height: 1.25rem;
  font-weight: 600;
  color: var(--text-secondary);
}

.step-parts b {
  color: var(--savings-text);
  font-weight: 800;
}
</style>
