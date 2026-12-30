<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { HomeHeroModel } from '../presenters/homePlan'
import RepaymentBreakdownDialog from './RepaymentBreakdownDialog.vue'
import SlotValue from './SlotValue.vue'

const props = defineProps<{
  model: HomeHeroModel
}>()

const emit = defineEmits<{
  openWhy: [trigger: HTMLElement | null]
  inspectLoan: [loanId: string]
  reviewMinimums: []
  includeAll: []
}>()

const breakdownOpen = ref(false)
const breakdownTriggerRef = ref<HTMLButtonElement | null>(null)
const footerTriggerRef = ref<HTMLButtonElement | null>(null)

// Baseline breakdown stays live during initial idle probe; active scenario breakdown pauses while a new amount settles.
const scenarioActionsDisabled = computed(() =>
  Boolean(props.model.updating) && (props.model.kind === 'active' || props.model.kind === 'payoff-today'),
)

watch(() => [Boolean(props.model.breakdown), scenarioActionsDisabled.value] as const, ([hasBreakdown, disabled]) => {
  if (!hasBreakdown || disabled) {
    breakdownOpen.value = false
  }
})

function openBreakdown() {
  if (!props.model.breakdown || scenarioActionsDisabled.value) return
  breakdownOpen.value = true
}

async function closeBreakdown() {
  breakdownOpen.value = false
  await nextTick()
  breakdownTriggerRef.value?.focus({ preventScroll: true })
}

function handleFooterClick() {
  switch (props.model.footer.kind) {
    case 'why':
      emit('openWhy', footerTriggerRef.value)
      break
    case 'review-loan':
      if (props.model.footer.loanId) emit('inspectLoan', props.model.footer.loanId)
      break
    case 'review-minimums':
      emit('reviewMinimums')
      break
    case 'include-all':
      emit('includeAll')
      break
  }
}
</script>

<template>
  <section
    v-if="model.kind !== 'empty'"
    class="home-hero-card"
    :class="[`kind-${model.kind}`, { 'is-updating': model.updating }]"
    :aria-busy="model.updating || undefined"
    aria-labelledby="home-heading"
    data-testid="home-hero-card"
  >
    <div
      class="home-hero-top"
      :class="{ 'has-stable-height': model.kind !== 'all-hidden' && model.kind !== 'unavailable' }"
    >
      <div class="home-hero-main">
        <h2 id="home-heading" tabindex="-1" class="home-hero-headline" :title="model.headline">
          {{ model.headline }}
        </h2>
        <p
          class="home-hero-subline"
          :class="model.sublineTone ? `tone-${model.sublineTone}` : undefined"
          data-testid="home-hero-subline"
        >
          {{ model.subline }}
        </p>
      </div>

      <div v-if="model.metrics" class="home-hero-metrics">
        <div class="metric-cell">
          <span class="metric-label">{{ model.metrics.debtFree.label }}</span>
          <span
            class="metric-value"
            :class="model.metrics.debtFree.tone ? `tone-${model.metrics.debtFree.tone}` : undefined"
            data-testid="home-debt-free-value"
          >
            <SlotValue :text="model.metrics.debtFree.value" />
          </span>
          <span
            class="metric-caption"
            :class="model.metrics.debtFree.captionTone ? `tone-${model.metrics.debtFree.captionTone}` : undefined"
            data-testid="home-debt-free-caption"
          >
            {{ model.metrics.debtFree.caption }}
          </span>
        </div>

        <div class="metric-cell">
          <button
            v-if="model.breakdown"
            ref="breakdownTriggerRef"
            type="button"
            class="metric-breakdown-button"
            :disabled="scenarioActionsDisabled"
            aria-haspopup="dialog"
            data-testid="home-breakdown-trigger"
            @click="openBreakdown"
          >
            <span class="metric-label">{{ model.metrics.totalToRepay.label }}</span>
            <span class="metric-value" data-testid="home-total-repay-value">
              <SlotValue :text="model.metrics.totalToRepay.value" />
            </span>
            <span class="metric-caption breakdown-caption">
              {{ model.metrics.totalToRepay.caption }} <span aria-hidden="true">›</span>
            </span>
          </button>
          <template v-else>
            <span class="metric-label">{{ model.metrics.totalToRepay.label }}</span>
            <span class="metric-value" data-testid="home-total-repay-value">
              <SlotValue :text="model.metrics.totalToRepay.value" />
            </span>
            <span class="metric-caption">{{ model.metrics.totalToRepay.caption }}</span>
          </template>
        </div>
      </div>
    </div>

    <div v-if="model.footer.kind !== 'none'" class="home-hero-footer">
      <div v-if="model.footer.kind === 'placeholder'" class="footer-placeholder" aria-hidden="true">
        {{ model.footer.label }}
      </div>
      <button
        v-else
        ref="footerTriggerRef"
        class="footer-action-button"
        type="button"
        :disabled="Boolean(model.updating) && model.footer.kind === 'why'"
        :aria-haspopup="model.footer.kind === 'why' ? 'dialog' : undefined"
        data-testid="home-hero-footer"
        @click="handleFooterClick"
      >
        <span class="footer-primary">{{ model.footer.label }}</span>
        <span class="footer-chevron" aria-hidden="true">›</span>
      </button>
    </div>
  </section>

  <p v-if="model.kind !== 'empty' && model.staleNotice" class="stale-notice-row" data-testid="home-stale-notice">
    <span>{{ model.staleNotice.text }}</span>
    <span aria-hidden="true">·</span>
    <button
      class="stale-review-link"
      type="button"
      @click="emit('inspectLoan', model.staleNotice.targetLoanId)"
    >
      {{ model.staleNotice.actionLabel }} <span aria-hidden="true">›</span>
    </button>
  </p>

  <RepaymentBreakdownDialog
    :open="breakdownOpen"
    :breakdown="model.breakdown ?? null"
    @close="closeBreakdown"
  />
</template>

<style scoped>
.home-hero-card {
  scroll-margin-top: 4.5rem;
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.home-hero-top {
  background: var(--highlight-background);
  color: var(--highlight-text);
  border-radius: calc(var(--radius-lg) - 1px);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
}

.home-hero-top.has-stable-height {
  min-height: 12.5rem;
  justify-content: space-between;
}

.home-hero-top :focus-visible {
  outline: 3px solid var(--focus-on-dark);
  outline-offset: 3px;
}

.home-hero-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.home-hero-headline {
  margin: 0;
  font-size: clamp(1.25rem, 3.2vw, 1.45rem);
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.025em;
  color: var(--highlight-text);
  font-variant-numeric: tabular-nums;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: break-word;
}

.kind-unavailable .home-hero-headline,
.kind-incomplete .home-hero-headline,
.kind-all-hidden .home-hero-headline {
  display: block;
  -webkit-line-clamp: unset;
  overflow: visible;
}

.home-hero-subline {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.4;
  color: var(--highlight-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kind-unavailable .home-hero-subline,
.kind-incomplete .home-hero-subline {
  white-space: normal;
  overflow: visible;
  text-overflow: clip;
}

.home-hero-subline.tone-savings {
  color: var(--savings-on-dark);
  font-weight: 600;
}

.home-hero-subline.tone-muted {
  color: #cfcfcf;
}

.home-hero-card.is-updating .home-hero-headline,
.home-hero-card.is-updating .home-hero-subline {
  opacity: 0.68;
  transition: opacity 120ms ease;
}

.home-hero-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3) var(--space-4);
  margin-top: var(--space-4);
  padding-top: var(--space-3);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  font-variant-numeric: tabular-nums;
}

@container plan (max-width: 19rem) {
  .home-hero-top.has-stable-height {
    min-height: 17.5rem;
  }

  .home-hero-metrics {
    grid-template-columns: minmax(0, 1fr);
  }
}

.metric-cell {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.metric-label {
  font-size: var(--font-xs);
  font-weight: 650;
  color: #b5b5b5;
  line-height: 1.25;
}

.metric-value {
  font-size: clamp(1.125rem, 3.2vw, 1.25rem);
  font-weight: 700;
  line-height: 1.2;
  color: var(--highlight-text);
}

.metric-value.tone-savings {
  color: var(--savings-on-dark);
}

.metric-caption {
  font-size: var(--font-xs);
  line-height: 1.3;
  color: var(--highlight-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-caption.tone-savings {
  color: var(--savings-on-dark);
  font-weight: 600;
}

.metric-breakdown-button {
  width: 100%;
  margin: calc(var(--space-1) * -1);
  padding: var(--space-1);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  cursor: pointer;
}

.metric-breakdown-button:disabled {
  cursor: default;
}

.breakdown-caption {
  font-weight: 600;
  color: #d4d4d4;
}

.metric-breakdown-button:hover:not(:disabled) .breakdown-caption {
  color: var(--highlight-text);
}

.home-hero-footer {
  background: var(--surface);
  color: var(--text);
}

.footer-action-button {
  width: 100%;
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-4);
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-sm);
  font-weight: 650;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
}

.footer-action-button:hover:not(:disabled) {
  background: var(--surface-muted);
}

.footer-action-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.footer-placeholder {
  min-height: var(--size-touch-target);
  padding: var(--space-2) var(--space-4);
  display: flex;
  align-items: center;
  font-size: var(--font-sm);
  font-weight: 600;
  color: var(--text-muted);
}

.footer-primary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.footer-chevron {
  flex-shrink: 0;
  font-size: var(--font-md);
  color: var(--text-secondary);
  font-weight: 600;
  line-height: 1;
}

.stale-notice-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 0 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.4;
}

.stale-review-link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: var(--size-touch-target);
  margin-block: calc(var(--space-2) * -1);
  padding: 0 var(--space-1);
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
</style>
