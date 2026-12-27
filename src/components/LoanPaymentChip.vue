<script setup lang="ts">
import { vZeroOnFocus } from '../directives/zeroOnFocus'
import { computed, ref, useId, watch } from 'vue'
import { parseMoney } from '../domain/loanForm'
import type { LoanRecord } from '../domain/portfolio'
import { money } from '../format'
import { projectLoan } from '../domain/loan'
import { suggestMonthlyPayment } from '../domain/paymentSuggestion'
import { paymentWarning } from '../domain/paymentWarning'

const props = defineProps<{
  loan: LoanRecord
  hidden?: boolean
  ordinal?: number
  highlighted?: boolean
  isTarget?: boolean
}>()
const emit = defineEmits<{ payment: [cents: number] }>()
const id = useId()
const input = ref<HTMLInputElement | null>(null)
const amount = ref((props.loan.monthlyPaymentCents / 100).toFixed(2))
const cents = computed(() => parseMoney(amount.value))
const invalid = computed(() => cents.value === null)

const minimumWarning = computed(() => cents.value === null ? null
  : paymentWarning(projectLoan({ ...props.loan, monthlyPaymentCents: cents.value })))

const suggestion = computed(() => minimumWarning.value ? suggestMonthlyPayment(props.loan) : null)

watch(() => props.loan.monthlyPaymentCents, (value) => {
  if (parseMoney(amount.value) !== value) amount.value = (value / 100).toFixed(2)
})

function useSuggestion() {
  const amountCents = suggestion.value?.amountCents
  if (amountCents === undefined) return
  amount.value = (amountCents / 100).toFixed(2)
  emit('payment', amountCents)
}

function updateDraft(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return
  amount.value = event.target.value
}

function commitPayment() {
  if (!invalid.value && cents.value !== null && cents.value !== props.loan.monthlyPaymentCents) {
    emit('payment', cents.value)
  }
}

function commitOnEnter() {
  if (invalid.value) return
  if (document.activeElement === input.value) input.value?.blur()
  else commitPayment()
}

function cancelDraft() {
  const saved = (props.loan.monthlyPaymentCents / 100).toFixed(2)
  amount.value = saved
  if (input.value) input.value.value = saved
  input.value?.blur()
}
</script>

<template>
  <div
    class="loan-chip"
    :class="{ hidden, 'is-target': isTarget, highlighted, 'has-large-payment': amount.length >= 8 }"
    :data-chip-id="loan.id"
  >
    <div class="chip-name" :title="ordinal ? `${loan.name} #${ordinal}` : loan.name">
      <div class="chip-title" :data-loan-heading="loan.id" tabindex="-1">
        <span class="loan-name">{{ loan.name }}<span v-if="ordinal" class="loan-ordinal"> #{{ ordinal }}</span></span>
        <span v-if="hidden" class="hidden-badge">Hidden</span>
      </div>
      <span class="chip-facts"><span class="chip-balance"><strong>{{ money(loan.principalCents + loan.accruedInterestCents) }}</strong></span><span class="chip-rate">{{ loan.annualRatePercent }}%</span></span>
      <span v-if="loan.fromExample" class="sr-only">From example</span>
    </div>
    <slot name="actions" />
    <div class="chip-payment" :class="{ 'large-payment': amount.length >= 8 }">
      <label class="sr-only" :for="`${id}-payment`">Min. / month</label>
      <div class="payment-input"><span aria-hidden="true">$</span><input :id="`${id}-payment`" ref="input" v-zero-on-focus :value="amount" type="text" inputmode="decimal" :aria-label="`Monthly minimum for ${loan.name}`" :class="{ 'payment-warning': minimumWarning }" :aria-invalid="invalid" :aria-describedby="invalid ? `${id}-error` : minimumWarning ? `${id}-warning` : 'loan-payment-help'" @input="updateDraft" @blur="commitPayment" @keydown.enter.prevent="commitOnEnter" @keydown.escape.prevent="cancelDraft" /><span class="per-month" aria-hidden="true">/mo</span></div>
    </div>
    <p v-if="invalid" :id="`${id}-error`" class="field-error" role="status">Use $0–$10,000,000, up to 2 decimals. Estimate uses the last valid minimum.</p>
    <div v-if="minimumWarning" :id="`${id}-warning`" class="minimum-warning">
      <span>{{ minimumWarning.title }}</span>
      <button v-if="suggestion" class="suggest-payment" type="button" :aria-label="`Use ${money(suggestion.amountCents)} per month for ${loan.name}${suggestion.tenYear ? ', a 10-year payoff estimate' : ''}`" @click="useSuggestion">{{ suggestion.tenYear ? '10-year plan:' : 'Try' }} {{ money(suggestion.amountCents) }}/mo</button>
      <span v-else>Check the balance and payment dates.</span>
      <p class="minimum-warning-detail">{{ minimumWarning.detail }}</p>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.loan-chip {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
  padding: 14px;
  background: var(--surface);
  border: 1.5px solid transparent;
  border-radius: var(--radius-md);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.loan-chip.is-target {
  border-color: var(--highlight-background);
}

.loan-chip.highlighted {
  box-shadow: 0 0 0 3px var(--focus);
}

.loan-chip.hidden { opacity: 0.85; }
.loan-chip.hidden:focus-within, .loan-chip.hidden:hover { opacity: 1; }
.chip-name { grid-column: 1; grid-row: 1; min-width: 0; min-height: var(--size-touch-target); padding: 0; border: 0; background: transparent; color: var(--text); text-align: left; }
.chip-title { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); border-radius: 4px; }
.loan-name { display: block; white-space: normal; overflow-wrap: anywhere; font-size: var(--font-sm); font-weight: 600; color: var(--text-link); }
.loan-ordinal { color: var(--text-muted); font-weight: 500; }
.hidden-badge { display: inline-flex; align-items: center; padding: 2px 7px; border: 1px solid var(--border-strong); border-radius: var(--radius-full); background: var(--surface-muted); color: var(--text-secondary); font-size: 0.6875rem; font-weight: 600; line-height: 1.2; }
.chip-facts { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 var(--space-2); margin-top: var(--space-1); }
.chip-balance strong { font-size: var(--font-sm); font-weight: 600; font-variant-numeric: tabular-nums; }
.chip-rate { font-size: var(--font-xs); color: var(--text-secondary); }
.chip-payment { grid-column: 1; grid-row: 2; width: min(8rem, 100%); min-width: 0; margin-top: 4px; }
label { display: block; font-size: var(--font-xs); color: var(--text-secondary); margin-bottom: var(--space-1); }
.payment-input { position: relative; }
.payment-input span { position: absolute; left: var(--space-2); top: 50%; transform: translateY(-50%); color: var(--text-secondary); font-size: var(--font-xs); pointer-events: none; }
input { width: 100%; min-height: var(--size-touch-target); padding: var(--space-2) 1.65rem var(--space-2) 1.25rem; background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); font-size: var(--font-md); font-variant-numeric: tabular-nums; }
.payment-input .per-month { left: auto; right: var(--space-1); font-size: 0.65rem; }
input.payment-warning, input[aria-invalid='true'] { border-color: var(--danger); }
.loan-chip :slotted(.loan-actions) { grid-column: 2; grid-row: 1; }
.loan-chip :slotted(.allocation-tags) { grid-column: 2; grid-row: 2; justify-content: flex-end; }
.loan-chip :slotted(.remove-confirmation), .minimum-warning, .field-error { grid-column: 1 / -1; }
.minimum-warning { display: flex; align-items: center; flex-wrap: wrap; gap: 0 var(--space-2); color: var(--danger); font-size: var(--font-xs); }
.minimum-warning-detail { flex: 1 0 100%; margin: var(--space-1) 0 0; color: var(--text-secondary); line-height: 1.5; }
.suggest-payment { min-height: 2rem; padding: var(--space-1) 0; border: 0; background: transparent; color: var(--text-link); font-size: var(--font-xs); text-decoration: underline; text-underline-offset: 0.2em; }
@media (any-pointer: coarse), (max-width: 45.999rem) {
  .suggest-payment { min-height: var(--size-touch-target); display: inline-flex; align-items: center; }
}
.field-error { margin: 0; color: var(--danger); font-size: var(--font-xs); line-height: 1.5; }
.chip-payment.large-payment { grid-column: 1 / -1; grid-row: 2; width: min(16rem, 100%); }
.has-large-payment :slotted(.allocation-tags) { grid-column: 1 / -1; grid-row: 3; justify-content: flex-start; }

@container loans (max-width: 37.5rem) {
  .chip-payment.large-payment { grid-row: 3; }
  .chip-name { grid-column: 1 / -1; }
  .loan-chip :slotted(.loan-actions) { grid-row: 2; }
  .loan-chip :slotted(.allocation-tags) { grid-column: 1 / -1; grid-row: 3; justify-content: flex-start; }
  .has-large-payment :slotted(.allocation-tags) { grid-row: 4; }
}
</style>
