<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { money } from '../format'
import type { PortableLoan } from '../storage/loanStorage'
import { MAX_TRANSFER_LOANS } from '../storage/loanTransfer'

const props = defineProps<{
  open: boolean
  source: 'link' | 'file' | 'paste'
  loans: readonly PortableLoan[] | null
  errorMessage: string | null
  existingLoanCount: number
}>()

const emit = defineEmits<{
  close: []
  confirm: [mode: 'replace' | 'add']
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const primaryActionRef = ref<HTMLButtonElement | null>(null)
const cancelActionRef = ref<HTMLButtonElement | null>(null)
const closeErrorButtonRef = ref<HTMLButtonElement | null>(null)
let previousBodyOverflow = ''
let bodyLocked = false

const loanList = computed(() => props.loans ?? [])
const loanCount = computed(() => loanList.value.length)
const wouldExceedLimitOnAdd = computed(() =>
  props.existingLoanCount > 0 && props.existingLoanCount + loanCount.value > MAX_TRANSFER_LOANS,
)
const combinedBalanceCents = computed(() =>
  loanList.value.reduce((sum, loan) => sum + loan.principalCents + loan.accruedInterestCents, 0),
)
const combinedMinimumCents = computed(() =>
  loanList.value.reduce((sum, loan) => sum + loan.monthlyPaymentCents, 0),
)

const heading = computed(() => {
  if (props.errorMessage) {
    return props.source === 'link' ? 'Couldn’t open shared loans' : 'Couldn’t import backup'
  }
  return props.source === 'link' ? 'Shared loans' : 'Import preview'
})

const subtitle = computed(() => {
  if (props.errorMessage) return null
  return props.source === 'link'
    ? 'Review these loans before adding them to this browser.'
    : 'Review these loans before importing them.'
})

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
    if (props.errorMessage) {
      closeErrorButtonRef.value?.focus({ preventScroll: true })
    } else if (wouldExceedLimitOnAdd.value) {
      cancelActionRef.value?.focus({ preventScroll: true })
    } else {
      primaryActionRef.value?.focus({ preventScroll: true })
    }
  } else {
    closeDialogElement()
  }
}, { immediate: true })

function containFocus(event: KeyboardEvent) {
  const tabbable = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ?? [],
  ).filter((element) => !element.matches(':disabled') && element.tabIndex >= 0)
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
    class="import-dialog"
    aria-labelledby="import-preview-title"
    data-testid="import-preview-dialog"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.tab="containFocus"
  >
    <div class="import-dialog-shell">
      <div class="import-dialog-head">
        <div class="head-copy">
          <h3 id="import-preview-title">{{ heading }}</h3>
          <p v-if="subtitle" class="head-subtitle">{{ subtitle }}</p>
        </div>
        <button
          class="dialog-close"
          type="button"
          aria-label="Close import preview"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="import-dialog-body">
        <p v-if="errorMessage" class="import-error" role="alert" data-testid="import-error">
          {{ errorMessage }}
        </p>

        <template v-else-if="loanCount > 0">
          <div class="import-summary-card" data-testid="import-summary">
            <div class="summary-top">
              <span class="summary-count">{{ loanCount }} {{ loanCount === 1 ? 'loan' : 'loans' }}</span>
              <strong class="summary-balance" data-testid="import-combined-balance">{{ money(combinedBalanceCents) }}</strong>
            </div>
            <p class="summary-meta">{{ money(combinedMinimumCents) }}/mo combined minimum</p>
          </div>

          <p v-if="existingLoanCount > 0" class="existing-notice" data-testid="import-existing-notice">
            <template v-if="wouldExceedLimitOnAdd">
              You already have {{ existingLoanCount }} {{ existingLoanCount === 1 ? 'loan' : 'loans' }} saved here.
              Adding {{ loanCount }} more would exceed the {{ MAX_TRANSFER_LOANS }}-loan limit—replace your current list instead.
            </template>
            <template v-else>
              You already have {{ existingLoanCount }} {{ existingLoanCount === 1 ? 'loan' : 'loans' }} saved in this browser.
              Choose whether to add these or replace your current list.
            </template>
          </p>

          <ul class="import-loan-list" aria-label="Loans to import">
            <li
              v-for="(loan, index) in loanList"
              :key="`${loan.name}-${index}`"
              class="import-loan-row"
              data-testid="import-preview-item"
            >
              <div class="row-top">
                <span class="loan-name">{{ loan.name }}</span>
                <strong class="loan-balance">{{ money(loan.principalCents + loan.accruedInterestCents) }}</strong>
              </div>
              <div class="row-meta">
                <span>{{ loan.annualRatePercent }}% APR</span>
                <span aria-hidden="true">·</span>
                <span>{{ money(loan.monthlyPaymentCents) }}/mo min</span>
              </div>
            </li>
          </ul>
        </template>
      </div>

      <div class="import-dialog-actions" :class="{ stacked: !errorMessage && existingLoanCount > 0 }">
        <template v-if="errorMessage">
          <button
            ref="closeErrorButtonRef"
            class="secondary-button full-width"
            type="button"
            data-testid="import-close"
            @click="emit('close')"
          >
            Close
          </button>
        </template>

        <template v-else-if="existingLoanCount === 0">
          <button
            class="secondary-button"
            type="button"
            data-testid="import-cancel"
            @click="emit('close')"
          >
            Cancel
          </button>
          <button
            ref="primaryActionRef"
            class="primary-button"
            type="button"
            data-testid="import-confirm-empty"
            @click="emit('confirm', 'replace')"
          >
            Import {{ loanCount }} {{ loanCount === 1 ? 'loan' : 'loans' }}
          </button>
        </template>

        <template v-else>
          <button
            ref="primaryActionRef"
            class="primary-button"
            type="button"
            :disabled="wouldExceedLimitOnAdd"
            data-testid="import-confirm-add"
            @click="emit('confirm', 'add')"
          >
            Add to current loans
          </button>
          <button
            class="secondary-button replace-button"
            type="button"
            data-testid="import-confirm-replace"
            @click="emit('confirm', 'replace')"
          >
            Replace current loans ({{ existingLoanCount }})
          </button>
          <button
            ref="cancelActionRef"
            class="text-button cancel-link"
            type="button"
            data-testid="import-cancel"
            @click="emit('close')"
          >
            Cancel
          </button>
        </template>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.import-dialog {
  width: min(27rem, calc(100% - var(--space-6)));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}

.import-dialog::backdrop {
  background: #20202080;
}

.import-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.import-dialog-head {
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
  min-width: 0;
}

.import-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
}

.head-subtitle {
  margin: 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.45;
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
  touch-action: manipulation;
}

.import-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
}

.import-error {
  margin: 0;
  padding: 14px;
  border: 1px solid var(--danger);
  border-radius: var(--radius-md);
  background: var(--surface-muted);
  color: var(--danger);
  font-size: var(--font-sm);
  line-height: 1.5;
}

.import-summary-card {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-muted);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.summary-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

.summary-count {
  font-size: var(--font-sm);
  font-weight: 700;
  color: var(--text);
}

.summary-balance {
  font-size: 1.0625rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}

.summary-meta {
  margin: 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.existing-notice {
  margin: 0;
  font-size: var(--font-xs);
  line-height: 1.5;
  color: var(--text-secondary);
}

.import-loan-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.import-loan-row {
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.row-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
}

.loan-name {
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
  overflow-wrap: anywhere;
}

.loan-balance {
  font-size: var(--font-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.row-meta {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.import-dialog-actions {
  padding: var(--space-3) var(--space-4) var(--space-4);
  border-top: 1px solid var(--border);
  background: var(--surface);
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
  flex-shrink: 0;
}

.import-dialog-actions.stacked {
  grid-template-columns: 1fr;
  gap: var(--space-2);
}

.full-width {
  grid-column: 1 / -1;
}

.secondary-button,
.primary-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--size-touch-target);
  padding: 0 var(--space-4);
  border-radius: var(--radius-sm);
  font-family: inherit;
  font-size: var(--font-sm);
  font-weight: 650;
  line-height: 1;
  text-box-trim: trim-both;
  text-box-edge: cap alphabetic;
  cursor: pointer;
  touch-action: manipulation;
}

.secondary-button {
  border: 1px solid var(--border-strong);
  background: var(--surface);
  color: var(--text);
}

.replace-button {
  border-color: var(--danger);
  color: var(--danger);
}

.primary-button {
  border: 0;
  background: var(--highlight-background);
  color: var(--highlight-text);
}

.primary-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.cancel-link {
  min-height: var(--size-touch-target);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  font-size: var(--font-sm);
  color: var(--text-secondary);
  touch-action: manipulation;
}

@media (max-width: 39.999rem) {
  .import-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
  }

  .import-dialog-shell {
    max-height: 88dvh;
  }

  .import-dialog-actions {
    padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
