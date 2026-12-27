<script setup lang="ts">
import { currentLoan } from '../domain/currentLoan'
import { vZeroOnFocus } from '../directives/zeroOnFocus'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { addMonths, today } from '../domain/dates'
import { projectLoan, type Loan } from '../domain/loan'
import { suggestMonthlyPayment } from '../domain/paymentSuggestion'
import { money } from '../format'
import { paymentWarning } from '../domain/paymentWarning'
import { createExampleLoan, validateLoanForm, type FormErrors, type LoanFormValues } from '../domain/loanForm'

const props = defineProps<{
  initialLoan?: Loan | null
  fromExample?: boolean
}>()
const emit = defineEmits<{ submit: [loan: Loan, fromExample: boolean, addAnother: boolean]; cancel: [] }>()

function emptyValues(): LoanFormValues {
  const date = today()
  return {
    name: '',
    type: 'unsubsidized',
    principal: '',
    accruedInterest: '0',
    annualRate: '',
    monthlyPayment: '',
    balanceDate: date,
    nextPaymentDate: addMonths(date, 1),
  }
}

const initialNextPaymentDate = props.initialLoan ? currentLoan(props.initialLoan, today()).nextPaymentDate : null
const initialValues: LoanFormValues = props.initialLoan ? {
  name: props.initialLoan.name,
  type: props.initialLoan.type,
  principal: (props.initialLoan.principalCents / 100).toFixed(2),
  accruedInterest: (props.initialLoan.accruedInterestCents / 100).toFixed(2),
  annualRate: String(props.initialLoan.annualRatePercent),
  monthlyPayment: (props.initialLoan.monthlyPaymentCents / 100).toFixed(2),
  balanceDate: today(),
  nextPaymentDate: initialNextPaymentDate!,
} : emptyValues()
const values = reactive<LoanFormValues>(initialValues)
const errors = ref<FormErrors>({})
const timingOpen = ref(false)
const form = ref<HTMLFormElement | null>(null)
const savedValues = ref<string | null>(props.initialLoan ? JSON.stringify(values) : null)
const exampleLoaded = ref(props.fromExample ?? false)
const hasChanges = computed(() => savedValues.value !== null && savedValues.value !== JSON.stringify(values))

function formValuesForValidation(date = today()): LoanFormValues {
  const untouchedExistingDate = !!props.initialLoan && values.nextPaymentDate === initialNextPaymentDate
  return {
    ...values,
    balanceDate: date,
    nextPaymentDate: untouchedExistingDate && props.initialLoan
      ? currentLoan(props.initialLoan, date).nextPaymentDate
      : values.nextPaymentDate,
  }
}

const minimumWarning = computed(() => {
  const { loan } = validateLoanForm(formValuesForValidation())
  return loan ? paymentWarning(projectLoan(loan)) : null
})

const suggestion = computed(() => {
  const { loan } = validateLoanForm(formValuesForValidation())
  return minimumWarning.value && loan ? suggestMonthlyPayment(loan) : null
})

watch(values, () => {
  if (!Object.keys(errors.value).length) return
  const { errors: nextErrors } = validateLoanForm(formValuesForValidation())
  const remaining: FormErrors = {}
  for (const key of Object.keys(errors.value) as (keyof LoanFormValues)[]) {
    if (nextErrors[key]) remaining[key] = nextErrors[key]
  }
  errors.value = remaining
})

function useSuggestion() {
  if (suggestion.value) values.monthlyPayment = (suggestion.value.amountCents / 100).toFixed(2)
}

async function submit(addAnother = false) {
  const date = today()
  const untouchedExistingDate = !!props.initialLoan && values.nextPaymentDate === initialNextPaymentDate
  const result = validateLoanForm(formValuesForValidation(date))
  errors.value = result.errors
  if (!result.loan) {
    if (result.errors.nextPaymentDate || result.errors.balanceDate) timingOpen.value = true
    await nextTick()
    form.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }
  const loanToSave: Loan = untouchedExistingDate && props.initialLoan
    ? { ...result.loan, balanceDate: props.initialLoan.balanceDate, nextPaymentDate: props.initialLoan.nextPaymentDate }
    : result.loan
  const isExample = props.initialLoan ? false : exampleLoaded.value
  if (addAnother && !props.initialLoan) {
    emit('submit', loanToSave, isExample, true)
    Object.assign(values, emptyValues())
    errors.value = {}
    timingOpen.value = false
    savedValues.value = null
    exampleLoaded.value = false
    await nextTick()
    form.value?.querySelector<HTMLInputElement>('#loan-name')?.focus()
    return
  }
  savedValues.value = JSON.stringify(values)
  emit('submit', loanToSave, isExample, false)
}

function useExample() {
  const example = createExampleLoan(today())
  Object.assign(values, {
    name: example.name,
    type: example.type,
    principal: String(example.principalCents / 100),
    accruedInterest: String(example.accruedInterestCents / 100),
    annualRate: String(example.annualRatePercent),
    monthlyPayment: String(example.monthlyPaymentCents / 100),
    balanceDate: example.balanceDate,
    nextPaymentDate: example.nextPaymentDate,
  } satisfies LoanFormValues)
  exampleLoaded.value = true
  void submit()
}
</script>

<template>
  <section class="panel loan-panel" aria-labelledby="loan-details-heading">
    <div class="panel-heading">
      <div>
        <h2 id="loan-details-heading">{{ initialLoan ? 'Edit loan' : 'Add a loan' }} <small v-if="exampleLoaded">Example</small></h2>
      </div>
    </div>
    <button v-if="!initialLoan" class="example-button" type="button" @click="useExample">Try an example <span aria-hidden="true">↗</span></button>

    <form ref="form" novalidate @submit.prevent="submit(false)">
      <div class="field">
        <label for="loan-name">Loan name</label>
        <input
          id="loan-name"
          v-model="values.name"
          name="name"
          type="text"
          placeholder="e.g. Direct Loan 01"
          maxlength="80"
          required
          :aria-invalid="!!errors.name"
          :aria-describedby="errors.name ? 'name-error' : undefined"
        />
        <p v-if="errors.name" id="name-error" class="field-error">{{ errors.name }}</p>
      </div>

      <div class="field">
        <label for="loan-type">Federal loan type</label>
        <select
          id="loan-type"
          v-model="values.type"
          name="type"
          :aria-invalid="!!errors.type"
        >
          <option value="unsubsidized">Direct Unsubsidized</option>
          <option value="subsidized">Direct Subsidized</option>
        </select>
        <p v-if="errors.type" class="field-error">{{ errors.type }}</p>
      </div>

      <div class="field-row">
        <div class="field">
          <label for="principal">Unpaid principal</label>
          <div class="input-affix">
            <span aria-hidden="true">$</span>
            <input
              id="principal"
              v-model="values.principal"
              v-zero-on-focus
              name="principal"
              type="text"
              inputmode="decimal"
              placeholder="18000.00"
              required
              :aria-invalid="!!errors.principal"
              :aria-describedby="errors.principal ? 'principal-error' : undefined"
            />
          </div>
          <p v-if="errors.principal" id="principal-error" class="field-error">{{ errors.principal }}</p>
        </div>
        <div class="field">
          <label for="accrued-interest">Unpaid interest</label>
          <div class="input-affix">
            <span aria-hidden="true">$</span>
            <input
              id="accrued-interest"
              v-model="values.accruedInterest"
              v-zero-on-focus
              name="accruedInterest"
              type="text"
              inputmode="decimal"
              required
              :aria-invalid="!!errors.accruedInterest"
              :aria-describedby="errors.accruedInterest ? 'interest-error' : undefined"
            />
          </div>
          <p v-if="errors.accruedInterest" id="interest-error" class="field-error">{{ errors.accruedInterest }}</p>
        </div>
      </div>

      <div class="field-row">
        <div class="field">
          <label for="annual-rate">Fixed interest rate</label>
          <div class="input-affix suffix">
            <input
              id="annual-rate"
              v-model="values.annualRate"
              v-zero-on-focus
              name="annualRate"
              type="text"
              inputmode="decimal"
              placeholder="5.5"
              required
              :aria-invalid="!!errors.annualRate"
              :aria-describedby="errors.annualRate ? 'rate-error' : undefined"
            />
            <span aria-hidden="true">%</span>
          </div>
          <p v-if="errors.annualRate" id="rate-error" class="field-error">{{ errors.annualRate }}</p>
        </div>
        <div class="field">
          <label for="monthly-payment">Monthly minimum</label>
          <div class="input-affix">
            <span aria-hidden="true">$</span>
            <input
              id="monthly-payment"
              v-model="values.monthlyPayment"
              v-zero-on-focus
              name="monthlyPayment"
              type="text"
              inputmode="decimal"
              placeholder="200.00"
              required
              :class="{ 'payment-warning': minimumWarning }"
              :aria-invalid="!!errors.monthlyPayment"
              :aria-describedby="errors.monthlyPayment ? 'payment-error' : minimumWarning ? 'payment-warning' : undefined"
            />
          </div>
          <p v-if="errors.monthlyPayment" id="payment-error" class="field-error">{{ errors.monthlyPayment }}</p>
          <div v-if="minimumWarning && !errors.monthlyPayment" id="payment-warning" class="payment-warning-text" role="status">
            <strong>{{ minimumWarning.title }}</strong>
            <p class="payment-warning-detail">{{ minimumWarning.detail }}</p>
            <button v-if="suggestion" class="suggest-payment" type="button" @click="useSuggestion">{{ suggestion.tenYear ? '10-year plan:' : 'Try' }} {{ money(suggestion.amountCents) }}/month</button>
            <p v-else>Check the balance and payment dates.</p>
          </div>
        </div>
      </div>

      <details class="timing-details" :open="timingOpen" @toggle="timingOpen = ($event.target as HTMLDetailsElement).open">
        <summary>Payment timing (optional)</summary>
        <div class="field date-field">
          <label for="next-payment-date">Next payment</label>
          <input
            id="next-payment-date"
            v-model="values.nextPaymentDate"
            name="nextPaymentDate"
            type="date"
            :min="values.balanceDate || '1900-01-01'"
            max="2100-12-31"
            required
            :aria-invalid="!!errors.nextPaymentDate"
            :aria-describedby="errors.nextPaymentDate ? 'next-date-error' : 'balance-date-help'"
          />
          <p id="balance-date-help" class="field-hint">Forecasts start today automatically. Enter your current balances.</p>
          <p v-if="errors.nextPaymentDate" id="next-date-error" class="field-error">{{ errors.nextPaymentDate }}</p>
        </div>
      </details>

      <p v-if="Object.keys(errors).length" class="form-message field-error" role="alert">Check the highlighted fields to calculate your estimate.</p>
      <p v-else-if="hasChanges" class="form-message" role="status">You have changes. Update to refresh your estimate.</p>
      <div class="form-actions">
        <button class="primary-button" type="submit">{{ initialLoan ? 'Update loan' : 'Add loan' }} <span aria-hidden="true">→</span></button>
        <button v-if="!initialLoan" class="secondary-button" type="button" @click="submit(true)">Save &amp; add another</button>
        <button class="text-button" type="button" @click="emit('cancel')">Cancel</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.loan-panel { padding: var(--space-4); border: 0; box-shadow: none; }
.panel-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.panel-heading small { margin-left: var(--space-2); font-size: var(--font-xs); font-weight: 400; color: var(--text-muted); }
.panel-heading { padding-right: var(--space-9); }
.example-button { color: var(--text-link); background: var(--surface-muted); width: 100%; padding: var(--space-3); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); font-size: var(--font-sm); font-weight: 600; text-align: left; display: flex; justify-content: space-between; gap: var(--space-2); }
.example-button:hover { background: var(--surface-muted); }
form { margin-top: var(--space-4); }
.field { min-width: 0; margin-bottom: var(--space-4); }
.field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-3); }
label { display: block; margin-bottom: var(--space-2); font-size: var(--font-sm); font-weight: 650; }
input, select { width: 100%; min-width: 0; min-height: 2.75rem; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--surface); color: var(--text); padding: 0.7rem var(--space-3); font: inherit; font-size: var(--font-sm); }
select { padding-right: var(--space-5); }
input::placeholder { color: var(--text-placeholder); opacity: 1; }
input.payment-warning, input[aria-invalid='true'], select[aria-invalid='true'] { border-color: var(--danger); }
.input-affix { position: relative; }
.input-affix > span { position: absolute; top: 50%; left: var(--space-3); transform: translateY(-50%); color: var(--text-muted); font-size: var(--font-sm); pointer-events: none; }
.input-affix input { padding-left: 1.7rem; }
.suffix input { padding-left: var(--space-3); padding-right: 1.8rem; }
.suffix > span { left: auto; right: var(--space-3); }
.field-hint { margin: var(--space-2) 0 0; color: var(--text-muted); font-size: var(--font-sm); line-height: 1.6; }
.field-error { color: var(--danger); font-size: var(--font-sm); line-height: 1.6; margin: var(--space-2) 0 0; }
.timing-details { margin-bottom: var(--space-4); }
.timing-details summary { cursor: pointer; display: flex; align-items: center; gap: var(--space-2); min-height: var(--size-touch-target); font-size: var(--font-sm); font-weight: 600; color: var(--text-secondary); }
.timing-details[open] summary { margin-bottom: var(--space-2); }
.date-field input { padding-inline: var(--space-2); font-size: var(--font-xs); }
/* Keep Safari's native date control inside its cell, including padding. */
.date-field input[type='date'] {
  appearance: none;
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
}
.date-field input::-webkit-date-and-time-value { min-width: 0; text-align: left; }
.date-field input::-webkit-datetime-edit { min-width: 0; padding: 0; }
.form-message { margin: 0 0 var(--space-3); font-size: var(--font-xs); line-height: 1.6; }
.form-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.primary-button { flex: 1 1 10rem; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.secondary-button { border: 1px solid var(--border-strong); border-radius: var(--radius-sm); padding: 0.75rem var(--space-3); background: var(--surface); color: var(--text); font-size: var(--font-sm); font-weight: 600; min-height: var(--size-touch-target); }
.secondary-button:hover { background: var(--surface-muted); }
@media (max-width: 60rem) {
  /* iOS Safari zooms focused fields when their text is smaller than 16px. */
  input, select, .date-field input { font-size: var(--font-md); }
}
.payment-warning-text { margin-top: var(--space-2); font-size: var(--font-sm); color: var(--danger); line-height: 1.5; }
.payment-warning-text p { margin: var(--space-1) 0 0; }
.payment-warning-detail { color: var(--text-secondary); font-size: var(--font-xs); }
.example-button { margin-top: var(--space-3); }
@media (max-width: 35rem) { .field-row { grid-template-columns: 1fr; } }
.suggest-payment { display: block; min-height: var(--size-touch-target); border: 0; padding: var(--space-1) 0; background: transparent; color: var(--text-link); font-size: var(--font-sm); text-decoration: underline; text-underline-offset: 0.2em; }
</style>
