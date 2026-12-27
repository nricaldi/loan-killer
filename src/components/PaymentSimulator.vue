<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { today } from '../domain/dates'
import { parseMoney } from '../domain/loanForm'
import { payoffToday } from '../domain/payoffToday'
import { oneTimePaymentAvailability } from '../domain/oneTimePayment'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from '../domain/portfolio'
import { recommendPayments, type PaymentRecommendations } from '../domain/paymentRecommendations'
import { dateDistance, money } from '../format'
import { goalMonthEnd, monthlyExtraForGoal, payoffGoalSearch } from '../domain/payoffGoal'
import PaymentControls from './PaymentControls.vue'
import ScenarioComparison from './ScenarioComparison.vue'
import PaymentRecommendationDetails from './PaymentRecommendationDetails.vue'
import PaymentPlanSummary from './PaymentPlanSummary.vue'

const props = defineProps<{ loans: readonly LoanRecord[] }>()
const emit = defineEmits<{ preview: [portfolio: PortfolioProjection | null, label: string]; allocations: [items: { loanId: string; monthlyCents: number; oneTimeCents: number }[]] }>()
type SavingCard = { id: number; kind: 'monthly' | 'one-time'; amount: string; enabled: boolean }
const initialCards = (): SavingCard[] => [{ id: 1, kind: 'one-time', amount: '0', enabled: true }, { id: 2, kind: 'monthly', amount: '0', enabled: true }]
const cards = ref<SavingCard[]>(initialCards())
const parseExtraAmount = (value: string) => value.trim() === '' ? 0 : parseMoney(value)
function total(kind: SavingCard['kind']) {
  const amounts = cards.value.filter(card => card.kind === kind && card.enabled).map(card => parseExtraAmount(card.amount))
  if (amounts.some(value => value === null)) return 'invalid'
  return (amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0) / 100).toFixed(2)
}
const amount = computed(() => total('one-time'))
const monthlyAmount = computed(() => total('monthly'))
const paymentDate = ref(today())
const errors = ref<{ amount?: string; monthly?: string; general?: string }>({})
const selected = ref<ExtraScenarioId>('one-time')
const recommendations = shallowRef<PaymentRecommendations | null>(null)
const fullPayoffMode = ref(false)
const fullPayoff = shallowRef<(ReturnType<typeof payoffToday> & { requestedOneTimeCents: number; requestedMonthlyCents: number }) | null>(null)
const lastValidRequest = ref<{ oneTimeCents: number; extraMonthlyCents: number; usedFullPayoff: boolean; payoffBy?: string } | null>(null)
type FullPayoffSnapshot = { oneTimeAmount: string; oneTimeEnabled: boolean; monthlyAmount: string; monthlyEnabled: boolean }
let preFullPayoff: FullPayoffSnapshot | null = null
const activeRecommendation = computed(() => recommendations.value?.plans[selected.value])
const result = computed(() => activeRecommendation.value?.result ?? null)
const comparisonResult = computed(() => result.value ? {
  ...result.value,
  scenarios: result.value.scenarios.map((plan) => {
    if (plan.id === 'minimum') return plan
    return recommendations.value?.plans[plan.id]?.result.scenarios.find((candidate) => candidate.id === plan.id) ?? plan
  }),
} : null)
const unavailable = computed(() => oneTimePaymentAvailability(props.loans, paymentDate.value))
const enteredMonthlyCents = computed(() => parseMoney(monthlyAmount.value))
const hasChanges = computed(() => fullPayoff.value
  ? parseMoney(amount.value) !== fullPayoff.value.requestedOneTimeCents || enteredMonthlyCents.value !== fullPayoff.value.requestedMonthlyCents
  : result.value !== null && (
  parseMoney(amount.value) !== result.value.request.oneTimeCents
  || enteredMonthlyCents.value !== result.value.request.extraMonthlyCents
))
const selectedPlan = computed(() => result.value?.scenarios.find(({ id }) => id === selected.value))
const chartLabel = computed(() => {
  if (selected.value === 'one-time') return 'With one-time payment'
  const label = selected.value === 'monthly' ? 'With extra monthly payments' : 'With one-time + monthly payments'
  return label
})

function sameLoanTerms(left: readonly LoanRecord[], right: readonly LoanRecord[]) {
  if (left.length !== right.length) return false
  const byId = new Map(right.map(loan => [loan.id, loan]))
  return left.every((loan) => {
    const other = byId.get(loan.id)
    return !!other
      && loan.type === other.type
      && loan.principalCents === other.principalCents
      && loan.accruedInterestCents === other.accruedInterestCents
      && loan.annualRatePercent === other.annualRatePercent
      && loan.monthlyPaymentCents === other.monthlyPaymentCents
      && loan.balanceDate === other.balanceDate
      && loan.nextPaymentDate === other.nextPaymentDate
  })
}

watch([() => props.loans, amount, monthlyAmount], ([loans, nextAmount, nextMonthly], [previousLoans, previousAmount, previousMonthly]) => {
  const loansChanged = loans !== previousLoans
  const termsChanged = loansChanged && !sameLoanTerms(loans, previousLoans)
  const loansOnlyChanged = loansChanged && nextAmount === previousAmount && nextMonthly === previousMonthly
  if (termsChanged && lastValidRequest.value?.payoffBy) {
    lastValidRequest.value = { ...lastValidRequest.value, payoffBy: undefined }
  }
  if (termsChanged || (!loansChanged && !applyingGoal)) cancelGoal()
  if (loansChanged) {
    recommendations.value = null
    if (!loans.length) {
      fullPayoff.value = null
    } else if (fullPayoffMode.value && preFullPayoff !== null) {
      try {
        const date = today()
        if (!oneTimePaymentAvailability(loans, date)) {
          const quote = payoffToday(loans, date)
          const lump = cards.value.find(card => card.kind === 'one-time')!
          const nextAmountValue = (quote.totalCents / 100).toFixed(2)
          if (lump.amount !== nextAmountValue) lump.amount = nextAmountValue
        }
      } catch (error) {
        const snapshot = preFullPayoff
        fullPayoffMode.value = false
        fullPayoff.value = null
        preFullPayoff = null
        if (snapshot) {
          applyingGoal = true
          const lump = cards.value.find(card => card.kind === 'one-time')!
          const monthly = cards.value.find(card => card.kind === 'monthly')!
          const activeLump = lump.enabled
          lump.amount = snapshot.oneTimeAmount
          if (activeLump) {
            lump.enabled = snapshot.oneTimeEnabled
            monthly.enabled = snapshot.monthlyEnabled
            monthly.amount = snapshot.monthlyAmount
          }
          void nextTick(() => { applyingGoal = false })
        }
        goalStatus.value = error instanceof Error ? error.message : 'Full payoff today is unavailable.'
      }
    }
  }
  void compare(false, loansOnlyChanged, loansChanged)
})
watch([result, selected, fullPayoff], () => emit('preview', fullPayoff.value?.portfolio ?? selectedPlan.value?.portfolio ?? null, fullPayoff.value ? 'With full payoff today' : chartLabel.value))
const allocations = computed(() => {
  if (fullPayoff.value) return fullPayoff.value.allocations.map(item => ({ loanId: item.loanId, oneTimeCents: item.amountCents, monthlyCents: 0 }))
  const recommendation = activeRecommendation.value
  if (!recommendation) return []
  const items = new Map<string, { loanId: string; monthlyCents: number; oneTimeCents: number }>()
  if (selected.value !== 'one-time') for (const payment of recommendation.firstMonthlyPayments) {
    items.set(payment.loanId, { loanId: payment.loanId, monthlyCents: payment.amountCents, oneTimeCents: 0 })
  }
  if (selected.value !== 'monthly' && recommendation.result.oneTime.appliedCents) {
    const loanId = recommendation.result.request.loanId
    const item = items.get(loanId) ?? { loanId, monthlyCents: 0, oneTimeCents: 0 }
    item.oneTimeCents = recommendation.result.oneTime.appliedCents
    items.set(loanId, item)
  }
  return [...items.values()]
})
watch(allocations, value => emit('allocations', value))
onBeforeUnmount(() => { emit('preview', null, ''); emit('allocations', []) })

const goalMonth = ref('')
const goalBusy = ref(false)
const goalStatus = ref('')
let goalTimer: ReturnType<typeof setTimeout> | undefined
let goalWorker: Worker | undefined
let goalGeneration = 0
let applyingGoal = false
const baselinePortfolio = computed(() => projectPortfolio(props.loans))
const goalAnchor = computed(() => props.loans.reduce((date, loan) => loan.balanceDate > date ? loan.balanceDate : date, today()))
function monthDistance(start: string, end: string) {
  return (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7))
}
const goalMaxMonths = computed(() => {
  const baseline = baselinePortfolio.value?.projection
  return Math.min(1200, Math.max(12, baseline?.status === 'paid-off' ? monthDistance(goalAnchor.value, baseline.payoffDate) : 600))
})
const actualPayoff = computed(() => fullPayoff.value?.portfolio.projection ?? selectedPlan.value?.portfolio.projection ?? baselinePortfolio.value?.projection)
const displayedGoalMonth = computed(() => goalMonth.value || (actualPayoff.value?.status === 'paid-off' ? actualPayoff.value.payoffDate.slice(0, 7) : ''))
function cancelGoal(clearMonth = true) {
  goalGeneration++
  clearTimeout(goalTimer)
  if (goalBusy.value) { goalWorker?.terminate(); goalWorker = undefined }
  goalBusy.value = false
  goalStatus.value = ''
  if (clearMonth) goalMonth.value = ''
}
function updateAmount(id: number, value: string) {
  const card = cards.value.find(card => card.id === id)
  if (!card) return
  const before = total(card.kind)
  card.amount = value
  const changed = total(card.kind) !== before
  if (goalBusy.value || changed) cancelGoal()
  if (card.kind === 'one-time' && changed) preFullPayoff = null
}
function toggleAmount(id: number) {
  const card = cards.value.find(card => card.id === id)
  if (!card) return
  const before = total(card.kind)
  card.enabled = !card.enabled
  if (goalBusy.value || total(card.kind) !== before) cancelGoal()
}
function resetExtras() {
  cancelGoal()
  fullPayoffMode.value = false
  fullPayoff.value = null
  preFullPayoff = null
  lastValidRequest.value = null
  recommendations.value = null
  errors.value = {}
  cards.value = initialCards()
}
function setGoalError(message: string) {
  cancelGoal(false)
  goalStatus.value = message
}
const canReset = computed(() =>
  cards.value.some(card => !card.enabled || parseExtraAmount(card.amount) !== 0)
  || !!goalMonth.value
  || goalBusy.value
  || !!goalStatus.value
  || fullPayoffMode.value
  || Object.keys(errors.value).length > 0,
)
function setGoal(month: string) {
  cancelGoal()
  if (!month || !props.loans.length) return
  try { goalMonthEnd(month) } catch { goalStatus.value = 'Choose a valid payoff month.'; return }
  if (month < goalAnchor.value.slice(0, 7)) { goalStatus.value = 'Choose this month or later.'; return }
  const date = today()
  const isCurrentMonth = month === date.slice(0, 7)
  const lumpCard = cards.value.find(card => card.kind === 'one-time')!
  const exitingFullPayoff = fullPayoffMode.value && lumpCard.enabled && preFullPayoff !== null && !isCurrentMonth
  const snapshot = exitingFullPayoff ? preFullPayoff : null
  const oneTimeCents = isCurrentMonth
    ? 0
    : snapshot
      ? ((snapshot.oneTimeEnabled ? parseExtraAmount(snapshot.oneTimeAmount) : 0) ?? 0)
      : parseMoney(amount.value)
  if (oneTimeCents === null) { goalStatus.value = 'Check the one-time payment amount first.'; return }
  if (unavailable.value) { goalStatus.value = unavailable.value; return }
  const generation = goalGeneration
  goalBusy.value = true
  const currentPayoff = actualPayoff.value
  const nearby = !exitingFullPayoff && currentPayoff?.status === 'paid-off' && Math.abs(monthDistance(currentPayoff.payoffDate, `${month}-01`)) <= 2
  const request = { date, goalMonth: month, oneTimeCents,
    extraMonthlyHintCents: nearby && enteredMonthlyCents.value !== null ? enteredMonthlyCents.value : undefined,
  }
  const loans = props.loans.map(loan => ({ ...loan }))
  async function finish(message: { result?: ReturnType<typeof monthlyExtraForGoal>; error?: string }) {
    if (generation !== goalGeneration) return
    // A completed worker can handle the next settled date without startup cost.
    goalBusy.value = false
    if (!message.result) {
      goalMonth.value = ''
      goalStatus.value = message.error ?? 'This date cannot be reached with the entered payment dates. Try a later month.'
      return
    }
    if (request.date !== today()) { setGoal(month); return }
    applyingGoal = true
    const lump = cards.value.find(card => card.kind === 'one-time')!
    const monthly = cards.value.find(card => card.kind === 'monthly')!
    const wasFullPayoff = fullPayoffMode.value
    const enteringFullPayoff = message.result.oneTimeCents !== undefined
    if (enteringFullPayoff && isCurrentMonth && (!wasFullPayoff || preFullPayoff === null)) {
      preFullPayoff = {
        oneTimeAmount: parseExtraAmount(lump.amount) !== null ? lump.amount : '0',
        oneTimeEnabled: lump.enabled,
        monthlyAmount: parseExtraAmount(monthly.amount) !== null ? monthly.amount : '0',
        monthlyEnabled: monthly.enabled,
      }
    }
    fullPayoffMode.value = enteringFullPayoff
    const previousEffectiveLump = lump.enabled ? parseExtraAmount(lump.amount) : 0
    const previousEffectiveMonthly = monthly.enabled ? parseExtraAmount(monthly.amount) : 0
    if (enteringFullPayoff) {
      lump.enabled = true
      lump.amount = (message.result.oneTimeCents! / 100).toFixed(2)
      if (!isCurrentMonth) preFullPayoff = null
    } else if (snapshot) {
      lump.enabled = snapshot.oneTimeEnabled
      lump.amount = snapshot.oneTimeAmount
      preFullPayoff = null
    } else if (wasFullPayoff && preFullPayoff) {
      lump.amount = preFullPayoff.oneTimeAmount
      preFullPayoff = null
    }
    const nextEffectiveLump = lump.enabled ? parseExtraAmount(lump.amount) : 0
    const lumpUnchanged = previousEffectiveLump === nextEffectiveLump
    monthly.enabled = true
    goalMonth.value = message.result.payoffDate.slice(0, 7)
    const unchanged = previousEffectiveMonthly === message.result.extraMonthlyCents
    monthly.amount = (message.result.extraMonthlyCents / 100).toFixed(2)
    // Even an unchanged amount can select a different goal-compatible allocation or exit full-payoff mode.
    if ((unchanged && lumpUnchanged) || wasFullPayoff !== fullPayoffMode.value) await compare(false)
    await nextTick()
    applyingGoal = false
  }
  let fallbackStarted = false
  async function useFallback() {
    if (generation !== goalGeneration || fallbackStarted) return
    fallbackStarted = true
    goalWorker?.terminate()
    goalWorker = undefined
    try {
      const search = payoffGoalSearch(loans, request)
      while (generation === goalGeneration) {
        await new Promise(resolve => setTimeout(resolve, 0))
        if (generation !== goalGeneration) return
        const step = search.next()
        if (step.done) { await finish({ result: step.value }); return }
      }
    } catch (error) {
      await finish({ error: error instanceof Error ? error.message : 'Could not calculate this goal. Try again.' })
    }
  }
  goalTimer = setTimeout(() => {
    if (generation !== goalGeneration) return
    if (typeof Worker === 'undefined') { void useFallback(); return }
    try {
      const worker = goalWorker ??= new Worker(new URL('../workers/payoffGoal.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => { void finish(event.data) }
      worker.onerror = event => {
        event.preventDefault()
        // An idle worker can fail after its request generation has been canceled.
        // Discard it even then, so a future goal never reuses a dead worker.
        if (goalWorker === worker) { worker.terminate(); goalWorker = undefined }
        void useFallback()
      }
      worker.postMessage({ loans, request })
    } catch { void useFallback() }
  }, 0)
}
const controlBindings = computed(() => ({
  cards: cards.value,
  disabled: !props.loans.length,
  balanceCents: baselinePortfolio.value ? baselinePortfolio.value.principalCents + baselinePortfolio.value.accruedInterestCents : 0,
  minimumCents: baselinePortfolio.value?.monthlyPaymentCents ?? 0,
  goalMonth: displayedGoalMonth.value,
  goalAnchor: goalAnchor.value,
  goalMaxMonths: goalMaxMonths.value,
  goalBusy: goalBusy.value,
  goalStatus: goalStatus.value,
  goalDisabled: !props.loans.length || !!unavailable.value,
  errors: errors.value,
  hasChanges: hasChanges.value,
  canReset: canReset.value,
  onAmount: updateAmount, onToggle: toggleAmount, onGoal: setGoal, onGoalError: setGoalError, onReset: resetExtras, onSubmit: () => { void compare() },
}))
onBeforeUnmount(() => { cancelGoal(); goalWorker?.terminate(); goalWorker = undefined })
function applyComparison(
  oneTimeCents: number,
  extraMonthlyCents: number,
  preserveSelection: boolean,
  allowExitFullPayoff: boolean,
  allowFullPayoff = true,
  payoffBy?: string,
) {
  const lumpEnabled = cards.value.find(card => card.kind === 'one-time')!.enabled
  const canUseFullPayoff = allowExitFullPayoff
    ? fullPayoffMode.value && lumpEnabled
    : allowFullPayoff && fullPayoffMode.value
  if (canUseFullPayoff) {
    try {
      const quote = payoffToday(props.loans, paymentDate.value)
      if (oneTimeCents >= quote.totalCents) {
        fullPayoff.value = { ...quote, requestedOneTimeCents: oneTimeCents, requestedMonthlyCents: extraMonthlyCents }
        recommendations.value = null
        selected.value = 'one-time'
        return
      }
    } catch {
      if (allowExitFullPayoff) {
        fullPayoffMode.value = false
        preFullPayoff = null
      }
    }
    if (allowExitFullPayoff) {
      fullPayoffMode.value = false
      preFullPayoff = null
    }
  }
  fullPayoff.value = null
  if (oneTimeCents === 0 && extraMonthlyCents === 0) {
    recommendations.value = null
    return
  }
  recommendations.value = recommendPayments(props.loans, {
    oneTimeCents,
    extraMonthlyCents,
    date: paymentDate.value,
    payoffBy,
    rollFreedMinimums: false,
  })
  if (!preserveSelection || !recommendations.value.plans[selected.value]) {
    selected.value = extraMonthlyCents > 0 ? oneTimeCents > 0 ? 'combined' : 'monthly' : 'one-time'
  }
}

async function compare(focusErrors = true, preserveSelection = false, loansChanged = false) {
  if (!props.loans.length) { recommendations.value = null; fullPayoff.value = null; errors.value = {}; return }
  paymentDate.value = today()
  const oneTimeCents = parseMoney(amount.value)
  const extraMonthlyCents = enteredMonthlyCents.value
  errors.value = {}
  if (oneTimeCents === null) errors.value.amount = 'Enter $0–$10,000,000 with up to two decimal places.'
  if (extraMonthlyCents === null) errors.value.monthly = 'Enter $0–$10,000,000 with up to two decimal places.'
  if ((oneTimeCents || extraMonthlyCents) && unavailable.value) errors.value.general = unavailable.value
  if (Object.keys(errors.value).length || oneTimeCents === null || extraMonthlyCents === null) {
    if (loansChanged && !unavailable.value && lastValidRequest.value) {
      const lumpEnabled = cards.value.find(card => card.kind === 'one-time')!.enabled
      const refreshedAutoQuote = lastValidRequest.value.usedFullPayoff && lumpEnabled && oneTimeCents !== null && fullPayoffMode.value && preFullPayoff !== null
      const effectiveOneTime = refreshedAutoQuote
        ? oneTimeCents
        : lastValidRequest.value.oneTimeCents
      applyComparison(effectiveOneTime, lastValidRequest.value.extraMonthlyCents, preserveSelection, false, lastValidRequest.value.usedFullPayoff, lastValidRequest.value.payoffBy)
      if (refreshedAutoQuote && fullPayoff.value) {
        lastValidRequest.value = { ...lastValidRequest.value, oneTimeCents: effectiveOneTime }
      }
    } else if (loansChanged) {
      fullPayoff.value = null
    }
    if (!focusErrors) return
    await nextTick()
    await nextTick()
    const firstError = document.querySelector<HTMLElement>('#extra-payment [aria-invalid="true"]')
      ?? document.querySelector<HTMLElement>('#extra-payment [role="alert"]')
    let details = firstError?.closest('details') ?? null
    while (details) {
      details.open = true
      details = details.parentElement?.closest('details') ?? null
    }
    firstError?.focus()
    return
  }
  const payoffBy = goalMonth.value ? goalMonthEnd(goalMonth.value) : undefined
  applyComparison(oneTimeCents, extraMonthlyCents, preserveSelection, true, true, payoffBy)
  lastValidRequest.value = { oneTimeCents, extraMonthlyCents, usedFullPayoff: fullPayoff.value !== null, payoffBy }
}

</script>

<template>
  <div class="payment-workspace">
    <slot :controls="controlBindings"><PaymentControls v-bind="controlBindings" /></slot>
    <section v-if="fullPayoff" class="payment-summary impact-area">
      <h3 class="full-payoff-heading">Pay <strong>{{ money(fullPayoff.totalCents) }}</strong> across {{ loans.length === 1 ? 'your loan' : 'all included loans' }} today</h3>
      <p v-if="fullPayoff.requestedOneTimeCents > fullPayoff.totalCents" class="full-payoff-note">{{ money(fullPayoff.requestedOneTimeCents - fullPayoff.totalCents) }} unused.</p>
      <p v-if="fullPayoff.requestedMonthlyCents > 0" class="full-payoff-note">No recurring payments are needed after this payoff.</p>
      <details class="full-payoff-details"><summary>Payment allocation</summary><p v-for="item in fullPayoff.allocations" :key="item.loanId">{{ item.loanName }}: <strong>{{ money(item.amountCents) }}</strong></p></details>
    </section>
    <div v-if="result" class="impact-area">
      <PaymentPlanSummary :result="result" :selected="selected" details-only hide-reset>
        <p v-if="activeRecommendation?.firstMonthlyPayments.length" class="monthly-recommendation">First extra payment: <span v-for="(payment, index) in activeRecommendation.firstMonthlyPayments" :key="payment.loanId">{{ index ? '; ' : '' }}<strong>{{ money(payment.amountCents) }} to {{ payment.loanName }}</strong></span>.</p>
        <PaymentRecommendationDetails v-if="activeRecommendation" :recommendation="activeRecommendation" :selected="selected" embedded />
      </PaymentPlanSummary>

      <p v-if="activeRecommendation?.fastestAlternative" class="tradeoff">An alternative finishes {{ dateDistance(activeRecommendation.option.payoffDate!, activeRecommendation.fastestAlternative.payoffDate!) }} sooner for {{ money(activeRecommendation.fastestAlternative.interestCents! - activeRecommendation.option.interestCents!) }} more interest.</p>
      <a class="chart-link" href="#outlook-heading">See this on the chart ↑</a>
    </div>
    <details v-if="result && result.request.oneTimeCents > 0 && result.request.extraMonthlyCents > 0" class="plan-comparison">
      <summary>Compare payment options</summary>
      <ScenarioComparison v-if="comparisonResult" :result="comparisonResult" :selected="selected" @select="cancelGoal(); selected = $event" />
    </details>
  </div>
</template>

<style scoped>
.payment-workspace { min-width: 0; }
.full-payoff-heading { font-size: var(--font-sm); font-weight: 400; color: var(--text-secondary); }
.full-payoff-heading strong { color: var(--text); }
.full-payoff-note, .full-payoff-details p { font-size: var(--font-sm); color: var(--text-secondary); }
.impact-area { margin-top: var(--space-4); }
.tradeoff { font-size: var(--font-sm); line-height: 1.5; color: var(--text-secondary); }
.chart-link { display: inline-block; padding-block: var(--space-3); color: var(--text-link); font-size: var(--font-sm); }
.plan-comparison { margin-top: var(--space-3); }
summary { cursor: pointer; color: var(--text-link); font-size: var(--font-sm); }
@media (any-pointer: coarse), (max-width: 45.999rem) {
  summary { display: flex; align-items: center; min-height: var(--size-touch-target); }
}
.plan-comparison > :deep(section) { margin-top: var(--space-4); }
</style>
