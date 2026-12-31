import { onMounted, onUnmounted } from 'vue'

const NAVIGATION_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Escape',
])

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLTextAreaElement || target.isContentEditable) return true
  if (target instanceof HTMLInputElement) {
    return target.type !== 'button'
      && target.type !== 'submit'
      && target.type !== 'reset'
      && target.type !== 'checkbox'
      && target.type !== 'radio'
      && target.type !== 'range'
  }
  return false
}

export function useFocusModality() {
  function setPointerModality() {
    document.documentElement.dataset.modality = 'pointer'
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (NAVIGATION_KEYS.has(event.key)) {
      document.documentElement.dataset.modality = 'keyboard'
      return
    }
    if ((event.key === 'Enter' || event.key === ' ') && !isTextEntryTarget(event.target)) {
      document.documentElement.dataset.modality = 'keyboard'
    }
  }

  onMounted(() => {
    document.addEventListener('pointerdown', setPointerModality, true)
    document.addEventListener('touchstart', setPointerModality, { capture: true, passive: true })
    document.addEventListener('keydown', handleKeydown, true)
  })

  onUnmounted(() => {
    document.removeEventListener('pointerdown', setPointerModality, true)
    document.removeEventListener('touchstart', setPointerModality, true)
    document.removeEventListener('keydown', handleKeydown, true)
    delete document.documentElement.dataset.modality
  })
}
