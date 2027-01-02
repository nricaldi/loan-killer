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
    dialog?.focus({ preventScroll: true })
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
    class="dialog-sheet timeline-dialog"
    tabindex="-1"
    autofocus
    aria-labelledby="timeline-dialog-title"
    data-testid="payoff-timeline-dialog"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.tab="containFocus"
  >
    <div class="dialog-shell timeline-dialog-shell">
      <div class="dialog-head">
        <h3 id="timeline-dialog-title" class="dialog-title">Payoff timeline</h3>
        <button
          class="dialog-close"
          type="button"
          aria-label="Close payoff timeline"
          data-testid="timeline-close"
          @click="emit('close')"
        >
          <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M4.5 4.5 13.5 13.5M13.5 4.5l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </button>
      </div>

      <div class="timeline-dialog-body" data-scroll-container>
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
  --dialog-width: 32rem;
}

.timeline-dialog-body {
  container: timeline / inline-size;
  padding: var(--space-4);
  overflow-y: auto;
  min-height: 0;
}

.timeline-dialog-body :deep(.journey-visual) {
  margin-top: 0;
}

@media (max-width: 39.999rem) {
  .timeline-dialog-body {
    padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
