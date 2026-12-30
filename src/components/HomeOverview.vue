<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useHomeRecommendation } from '../composables/useHomeRecommendation'
import type { PortfolioFreshnessSummary } from '../domain/balanceFreshness'
import type { PlanPreferences } from '../domain/oneTimePayment'
import type { LoanRecord } from '../domain/portfolio'
import HomeHeroCard from './HomeHeroCard.vue'
import HomeQuickCashCard from './HomeQuickCashCard.vue'
import HomeWhyDialog from './HomeWhyDialog.vue'

const props = withDefaults(defineProps<{
  loans: readonly LoanRecord[]
  allLoans?: readonly LoanRecord[]
  currentDate: string
  preferences: PlanPreferences
  freshness?: PortfolioFreshnessSummary | null
}>(), {
  allLoans: undefined,
  freshness: null,
})

const emit = defineEmits<{
  openExplore: []
  inspectLoan: [loanId: string]
  reviewMinimums: []
  includeAll: []
}>()

const {
  homePlan,
  cashInput,
  enteredCents,
  inputError,
  setCashInput,
  toggleChip,
  clearCash,
} = useHomeRecommendation(
  () => props.loans,
  () => props.allLoans ?? props.loans,
  () => props.currentDate,
  () => props.preferences,
  { freshness: () => props.freshness },
)

const whyOpen = ref(false)
let whyTrigger: HTMLElement | null = null

watch(() => [Boolean(homePlan.value.why), Boolean(homePlan.value.hero.updating)] as const, ([hasWhy, updating]) => {
  if (!hasWhy || updating) whyOpen.value = false
})

function openWhy(trigger: HTMLElement | null) {
  if (!homePlan.value.why || homePlan.value.hero.updating) return
  whyTrigger = trigger
  whyOpen.value = true
}

async function closeWhy() {
  whyOpen.value = false
  await nextTick()
  whyTrigger?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="home-workspace" data-testid="home-overview">
    <HomeHeroCard
      :model="homePlan.hero"
      @open-why="openWhy"
      @inspect-loan="emit('inspectLoan', $event)"
      @review-minimums="emit('reviewMinimums')"
      @include-all="emit('includeAll')"
    />

    <HomeQuickCashCard
      v-if="homePlan.hero.kind !== 'empty' && homePlan.hero.kind !== 'all-hidden' && homePlan.hero.kind !== 'unavailable'"
      :model-value="cashInput"
      :active-cents="enteredCents"
      :error="inputError"
      @update:model-value="setCashInput($event, 'debounced')"
      @toggle-chip="toggleChip"
      @clear="clearCash"
    />

    <button
      v-if="homePlan.hero.kind !== 'empty' && homePlan.hero.kind !== 'all-hidden'"
      class="explore-bridge-card"
      type="button"
      data-testid="home-open-explore"
      @click="emit('openExplore')"
    >
      <span class="bridge-copy">
        <span class="bridge-title">Want to pay off faster every month?</span>
        <span class="bridge-sub">Monthly budgets, target dates &amp; interactive chart</span>
      </span>
      <span class="bridge-arrow" aria-hidden="true">→</span>
    </button>

    <HomeWhyDialog
      :open="whyOpen"
      :why="homePlan.why"
      @close="closeWhy"
    />
  </div>
</template>

<style scoped>
.home-workspace {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
}

.explore-bridge-card {
  width: 100%;
  min-height: 3.5rem;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  color: var(--text);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  text-align: left;
}

.explore-bridge-card:hover {
  background: var(--surface-muted);
}

.bridge-copy {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.bridge-title {
  font-size: var(--font-sm);
  font-weight: 700;
  color: var(--text);
  line-height: 1.3;
}

.bridge-sub {
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.35;
}

.bridge-arrow {
  flex-shrink: 0;
  font-size: var(--font-md);
  font-weight: 700;
  color: var(--text-secondary);
}
</style>
