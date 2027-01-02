<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { vZeroOnFocus } from '../directives/zeroOnFocus'
import type { LoanFreshness } from '../domain/balanceFreshness'
import { currentLoan } from '../domain/currentLoan'
import { addMonths, effectiveDueDay, parseDate, today } from '../domain/dates'
import { projectLoan, type Loan } from '../domain/loan'
import {
  estimateLoanPaymentGuidance,
  parseMoney,
  validateLoanForm,
  type FormErrors,
  type LoanFormValues,
} from '../domain/loanForm'
import { paymentWarning } from '../domain/paymentWarning'
import { formatDate, money } from '../format'

const props = defineProps<{
  initialLoan?: Loan | null
  fromExample?: boolean
  currentDate?: string
  freshness?: LoanFreshness | null
  embedded?: boolean
}>()
const emit = defineEmits<{
  submit: [loan: Loan, addAnother: boolean]
  example: []
  cancel: []
  remove: []
}>()

const effectiveToday = computed(() => props.currentDate ?? today())

function emptyValues(date = effectiveToday.value): LoanFormValues {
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

const initialRebasedNextDate = computed(() =>
  props.initialLoan ? currentLoan(props.initialLoan, effectiveToday.value).nextPaymentDate : null,
)
const initialDueDay = computed(() =>
  props.initialLoan ? effectiveDueDay(props.initialLoan) : null,
)

const initialValues: LoanFormValues = props.initialLoan ? {
  name: props.initialLoan.name,
  type: props.initialLoan.type,
  principal: (props.initialLoan.principalCents / 100).toFixed(2),
  accruedInterest: (props.initialLoan.accruedInterestCents / 100).toFixed(2),
  annualRate: String(props.initialLoan.annualRatePercent),
  monthlyPayment: (props.initialLoan.monthlyPaymentCents / 100).toFixed(2),
  balanceDate: effectiveToday.value,
  nextPaymentDate: initialRebasedNextDate.value!,
} : emptyValues()

const values = reactive<LoanFormValues>(initialValues)
const errors = ref<FormErrors>({})
const timingOpen = ref(false)
const noMinimumOpen = ref(false)
const dateEdited = ref(false)
const useClampedDay = ref(false)
const clampedOverrideDay = ref<number | null>(null)
const clampedOverrideAnchorDate = ref<string | null>(null)
const balancesConfirmed = ref(false)
const confirmingRemoval = ref(false)
const form = ref<HTMLFormElement | null>(null)

// Keep untouched nextPaymentDate fresh if the editor stays open across midnight.
watch(effectiveToday, (nextToday) => {
  if (!props.initialLoan || dateEdited.value) return
  values.nextPaymentDate = resolveNextPaymentDate(nextToday)
  values.balanceDate = nextToday
})

watch(useClampedDay, (checked) => {
  if (checked && displayedDay.value !== null) {
    clampedOverrideDay.value = displayedDay.value
    clampedOverrideAnchorDate.value = values.nextPaymentDate
  } else {
    clampedOverrideDay.value = null
    clampedOverrideAnchorDate.value = null
    if (!dateEdited.value && initialRebasedNextDate.value) {
      values.nextPaymentDate = initialRebasedNextDate.value
    }
  }
})

const displayedDay = computed(() => parseDate(values.nextPaymentDate)?.getUTCDate() ?? null)
const isClampedDueDay = computed(() =>
  !!props.initialLoan
  && !dateEdited.value
  && initialDueDay.value !== null
  && displayedDay.value !== null
  && initialDueDay.value > displayedDay.value,
)

function ordinalDay(day: number): string {
  const mod100 = day % 100
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`
  const mod10 = day % 10
  if (mod10 === 1) return `${day}st`
  if (mod10 === 2) return `${day}nd`
  if (mod10 === 3) return `${day}rd`
  return `${day}th`
}

function previewDueDay(): number | undefined {
  if (!props.initialLoan) return undefined
  if (dateEdited.value) return parseDate(values.nextPaymentDate)?.getUTCDate()
  if (useClampedDay.value) return clampedOverrideDay.value ?? parseDate(values.nextPaymentDate)?.getUTCDate()
  return initialDueDay.value ?? undefined
}

function resolveNextPaymentDate(date: string): string {
  if (!props.initialLoan || dateEdited.value) return values.nextPaymentDate
  if (useClampedDay.value && clampedOverrideDay.value && clampedOverrideAnchorDate.value) {
    return currentLoan(
      { nextPaymentDate: clampedOverrideAnchorDate.value, dueDay: clampedOverrideDay.value },
      date,
    ).nextPaymentDate
  }
  return currentLoan(props.initialLoan, date).nextPaymentDate
}

function formValuesForValidation(date = effectiveToday.value): LoanFormValues {
  return {
    ...values,
    balanceDate: date,
    nextPaymentDate: resolveNextPaymentDate(date),
  }
}

const validatedLoan = computed(() => {
  const nextValues = formValuesForValidation()
  return validateLoanForm(nextValues, {
    minNextPaymentDate: dateEdited.value ? effectiveToday.value : undefined,
    dueDay: previewDueDay(),
  }).loan
})

const guidance = computed(() =>
  estimateLoanPaymentGuidance(formValuesForValidation(), previewDueDay()),
)
const validatedProjection = computed(() => validatedLoan.value ? projectLoan(validatedLoan.value) : null)
const minimumWarning = computed(() => validatedProjection.value ? paymentWarning(validatedProjection.value) : null)

const balancesEdited = computed(() => {
  if (!props.initialLoan) return false
  const principalCents = parseMoney(values.principal)
  const accruedInterestCents = parseMoney(values.accruedInterest)
  return (principalCents !== null && principalCents !== props.initialLoan.principalCents)
    || (accruedInterestCents !== null && accruedInterestCents !== props.initialLoan.accruedInterestCents)
})

watch(balancesEdited, (edited) => {
  if (edited) balancesConfirmed.value = false
})

watch(values, () => {
  if (!Object.keys(errors.value).length) return
  const { errors: nextErrors } = validateLoanForm(formValuesForValidation(), {
    minNextPaymentDate: dateEdited.value ? effectiveToday.value : undefined,
    dueDay: previewDueDay(),
  })
  const remaining: FormErrors = {}
  for (const key of Object.keys(errors.value) as (keyof LoanFormValues)[]) {
    if (nextErrors[key]) remaining[key] = nextErrors[key]
  }
  errors.value = remaining
})

function onNextPaymentInput() {
  dateEdited.value = !props.initialLoan || values.nextPaymentDate !== initialRebasedNextDate.value
  if (dateEdited.value) useClampedDay.value = false
}

function applyZeroMinimum() {
  values.monthlyPayment = '0.00'
}

async function submit(addAnother = false) {
  const submitToday = today()
  const scheduleEdited = dateEdited.value || useClampedDay.value
  const overrideDay = useClampedDay.value ? (clampedOverrideDay.value ?? parseDate(values.nextPaymentDate)?.getUTCDate() ?? null) : null
  const refreshBalances = !!props.initialLoan && (balancesEdited.value || balancesConfirmed.value)

  const targetBalanceDate = !props.initialLoan
    ? submitToday
    : refreshBalances
      ? submitToday
      : props.initialLoan.balanceDate

  const targetNextPaymentDate = resolveNextPaymentDate(submitToday)

  const targetDueDay = !props.initialLoan
    ? parseDate(targetNextPaymentDate)?.getUTCDate()
    : dateEdited.value
      ? parseDate(targetNextPaymentDate)?.getUTCDate()
      : useClampedDay.value
        ? (overrideDay ?? parseDate(targetNextPaymentDate)?.getUTCDate())
        : effectiveDueDay(props.initialLoan)

  const validationValues: LoanFormValues = {
    ...values,
    balanceDate: targetBalanceDate,
    nextPaymentDate: targetNextPaymentDate,
  }

  const result = validateLoanForm(validationValues, {
    minNextPaymentDate: dateEdited.value ? submitToday : undefined,
    dueDay: targetDueDay,
  })
  errors.value = result.errors
  if (!result.loan) {
    if (result.errors.nextPaymentDate || result.errors.balanceDate) timingOpen.value = true
    await nextTick()
    form.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    return
  }

  let loanToSave: Loan = result.loan
  if (props.initialLoan) {
    if (!refreshBalances && !scheduleEdited) {
      // Case 3: Only name/type/rate/minimum changed — preserve original balanceDate, nextPaymentDate & dueDay.
      loanToSave = {
        ...result.loan,
        balanceDate: props.initialLoan.balanceDate,
        nextPaymentDate: props.initialLoan.nextPaymentDate,
        dueDay: effectiveDueDay(props.initialLoan),
      }
    } else if (refreshBalances && !scheduleEdited) {
      // Cases 1 & 2: Balances edited or explicitly confirmed — stamp today & keep nominal dueDay.
      loanToSave = {
        ...result.loan,
        balanceDate: submitToday,
        nextPaymentDate: targetNextPaymentDate,
        dueDay: effectiveDueDay(props.initialLoan),
      }
    } else {
      // Cases 4 & 5: Explicit schedule edit or clamped-day override.
      loanToSave = {
        ...result.loan,
        balanceDate: targetBalanceDate,
        nextPaymentDate: targetNextPaymentDate,
        dueDay: targetDueDay ?? parseDate(targetNextPaymentDate)!.getUTCDate(),
      }
    }
  }

  if (addAnother && !props.initialLoan) {
    emit('submit', loanToSave, true)
    Object.assign(values, emptyValues(submitToday))
    errors.value = {}
    timingOpen.value = false
    noMinimumOpen.value = false
    dateEdited.value = false
    useClampedDay.value = false
    balancesConfirmed.value = false
    await nextTick()
    form.value?.querySelector<HTMLInputElement>('#loan-name')?.focus()
    return
  }
  balancesConfirmed.value = false
  useClampedDay.value = false
  emit('submit', loanToSave, false)
}

async function openRemovalConfirmation() {
  confirmingRemoval.value = true
  await nextTick()
  form.value?.querySelector<HTMLButtonElement>('[data-testid="cancel-remove-loan"]')?.focus()
}

async function cancelRemoval() {
  confirmingRemoval.value = false
  await nextTick()
  form.value?.querySelector<HTMLButtonElement>('[data-testid="request-remove-loan"]')?.focus()
}
</script>

<template>
  <section class="panel loan-panel" :class="{ 'is-embedded': embedded }" aria-labelledby="loan-details-heading">
    <div v-if="!embedded" class="panel-heading">
      <div>
        <h2 id="loan-details-heading">{{ initialLoan ? 'Edit loan' : 'Add a loan' }} <small v-if="fromExample">Example</small></h2>
      </div>
    </div>
    <button v-if="!initialLoan" class="example-button" type="button" @click="emit('example')">Try example loans <span aria-hidden="true">↗</span></button>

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

      <fieldset class="field loan-type-field">
        <legend>Federal loan type</legend>
        <div class="loan-type-toggle" :class="{ 'has-error': !!errors.type }">
          <label
            class="loan-type-option"
            :class="{ selected: values.type === 'unsubsidized' }"
          >
            <input
              v-model="values.type"
              class="loan-type-input"
              type="radio"
              name="type"
              value="unsubsidized"
              :aria-invalid="!!errors.type"
              :aria-describedby="errors.type ? 'type-error' : undefined"
              data-testid="loan-type-unsubsidized"
            />
            <span>Direct Unsubsidized</span>
          </label>
          <label
            class="loan-type-option"
            :class="{ selected: values.type === 'subsidized' }"
          >
            <input
              v-model="values.type"
              class="loan-type-input"
              type="radio"
              name="type"
              value="subsidized"
              :aria-invalid="!!errors.type"
              :aria-describedby="errors.type ? 'type-error' : undefined"
              data-testid="loan-type-subsidized"
            />
            <span>Direct Subsidized</span>
          </label>
        </div>
        <p v-if="errors.type" id="type-error" class="field-error">{{ errors.type }}</p>
      </fieldset>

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
          <div class="field-label-row">
            <label for="monthly-payment">Monthly minimum</label>
            <button
              class="no-minimum-toggle"
              type="button"
              :aria-expanded="noMinimumOpen"
              data-testid="no-minimum-toggle"
              @click="noMinimumOpen = !noMinimumOpen"
            >
              No minimum?
            </button>
          </div>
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

          <div v-if="noMinimumOpen" class="no-minimum-drawer" data-testid="no-minimum-drawer">
            <button
              class="zero-minimum-button"
              type="button"
              data-testid="use-zero-minimum"
              @click="applyZeroMinimum"
            >
              <strong>$0/mo</strong>
              <span>No payment currently required (paused or IDR)</span>
            </button>
            <p v-if="guidance?.suggestion" class="guidance-note" data-testid="pace-guidance">
              <template v-if="guidance.suggestion.tenYear">
                About <strong>{{ money(guidance.suggestion.amountCents) }}/mo</strong> pays this loan off in 10 years — try extra payments in Plan.
              </template>
              <template v-else>
                Try <strong>{{ money(guidance.suggestion.amountCents) }}/mo</strong> in Plan to reach a complete payoff estimate.
              </template>
            </p>
            <p v-if="guidance" class="guidance-note">
              <template v-if="guidance.zeroInterest">
                No new interest accrues at 0% APR or $0 principal, so a $0 payment keeps the balance unchanged.
              </template>
              <template v-else-if="guidance.isMonthlyEstimate">
                Monthly interest is about {{ money(guidance.firstPeriodInterestCents) }}/mo. A temporary pause can end later.
              </template>
              <template v-else>
                First period interest is about {{ money(guidance.firstPeriodInterestCents) }}. A temporary pause can end later.
              </template>
            </p>
            <p v-else class="guidance-note">
              Enter your balance and interest rate above to see a 10-year payoff estimate.
            </p>
          </div>

          <div v-if="minimumWarning && !errors.monthlyPayment" id="payment-warning" class="payment-warning-text" role="status">
            <strong>{{ minimumWarning.title }}</strong>
            <p class="payment-warning-detail">
              <template v-if="validatedProjection?.status === 'projection-limit'">
                {{ minimumWarning.detail }}
              </template>
              <template v-else-if="guidance?.zeroInterest && validatedLoan!.monthlyPaymentCents === 0">
                At {{ money(validatedLoan!.monthlyPaymentCents) }}/mo, this estimate keeps the balance unchanged.
              </template>
              <template v-else-if="guidance && !guidance.zeroInterest">
                At {{ money(validatedLoan!.monthlyPaymentCents) }}/mo, this estimate doesn’t pay down the balance over time. Average monthly interest is about {{ money(guidance.monthlyInterestCents) }}/mo.<template v-if="!guidance.isMonthlyEstimate"> First period interest is about {{ money(guidance.firstPeriodInterestCents) }}.</template>
              </template>
              <template v-else>
                {{ minimumWarning.detail }}
              </template>
            </p>
            <p v-if="guidance?.suggestion" class="payment-warning-detail">
              <template v-if="guidance.suggestion.tenYear">
                About {{ money(guidance.suggestion.amountCents) }}/mo reaches a 10-year payoff — model extra payments in Plan.
              </template>
              <template v-else>
                Try {{ money(guidance.suggestion.amountCents) }}/mo in Plan to reach a complete payoff estimate.
              </template>
            </p>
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
            :min="effectiveToday"
            max="2100-12-31"
            required
            :aria-invalid="!!errors.nextPaymentDate"
            :aria-describedby="errors.nextPaymentDate ? 'next-date-error' : 'balance-date-help'"
            @input="onNextPaymentInput"
          />
          <p id="balance-date-help" class="field-hint">Forecasts start today using saved balances. If today’s payment already posted, enter your next unpaid due date.</p>
          <div v-if="isClampedDueDay && initialDueDay && displayedDay" class="clamped-day-box" data-testid="clamped-due-day">
            <p class="field-hint">Usually due on the <strong>{{ ordinalDay(initialDueDay) }}</strong> (adjusted to {{ formatDate(values.nextPaymentDate) }} in shorter months).</p>
            <label class="checkbox-row">
              <input v-model="useClampedDay" type="checkbox" data-testid="use-clamped-day-checkbox" />
              <span>Use the {{ ordinalDay(displayedDay) }} going forward</span>
            </label>
          </div>
          <p v-if="errors.nextPaymentDate" id="next-date-error" class="field-error">{{ errors.nextPaymentDate }}</p>
        </div>
      </details>

      <div v-if="initialLoan && freshness?.needsReview && !balancesEdited" class="freshness-row" data-testid="form-freshness-row">
        <span>
          Balances from {{ formatDate(initialLoan.balanceDate) }}<template v-if="freshness.shortAgeLabel"> ({{ freshness.shortAgeLabel }})</template>
        </span>
        <button
          class="text-button confirm-fresh-button"
          type="button"
          data-testid="confirm-balances-current"
          @click="balancesConfirmed = !balancesConfirmed"
        >
          {{ balancesConfirmed ? 'Marked current (save to apply)' : 'Balances still current' }}
        </button>
      </div>

      <p v-if="Object.keys(errors).length" class="form-message field-error" role="alert">Check the highlighted fields to calculate your estimate.</p>
      <div class="form-actions">
        <button class="form-primary-button" type="submit" data-testid="submit-loan-form">
          {{ initialLoan ? 'Update loan' : 'Add loan' }}
        </button>

        <div v-if="!initialLoan" class="form-secondary-row">
          <button
            class="form-secondary-button"
            type="button"
            data-testid="save-and-add-another"
            @click="submit(true)"
          >
            Save &amp; add another
          </button>
          <button
            class="form-secondary-button form-cancel-button"
            type="button"
            data-testid="cancel-loan-form"
            @click="emit('cancel')"
          >
            Cancel
          </button>
        </div>

        <div v-else-if="!confirmingRemoval" class="form-secondary-row">
          <button
            class="form-secondary-button form-cancel-button"
            type="button"
            data-testid="cancel-loan-form"
            @click="emit('cancel')"
          >
            Cancel
          </button>
          <button
            class="form-danger-button"
            type="button"
            data-testid="request-remove-loan"
            @click="openRemovalConfirmation"
          >
            Delete
          </button>
        </div>

        <div
          v-else
          class="remove-confirmation"
          role="group"
          :aria-label="`Confirm deletion of ${initialLoan.name}`"
        >
          <p>Delete this loan from your plan? This won’t affect your actual loan.</p>
          <div class="form-secondary-row">
            <button
              class="form-secondary-button"
              type="button"
              data-testid="cancel-remove-loan"
              @click="cancelRemoval"
            >
              Keep loan
            </button>
            <button
              class="form-danger-button"
              type="button"
              data-testid="confirm-remove-loan"
              @click="emit('remove')"
            >
              Confirm delete
            </button>
          </div>
        </div>
      </div>
    </form>
  </section>
</template>

<style scoped>
.loan-panel { padding: var(--space-4); border: 0; box-shadow: none; }
.loan-panel.is-embedded { padding: 0; }
.panel-heading { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding-right: var(--space-9); }
.panel-heading small { margin-left: var(--space-2); font-size: var(--font-xs); font-weight: 400; color: var(--text-muted); }
.example-button { color: var(--text-link); background: var(--surface-muted); width: 100%; min-height: var(--size-touch-target); padding: var(--space-3); border: 1px solid var(--border-strong); border-radius: var(--radius-control); font-size: var(--font-sm); font-weight: 600; text-align: left; display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-top: var(--space-3); touch-action: manipulation; }
.loan-panel.is-embedded .example-button { margin-top: 0; }
form { margin-top: var(--space-4); }
.loan-panel.is-embedded form:first-child { margin-top: 0; }
.field { min-width: 0; margin-bottom: var(--space-4); }
.field-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-3); align-items: start; }
.field-label-row { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); min-height: 1.25rem; margin-bottom: var(--space-2); }
.field-label-row label { margin-bottom: 0; }
label, .loan-type-field legend { display: block; padding: 0; margin-bottom: var(--space-2); font-size: var(--font-sm); font-weight: 650; line-height: 1.4; color: var(--text); }
.loan-type-field { border: 0; padding: 0; margin: 0 0 var(--space-4); }
.loan-type-toggle { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-1); padding: var(--space-1); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-muted); }
.loan-type-toggle.has-error { border-color: var(--danger); }
.loan-type-option { position: relative; display: flex; align-items: center; justify-content: center; min-height: var(--size-touch-target); margin-bottom: 0; padding: var(--space-2) var(--space-3); border: 2px solid transparent; border-radius: var(--radius-sm); background: transparent; color: var(--text-secondary); font-size: var(--font-sm); font-weight: 600; line-height: 1.25; text-align: center; cursor: pointer; touch-action: manipulation; transition: background-color 140ms ease, color 140ms ease; }
.loan-type-option.selected { background: var(--highlight-background); color: var(--highlight-text); font-weight: 650; }
@media (forced-colors: active) {
  .loan-type-option.selected { border-color: Highlight; }
}
.loan-type-option:has(> .loan-type-input:focus-visible) { outline: 3px solid var(--focus); outline-offset: 2px; }
:global(:root[data-modality='pointer']) .loan-type-option:has(> .loan-type-input:focus-visible) { outline: none; }
@media (hover: hover) and (pointer: fine) {
  .loan-type-option:not(.selected):hover { background: #e8e8e8; color: var(--text); }
}
.loan-type-input { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.no-minimum-toggle { position: relative; z-index: 1; display: inline-flex; align-items: center; min-height: 1.25rem; padding: 0; border: 0; background: transparent; color: var(--text-link); font-size: var(--font-xs); font-weight: 650; line-height: 1.4; white-space: nowrap; text-decoration: underline; text-underline-offset: 0.2em; }
.no-minimum-toggle::after { content: ''; position: absolute; inset: -12px -4px -8px; }
@media (any-pointer: coarse), (max-width: 45.999rem) {
  /* 20px button + 16px top + 8px bottom = 44px exact without overlapping #monthly-payment */
  .no-minimum-toggle::after { inset: -16px -6px -8px; }
}
/* Keep form fields at least 16px so iOS Safari never auto-zooms on focus. */
input:where(:not([type='checkbox'], [type='radio'])) { width: 100%; min-width: 0; min-height: 2.75rem; border: 1px solid var(--border-strong); border-radius: var(--radius-control); background: var(--surface); color: var(--text); padding: 0.7rem var(--space-3); font: inherit; font-size: max(16px, 1rem); }
input::placeholder { color: var(--text-placeholder); opacity: 1; }
input.payment-warning, input[aria-invalid='true'] { border-color: var(--danger); }
.input-affix { position: relative; }
.input-affix > span { position: absolute; top: 50%; left: var(--space-3); transform: translateY(-50%); color: var(--text-muted); font-size: var(--font-sm); pointer-events: none; }
.input-affix input { padding-left: 1.7rem; }
.suffix input { padding-left: var(--space-3); padding-right: 1.8rem; }
.suffix > span { left: auto; right: var(--space-3); }
.field-hint { margin: var(--space-2) 0 0; color: var(--text-muted); font-size: var(--font-xs); line-height: 1.5; }
.field-error { color: var(--danger); font-size: var(--font-sm); line-height: 1.6; margin: var(--space-2) 0 0; }
.no-minimum-drawer { margin-top: var(--space-2); padding: var(--space-3); border-radius: var(--radius-lg); background: var(--surface-muted); display: flex; flex-direction: column; gap: var(--space-2); }
.zero-minimum-button { width: 100%; min-height: var(--size-touch-target); padding: var(--space-2) var(--space-3); border: 1px solid var(--border-strong); border-radius: var(--radius-control); background: var(--surface); color: var(--text); text-align: left; display: flex; flex-direction: column; gap: 2px; font-size: var(--font-xs); }
.zero-minimum-button strong { font-size: var(--font-sm); }
.zero-minimum-button span { color: var(--text-secondary); }
.guidance-note { margin: 0; font-size: var(--font-xs); color: var(--text-secondary); line-height: 1.45; }
.guidance-note strong { color: var(--text); }
.timing-details { margin-bottom: var(--space-4); }
.timing-details summary { cursor: pointer; display: flex; align-items: center; gap: var(--space-2); min-height: var(--size-touch-target); font-size: var(--font-sm); font-weight: 600; color: var(--text-secondary); }
.timing-details[open] summary { margin-bottom: var(--space-2); }
.clamped-day-box { margin-top: var(--space-2); display: flex; flex-direction: column; gap: var(--space-2); }
.checkbox-row { display: flex; align-items: center; gap: var(--space-2); min-height: var(--size-touch-target); font-size: var(--font-xs); font-weight: 600; color: var(--text); margin: 0; }
.checkbox-row input[type='checkbox'] { width: 1.125rem; height: 1.125rem; min-height: 0; padding: 0; flex-shrink: 0; }
.freshness-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-3); font-size: var(--font-xs); color: var(--text-muted); }
.confirm-fresh-button { color: var(--text-link); font-weight: 600; }
.date-field input { padding-inline: var(--space-3); font-size: max(16px, 1rem); }
.date-field input[type='date'] { appearance: none; display: block; box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; overflow: hidden; }
.date-field input::-webkit-date-and-time-value { min-width: 0; text-align: left; }
.date-field input::-webkit-datetime-edit { min-width: 0; padding: 0; }
.form-message { margin: 0 0 var(--space-3); font-size: var(--font-xs); line-height: 1.6; }
.form-actions { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.form-secondary-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.form-primary-button,
.form-secondary-button,
.form-danger-button { display: inline-flex; align-items: center; justify-content: center; width: 100%; min-height: var(--size-touch-target); padding: var(--space-2) var(--space-3); border: 0; border-radius: var(--radius-control); font-size: var(--font-sm); line-height: 1.25; text-align: center; touch-action: manipulation; transition: background-color 140ms ease; }
.form-primary-button { background: var(--highlight-background); color: var(--highlight-text); font-weight: 650; }
.form-primary-button:active { background: #161616; }
.form-secondary-button { background: var(--surface-muted); color: var(--text); font-weight: 600; }
.form-secondary-button:active { background: #dfdfdf; }
.form-cancel-button { color: var(--text-secondary); }
.form-danger-button { background: #fbecec; color: var(--danger); font-weight: 600; }
.form-danger-button:active { background: #f2d2d2; }
.form-primary-button:focus-visible,
.form-secondary-button:focus-visible,
.form-danger-button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
@media (hover: hover) and (pointer: fine) {
  .example-button:hover { background: #eaeaea; }
  .zero-minimum-button:hover { background: #f8f8f8; }
  .form-primary-button:hover { background: #383838; }
  .form-secondary-button:hover { background: #e8e8e8; }
  .form-danger-button:hover { background: #f6dddd; }
}
.remove-confirmation { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-3); }
.remove-confirmation p { margin: 0 0 var(--space-3); font-size: var(--font-sm); color: var(--text-secondary); line-height: 1.5; }
.payment-warning-text { margin-top: var(--space-2); font-size: var(--font-sm); color: var(--danger); line-height: 1.5; }
.payment-warning-text p { margin: var(--space-1) 0 0; }
.payment-warning-detail { color: var(--text-secondary); font-size: var(--font-xs); }
@media (max-width: 35rem) { .field-row { grid-template-columns: 1fr; } }
</style>
