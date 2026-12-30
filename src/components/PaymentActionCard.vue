<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { ActionCardModel } from '../presenters/actionPlan'
import RepaymentBreakdownDialog from './RepaymentBreakdownDialog.vue'
import SlotValue from './SlotValue.vue'

const props = defineProps<{ model: ActionCardModel }>()
const emit = defineEmits<{
  inspectLoan: [loanId: string]
  reviewMinimums: []
  includeAll: []
  viewPlan: [openWhy: boolean]
}>()

const pulsing = ref(false)
const breakdownOpen = ref(false)
const breakdownTriggerRef = ref<HTMLButtonElement | null>(null)
let pulseTimer: ReturnType<typeof setTimeout> | undefined

watch(() => props.model.targetKey, (nextKey, prevKey) => {
  if (!nextKey || !prevKey || nextKey === prevKey) return
  pulsing.value = false
  clearTimeout(pulseTimer)
  requestAnimationFrame(() => {
    pulsing.value = true
    pulseTimer = setTimeout(() => { pulsing.value = false }, 220)
  })
})

watch(() => [Boolean(props.model.breakdown), Boolean(props.model.updating)] as const, ([hasBreakdown, isUpdating]) => {
  if (!hasBreakdown || isUpdating) {
    breakdownOpen.value = false
  }
})

function openBreakdown() {
  if (!props.model.breakdown || props.model.updating) return
  breakdownOpen.value = true
}

async function closeBreakdown() {
  breakdownOpen.value = false
  await nextTick()
  breakdownTriggerRef.value?.focus({ preventScroll: true })
}

onBeforeUnmount(() => { clearTimeout(pulseTimer) })
</script>

<template>
  <section
    v-if="model.kind !== 'empty'"
    class="action-card"
    :class="[`kind-${model.kind}`, { 'is-updating': model.updating, 'is-pulsing': pulsing }]"
    :aria-busy="model.updating || undefined"
    aria-labelledby="action-heading"
    data-testid="action-card"
  >
    <div class="action-card-top">
      <div class="action-eyebrow-row">
        <p class="action-eyebrow">{{ model.eyebrow }}</p>
        <span v-if="model.badge" class="action-badge" :class="`tone-${model.badge.tone}`">{{ model.badge.text }}</span>
      </div>

      <div class="action-outcome-body" :class="{ 'has-stable-height': model.kind !== 'all-hidden' }">
        <h2 id="action-heading" tabindex="-1" class="action-headline">
          <SlotValue :text="model.headline" />
        </h2>

        <p
          v-if="model.subline"
          class="action-subline"
          :class="model.sublineTone ? `tone-${model.sublineTone}` : undefined"
          :data-testid="model.sublineTestId"
        >
          {{ model.subline }}
        </p>

        <div v-if="model.metrics" class="action-metrics">
          <div class="metric-cell">
            <span class="metric-label">{{ model.metrics.left.label }}</span>
            <span
              class="metric-value"
              :class="model.metrics.left.tone ? `tone-${model.metrics.left.tone}` : undefined"
              :data-testid="model.metrics.left.testId"
            >
              <SlotValue :text="model.metrics.left.value" />
            </span>
            <span v-if="model.metrics.left.caption" class="metric-caption">{{ model.metrics.left.caption }}</span>
          </div>
          <div class="metric-cell">
            <button
              v-if="model.breakdown"
              ref="breakdownTriggerRef"
              type="button"
              class="metric-breakdown-button"
              :disabled="model.updating"
              aria-haspopup="dialog"
              data-testid="action-breakdown-trigger"
              @click="openBreakdown"
            >
              <span class="metric-label">{{ model.metrics.right.label }}</span>
              <span
                class="metric-value"
                :class="model.metrics.right.tone ? `tone-${model.metrics.right.tone}` : undefined"
                :data-testid="model.metrics.right.testId"
              >
                <SlotValue :text="model.metrics.right.value" />
              </span>
              <span class="metric-caption breakdown-caption">
                {{ model.metrics.right.caption ?? 'View breakdown' }} <span aria-hidden="true">›</span>
              </span>
            </button>
            <template v-else>
              <span class="metric-label">{{ model.metrics.right.label }}</span>
              <span
                class="metric-value"
                :class="model.metrics.right.tone ? `tone-${model.metrics.right.tone}` : undefined"
                :data-testid="model.metrics.right.testId"
              >
                <SlotValue :text="model.metrics.right.value" />
              </span>
              <span v-if="model.metrics.right.caption" class="metric-caption">{{ model.metrics.right.caption }}</span>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div v-if="model.footer.kind !== 'none'" class="action-card-footer">
      <button
        v-if="model.footer.kind === 'review-minimums'"
        class="footer-action-button"
        type="button"
        @click="emit('reviewMinimums')"
      >
        <span class="footer-label-group">
          <span class="footer-primary">{{ model.footer.label }}</span>
          <span
            v-if="model.footer.sublabel"
            class="footer-sublabel"
            :class="{ warning: (model.footer.warningCount ?? 0) > 0 }"
          >
            · {{ model.footer.sublabel }}
          </span>
        </span>
        <span class="footer-cta" aria-hidden="true">→</span>
      </button>

      <button
        v-else-if="model.footer.kind === 'include-all'"
        class="footer-action-button primary-recovery"
        type="button"
        @click="emit('includeAll')"
      >
        <span class="footer-primary">{{ model.footer.label }}</span>
        <span class="footer-cta" aria-hidden="true">→</span>
      </button>

      <button
        v-else-if="model.footer.kind === 'view-plan'"
        class="footer-action-button"
        type="button"
        :aria-haspopup="model.footer.openWhy ? 'dialog' : undefined"
        data-testid="action-plan-footer"
        @click="emit('viewPlan', Boolean(model.footer.openWhy))"
      >
        <span class="footer-primary">{{ model.footer.label }}</span>
        <span class="footer-cta">{{ model.footer.actionText ?? 'Details' }} <span aria-hidden="true">{{ model.footer.openWhy ? '›' : '↓' }}</span></span>
      </button>
    </div>
  </section>

  <p v-if="model.kind !== 'empty' && model.staleNotice" class="stale-notice-row" data-testid="plan-stale-notice">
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
.action-card {
  scroll-margin-top: 4.5rem;
  border-radius: var(--radius-lg);
  overflow: hidden;
  border: 1px solid var(--border);
  background: var(--surface);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}

.action-card-top {
  background: var(--highlight-background);
  color: var(--highlight-text);
  border-radius: calc(var(--radius-lg) - 1px);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.action-card-top :focus-visible {
  outline: 3px solid var(--focus-on-dark);
  outline-offset: 3px;
}

.action-eyebrow-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 1.375rem;
}

.action-eyebrow {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--font-xs);
  font-weight: 700;
  color: #b5b5b5;
  line-height: 1.4;
}

.action-badge {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-size: 0.6875rem;
  font-weight: 650;
  line-height: 1.3;
}

.action-badge.tone-savings {
  background: rgba(108, 212, 172, 0.16);
  color: var(--savings-on-dark);
}

.action-badge.tone-warning {
  background: rgba(255, 156, 156, 0.18);
  color: var(--danger-on-dark);
}

.action-badge.tone-muted {
  background: rgba(255, 255, 255, 0.14);
  color: var(--highlight-muted);
}

.action-outcome-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.action-outcome-body.has-stable-height {
  min-height: 8.5rem;
}

.action-headline {
  margin: 0;
  font-size: clamp(1.2rem, 3.2vw, 1.45rem);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: -0.025em;
  color: var(--highlight-text);
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}

.is-pulsing .action-headline,
.is-pulsing .action-card-footer {
  animation: target-shift 200ms ease-out;
}

@keyframes target-shift {
  0% { opacity: 0.65; transform: translateY(2px); }
  100% { opacity: 1; transform: translateY(0); }
}

@media (prefers-reduced-motion: reduce) {
  .is-pulsing .action-headline,
  .is-pulsing .action-card-footer {
    animation: none;
  }
}

.action-card.is-updating .action-headline,
.action-card.is-updating .action-subline,
.action-card.is-updating .action-metrics,
.action-card.is-updating .action-card-footer {
  opacity: 0.62;
  transition: opacity 120ms ease;
}

.action-subline {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.4;
  color: var(--highlight-muted);
}

.action-subline.tone-savings {
  color: var(--savings-on-dark);
  font-weight: 500;
}

.action-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-3) var(--space-4);
  margin-top: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  font-variant-numeric: tabular-nums;
}

@container plan (max-width: 19rem) {
  .action-metrics {
    grid-template-columns: minmax(0, 1fr);
  }
}

.metric-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.metric-label {
  font-size: var(--font-xs);
  font-weight: 650;
  color: #b5b5b5;
  line-height: 1.3;
  overflow-wrap: break-word;
}

.metric-value {
  font-size: clamp(1.05rem, 3.2vw, 1.25rem);
  font-weight: 700;
  line-height: 1.22;
  color: var(--highlight-text);
  overflow-wrap: break-word;
}

.metric-value.tone-savings {
  color: var(--savings-on-dark);
}

.metric-value.tone-warning {
  color: var(--danger-on-dark);
}

.metric-caption {
  font-size: var(--font-xs);
  line-height: 1.35;
  color: var(--highlight-muted);
  overflow-wrap: break-word;
}

.metric-breakdown-button {
  width: 100%;
  margin: -4px -6px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 2px;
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

/* Attached 44px light footer extending beneath the rounded dark card */
.action-card-footer {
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
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
}

.footer-action-button:hover {
  background: var(--surface-muted);
}

.footer-label-group {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  overflow: hidden;
}

.footer-primary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.footer-sublabel {
  flex-shrink: 0;
  color: var(--text-muted);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.footer-sublabel.warning {
  color: var(--danger);
  font-weight: 650;
}

.footer-cta {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  font-weight: 650;
  white-space: nowrap;
}

.stale-notice-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-2) 2px 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.4;
}

.stale-review-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  min-height: var(--size-touch-target);
  margin-block: -10px;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
</style>
