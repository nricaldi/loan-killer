<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { usePaymentComparison, type ComparisonScheduleMode } from '../composables/usePaymentComparison'
import { today } from '../domain/dates'
import { parseMoney } from '../domain/loanForm'
import { oneTimePaymentAvailability } from '../domain/oneTimePayment'
import type { PaymentRecommendations } from '../domain/paymentRecommendations'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import { paymentWarning } from '../domain/paymentWarning'
import { goalMonthEnd, monthlyExtraForGoal, payoffGoalSearch } from '../domain/payoffGoal'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from '../domain/portfolio'
import { buildActionPlan, type CanonicalLoanAllocation } from '../presenters/actionPlan'
import LoanTrajectory from './LoanTrajectory.vue'
import type { MoneyChangeSource } from './MoneyRuler.vue'
import PaymentActionCard from './PaymentActionCard.vue'
import PaymentControls from './PaymentControls.vue'
import PaymentRecommendationDetails from './PaymentRecommendationDetails.vue'
import ScenarioComparison from './ScenarioComparison.vue'

const props = withDefaults(defineProps<{
  loans: readonly LoanRecord[]
  allLoans?: readonly LoanRecord[]
}>(), { allLoans: undefined })

const emit = defineEmits<{
  preview: [portfolio: PortfolioProjection | null, label: string]
  allocations: [items: CanonicalLoanAllocation[]]
  announcement: [text: string, suppressed: boolean]
  inspectLoan: [loanId: string]
  reviewMinimums: []
  includeAll: []
}>()

type SavingCard = { id: number; kind: 'monthly' | 'one-time'; amount: string; enabled: boolean }
const initialCards = (): SavingCard[] => [
  { id: 1, kind: 'one-time', amount: '0', enabled: true },
  { id: 2, kind: 'monthly', amount: '0', enabled: true },
]
const cards = ref<SavingCard[]>(initialCards())
const cardFor = (kind: SavingCard['kind']) => cards.value.find(card => card.kind === kind)!
const controlsRef = ref<InstanceType<typeof PaymentControls> | null>(null)
const isDragging = ref(false)
let nextChangeMode: ComparisonScheduleMode = 'immediate'

const parseExtraAmount = (value: string) => value.trim() === '' ? 0 : parseMoney(value)
function total(kind: SavingCard['kind']) {
  const amounts = cards.value.filter(card => card.kind === kind && card.enabled).map(card => parseExtraAmount(card.amount))
  if (amounts.some(value => value === null)) return 'invalid'
  return (amounts.reduce<number>((sum, value) => sum + (value ?? 0), 0) / 100).toFixed(2)
}
function disabledTotal(kind: SavingCard['kind']) {
  return cards.value
    .filter(card => card.kind === kind && !card.enabled)
    .reduce((sum, card) => sum + (parseExtraAmount(card.amount) ?? 0), 0)
}

const amount = computed(() => total('one-time'))
const monthlyAmount = computed(() => total('monthly'))
const paymentDate = ref(today())
const errors = ref<{ amount?: string; monthly?: string; general?: string }>({})
const selected = ref<ExtraScenarioId>('one-time')
const recommendations = shallowRef<PaymentRecommendations | null>(null)
const fullPayoffSource = ref<'goal' | 'budget' | null>(null)
const fullPayoffMode = computed(() => fullPayoffSource.value !== null)
const fullPayoff = shallowRef<(ReturnType<typeof payoffToday> & { requestedOneTimeCents: number; requestedMonthlyCents: number }) | null>(null)
const lastValidRequest = ref<{ oneTimeCents: number; extraMonthlyCents: number; usedFullPayoffSource: 'goal' | 'budget' | null; payoffBy?: string } | null>(null)
type FullPayoffSnapshot = { oneTimeAmount: string; oneTimeEnabled: boolean; monthlyAmount: string; monthlyEnabled: boolean }
let preFullPayoff: FullPayoffSnapshot | null = null
let acceptedGoal: { oneTimeCents: number; extraMonthlyCents: number; payoffBy: string } | null = null

const comparison = usePaymentComparison()

const activeRecommendation = computed(() => recommendations.value?.plans[selected.value] ?? null)
const result = computed(() => activeRecommendation.value?.result ?? null)
const comparisonResult = computed(() => result.value ? {
  ...result.value,
  scenarios: result.value.scenarios.map((plan) => {
    if (plan.id === 'minimum') return plan
    return recommendations.value?.plans[plan.id]?.result.scenarios.find((candidate) => candidate.id === plan.id) ?? plan
  }),
} : null)

const unavailable = computed(() => oneTimePaymentAvailability(props.loans, paymentDate.value))
const enteredOneTimeCents = computed(() => parseMoney(amount.value))
const enteredMonthlyCents = computed(() => parseMoney(monthlyAmount.value))

const hasInvalidDraft = computed(() =>
  Object.keys(errors.value).length > 0
  || enteredOneTimeCents.value === null
  || enteredMonthlyCents.value === null,
)
const hasInvalidWithSavedChart = computed(() =>
  hasInvalidDraft.value && (fullPayoff.value !== null || result.value !== null),
)

const selectedPlan = computed(() => result.value?.scenarios.find(({ id }) => id === selected.value))
const chartLabel = computed(() => {
  if (selected.value === 'one-time') return 'With one-time payment'
  return selected.value === 'monthly' ? 'With extra monthly payments' : 'With one-time + monthly payments'
})

const previewData = computed(() => {
  const portfolio = fullPayoff.value?.portfolio ?? selectedPlan.value?.portfolio ?? null
  const label = fullPayoff.value ? 'With full payoff today' : chartLabel.value
  return portfolio ? { portfolio, label } : null
})

const loanTermsKey = (list: readonly LoanRecord[]) => list
  .map(({ id, type, principalCents, accruedInterestCents, annualRatePercent, monthlyPaymentCents, balanceDate, nextPaymentDate }) =>
    `${id}:${type}:${principalCents}:${accruedInterestCents}:${annualRatePercent}:${monthlyPaymentCents}:${balanceDate}:${nextPaymentDate}`)
  .sort()
  .join('|')

const goalMonth = ref('')
const goalBusy = ref(false)
const goalStatus = ref('')
let goalTimer: ReturnType<typeof setTimeout> | undefined
let goalWorker: Worker | undefined
let goalGeneration = 0
let applyingGoal = false

const baselinePortfolio = computed(() => projectPortfolio(props.loans))
const warningLoanCount = computed(() =>
  (baselinePortfolio.value?.loans ?? []).filter(({ projection }) => paymentWarning(projection) !== null).length,
)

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

// Lazily compute payoffToday quote ONLY for valid settled multi-loan one-time plans with unused remainder
const oversizedPayoffQuoteTotalCents = computed(() => {
  if (
    fullPayoff.value
    || !activeRecommendation.value
    || selected.value !== 'one-time'
    || props.loans.length < 2
    || activeRecommendation.value.result.oneTime.unusedCents <= 0
    || hasInvalidDraft.value
    || comparison.isUpdating.value
    || goalBusy.value
    || unavailable.value
  ) {
    return null
  }
  try {
    return payoffToday(props.loans, paymentDate.value).totalCents
  } catch {
    return null
  }
})

const actionPlan = computed(() => buildActionPlan({
  allSortedLoans: props.allLoans ?? props.loans,
  includedLoans: props.loans,
  baselinePortfolio: baselinePortfolio.value,
  warningLoanCount: warningLoanCount.value,
  activeRecommendation: activeRecommendation.value,
  selected: selected.value,
  fullPayoff: fullPayoff.value,
  fullPayoffSource: fullPayoffSource.value,
  payoffTodayTotalCents: oversizedPayoffQuoteTotalCents.value,
  hasInvalidDraft: hasInvalidDraft.value,
  invalidMessage: errors.value.amount ?? errors.value.monthly,
  unavailableMessage: errors.value.general ?? ((enteredOneTimeCents.value || enteredMonthlyCents.value) ? (unavailable.value ?? undefined) : undefined),
  goalBusy: goalBusy.value,
  isUpdating: comparison.isUpdating.value,
  disabledOneTimeCents: disabledTotal('one-time'),
  disabledMonthlyCents: disabledTotal('monthly'),
}))

const chartStaleReason = computed(() => {
  if (hasInvalidWithSavedChart.value) return 'Showing last valid chart until payment inputs are fixed.'
  if (comparison.isUpdating.value || goalBusy.value) return 'Showing previous chart while recalculating.'
  return undefined
})

watch(previewData, (next) => {
  emit('preview', next?.portfolio ?? null, next?.label ?? '')
}, { immediate: true })

watch(() => actionPlan.value.allocations, (value) => {
  emit('allocations', value)
}, { immediate: true })

watch(() => [actionPlan.value.announcement, actionPlan.value.hero.kind] as const, ([text, kind]) => {
  emit('announcement', text, kind === 'invalid' || kind === 'updating')
}, { immediate: true })

onBeforeUnmount(() => {
  cancelGoal()
  goalWorker?.terminate()
  goalWorker = undefined
  comparison.dispose()
  emit('preview', null, '')
  emit('allocations', [])
  emit('announcement', '', false)
})

function cancelGoal(clearMonth = true) {
  goalGeneration++
  clearTimeout(goalTimer)
  if (goalBusy.value) { goalWorker?.terminate(); goalWorker = undefined }
  goalBusy.value = false
  goalStatus.value = ''
  if (clearMonth) goalMonth.value = ''
}

function matchesLastSettledAmounts() {
  return lastValidRequest.value !== null
    && enteredOneTimeCents.value === lastValidRequest.value.oneTimeCents
    && enteredMonthlyCents.value === lastValidRequest.value.extraMonthlyCents
}

function restoreComparisonAfterGoalAbort() {
  if (!props.loans.length || hasInvalidDraft.value || unavailable.value) return
  const sameAmounts = matchesLastSettledAmounts()
  if (
    acceptedGoal
    && enteredOneTimeCents.value === acceptedGoal.oneTimeCents
    && enteredMonthlyCents.value === acceptedGoal.extraMonthlyCents
  ) {
    goalMonth.value = acceptedGoal.payoffBy.slice(0, 7)
  }
  void compare(false, sameAmounts, false, 'immediate')
}

function updateAmount(id: number, value: string, source: MoneyChangeSource) {
  const card = cards.value.find(card => card.id === id)
  if (!card) return
  const before = total(card.kind)
  const wasGoalBusy = goalBusy.value
  nextChangeMode = isDragging.value || source === 'ruler'
    ? 'deferred'
    : source === 'input'
      ? 'debounced'
      : 'immediate'
  card.amount = value
  const changed = total(card.kind) !== before
  if (changed) acceptedGoal = null
  if (wasGoalBusy || changed) cancelGoal()
  if (card.kind === 'one-time' && changed) preFullPayoff = null
  if (wasGoalBusy && !changed) restoreComparisonAfterGoalAbort()
}

function handleDragging(active: boolean) {
  isDragging.value = active
  if (!active) {
    nextChangeMode = 'immediate'
    comparison.flush()
    void nextTick(() => { comparison.flush() })
  }
}

function toggleAmount(id: number) {
  const card = cards.value.find(card => card.id === id)
  if (!card) return
  const before = total(card.kind)
  const wasGoalBusy = goalBusy.value
  nextChangeMode = 'immediate'
  card.enabled = !card.enabled
  const changed = total(card.kind) !== before
  if (changed) acceptedGoal = null
  if (wasGoalBusy || changed) cancelGoal()
  if (wasGoalBusy && !changed) restoreComparisonAfterGoalAbort()
}

function resetExtras() {
  cancelGoal()
  comparison.cancel()
  nextChangeMode = 'immediate'
  fullPayoffSource.value = null
  fullPayoff.value = null
  preFullPayoff = null
  acceptedGoal = null
  lastValidRequest.value = null
  recommendations.value = null
  errors.value = {}
  cards.value = initialCards()
}

function setGoalError(message: string) {
  const wasGoalBusy = goalBusy.value
  cancelGoal(false)
  goalStatus.value = message
  if (wasGoalBusy) restoreComparisonAfterGoalAbort()
}

const canReset = computed(() =>
  cards.value.some(card => !card.enabled || parseExtraAmount(card.amount) !== 0)
  || !!goalMonth.value
  || goalBusy.value
  || !!goalStatus.value
  || fullPayoffMode.value
  || Object.keys(errors.value).length > 0,
)

function previewFullPayoffFromBudget() {
  if (!props.loans.length || hasInvalidDraft.value || unavailable.value) return
  const oneTimeCents = enteredOneTimeCents.value
  const extraMonthlyCents = enteredMonthlyCents.value
  if (oneTimeCents === null || extraMonthlyCents === null) return
  let quote: ReturnType<typeof payoffToday>
  try {
    quote = payoffToday(props.loans, paymentDate.value)
  } catch {
    return
  }
  if (oneTimeCents < quote.totalCents) return
  cancelGoal()
  comparison.cancel()
  acceptedGoal = null
  fullPayoffSource.value = 'budget'
  fullPayoff.value = { ...quote, requestedOneTimeCents: oneTimeCents, requestedMonthlyCents: extraMonthlyCents }
  recommendations.value = null
  selected.value = 'one-time'
  lastValidRequest.value = { oneTimeCents, extraMonthlyCents, usedFullPayoffSource: 'budget', payoffBy: undefined }
}

function exitBudgetFullPayoff() {
  if (fullPayoffSource.value !== 'budget') return
  fullPayoffSource.value = null
  fullPayoff.value = null
  selected.value = 'one-time'
  void compare(false, true, false, 'immediate')
}

function selectScenario(scenario: ExtraScenarioId) {
  const wasGoalBusy = goalBusy.value
  const hadGoal = acceptedGoal !== null || goalMonth.value !== ''
  acceptedGoal = null
  if (lastValidRequest.value?.payoffBy) {
    lastValidRequest.value = { ...lastValidRequest.value, payoffBy: undefined }
  }
  cancelGoal()
  selected.value = scenario
  if ((wasGoalBusy || hadGoal) && !hasInvalidDraft.value) {
    void compare(false, true, false, 'immediate')
  }
}

function focusRecommendation() {
  const card = document.querySelector<HTMLElement>('[data-testid="action-card"]')
  const heading = document.getElementById('action-heading')
  ;(card ?? heading)?.scrollIntoView({ behavior: 'auto', block: 'start' })
  heading?.focus({ preventScroll: true })
}

function setGoal(month: string) {
  const wasGoalBusy = goalBusy.value
  cancelGoal()
  if (!month || !props.loans.length) { acceptedGoal = null; if (wasGoalBusy) restoreComparisonAfterGoalAbort(); return }
  try { goalMonthEnd(month) } catch { goalStatus.value = 'Choose a valid payoff month.'; if (wasGoalBusy) restoreComparisonAfterGoalAbort(); return }
  if (month < goalAnchor.value.slice(0, 7)) { goalStatus.value = 'Choose this month or later.'; if (wasGoalBusy) restoreComparisonAfterGoalAbort(); return }
  const date = today()
  const isCurrentMonth = month === date.slice(0, 7)
  const exitingFullPayoff = fullPayoffSource.value === 'goal' && cardFor('one-time').enabled && preFullPayoff !== null && !isCurrentMonth
  const snapshot = exitingFullPayoff ? preFullPayoff : null
  const oneTimeCents = isCurrentMonth
    ? 0
    : snapshot
      ? ((snapshot.oneTimeEnabled ? parseExtraAmount(snapshot.oneTimeAmount) : 0) ?? 0)
      : parseMoney(amount.value)
  if (oneTimeCents === null) { goalStatus.value = 'Check the one-time payment amount first.'; return }
  if (unavailable.value) { goalStatus.value = unavailable.value; return }
  comparison.cancel()
  const generation = goalGeneration
  goalBusy.value = true
  const currentPayoff = actualPayoff.value
  const nearby = !exitingFullPayoff && currentPayoff?.status === 'paid-off' && Math.abs(monthDistance(currentPayoff.payoffDate, `${month}-01`)) <= 2
  const request = {
    date,
    goalMonth: month,
    oneTimeCents,
    extraMonthlyHintCents: nearby && enteredMonthlyCents.value !== null ? enteredMonthlyCents.value : undefined,
  }
  const loans = props.loans.map(loan => ({ ...loan }))
  async function finish(message: { result?: ReturnType<typeof monthlyExtraForGoal>; error?: string }) {
    if (generation !== goalGeneration) return
    goalBusy.value = false
    if (!message.result) {
      goalMonth.value = ''
      goalStatus.value = message.error ?? 'This date cannot be reached with the entered payment dates. Try a later month.'
      restoreComparisonAfterGoalAbort()
      return
    }
    if (request.date !== today()) { setGoal(month); return }
    applyingGoal = true
    nextChangeMode = 'immediate'
    const lump = cardFor('one-time')
    const monthly = cardFor('monthly')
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
    fullPayoffSource.value = enteringFullPayoff ? 'goal' : null
    const previousEffectiveLump = lump.enabled ? parseExtraAmount(lump.amount) : 0
    const previousEffectiveMonthly = monthly.enabled ? parseExtraAmount(monthly.amount) : 0
    if (enteringFullPayoff) {
      lump.enabled = true
      lump.amount = (message.result.oneTimeCents! / 100).toFixed(2)
      if (!isCurrentMonth) preFullPayoff = null
    } else if (snapshot || (wasFullPayoff && preFullPayoff)) {
      const restored = (snapshot ?? preFullPayoff)!
      if (snapshot) lump.enabled = restored.oneTimeEnabled
      lump.amount = restored.oneTimeAmount
      preFullPayoff = null
    }
    const nextEffectiveLump = lump.enabled ? parseExtraAmount(lump.amount) : 0
    const lumpUnchanged = previousEffectiveLump === nextEffectiveLump
    monthly.enabled = true
    goalMonth.value = message.result.payoffDate.slice(0, 7)
    acceptedGoal = {
      oneTimeCents: nextEffectiveLump ?? 0,
      extraMonthlyCents: message.result.extraMonthlyCents,
      payoffBy: goalMonthEnd(goalMonth.value),
    }
    const unchanged = previousEffectiveMonthly === message.result.extraMonthlyCents
    monthly.amount = (message.result.extraMonthlyCents / 100).toFixed(2)
    if ((unchanged && lumpUnchanged) || wasFullPayoff !== fullPayoffMode.value) {
      await compare(false, false, false, 'immediate')
    }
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
        if (goalWorker === worker) { worker.terminate(); goalWorker = undefined }
        void useFallback()
      }
      worker.postMessage({ loans, request })
    } catch { void useFallback() }
  }, 0)
}

function applyComparison(
  oneTimeCents: number,
  extraMonthlyCents: number,
  options: {
    preserveSelection: boolean
    fallback?: boolean
    allowedFullPayoffSource?: 'goal' | 'budget' | null
    payoffBy?: string
    scheduleMode?: ComparisonScheduleMode
    onSettled?: (usedFullPayoffSource: 'goal' | 'budget' | null) => void
  },
) {
  const effectiveSource = options.fallback
    ? (options.allowedFullPayoffSource && fullPayoffSource.value === options.allowedFullPayoffSource ? options.allowedFullPayoffSource : null)
    : (cardFor('one-time').enabled ? fullPayoffSource.value : null)

  if (effectiveSource) {
    try {
      const quote = payoffToday(props.loans, paymentDate.value)
      if (oneTimeCents >= quote.totalCents) {
        comparison.cancel()
        fullPayoff.value = { ...quote, requestedOneTimeCents: oneTimeCents, requestedMonthlyCents: extraMonthlyCents }
        recommendations.value = null
        selected.value = 'one-time'
        options.onSettled?.(effectiveSource)
        return
      }
    } catch { /* Fall through to regular recommendations. */ }
    if (!options.fallback) {
      fullPayoffSource.value = null
      preFullPayoff = null
    }
  }

  fullPayoff.value = null
  if (oneTimeCents === 0 && extraMonthlyCents === 0) {
    comparison.cancel()
    recommendations.value = null
    options.onSettled?.(null)
    return
  }

  comparison.schedule({
    loans: props.loans.map(loan => ({ ...loan })),
    request: {
      oneTimeCents,
      extraMonthlyCents,
      date: paymentDate.value,
      payoffBy: options.payoffBy,
      rollFreedMinimums: false,
    },
    onSuccess: (nextRecommendations) => {
      recommendations.value = nextRecommendations
      if (!options.preserveSelection || !nextRecommendations.plans[selected.value]) {
        selected.value = extraMonthlyCents > 0 ? (oneTimeCents > 0 ? 'combined' : 'monthly') : 'one-time'
      }
      options.onSettled?.(null)
    },
    onError: (message) => {
      errors.value = { ...errors.value, general: message }
    },
  }, options.scheduleMode ?? 'immediate')
}

async function compare(
  focusErrors = true,
  preserveSelection = false,
  loansChanged = false,
  mode: ComparisonScheduleMode = 'immediate',
) {
  if (!props.loans.length) {
    comparison.cancel()
    recommendations.value = null
    fullPayoff.value = null
    errors.value = {}
    return
  }
  paymentDate.value = today()
  const oneTimeCents = parseMoney(amount.value)
  const extraMonthlyCents = enteredMonthlyCents.value
  errors.value = {}
  if (oneTimeCents === null) errors.value.amount = 'Enter $0–$10,000,000 with up to two decimal places.'
  if (extraMonthlyCents === null) errors.value.monthly = 'Enter $0–$10,000,000 with up to two decimal places.'
  if ((oneTimeCents || extraMonthlyCents) && unavailable.value) errors.value.general = unavailable.value

  if (Object.keys(errors.value).length || oneTimeCents === null || extraMonthlyCents === null) {
    comparison.cancel()
    if (loansChanged && !unavailable.value && lastValidRequest.value) {
      const refreshedAutoQuote = lastValidRequest.value.usedFullPayoffSource === 'goal'
        && cardFor('one-time').enabled
        && oneTimeCents !== null
        && fullPayoffSource.value === 'goal'
        && preFullPayoff !== null
      const effectiveOneTime = refreshedAutoQuote ? oneTimeCents : lastValidRequest.value.oneTimeCents
      applyComparison(effectiveOneTime, lastValidRequest.value.extraMonthlyCents, {
        preserveSelection,
        fallback: true,
        allowedFullPayoffSource: lastValidRequest.value.usedFullPayoffSource,
        payoffBy: lastValidRequest.value.payoffBy,
      })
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
  applyComparison(oneTimeCents, extraMonthlyCents, {
    preserveSelection,
    payoffBy,
    scheduleMode: mode,
    onSettled: (usedSource) => {
      lastValidRequest.value = { oneTimeCents, extraMonthlyCents, usedFullPayoffSource: usedSource, payoffBy }
    },
  })
}

watch([() => props.loans, amount, monthlyAmount], ([loans, nextAmount, nextMonthly], [previousLoans, previousAmount, previousMonthly]) => {
  const loansChanged = loans !== previousLoans
  const termsChanged = loansChanged && loanTermsKey(loans) !== loanTermsKey(previousLoans)
  const loansOnlyChanged = loansChanged && nextAmount === previousAmount && nextMonthly === previousMonthly
  const mode: ComparisonScheduleMode = loansChanged ? 'immediate' : nextChangeMode
  nextChangeMode = 'immediate'

  if (termsChanged) {
    acceptedGoal = null
    if (lastValidRequest.value?.payoffBy) {
      lastValidRequest.value = { ...lastValidRequest.value, payoffBy: undefined }
    }
  }
  if (!loans.length) acceptedGoal = null
  if (termsChanged || (!loansChanged && !applyingGoal)) cancelGoal()

  if (loansChanged) {
    comparison.cancel()
    recommendations.value = null
    if (!loans.length) {
      fullPayoff.value = null
    } else if (fullPayoffSource.value === 'goal' && preFullPayoff !== null) {
      try {
        const date = today()
        if (!oneTimePaymentAvailability(loans, date)) {
          const quote = payoffToday(loans, date)
          const lump = cardFor('one-time')
          const nextAmountValue = (quote.totalCents / 100).toFixed(2)
          if (lump.amount !== nextAmountValue) lump.amount = nextAmountValue
        }
      } catch (error) {
        const snapshot = preFullPayoff
        fullPayoffSource.value = null
        fullPayoff.value = null
        preFullPayoff = null
        if (snapshot) {
          applyingGoal = true
          const lump = cardFor('one-time')
          const monthly = cardFor('monthly')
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
  const preserveOnLoanRefresh = loansOnlyChanged && (hasInvalidDraft.value || matchesLastSettledAmounts())
  void compare(false, preserveOnLoanRefresh, loansChanged, mode)
})

function stopMotion() {
  isDragging.value = false
  controlsRef.value?.stop()
  nextChangeMode = 'immediate'
  void nextTick(() => {
    comparison.flush()
  })
}

defineExpose({ stopMotion })
</script>

<template>
  <div class="payment-workspace">
    <PaymentActionCard
      :model="actionPlan.hero"
      @inspect-loan="emit('inspectLoan', $event)"
      @review-minimums="emit('reviewMinimums')"
      @include-all="emit('includeAll')"
      @preview-full-payoff="previewFullPayoffFromBudget"
      @exit-full-payoff="exitBudgetFullPayoff"
      @back-to-combined="selectScenario('combined')"
    >
      <template #why>
        <PaymentRecommendationDetails
          v-if="activeRecommendation"
          :recommendation="activeRecommendation"
          :selected="selected"
          :ordinals="actionPlan.ordinals"
          embedded
        />
      </template>
    </PaymentActionCard>

    <PaymentControls
      ref="controlsRef"
      :cards="cards"
      :disabled="!loans.length"
      :balance-cents="baselinePortfolio ? baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents : 0"
      :minimum-cents="baselinePortfolio?.monthlyPaymentCents ?? 0"
      :goal-month="displayedGoalMonth"
      :goal-anchor="goalAnchor"
      :goal-max-months="goalMaxMonths"
      :goal-busy="goalBusy"
      :goal-status="goalStatus"
      :goal-disabled="!loans.length || !!unavailable"
      :errors="errors"
      :has-invalid-draft="hasInvalidWithSavedChart"
      :can-reset="canReset"
      @amount="updateAmount"
      @dragging="handleDragging"
      @commit="comparison.flush"
      @toggle="toggleAmount"
      @goal="setGoal"
      @goal-error="setGoalError"
      @reset="resetExtras"
      @submit="() => { comparison.flush(); void compare(true, false, false, 'immediate') }"
    />

    <a v-if="loans.length" class="recommendation-jump" href="#action-heading" @click.prevent="focusRecommendation">
      View recommendation ↑
    </a>

    <LoanTrajectory
      v-if="baselinePortfolio"
      :portfolio="baselinePortfolio"
      :comparison="previewData"
      :stale-reason="chartStaleReason"
    />

    <details
      v-if="result && !hasInvalidDraft && !goalBusy && result.request.oneTimeCents > 0 && result.request.extraMonthlyCents > 0"
      class="plan-comparison"
    >
      <summary>Compare payment options</summary>
      <ScenarioComparison
        v-if="comparisonResult"
        :result="comparisonResult"
        :selected="selected"
        :updating="comparison.isUpdating.value"
        @select="selectScenario"
        @view-answer="focusRecommendation"
      />
    </details>
  </div>
</template>

<style scoped>
.payment-workspace {
  container-name: plan;
  container-type: inline-size;
  min-width: 0;
}

.recommendation-jump {
  display: inline-flex;
  align-items: center;
  min-height: var(--size-touch-target);
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 600;
  text-underline-offset: 0.2em;
}

@media (min-width: 64rem) {
  .recommendation-jump {
    display: none;
  }
}

.plan-comparison {
  margin-top: var(--space-3);
}

summary {
  cursor: pointer;
  color: var(--text-link);
  font-size: var(--font-sm);
}

@media (any-pointer: coarse), (max-width: 45.999rem) {
  summary {
    display: flex;
    align-items: center;
    min-height: var(--size-touch-target);
  }
}

.plan-comparison > :deep(section) {
  margin-top: var(--space-4);
}
</style>
