<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  editing: boolean
  fromExample?: boolean
  initialFocus?: 'name' | 'payment'
}>(), { fromExample: false, initialFocus: 'name' })
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
let previousOverflow = ''

function isInsideClosedDetails(element: HTMLElement): boolean {
  let current: HTMLElement | null = element
  while (current) {
    const details: HTMLDetailsElement | null = current.parentElement?.closest('details') ?? null
    if (!details) return false
    const isDirectSummary = current.tagName === 'SUMMARY' && current.parentElement === details
    if (!details.open && !isDirectSummary) return true
    current = details
  }
  return false
}

function containFocus(event: KeyboardEvent) {
  const elements = Array.from(dialog.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]') ?? [])
    .filter((element) => !element.matches(':disabled') && element.tabIndex >= 0 && !isInsideClosedDetails(element))
  const first = elements[0]
  const last = elements[elements.length - 1]
  if (!first || !last) return
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (!active || active === first || !elements.includes(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (!active || active === last || !elements.includes(active))) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  dialog.value?.showModal()
  dialog.value?.focus({ preventScroll: true })
  if (props.initialFocus === 'payment') {
    const paymentField = dialog.value?.querySelector<HTMLInputElement>('#monthly-payment')
    try { paymentField?.scrollIntoView({ block: 'center' }) } catch { /* Ignore unimplemented jsdom scrollIntoView. */ }
  }
})

onBeforeUnmount(() => {
  dialog.value?.close()
  document.body.style.overflow = previousOverflow
})
</script>

<template>
  <dialog ref="dialog" class="dialog-sheet loan-modal" tabindex="-1" autofocus aria-labelledby="loan-details-heading" @cancel.prevent="emit('close')" @click.self="emit('close')" @keydown.tab="containFocus">
    <div class="dialog-shell loan-modal-shell">
      <div class="dialog-head">
        <h2 id="loan-details-heading" class="dialog-title">
          {{ editing ? 'Edit loan' : 'Add a loan' }}
          <small v-if="fromExample" class="loan-example-badge">Example</small>
        </h2>
        <button class="dialog-close close-button" type="button" aria-label="Close loan form" @click="emit('close')">
          <svg viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <path d="M4.5 4.5 13.5 13.5M13.5 4.5l-9 9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        </button>
      </div>
      <div class="loan-modal-body">
        <slot />
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.loan-modal { --dialog-width: 36rem; }
.loan-example-badge { margin-left: var(--space-2); font-size: var(--font-xs); font-weight: 400; color: var(--text-muted); }
.loan-modal-body { padding: var(--space-4); overflow-y: auto; min-height: 0; }
@media (max-width: 39.999rem) {
  .loan-modal-body { padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom, 0px)); }
}
</style>
