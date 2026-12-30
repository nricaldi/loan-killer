<script setup lang="ts">
import { computed } from 'vue'
import { daysBetween } from '../domain/dates'
import type { ExtraScenarioId } from '../domain/paymentScenarios'
import type { PaymentRecommendation, RecommendedOption } from '../domain/paymentRecommendations'
import {
  explainRecommendationChoice,
  type HigherRateComparisonExplanation,
  type ManualStrategyComparisonExplanation,
  type MonthlyStrategyExplanation,
  type RecommendationExplanation,
} from '../domain/recommendationExplanation'
import { recurringPolicyKey, strategyNames, type RecurringPolicy, type RepaymentStrategy } from '../domain/recurringPayments'
import { dateDistance, formatDate, money } from '../format'
import { formatLoanName, strategyShortLabel } from '../presenters/actionPlan'
import { toPlanFutureInterestCents } from '../presenters/repaymentCosts'

const props = withDefaults(defineProps<{
  recommendation: PaymentRecommendation
  selected: ExtraScenarioId
  embedded?: boolean
  ordinals?: Record<string, number>
  explanation?: RecommendationExplanation | null
}>(), { embedded: false, ordinals: () => ({}), explanation: undefined })

const emit = defineEmits<{
  inspectLoan: [loanId: string]
  editLoan: [loanId: string, event: MouseEvent]
}>()

const plan = computed(() => props.recommendation.result.scenarios.find(({ id }) => id === props.selected))
const includesOneTime = computed(() => props.selected !== 'monthly' && props.recommendation.result.request.oneTimeCents > 0)
const monthlyExtraCents = computed(() => props.selected === 'one-time' ? 0 : props.recommendation.result.request.extraMonthlyCents)
const minimumCents = computed(() => props.recommendation.result.oneTime.baseline.monthlyPaymentCents)
const portfolioAccruedInterestCents = computed(() => props.recommendation.result.oneTime.baseline.accruedInterestCents)
const targetLoan = computed(() => props.recommendation.result.oneTime.targetBaseline.loan)

function formatFutureInterest(remainingInterestCents: number | null): string {
  const futureInterestCents = toPlanFutureInterestCents(remainingInterestCents, portfolioAccruedInterestCents.value)
  return futureInterestCents === null ? 'Not available' : money(futureInterestCents)
}
const targetName = computed(() => formatLoanName(targetLoan.value, props.ordinals))
const primaryInspectTarget = computed(() => {
  if (includesOneTime.value) return { id: targetLoan.value.id, name: targetName.value }
  const firstMonthly = props.recommendation.firstMonthlyPayments[0]
  if (firstMonthly && props.recommendation.firstMonthlyPayments.length === 1) {
    return { id: firstMonthly.loanId, name: optionLoanName(firstMonthly.loanId, firstMonthly.loanName) }
  }
  return null
})

const resolvedExplanation = computed(() =>
  props.explanation !== undefined
    ? props.explanation
    : explainRecommendationChoice(props.recommendation, props.selected),
)
const higherRateComparison = computed<HigherRateComparisonExplanation | null>(() =>
  resolvedExplanation.value?.kind === 'lower-rate-beats-higher-rate' ? resolvedExplanation.value : null,
)
const monthlyStrategyComparison = computed<MonthlyStrategyExplanation | null>(() =>
  resolvedExplanation.value?.kind === 'monthly-strategy' ? resolvedExplanation.value : null,
)
const manualComparison = computed<ManualStrategyComparisonExplanation | null>(() =>
  resolvedExplanation.value?.kind === 'manual-vs-auto' ? resolvedExplanation.value : null,
)
const isManualStrategy = computed(() => props.recommendation.preferences.strategy.kind !== 'auto')

const chosenStrategyLabel = computed(() => {
  const strategy = props.recommendation.preferences.strategy
  if (strategy.kind === 'target-loan') {
    const loan = props.recommendation.result.oneTime.baseline.loans.find(({ loan: item }) => item.id === strategy.loanId)?.loan
    return loan ? `${formatLoanName(loan, props.ordinals)} first` : 'Target loan'
  }
  if (strategy.kind === 'highest-rate') return 'Highest rate first'
  if (strategy.kind === 'smallest-balance') return 'Smallest balance first'
  return strategyShortLabel(strategy)
})

const targetPayoffChange = computed(() => {
  if (!includesOneTime.value || !plan.value) return null
  const before = props.recommendation.result.oneTime.targetBaseline.projection
  const after = plan.value.portfolio.loans.find(({ loan }) => loan.id === props.recommendation.result.request.loanId)?.projection
  if (before.status !== 'paid-off' || after?.status !== 'paid-off') return null
  const days = daysBetween(after.payoffDate, before.payoffDate)
  return days === 0 ? 'same payoff date' : `${dateDistance(after.payoffDate, before.payoffDate)} ${days > 0 ? 'sooner' : 'later'}`
})

function optionLoanName(loanId: string, loanName: string) {
  return formatLoanName({ id: loanId, name: loanName }, props.ordinals)
}

function policyLabel(policy: RecurringPolicy | undefined, fallback: RepaymentStrategy) {
  if (policy?.kind === 'target-loan') {
    const loan = props.recommendation.result.oneTime.baseline.loans.find(({ loan: item }) => item.id === policy.loanId)?.loan
    return loan ? `${formatLoanName(loan, props.ordinals)} first` : 'Target loan'
  }
  return strategyNames[policy?.kind ?? fallback]
}

function optionKey(option: RecommendedOption) {
  const policyKey = recurringPolicyKey(option.recurringPolicy ?? { kind: option.strategy })
  const orderKey = option.oneTimeOrder
    ? (option.oneTimeOrder.kind === 'target-loan' ? `target:${option.oneTimeOrder.loanId}` : option.oneTimeOrder.kind)
    : 'none'
  return `${option.loanId}-${orderKey}-${policyKey}-${option.allocationHash ?? ''}`
}

function oneTimeTargetLabel(option: RecommendedOption) {
  const name = optionLoanName(option.loanId, option.loanName)
  const policyKey = recurringPolicyKey(option.recurringPolicy ?? { kind: option.strategy })
  const hasDuplicateStart = props.recommendation.alternatives.some((other) =>
    other !== option
    && other.loanId === option.loanId
    && recurringPolicyKey(other.recurringPolicy ?? { kind: other.strategy }) === policyKey,
  )
  if (!hasDuplicateStart || (option.oneTimeEffect?.allocationCount ?? 0) <= 1) return name
  const spillOrder = option.oneTimeOrder?.kind === 'smallest-balance'
    ? 'smallest balance next'
    : 'highest rate next'
  return `${name} (${spillOrder})`
}

function label(option: RecommendedOption, selected: ExtraScenarioId) {
  const policyText = policyLabel(option.recurringPolicy, option.strategy)
  if (selected === 'monthly') return policyText
  const targetText = oneTimeTargetLabel(option)
  const showRolloverPolicy = selected === 'one-time'
    && props.recommendation.preferences.rollFreedMinimums
    && props.recommendation.result.oneTime.baseline.loans.length >= 2
  return selected === 'one-time' && !showRolloverPolicy
    ? targetText
    : `${targetText} today · ${policyText}`
}

function formatBaselineEnd(date: string | null, sameMonthCollision: boolean, status: string) {
  if (!date) {
    return status === 'insufficient-payment' ? 'Minimum won’t pay off' : 'Over 100 yrs at min'
  }
  return `Ends ${formatDate(date, !sameMonthCollision)} at min`
}

const sameBaselineMonth = computed(() => {
  const cmp = higherRateComparison.value
  if (!cmp?.winner.baselinePayoffDate || !cmp.comparator.baselinePayoffDate) return false
  return cmp.winner.baselinePayoffDate.slice(0, 7) === cmp.comparator.baselinePayoffDate.slice(0, 7)
})

const comparisonLead = computed(() => {
  const cmp = higherRateComparison.value
  if (!cmp) return null
  const winnerName = optionLoanName(cmp.winner.loanId, cmp.winner.loanName)
  const comparatorName = optionLoanName(cmp.comparator.loanId, cmp.comparator.loanName)
  const requestedCents = props.recommendation.result.request.oneTimeCents
  const winnerAppliedCents = cmp.winner.oneTimeEffect?.appliedCents ?? requestedCents
  const comparatorAppliedCents = cmp.comparator.oneTimeEffect?.appliedCents ?? requestedCents
  const winnerAmount = money(winnerAppliedCents)
  const comparatorAmount = money(comparatorAppliedCents)
  const winnerSpills = (cmp.winner.oneTimeEffect?.allocationCount ?? props.recommendation.oneTimePlan.allocations.length) > 1
  const comparatorSpills = (cmp.comparator.oneTimeEffect?.allocationCount ?? 1) > 1
  const sameApplied = winnerAppliedCents === comparatorAppliedCents && !winnerSpills && !comparatorSpills
  const prefix = cmp.mode === 'combined' ? 'With this monthly strategy, ' : ''
  const winnerPhrase = winnerSpills
    ? `starting ${winnerAmount} with ${winnerName}`
    : `sending ${winnerAmount} to ${winnerName}`
  const comparatorPhrase = comparatorSpills
    ? `starting ${comparatorAmount} with ${comparatorName}`
    : sameApplied
      ? `sending it to ${comparatorName}`
      : `sending ${comparatorAmount} to ${comparatorName}`
  const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
  const leadStart = prefix ? `${prefix}${winnerPhrase}` : cap(winnerPhrase)

  switch (cmp.rankingOutcome) {
    case 'exact-tie':
      return sameApplied
        ? `${leadStart} or ${comparatorName} produces the same total interest and payoff date.`
        : `${leadStart} or ${comparatorPhrase} produces the same total interest and payoff date.`
    case 'complete-over-incomplete':
      return `${leadStart} reaches a complete payoff estimate, while ${comparatorPhrase} does not.`
    case 'meets-goal-date': {
      const goal = formatDate(cmp.payoffBy!, true)
      if (cmp.interestDeltaCents !== null && cmp.interestDeltaCents < 0) {
        return `${leadStart} meets your ${goal} goal (costs ${money(Math.abs(cmp.interestDeltaCents))} more in projected interest than ${comparatorPhrase}).`
      }
      return `${leadStart} meets your ${goal} goal, while ${comparatorPhrase} misses it.`
    }
    case 'same-interest-earlier-payoff':
      return `${cmp.mode === 'combined' ? 'With this monthly strategy, total' : 'Total'} interest is the same, and ${winnerPhrase} finishes the plan ${dateDistance(cmp.winner.optionPayoffDate!, cmp.comparator.optionPayoffDate!)} earlier than ${comparatorPhrase}.`
    default:
      return `${leadStart} costs ${money(Math.abs(cmp.interestDeltaCents ?? 0))} less in projected interest than ${comparatorPhrase}.`
  }
})

function oneTimeEffectNote(cmp: HigherRateComparisonExplanation, which: 'winner' | 'comparator') {
  const facts = cmp[which]
  const effect = facts.oneTimeEffect
  if (!effect) return null
  const spills = effect.allocationCount > 1
  if (effect.unusedCents > 0) {
    return spills
      ? `${money(effect.appliedCents)} applied across loans today (${money(effect.unusedCents)} unused)`
      : `${money(effect.appliedCents)} applied to ${optionLoanName(facts.loanId, facts.loanName)} today (${money(effect.unusedCents)} unused)`
  }
  if (spills) {
    return `${money(effect.appliedCents)} applied across loans today (spills over after paying off ${optionLoanName(facts.loanId, facts.loanName)})`
  }
  if (effect.principalPaidCents === 0 && effect.interestPaidCents > 0) {
    return `${money(effect.interestPaidCents)} to unpaid interest today ($0.00 to principal)`
  }
  if (effect.interestPaidCents > 0 && effect.principalPaidCents > 0) {
    return `${money(effect.principalPaidCents)} to principal, ${money(effect.interestPaidCents)} to unpaid interest`
  }
  return null
}

const allOptionsLabel = computed(() => {
  const count = props.recommendation.alternatives.length
  if (props.selected === 'one-time') return `Compare all ${count} targets`
  if (props.selected === 'combined') return `Compare all ${count} plans`
  return count === 2 ? 'Compare both strategies' : `Compare all ${count} strategies`
})
</script>

<template>
  <div class="recommendation-details">
    <p v-if="!embedded && recommendation.fastestAlternative" class="tradeoff">An alternative finishes {{ dateDistance(recommendation.option.payoffDate!, recommendation.fastestAlternative.payoffDate!) }} sooner for {{ money(recommendation.fastestAlternative.interestCents! - recommendation.option.interestCents!) }} more interest.</p>
    <component :is="embedded ? 'div' : 'details'">
      <summary v-if="!embedded">Why this recommendation?</summary>

      <div v-if="higherRateComparison" class="pairwise-section" data-testid="pairwise-explanation">
        <p class="pairwise-lead">{{ comparisonLead }}</p>

        <div class="comparison-rows">
          <div class="comparison-row is-winner recommended">
            <div class="row-top">
              <span class="row-loan">
                <span class="row-dot winner-dot" aria-hidden="true" />
                <strong>{{ optionLoanName(higherRateComparison.winner.loanId, higherRateComparison.winner.loanName) }}</strong>
                <span class="row-apr">{{ higherRateComparison.winner.annualRatePercent }}%</span>
              </span>
              <span class="row-payment">{{ money(higherRateComparison.winner.monthlyPaymentCents) }}/mo min</span>
            </div>
            <div class="row-bottom">
              <span>{{ formatBaselineEnd(higherRateComparison.winner.baselinePayoffDate, sameBaselineMonth, higherRateComparison.winner.baselineStatus) }}</span>
              <span>Future interest: <strong>{{ formatFutureInterest(higherRateComparison.winner.optionInterestCents) }}</strong></span>
            </div>
            <p v-if="oneTimeEffectNote(higherRateComparison, 'winner')" class="row-effect">
              {{ oneTimeEffectNote(higherRateComparison, 'winner') }}
            </p>
          </div>

          <div class="comparison-row">
            <div class="row-top">
              <span class="row-loan">
                <span class="row-dot" aria-hidden="true" />
                <strong>{{ optionLoanName(higherRateComparison.comparator.loanId, higherRateComparison.comparator.loanName) }}</strong>
                <span class="row-apr">{{ higherRateComparison.comparator.annualRatePercent }}%</span>
              </span>
              <span class="row-payment strong-payment">{{ money(higherRateComparison.comparator.monthlyPaymentCents) }}/mo min</span>
            </div>
            <div class="row-bottom">
              <span>{{ formatBaselineEnd(higherRateComparison.comparator.baselinePayoffDate, sameBaselineMonth, higherRateComparison.comparator.baselineStatus) }}</span>
              <span>Future interest: {{ formatFutureInterest(higherRateComparison.comparator.optionInterestCents) }}</span>
            </div>
            <p v-if="oneTimeEffectNote(higherRateComparison, 'comparator')" class="row-effect">
              {{ oneTimeEffectNote(higherRateComparison, 'comparator') }}
            </p>
          </div>
        </div>

        <p v-if="higherRateComparison.mode === 'combined' && higherRateComparison.comparatorGetsFirstMonthlyExtra" class="monthly-followup">
          {{ optionLoanName(higherRateComparison.comparator.loanId, higherRateComparison.comparator.loanName) }} still receives your next monthly extra payment.
        </p>

        <button
          class="check-loan-button"
          type="button"
          data-testid="check-comparator-loan"
          @click="emit('editLoan', higherRateComparison.comparator.loanId, $event)"
        >
          <span>Check {{ optionLoanName(higherRateComparison.comparator.loanId, higherRateComparison.comparator.loanName) }}’s {{ money(higherRateComparison.comparator.monthlyPaymentCents) }}/mo</span>
          <span aria-hidden="true">›</span>
        </button>
      </div>

      <div v-else-if="manualComparison" class="pairwise-section" data-testid="manual-vs-auto-explanation">
        <div class="comparison-rows">
          <div class="comparison-row">
            <div class="row-top">
              <span class="row-loan">
                <span class="row-dot" :class="{ 'winner-dot': manualComparison.extraInterestCents === 0 }" aria-hidden="true" />
                <strong>Your plan ({{ chosenStrategyLabel }})</strong>
              </span>
              <span class="row-payment strong-payment">
                <span class="row-interest-label">Future interest:</span>
                {{ formatFutureInterest(manualComparison.chosenInterestCents) }}
              </span>
            </div>
            <div class="row-bottom">
              <span>Selected strategy</span>
              <span>{{ manualComparison.chosenPayoffDate ? `Debt-free ${formatDate(manualComparison.chosenPayoffDate)}` : 'No payoff estimate' }}</span>
            </div>
          </div>
          <div class="comparison-row is-winner recommended">
            <div class="row-top">
              <span class="row-loan">
                <span class="row-dot winner-dot" aria-hidden="true" />
                <strong>Auto (lowest projected interest)</strong>
              </span>
              <span class="row-payment">
                <span class="row-interest-label">Future interest:</span>
                {{ formatFutureInterest(manualComparison.autoInterestCents) }}
              </span>
            </div>
            <div class="row-bottom">
              <span>{{ manualComparison.payoffBy ? 'Lowest interest meeting your goal' : 'Lowest projected interest compared' }}</span>
              <span>{{ manualComparison.autoPayoffDate ? `Debt-free ${formatDate(manualComparison.autoPayoffDate)}` : 'No payoff estimate' }}</span>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="monthlyStrategyComparison" class="pairwise-section" data-testid="monthly-strategy-explanation">
        <div class="comparison-rows">
          <div class="comparison-row is-winner recommended">
            <div class="row-top">
              <span class="row-loan"><span class="row-dot winner-dot" aria-hidden="true" /><strong>{{ policyLabel(monthlyStrategyComparison.winningPolicy, monthlyStrategyComparison.winningStrategy) }}</strong></span>
              <span class="row-payment strong-payment"><span class="row-interest-label">Future interest:</span> {{ formatFutureInterest(monthlyStrategyComparison.winningInterestCents) }}</span>
            </div>
            <div class="row-bottom">
              <span>Recommended monthly method</span>
              <span>{{ monthlyStrategyComparison.winningPayoffDate ? `Debt-free ${formatDate(monthlyStrategyComparison.winningPayoffDate)}` : 'No payoff estimate' }}</span>
            </div>
          </div>
          <div class="comparison-row">
            <div class="row-top">
              <span class="row-loan"><span class="row-dot" aria-hidden="true" /><strong>{{ policyLabel(monthlyStrategyComparison.alternativePolicy, monthlyStrategyComparison.alternativeStrategy) }}</strong></span>
              <span class="row-payment"><span class="row-interest-label">Future interest:</span> {{ formatFutureInterest(monthlyStrategyComparison.alternativeInterestCents) }}</span>
            </div>
            <div class="row-bottom">
              <span>Alternative monthly method</span>
              <span>{{ monthlyStrategyComparison.alternativePayoffDate ? `Debt-free ${formatDate(monthlyStrategyComparison.alternativePayoffDate)}` : 'No payoff estimate' }}</span>
            </div>
          </div>
        </div>
      </div>

      <p v-if="monthlyExtraCents > 0" class="monthly-budget" data-testid="monthly-budget">
        {{ money(minimumCents) }} minimums + {{ money(monthlyExtraCents) }} extra = <strong>{{ money(minimumCents + monthlyExtraCents) }} starting monthly budget</strong>
      </p>
      <p v-if="includesOneTime && recommendation.oneTimePlan.allocations.length === 1" class="impact-note">
        {{ money(recommendation.result.oneTime.appliedCents) }} applied to {{ targetName }}.<template v-if="targetPayoffChange && recommendation.result.oneTime.baseline.loans.length > 1"> This loan’s payoff: <strong>{{ targetPayoffChange }}</strong>.</template>
      </p>
      <p v-if="recommendation.firstMonthlyPayments.length" class="monthly-recommendation">
        First extra payment ({{ formatDate(recommendation.result.recurringStartDate) }}): <span v-for="(payment, index) in recommendation.firstMonthlyPayments" :key="payment.loanId">{{ index ? '; ' : '' }}<strong>{{ money(payment.amountCents) }} to {{ optionLoanName(payment.loanId, payment.loanName) }}</strong></span>.
      </p>

      <p v-if="recommendation.option.payoffDate === null">None of the compared options has a complete payoff estimate. The chart is a preview, not a lowest-cost recommendation. Try a larger payment.</p>
      <p v-else-if="isManualStrategy">Auto chooses the lowest projected interest among the compared plans{{ recommendation.payoffBy ? ` that meet ${formatDate(recommendation.payoffBy)}` : '' }}.</p>
      <p v-else-if="recommendation.payoffBy">Auto chooses the lowest projected interest among the compared plans that meet {{ formatDate(recommendation.payoffBy) }}.</p>
      <p v-else-if="recommendation.result.oneTime.baseline.loans.length === 1">There’s one loan in this view, so your extra payment has only one destination. Payments cover unpaid interest before principal.</p>
      <p v-else-if="recommendation.alternatives.length === 1">Every compared strategy produces the same modeled payment schedule and total interest for these loans.</p>
      <p v-else-if="recommendation.tied">More than one option ties for the lowest projected interest and the same overall payoff date. The tied options give the same modeled outcome.</p>
      <p v-else-if="!higherRateComparison">We compared {{ recommendation.alternatives.length }} options using these amounts and payment dates. This has the lowest projected total interest among options with a complete payoff estimate; an earlier overall payoff breaks an interest tie.</p>
      <p v-if="selected !== 'monthly'">One-time payments spill over to remaining loans in priority order. Only money above your total payoff stays unused.</p>

      <div v-if="primaryInspectTarget" class="why-target-action">
        <button
          class="view-loan-button"
          type="button"
          @click="emit('inspectLoan', primaryInspectTarget.id)"
        >
          View {{ primaryInspectTarget.name }} <span aria-hidden="true">›</span>
        </button>
      </div>

      <details v-if="!isManualStrategy && ((selected !== 'monthly' && recommendation.alternatives.length > 1) || recommendation.alternatives.length > 2)" class="all-options-details">
        <summary>{{ allOptionsLabel }}</summary>
        <div class="comparison-rows all-options-list" role="region" aria-label="Compared payment allocations" tabindex="0">
          <div
            v-for="option in recommendation.alternatives"
            :key="optionKey(option)"
            class="comparison-row"
            :class="{ 'is-winner': option === recommendation.option, recommended: option === recommendation.option }"
          >
            <div class="row-top">
              <span class="row-loan">
                <span class="row-dot" :class="{ 'winner-dot': option === recommendation.option }" aria-hidden="true" />
                <strong>{{ label(option, selected) }}</strong>
              </span>
              <span class="row-payment"><span class="row-interest-label">Future interest:</span> {{ formatFutureInterest(option.interestCents) }}</span>
            </div>
            <div class="row-bottom">
              <span>{{ option === recommendation.option ? (option.payoffDate ? (recommendation.tied ? 'Tied best' : 'Recommended') : 'Preview') : 'Alternative' }}</span>
              <span>{{ option.payoffDate ? `Debt-free ${formatDate(option.payoffDate)}` : 'No payoff estimate' }}</span>
            </div>
          </div>
        </div>
      </details>
    </component>
  </div>
</template>

<style scoped>
.recommendation-details { margin-top: var(--space-3); font-size: var(--font-sm); }
summary { cursor: pointer; color: var(--text-link); min-height: var(--size-touch-target); padding-block: var(--space-2); display: flex; align-items: center; font-weight: 600; }
p { margin: var(--space-2) 0; color: var(--text-secondary); line-height: 1.5; }
.monthly-budget strong, .impact-note strong, .monthly-recommendation strong { color: var(--text); }
.tradeoff { color: var(--text); }

.pairwise-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-bottom: var(--space-3);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--border);
}

.pairwise-lead {
  margin: 0;
  color: var(--text);
  font-size: var(--font-sm);
  line-height: 1.45;
}

.comparison-rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.comparison-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--surface-muted);
  font-variant-numeric: tabular-nums;
}

.comparison-row:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.row-top,
.row-bottom {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 2px var(--space-3);
}

.row-loan {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: var(--text);
  font-size: var(--font-sm);
  min-width: 0;
  overflow-wrap: anywhere;
}

.row-dot {
  width: 7px;
  height: 7px;
  border-radius: var(--radius-full);
  border: 1.5px solid var(--border-strong);
  flex-shrink: 0;
  transform: translateY(-1px);
}

.row-dot.winner-dot {
  border-color: var(--savings);
  background: var(--savings);
}

.row-apr {
  color: var(--text-muted);
  font-size: var(--font-xs);
  font-weight: 500;
}

.row-payment {
  color: var(--text-secondary);
  font-size: var(--font-sm);
  font-weight: 600;
  white-space: nowrap;
}

.row-payment.strong-payment {
  color: var(--text);
  font-weight: 700;
}

.row-interest-label {
  color: var(--text-muted);
  font-weight: 500;
}

.row-bottom {
  padding-left: 13px;
  font-size: var(--font-xs);
  color: var(--text-muted);
}

.row-bottom strong {
  color: var(--text);
}

.row-effect {
  margin: 2px 0 0;
  padding-left: 13px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
}

.monthly-followup {
  margin: 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
}

.check-loan-button {
  width: 100%;
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-size: var(--font-sm);
  font-weight: 650;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
}

.check-loan-button:hover {
  background: #eaeaea;
}

.why-target-action {
  margin-top: var(--space-2);
}

.view-loan-button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: var(--size-touch-target);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.all-options-details {
  margin-top: var(--space-2);
  border-top: 1px solid var(--border);
  padding-top: var(--space-1);
}

.all-options-list {
  margin-top: var(--space-2);
  max-height: 18rem;
  overflow: auto;
}
</style>
