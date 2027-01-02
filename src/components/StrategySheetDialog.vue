<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PlanPreferences, StrategyPreference } from '../domain/oneTimePayment'
import type { LoanRecord } from '../domain/portfolio'
import { money } from '../format'
import { formatLoanName } from '../presenters/actionPlan'

const props = defineProps<{
  open: boolean
  loans: readonly LoanRecord[]
  ordinals: Record<string, number>
  preferences: PlanPreferences
}>()

const emit = defineEmits<{
  close: []
  apply: [preferences: PlanPreferences]
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const draftKind = ref<StrategyPreference['kind']>('auto')
const draftTargetLoanId = ref('')
const draftRollover = ref(false)
let previousBodyOverflow = ''
let bodyLocked = false

const sortedLoans = computed(() =>
  [...props.loans].sort((a, b) =>
    b.annualRatePercent - a.annualRatePercent || a.id.localeCompare(b.id),
  ),
)

const isTargetValid = computed(() =>
  draftKind.value !== 'target-loan'
  || (draftTargetLoanId.value.length > 0 && props.loans.some((loan) => loan.id === draftTargetLoanId.value)),
)

const canApply = computed(() => isTargetValid.value)

function loanOptionLabel(loan: LoanRecord): string {
  const name = formatLoanName(loan, props.ordinals)
  const balance = money(loan.principalCents + loan.accruedInterestCents)
  return `${name} · ${loan.annualRatePercent}% APR · ${balance}`
}

function lockBodyScroll() {
  if (bodyLocked) return
  previousBodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  bodyLocked = true
}

function unlockBodyScroll() {
  if (!bodyLocked) return
  document.body.style.overflow = previousBodyOverflow
  bodyLocked = false
}

function seedDraft() {
  draftKind.value = props.preferences.strategy.kind
  draftTargetLoanId.value = props.preferences.strategy.kind === 'target-loan'
    && props.loans.some((loan) => loan.id === (props.preferences.strategy as { kind: 'target-loan'; loanId: string }).loanId)
    ? props.preferences.strategy.loanId
    : ''
  draftRollover.value = props.preferences.rollFreedMinimums
}

function closeDialogElement() {
  if (dialogRef.value?.open) {
    if (typeof dialogRef.value.close === 'function') {
      dialogRef.value.close()
    } else {
      dialogRef.value.removeAttribute('open')
    }
  }
  unlockBodyScroll()
}

watch(() => props.open, async (isOpen) => {
  if (isOpen) {
    seedDraft()
    lockBodyScroll()
    await nextTick()
    const dialog = dialogRef.value
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal()
      } else {
        dialog.setAttribute('open', '')
      }
    }
    dialog?.focus({ preventScroll: true })
  } else {
    closeDialogElement()
  }
}, { immediate: true })

// Invalidate drafted target loan if that loan leaves included scope while sheet is open.
watch(() => props.loans, (nextLoans) => {
  if (!props.open) return
  if (draftTargetLoanId.value && !nextLoans.some((loan) => loan.id === draftTargetLoanId.value)) {
    draftTargetLoanId.value = ''
  }
  if (nextLoans.length < 2) {
    emit('close')
  }
})

function handleCancel() {
  emit('close')
}

function handleApply() {
  if (!canApply.value) return
  const strategy: StrategyPreference = draftKind.value === 'target-loan'
    ? { kind: 'target-loan', loanId: draftTargetLoanId.value }
    : { kind: draftKind.value }
  emit('apply', {
    strategy,
    rollFreedMinimums: draftRollover.value,
  })
}

// Radio-group-aware Tab focus trap: only the checked radio in a named group is a tab stop.
function containFocus(event: KeyboardEvent) {
  const raw = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ?? [],
  ).filter((element) => !element.matches(':disabled') && element.tabIndex >= 0)

  const checkedByGroup = new Set<string>()
  for (const el of raw) {
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name && el.checked) {
      checkedByGroup.add(el.name)
    }
  }

  const seenRadioGroup = new Set<string>()
  const tabbable = raw.filter((el) => {
    if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
      if (checkedByGroup.has(el.name)) return el.checked
      if (seenRadioGroup.has(el.name)) return false
      seenRadioGroup.add(el.name)
      return true
    }
    return true
  })

  const first = tabbable[0]
  const last = tabbable[tabbable.length - 1]
  if (!first || !last) return
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (!active || active === first || !tabbable.includes(active))) {
    event.preventDefault()
    last.focus({ preventScroll: true })
  } else if (!event.shiftKey && (!active || active === last || !tabbable.includes(active))) {
    event.preventDefault()
    first.focus({ preventScroll: true })
  }
}

onBeforeUnmount(() => {
  closeDialogElement()
})
</script>

<template>
  <dialog
    v-if="open"
    ref="dialogRef"
    class="strategy-dialog"
    tabindex="-1"
    autofocus
    aria-labelledby="strategy-dialog-title"
    data-testid="strategy-dialog"
    @cancel.prevent="handleCancel"
    @click.self="handleCancel"
    @keydown.tab="containFocus"
  >
    <div class="strategy-dialog-shell">
      <div class="strategy-dialog-head">
        <div class="head-copy">
          <h3 id="strategy-dialog-title">Payoff strategy</h3>
          <p class="head-subtitle">Choose where extra payments go.</p>
        </div>
        <button
          class="dialog-close"
          type="button"
          aria-label="Close strategy options"
          @click="handleCancel"
        >
          ×
        </button>
      </div>

      <div class="strategy-dialog-body">
        <fieldset class="strategy-fieldset">
          <legend class="sr-only">Payoff order</legend>

          <div class="strategy-option" :class="{ selected: draftKind === 'auto' }">
            <label class="strategy-option-label">
              <input v-model="draftKind" type="radio" name="plan-strategy" value="auto" />
              <span class="option-copy">
                <span class="option-title-row">
                  <span class="option-title">Save the most interest</span>
                  <span class="recommended-badge">Recommended</span>
                </span>
                <span class="option-desc">Automatically picks the loan that saves you the most money.</span>
              </span>
            </label>
          </div>

          <div class="strategy-option" :class="{ selected: draftKind === 'highest-rate' }">
            <label class="strategy-option-label">
              <input v-model="draftKind" type="radio" name="plan-strategy" value="highest-rate" />
              <span class="option-copy">
                <span class="option-title">Highest rate first</span>
                <span class="option-desc">Focus extra money on your highest APR loan (Avalanche).</span>
              </span>
            </label>
          </div>

          <div class="strategy-option" :class="{ selected: draftKind === 'smallest-balance' }">
            <label class="strategy-option-label">
              <input v-model="draftKind" type="radio" name="plan-strategy" value="smallest-balance" />
              <span class="option-copy">
                <span class="option-title">Smallest balance first</span>
                <span class="option-desc">Pay off your smallest loan first for quicker wins (Snowball).</span>
              </span>
            </label>
          </div>

          <div class="strategy-option" :class="{ selected: draftKind === 'target-loan' }">
            <label class="strategy-option-label">
              <input v-model="draftKind" type="radio" name="plan-strategy" value="target-loan" />
              <span class="option-copy">
                <span class="option-title">Focus on a specific loan</span>
                <span class="option-desc">Pay one loan first, then move to the highest rate.</span>
              </span>
            </label>
            <div v-if="draftKind === 'target-loan'" class="target-picker-wrap">
              <label class="sr-only" for="strategy-target-loan">Loan to pay first</label>
              <select
                id="strategy-target-loan"
                v-model="draftTargetLoanId"
                class="target-select"
                data-testid="strategy-target-select"
              >
                <option value="">Select a loan…</option>
                <option v-for="loan in sortedLoans" :key="loan.id" :value="loan.id">
                  {{ loanOptionLabel(loan) }}
                </option>
              </select>
            </div>
          </div>
        </fieldset>

        <div class="rollover-section">
          <div class="rollover-copy">
            <span id="rollover-toggle-label" class="rollover-title">Keep paying the same total</span>
            <p id="rollover-toggle-desc" class="rollover-desc">
              {{ draftRollover
                ? 'When a loan finishes, redirect its payment toward your remaining loans.'
                : 'Your monthly total drops as loans are paid off.' }}
            </p>
          </div>
          <button
            class="rollover-switch"
            type="button"
            role="switch"
            aria-labelledby="rollover-toggle-label"
            aria-describedby="rollover-toggle-desc"
            :aria-checked="draftRollover"
            data-testid="strategy-rollover-switch"
            @click="draftRollover = !draftRollover"
          >
            <span class="switch-track"><span class="switch-thumb" /></span>
          </button>
        </div>
      </div>

      <div class="strategy-dialog-actions">
        <button class="secondary-button" type="button" data-testid="strategy-cancel" @click="handleCancel">
          Cancel
        </button>
        <button
          class="primary-button"
          type="button"
          :disabled="!canApply"
          data-testid="strategy-apply"
          @click="handleApply"
        >
          Apply
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.strategy-dialog {
  width: min(26rem, calc(100% - var(--space-6)));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}

.strategy-dialog::backdrop {
  background: #20202080;
}

.strategy-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.strategy-dialog-head {
  padding: var(--space-4) var(--space-4) var(--space-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  flex-shrink: 0;
}

.head-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.strategy-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
}

.head-subtitle {
  margin: 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
}

.dialog-close {
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  margin: -6px -6px -6px 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 1.375rem;
  line-height: 1;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.strategy-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-height: 0;
}

.strategy-fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.strategy-option {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  transition: border-color 120ms ease, background 120ms ease;
}

.strategy-option.selected {
  border-color: var(--highlight-background);
  background: #fafafa;
}

.strategy-option-label {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  min-height: var(--size-touch-target);
  cursor: pointer;
}

.strategy-option-label input[type='radio'] {
  width: 18px;
  height: 18px;
  margin: 2px 0 0;
  accent-color: var(--highlight-background);
  flex-shrink: 0;
}

.option-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.option-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.option-title {
  font-size: var(--font-sm);
  font-weight: 700;
  line-height: 1.25;
  color: var(--text);
}

.recommended-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: var(--radius-full);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: 0.6875rem;
  font-weight: 700;
  line-height: 1rem;
}

.option-desc {
  font-size: var(--font-xs);
  line-height: 1.4;
  color: var(--text-secondary);
}

.target-picker-wrap {
  padding: 0 12px 12px 40px;
}

.target-select {
  width: 100%;
  min-height: var(--size-touch-target);
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-family: inherit;
  font-size: max(16px, 1rem);
  font-weight: 600;
}

.rollover-section {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.rollover-copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.rollover-title {
  font-size: var(--font-sm);
  font-weight: 700;
  color: var(--text);
}

.rollover-desc {
  margin: 0;
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
}

.rollover-switch {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  margin: -6px -6px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  display: grid;
  place-items: center;
  cursor: pointer;
  touch-action: manipulation;
}

.switch-track {
  position: relative;
  width: 32px;
  height: 18px;
  border-radius: var(--radius-full);
  background: #858585;
  transition: background 140ms ease;
}

.rollover-switch[aria-checked='true'] .switch-track {
  background: var(--highlight-background);
}

.switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--surface);
  transition: transform 140ms ease;
}

.rollover-switch[aria-checked='true'] .switch-thumb {
  transform: translateX(14px);
}

.strategy-dialog-actions {
  padding: var(--space-3) var(--space-4) var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--surface);
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
  flex-shrink: 0;
}

.secondary-button,
.primary-button {
  min-height: var(--size-touch-target);
  border-radius: var(--radius-sm);
  font-family: inherit;
  font-size: var(--font-sm);
  font-weight: 650;
  cursor: pointer;
}

.secondary-button {
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
}

.primary-button {
  border: 0;
  background: var(--highlight-background);
  color: var(--highlight-text);
}

.primary-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (max-width: 39.999rem) {
  .strategy-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 22px 22px 0 0;
    border-bottom: 0;
  }

  .strategy-dialog-shell {
    max-height: 88dvh;
  }

  .strategy-dialog-actions {
    padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom, 0px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .strategy-option,
  .switch-track,
  .switch-thumb {
    transition: none;
  }
}
</style>
