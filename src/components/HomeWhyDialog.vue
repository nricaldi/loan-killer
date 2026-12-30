<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { money } from '../format'
import type { HomeWhyModel } from '../presenters/homePlan'

const props = defineProps<{
  open: boolean
  why: HomeWhyModel | null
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

watch(() => props.open && Boolean(props.why), async (shouldBeOpen) => {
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
    v-if="open && why"
    ref="dialogRef"
    class="why-dialog"
    aria-labelledby="home-why-dialog-title"
    data-testid="home-why-dialog"
    @cancel.prevent="handleClose"
    @click.self="handleClose"
    @keydown.tab="containFocus"
  >
    <div class="why-dialog-shell">
      <div class="why-dialog-head">
        <h3 id="home-why-dialog-title">{{ why.title }}</h3>
        <button
          ref="closeButtonRef"
          class="dialog-close"
          type="button"
          aria-label="Close explanation"
          data-testid="home-why-close"
          @click="handleClose"
        >
          ×
        </button>
      </div>

      <div class="why-dialog-body">
        <p class="why-body-text">{{ why.body }}</p>

        <div v-if="why.split" class="why-compare-box" data-testid="home-why-split">
          <p class="why-compare-heading">{{ why.split.heading }}</p>
          <ol class="why-split-list">
            <li
              v-for="(item, index) in why.split.items"
              :key="item.loanId"
              class="why-compare-row"
              :class="{ 'is-winner': item.paidOff }"
            >
              <span>
                {{ index + 1 }}. {{ item.loanName }}<span v-if="item.paidOff" class="why-paid-tag"> · Pays it off</span>
              </span>
              <strong>{{ money(item.amountCents) }}</strong>
            </li>
            <li v-if="why.split.leftoverCents > 0" class="why-compare-row">
              <span>Left over</span>
              <strong>{{ money(why.split.leftoverCents) }}</strong>
            </li>
          </ol>
          <p v-if="why.split.summary" class="why-compare-summary">{{ why.split.summary }}</p>
        </div>

        <div v-if="why.comparison" class="why-compare-box" data-testid="home-why-comparison">
          <p class="why-compare-heading">{{ why.comparison.heading }}</p>
          <div class="why-compare-row is-winner">
            <span>{{ why.comparison.winnerName }} saves</span>
            <strong data-testid="home-why-winner-savings">{{ money(why.comparison.winnerSavingsCents) }}</strong>
          </div>
          <div class="why-compare-row">
            <span>{{ why.comparison.comparatorName }} saves</span>
            <strong data-testid="home-why-comparator-savings">{{ money(why.comparison.comparatorSavingsCents) }}</strong>
          </div>
          <p class="why-compare-summary">{{ why.comparison.summary }}</p>
        </div>

        <ul v-if="why.sameDayNotes?.length" class="why-sameday-list" data-testid="home-why-sameday-notes">
          <li v-for="note in why.sameDayNotes" :key="note">{{ note }}</li>
        </ul>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.why-dialog {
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

.why-dialog::backdrop {
  background: #20202080;
}

.why-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.why-dialog-head {
  padding: var(--space-4) var(--space-4) var(--space-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-shrink: 0;
}

.why-dialog-head h3 {
  margin: 0;
  min-width: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

.dialog-close {
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  margin: calc(var(--space-1) * -1) calc(var(--space-1) * -1) calc(var(--space-1) * -1) 0;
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

.why-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.why-body-text {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.5;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.why-compare-box {
  background: var(--surface-muted);
  border-radius: var(--radius-md);
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-variant-numeric: tabular-nums;
}

.why-compare-heading {
  margin: 0;
  font-size: var(--font-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.why-compare-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  font-size: var(--font-sm);
  color: var(--text);
}

.why-compare-row > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

.why-compare-row strong {
  font-weight: 700;
  white-space: nowrap;
}

.why-compare-row.is-winner strong {
  color: var(--savings-text);
}

.why-split-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.why-paid-tag {
  color: var(--savings-text);
  font-weight: 650;
}

.why-sameday-list {
  margin: 0;
  padding-left: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
}

.why-compare-summary {
  margin: var(--space-1) 0 0;
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
  line-height: 1.4;
}

@media (max-width: 39.999rem) {
  .why-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 1.25rem 1.25rem 0 0;
    border-bottom: 0;
  }

  .why-dialog-shell {
    max-height: 85dvh;
  }

  .why-dialog-body {
    padding-bottom: calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
