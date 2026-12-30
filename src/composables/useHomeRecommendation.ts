import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import { oneTimePaymentAvailability, type PlanPreferences } from '../domain/oneTimePayment'
import { effectivePreferences, type PaymentRecommendation } from '../domain/paymentRecommendations'
import { payoffToday } from '../domain/payoffToday'
import { projectPortfolio, type LoanRecord } from '../domain/portfolio'
import { paymentWarning } from '../domain/paymentWarning'
import { buildHomePlan, IDLE_HOME_PROBE_CENTS } from '../presenters/homePlan'
import { usePaymentComparison } from './usePaymentComparison'

function buildCacheKey(
  loans: readonly LoanRecord[],
  date: string,
  preferences: PlanPreferences,
): string {
  const loanPart = loans.map((l) =>
    `${l.id}:${l.principalCents}:${l.accruedInterestCents}:${l.annualRatePercent}:${l.monthlyPaymentCents}:${l.balanceDate}:${l.nextPaymentDate}`,
  ).join('|')
  const strat = preferences.strategy.kind === 'target-loan'
    ? `target:${preferences.strategy.loanId}`
    : preferences.strategy.kind
  return `${date}#${strat}#${preferences.rollFreedMinimums ? 1 : 0}#${loanPart}`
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
  const isUpdating = shallowRef(false)
  let lastKey = ''
  let lastCachedRecommendation: PaymentRecommendation | null = null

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

  watch(
    () => [includedLoans(), currentDate(), effectivePrefs.value, baselinePortfolio.value, unavailableMessage.value, payoffTodayTotalCents.value] as const,
    ([loans, date, prefs, baseline, unavailable, payoffCents]) => {
      const canProbe = loans.length >= 2
        && baseline?.projection.status === 'paid-off'
        && !unavailable
        && (payoffCents === null || payoffCents > IDLE_HOME_PROBE_CENTS)

      if (!canProbe) {
        comparison.cancel()
        recommendation.value = null
        isUpdating.value = false
        lastKey = ''
        lastCachedRecommendation = null
        return
      }

      const key = buildCacheKey(loans, date, prefs)
      if (key === lastKey && lastCachedRecommendation) {
        recommendation.value = lastCachedRecommendation
        isUpdating.value = false
        return
      }

      isUpdating.value = true
      comparison.schedule({
        loans: [...loans],
        request: {
          oneTimeCents: IDLE_HOME_PROBE_CENTS,
          extraMonthlyCents: 0,
          date,
          preferences: prefs,
        },
        onSuccess: (recommendations) => {
          const next = recommendations.plans['one-time'] ?? null
          lastKey = key
          lastCachedRecommendation = next
          recommendation.value = next
          isUpdating.value = false
        },
        onError: () => {
          recommendation.value = null
          isUpdating.value = false
        },
      }, 'immediate')
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    comparison.dispose()
  })

  const homePlan = computed(() => buildHomePlan({
    allSortedLoans: allLoans(),
    includedLoans: includedLoans(),
    baselinePortfolio: baselinePortfolio.value,
    warningLoanCount: warningLoanCount.value,
    recommendation: recommendation.value,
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
  }
}
