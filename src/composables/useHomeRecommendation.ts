import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { parseMoney } from '../domain/loanForm'
import { oneTimePaymentAvailability, type PlanPreferences } from '../domain/oneTimePayment'
import { effectivePreferences, type PaymentRecommendation } from '../domain/paymentRecommendations'
import { payoffToday } from '../domain/payoffToday'
import { paymentWarning } from '../domain/paymentWarning'
import { loanTermsKey, projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { buildHomePlan, IDLE_HOME_PROBE_CENTS } from '../presenters/homePlan'
import { usePaymentComparison, type ComparisonScheduleMode } from './usePaymentComparison'

const MAX_CACHE_ENTRIES = 16

function buildContextKey(
  loans: readonly LoanRecord[],
  date: string,
  preferences: PlanPreferences,
): string {
  const strat = preferences.strategy.kind === 'target-loan'
    ? `target:${preferences.strategy.loanId}`
    : preferences.strategy.kind
  return `${date}#${strat}#${preferences.rollFreedMinimums ? 1 : 0}#${loanTermsKey(loans)}`
}

function buildCacheKey(contextKey: string, amountCents: number): string {
  return `${amountCents}#${contextKey}`
}

export interface UseHomeRecommendationOptions {
  freshness?: () => PortfolioFreshnessSummary | null
}

export function useHomeRecommendation(
  includedLoans: () => readonly LoanRecord[],
  allLoans: () => readonly LoanRecord[],
  currentDate: () => string,
  preferences: () => PlanPreferences,
  options: UseHomeRecommendationOptions = {},
) {
  const comparison = usePaymentComparison()
  const recommendation = shallowRef<PaymentRecommendation | null>(null)
  const settledWasActive = shallowRef(false)
  const isUpdating = shallowRef(false)
  const cashInput = ref('')
  const nextScheduleMode = ref<ComparisonScheduleMode>('immediate')
  const cache = new Map<string, PaymentRecommendation>()
  let settledContextKey = ''

  const parsedInput = computed(() => {
    const trimmed = cashInput.value.trim()
    if (!trimmed) {
      return { valid: true, cents: 0, error: null as string | null }
    }
    const cents = parseMoney(trimmed)
    if (cents === null) {
      return { valid: false, cents: 0, error: 'Enter a dollar amount between $0 and $10,000,000.' }
    }
    return { valid: true, cents, error: null as string | null }
  })

  const inputError = computed(() => parsedInput.value.error)
  const enteredCents = computed(() => (parsedInput.value.valid ? parsedInput.value.cents : 0))

  const baselinePortfolio = computed(() => projectPortfolio(includedLoans()))
  const warningLoanCount = computed(() =>
    (baselinePortfolio.value?.loans ?? []).filter(({ projection }) => paymentWarning(projection) !== null).length,
  )
  const unavailableMessage = computed(() => {
    const loans = includedLoans()
    if (loans.length === 0) return null
    return oneTimePaymentAvailability(loans, currentDate())
  })

  const payoffTodayTotalCents = computed(() => {
    const loans = includedLoans()
    if (loans.length === 0 || unavailableMessage.value) return null
    try {
      return payoffToday(loans, currentDate()).totalCents
    } catch {
      return null
    }
  })

  const effectivePrefs = computed(() => effectivePreferences(preferences(), includedLoans()))

  function setCached(key: string, value: PaymentRecommendation) {
    if (cache.has(key)) cache.delete(key)
    cache.set(key, value)
    if (cache.size > MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }

  watch(
    () => [
      includedLoans(),
      currentDate(),
      effectivePrefs.value,
      baselinePortfolio.value,
      unavailableMessage.value,
      payoffTodayTotalCents.value,
      parsedInput.value.valid,
      enteredCents.value,
    ] as const,
    ([loans, date, prefs, baseline, unavailable, payoffCents, inputValid, cashCents]) => {
      const requestedMode = nextScheduleMode.value
      nextScheduleMode.value = 'immediate'
      const contextKey = buildContextKey(loans, date, prefs)

      // Invalid input immediately leaves active cash mode so a stale "Send $X" instruction never stays visible.
      const isActiveCash = inputValid && cashCents > 0
      const targetAmountCents = isActiveCash ? cashCents : IDLE_HOME_PROBE_CENTS
      const mode: ComparisonScheduleMode = inputValid ? requestedMode : 'immediate'

      const canRun = isActiveCash
        ? loans.length >= 1 && !unavailable
        : loans.length >= 2
          && baseline?.projection.status === 'paid-off'
          && !unavailable
          && (payoffCents === null || payoffCents > IDLE_HOME_PROBE_CENTS)

      if (!canRun) {
        comparison.cancel()
        recommendation.value = null
        settledWasActive.value = false
        settledContextKey = ''
        isUpdating.value = false
        return
      }

      const key = buildCacheKey(contextKey, targetAmountCents)
      const cached = cache.get(key)
      if (cached) {
        comparison.cancel()
        recommendation.value = cached
        settledWasActive.value = isActiveCash
        settledContextKey = contextKey
        isUpdating.value = false
        return
      }

      if (!inputValid || contextKey !== settledContextKey) {
        recommendation.value = null
        settledWasActive.value = false
        settledContextKey = ''
      }

      isUpdating.value = true
      comparison.schedule({
        loans: [...loans],
        request: {
          oneTimeCents: targetAmountCents,
          extraMonthlyCents: 0,
          date,
          preferences: prefs,
        },
        onSuccess: (recommendations) => {
          const next = recommendations.plans['one-time'] ?? null
          if (next) setCached(key, next)
          recommendation.value = next
          settledWasActive.value = isActiveCash && next !== null
          settledContextKey = next ? contextKey : ''
          isUpdating.value = false
        },
        onError: () => {
          recommendation.value = null
          settledWasActive.value = false
          settledContextKey = ''
          isUpdating.value = false
        },
      }, mode)
    },
    { immediate: true },
  )

  function setCashInput(value: string, mode: ComparisonScheduleMode = 'debounced') {
    nextScheduleMode.value = mode
    cashInput.value = value
  }

  function toggleChip(amountCents: number) {
    if (enteredCents.value === amountCents && parsedInput.value.valid) {
      clearCash()
      return
    }
    const dollars = amountCents % 100 === 0 ? String(amountCents / 100) : (amountCents / 100).toFixed(2)
    setCashInput(dollars, 'immediate')
  }

  function clearCash() {
    setCashInput('', 'immediate')
  }

  onBeforeUnmount(() => {
    comparison.dispose()
  })

  const displayedActiveAmountCents = computed(() =>
    settledWasActive.value && recommendation.value
      ? recommendation.value.result.request.oneTimeCents
      : 0,
  )

  const homePlan = computed(() => buildHomePlan({
    allSortedLoans: allLoans(),
    includedLoans: includedLoans(),
    baselinePortfolio: baselinePortfolio.value,
    warningLoanCount: warningLoanCount.value,
    recommendation: recommendation.value,
    activeAmountCents: displayedActiveAmountCents.value,
    payoffTodayTotalCents: payoffTodayTotalCents.value,
    unavailableMessage: unavailableMessage.value,
    isUpdating: isUpdating.value,
    preferences: effectivePrefs.value,
    freshness: options.freshness?.() ?? null,
  }))

  return {
    homePlan,
    baselinePortfolio,
    isUpdating,
    cashInput,
    enteredCents,
    inputError,
    setCashInput,
    toggleChip,
    clearCash,
  }
}
