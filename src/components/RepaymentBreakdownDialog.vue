<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { money } from '../format'
import type { RepaymentBreakdownModel } from '../presenters/repaymentCosts'

const props = defineProps<{
  open: boolean
  breakdown: RepaymentBreakdownModel | null
}>()

const emit = defineEmits<{
  close: []
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const closeButtonRef = ref<HTMLButtonElement | null>(null)
let previousBodyOverflow = ''
let bodyLocked = false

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

watch(() => props.open && Boolean(props.breakdown), async (shouldBeOpen) => {
  if (shouldBeOpen) {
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
    closeButtonRef.value?.focus({ preventScroll: true })
  } else {
    closeDialogElement()
  }
}, { immediate: true })

function handleClose() {
  emit('close')
}

function containFocus(event: KeyboardEvent) {
  const tabbable = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, a[href], [tabindex]') ?? [],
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
    v-if="open && breakdown"
    ref="dialogRef"
    class="breakdown-dialog"
    aria-labelledby="breakdown-dialog-title"
    data-testid="repayment-breakdown-dialog"
    @cancel.prevent="handleClose"
    @click.self="handleClose"
    @keydown.tab="containFocus"
  >
    <div class="breakdown-dialog-shell">
      <div class="breakdown-dialog-head">
        <h3 id="breakdown-dialog-title">How your total adds up</h3>
        <button
          ref="closeButtonRef"
          class="dialog-close"
          type="button"
          aria-label="Close repayment breakdown"
          data-testid="breakdown-close"
          @click="handleClose"
        >
          ×
        </button>
      </div>

      <div class="breakdown-dialog-body">
        <table class="breakdown-ledger" data-testid="breakdown-ledger">
          <tbody>
            <template v-if="breakdown.accruedInterestCents > 0">
              <tr class="sub-row">
                <th scope="row">Principal</th>
                <td data-testid="breakdown-principal">{{ money(breakdown.principalCents) }}</td>
              </tr>
              <tr class="sub-row">
                <th scope="row">Unpaid accrued interest</th>
                <td data-testid="breakdown-accrued">{{ money(breakdown.accruedInterestCents) }}</td>
              </tr>
              <tr class="subtotal-row">
                <th scope="row">Amount owed</th>
                <td data-testid="breakdown-owed">{{ money(breakdown.amountOwedCents) }}</td>
              </tr>
            </template>
            <tr v-else class="owed-row">
              <th scope="row">Amount owed</th>
              <td data-testid="breakdown-owed">{{ money(breakdown.amountOwedCents) }}</td>
            </tr>
            <tr class="interest-row">
              <th scope="row">+ Future interest</th>
              <td data-testid="breakdown-future-interest">{{ money(breakdown.futureInterestCents) }}</td>
            </tr>
            <tr class="total-row">
              <th scope="row">Total to repay</th>
              <td data-testid="breakdown-total">{{ money(breakdown.totalToRepayCents) }}</td>
            </tr>
          </tbody>
        </table>

        <p
          v-if="breakdown.savingsSummary"
          class="breakdown-savings"
          data-testid="breakdown-savings"
        >
          {{ breakdown.savingsSummary }}
        </p>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.breakdown-dialog {
  width: min(24rem, calc(100% - var(--space-6)));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}

.breakdown-dialog::backdrop {
  background: #20202080;
}

.breakdown-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.breakdown-dialog-head {
  padding: var(--space-4) var(--space-4) var(--space-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-shrink: 0;
}

.breakdown-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.02em;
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

.breakdown-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.breakdown-ledger {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.breakdown-ledger th,
.breakdown-ledger td {
  padding: 6px 0;
  font-size: var(--font-sm);
  line-height: 1.4;
}

.breakdown-ledger th {
  text-align: left;
  font-weight: 500;
  color: var(--text);
}

.breakdown-ledger td {
  text-align: right;
  font-weight: 600;
  white-space: nowrap;
}

.breakdown-ledger .sub-row th,
.breakdown-ledger .sub-row td {
  color: var(--text-secondary);
  font-size: 0.8125rem;
}

.breakdown-ledger .subtotal-row th,
.breakdown-ledger .subtotal-row td {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  font-weight: 700;
  color: var(--text);
}

.breakdown-ledger .owed-row th,
.breakdown-ledger .owed-row td {
  font-weight: 700;
  color: var(--text);
}

.breakdown-ledger .total-row th,
.breakdown-ledger .total-row td {
  border-top: 1.5px solid var(--highlight-background);
  padding-top: 10px;
  font-size: var(--font-md);
  font-weight: 700;
  color: var(--text);
}

.breakdown-savings {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.45;
  font-weight: 600;
  color: var(--savings-text);
}

@media (max-width: 39.999rem) {
  .breakdown-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
  }

  .breakdown-dialog-shell {
    max-height: 85dvh;
  }

  .breakdown-dialog-body {
    padding-bottom: calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
