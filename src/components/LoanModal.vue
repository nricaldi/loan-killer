<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = withDefaults(defineProps<{
  editing: boolean
  initialFocus?: 'name' | 'payment'
}>(), { initialFocus: 'name' })
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
let previousOverflow = ''

function containFocus(event: KeyboardEvent) {
  const elements = Array.from(dialog.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ?? [])
    .filter((element) => !element.matches(':disabled') && element.tabIndex >= 0)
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
  <dialog ref="dialog" class="loan-modal" tabindex="-1" :aria-label="editing ? 'Edit loan' : 'Add loan'" @cancel.prevent="emit('close')" @click.self="emit('close')" @keydown.tab="containFocus">
    <div class="modal-content">
      <button class="close-button" type="button" aria-label="Close loan form" @click="emit('close')">×</button>
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
.loan-modal { width: min(36rem, calc(100% - var(--space-6))); max-height: calc(100dvh - var(--space-6)); padding: 0; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); color: var(--text); box-shadow: var(--shadow-modal); overflow: auto; }
.loan-modal:focus { outline: none; }
.loan-modal::backdrop { background: #20202080; }
.modal-content { position: relative; }
.close-button { position: absolute; top: var(--space-4); right: var(--space-4); display: grid; place-items: center; width: 2.75rem; height: 2.75rem; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); color: var(--text-secondary); font-size: 1.5rem; line-height: 1; }
</style>
