<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PortfolioProjection } from '../domain/portfolio'
import LoanTrajectory, { type TrajectoryComparisonInput } from './LoanTrajectory.vue'

const props = withDefaults(defineProps<{
  open: boolean
  portfolio: PortfolioProjection | null
  comparison?: TrajectoryComparisonInput | null
  ordinals?: Record<string, number>
  staleReason?: string
}>(), {
  comparison: null,
  ordinals: () => ({}),
  staleReason: undefined,
})

const emit = defineEmits<{
  close: []
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const closeButtonRef = ref<HTMLButtonElement | null>(null)
const trajectoryRef = ref<InstanceType<typeof LoanTrajectory> | null>(null)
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
  trajectoryRef.value?.stopMotion()
  if (dialogRef.value?.open) {
    if (typeof dialogRef.value.close === 'function') {
      dialogRef.value.close()
    } else {
      dialogRef.value.removeAttribute('open')
    }
  }
  unlockBodyScroll()
}

watch(() => props.open && Boolean(props.portfolio), async (shouldOpen) => {
  if (shouldOpen) {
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

function containFocus(event: KeyboardEvent) {
  const tabbable = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, a[href], [tabindex]') ?? [],
  ).filter((el) => !el.matches(':disabled') && el.tabIndex >= 0)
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
    v-if="open && portfolio"
    ref="dialogRef"
    class="timeline-dialog"
    aria-labelledby="timeline-dialog-title"
    data-testid="payoff-timeline-dialog"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.tab="containFocus"
  >
    <div class="timeline-dialog-shell">
      <div class="timeline-dialog-head">
        <h3 id="timeline-dialog-title">Payoff timeline</h3>
        <button
          ref="closeButtonRef"
          class="dialog-close"
          type="button"
          aria-label="Close payoff timeline"
          data-testid="timeline-close"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="timeline-dialog-body">
        <LoanTrajectory
          ref="trajectoryRef"
          :portfolio="portfolio"
          :comparison="comparison"
          :ordinals="ordinals"
          :stale-reason="staleReason"
        />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.timeline-dialog {
  width: min(32rem, calc(100% - var(--space-6)));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 1.5rem;
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}

.timeline-dialog::backdrop {
  background: #20202080;
}

.timeline-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.timeline-dialog-head {
  padding: var(--space-4) var(--space-4) var(--space-3);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  flex-shrink: 0;
}

.timeline-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.dialog-close {
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  margin: calc(var(--space-1) * -1) calc(var(--space-1) * -1) calc(var(--space-1) * -1) 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--surface-muted);
  color: var(--text);
  font-size: 1.375rem;
  line-height: 1;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.timeline-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  min-height: 0;
}

.timeline-dialog-body :deep(.journey-visual) {
  margin-top: 0;
}

@media (max-width: 39.999rem) {
  .timeline-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 1.5rem 1.5rem 0 0;
    border-bottom: 0;
  }

  .timeline-dialog-shell {
    max-height: 88dvh;
  }

  .timeline-dialog-body {
    padding-bottom: calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
