<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { LoanRecord } from '../domain/portfolio'
import type { PortableLoan } from '../storage/loanStorage'
import {
  backupFilename,
  buildShareUrl,
  exportLoansToJson,
  MAX_BACKUP_BYTES,
  parseImportInput,
  parseLoanBackupJson,
} from '../storage/loanTransfer'

const props = withDefaults(defineProps<{
  open: boolean
  loans: readonly LoanRecord[]
  mode?: 'share' | 'import'
}>(), { mode: 'share' })

const emit = defineEmits<{
  close: []
  importReady: [payload: { source: 'link' | 'file' | 'paste'; loans: PortableLoan[] }]
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)
const manualCopyInputRef = ref<HTMLInputElement | null>(null)

const shareUrl = ref<string | null>(null)
const shareUrlError = ref<string | null>(null)
const preparingShareUrl = ref(false)
const backupReady = ref(false)
const backupError = ref<string | null>(null)
const shareStatus = ref('')
const showManualCopy = ref(false)
const canShareJsonFile = ref(false)
const pasteText = ref('')
const pasteExpanded = ref(false)
const importError = ref<string | null>(null)
const parsingImport = ref(false)

let cachedBackupJson = ''
let cachedBackupFilename = ''
let cachedBackupFile: File | null = null
let prepareSeq = 0
let importSeq = 0
let previousBodyOverflow = ''
let bodyLocked = false

const showShareSections = computed(() => props.loans.length > 0 && props.mode !== 'import')
const canNativeShare = computed(() =>
  typeof navigator !== 'undefined' && typeof navigator.share === 'function',
)

const heading = computed(() => (showShareSections.value ? 'Share or back up loans' : 'Import loans'))
const shareSummary = computed(() => {
  const count = props.loans.length
  return `Copy a link to open ${count === 1 ? 'this loan' : `these ${count} loans`} on another phone, or download a JSON backup.`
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

async function prepareShareArtifacts() {
  const seq = ++prepareSeq
  shareUrl.value = null
  shareUrlError.value = null
  backupReady.value = false
  backupError.value = null
  cachedBackupJson = ''
  cachedBackupFilename = ''
  cachedBackupFile = null
  canShareJsonFile.value = false

  if (!showShareSections.value) return

  preparingShareUrl.value = true
  try {
    cachedBackupJson = exportLoansToJson(props.loans)
    cachedBackupFilename = backupFilename()
    backupReady.value = true
    if (
      typeof File !== 'undefined'
      && typeof navigator !== 'undefined'
      && typeof navigator.share === 'function'
      && typeof navigator.canShare === 'function'
    ) {
      const file = new File([cachedBackupJson], cachedBackupFilename, { type: 'application/json' })
      try {
        if (navigator.canShare({ files: [file] })) {
          cachedBackupFile = file
          canShareJsonFile.value = true
        }
      } catch {
        canShareJsonFile.value = false
      }
    }
  } catch (error) {
    cachedBackupJson = ''
    backupReady.value = false
    backupError.value = error instanceof Error && error.message
      ? error.message
      : 'Couldn’t prepare a JSON backup for this loan list.'
  }

  try {
    const built = await buildShareUrl(props.loans, window.location.href)
    if (seq !== prepareSeq) return
    if (built.ok) {
      shareUrl.value = built.url
    } else {
      shareUrlError.value = built.message
    }
  } catch {
    if (seq !== prepareSeq) return
    shareUrlError.value = 'Couldn’t create a share link here. Export a JSON backup file instead.'
  } finally {
    if (seq === prepareSeq) preparingShareUrl.value = false
  }
}

watch(() => props.open, async (isOpen) => {
  if (isOpen) {
    importSeq++
    parsingImport.value = false
    shareStatus.value = ''
    showManualCopy.value = false
    importError.value = null
    pasteText.value = ''
    pasteExpanded.value = !showShareSections.value
    lockBodyScroll()
    void prepareShareArtifacts()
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
    prepareSeq++
    importSeq++
    parsingImport.value = false
    closeDialogElement()
  }
}, { immediate: true })

watch(() => props.loans, () => {
  if (props.open && showShareSections.value) {
    void prepareShareArtifacts()
  }
})

async function copyUrlToClipboard(url: string) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url)
      showManualCopy.value = false
      shareStatus.value = 'Link copied.'
      return
    } catch {
      // Fall through to manual copy input.
    }
  }
  showManualCopy.value = true
  shareStatus.value = 'Clipboard is unavailable. Copy the link below.'
  await nextTick()
  manualCopyInputRef.value?.focus({ preventScroll: true })
  manualCopyInputRef.value?.select()
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && (error as { name?: unknown }).name === 'AbortError'
}

async function handleShareLink() {
  const url = shareUrl.value
  if (!url) return
  if (canNativeShare.value) {
    try {
      await navigator.share({ title: 'Loan Killer — Shared loans', url })
      shareStatus.value = 'Link shared.'
      return
    } catch (error) {
      if (isAbortError(error)) return
      // Fall back to clipboard copy if native share failed unexpectedly.
    }
  }
  await copyUrlToClipboard(url)
}

async function handleCopyLink() {
  const url = shareUrl.value
  if (!url) return
  await copyUrlToClipboard(url)
}

function handleDownloadJson() {
  if (!backupReady.value || !cachedBackupJson) return
  const json = cachedBackupJson
  const filename = cachedBackupFilename || backupFilename()
  const blob = new Blob([json], { type: 'application/json' })
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  shareStatus.value = `Downloaded ${filename}.`
}

async function handleShareJsonFile() {
  if (!cachedBackupFile || !canNativeShare.value) {
    handleDownloadJson()
    return
  }
  try {
    await navigator.share({ title: 'Loan Killer backup', files: [cachedBackupFile] })
    shareStatus.value = `Shared ${cachedBackupFile.name}.`
  } catch (error) {
    if (isAbortError(error)) return
    handleDownloadJson()
  }
}

function openFilePicker() {
  importError.value = null
  fileInputRef.value?.click()
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('Could not read file.'))
    reader.readAsText(file)
  })
}

async function handleFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  const seq = ++importSeq
  parsingImport.value = false
  importError.value = null
  if (file.size > MAX_BACKUP_BYTES) {
    importError.value = 'This backup file is too large to import.'
    return
  }

  let text: string
  try {
    text = await readFileText(file)
  } catch {
    if (seq !== importSeq || !props.open) return
    importError.value = 'Couldn’t read that file. Try selecting it again.'
    return
  }

  if (seq !== importSeq || !props.open) return
  const parsed = parseLoanBackupJson(text)
  if (!parsed.ok) {
    importError.value = parsed.message
    return
  }
  emit('importReady', { source: 'file', loans: parsed.loans })
}

async function handlePasteImport() {
  if (parsingImport.value) return
  const seq = ++importSeq
  importError.value = null
  parsingImport.value = true
  try {
    const { source, result } = await parseImportInput(pasteText.value)
    if (seq !== importSeq || !props.open) return
    if (!result.ok) {
      importError.value = result.message
      return
    }
    emit('importReady', { source, loans: result.loans })
  } finally {
    if (seq === importSeq) parsingImport.value = false
  }
}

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
  const tabbable = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, a[href], [tabindex]') ?? [],
  ).filter((element) =>
    !element.matches(':disabled')
    && element.tabIndex >= 0
    && !element.classList.contains('sr-only')
    && !isInsideClosedDetails(element),
  )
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
  prepareSeq++
  importSeq++
  closeDialogElement()
})
</script>

<template>
  <dialog
    v-if="open"
    ref="dialogRef"
    class="transfer-dialog"
    tabindex="-1"
    autofocus
    aria-labelledby="transfer-dialog-title"
    data-testid="loan-transfer-dialog"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.tab="containFocus"
  >
    <div class="transfer-dialog-shell">
      <div class="transfer-dialog-head">
        <div class="head-copy">
          <h3 id="transfer-dialog-title">{{ heading }}</h3>
        </div>
        <button
          class="dialog-close"
          type="button"
          aria-label="Close share and backup sheet"
          @click="emit('close')"
        >
          ×
        </button>
      </div>

      <div class="transfer-dialog-body">
        <section v-if="showShareSections" class="transfer-primary-actions" aria-label="Share or export loans">
          <p class="share-summary">{{ shareSummary }}</p>

          <p v-if="shareUrlError" class="inline-warning" role="alert" data-testid="share-url-error">
            {{ shareUrlError }}
          </p>
          <p v-if="backupError" class="inline-warning" role="alert" data-testid="backup-export-error">
            {{ backupError }}
          </p>

          <div class="primary-action-stack">
            <button
              v-if="canNativeShare"
              class="primary-button full-width"
              type="button"
              :disabled="!shareUrl || preparingShareUrl"
              data-testid="native-share-link"
              @click="handleShareLink"
            >
              Share link
            </button>
            <button
              :class="canNativeShare ? 'secondary-button full-width' : 'primary-button full-width'"
              type="button"
              :disabled="!shareUrl || preparingShareUrl"
              data-testid="copy-share-link"
              @click="handleCopyLink"
            >
              Copy share link
            </button>
            <button
              class="secondary-button full-width"
              type="button"
              :disabled="!backupReady"
              data-testid="download-json-button"
              @click="handleDownloadJson"
            >
              Export JSON backup
            </button>
            <button
              v-if="canShareJsonFile"
              class="secondary-button full-width"
              type="button"
              :disabled="!backupReady"
              data-testid="share-json-file-button"
              @click="handleShareJsonFile"
            >
              Share JSON file
            </button>
          </div>

          <div v-if="showManualCopy && shareUrl" class="manual-copy-wrap">
            <label for="manual-share-url" class="field-label">Share link</label>
            <input
              id="manual-share-url"
              ref="manualCopyInputRef"
              class="manual-copy-input"
              type="text"
              readonly
              :value="shareUrl"
              data-testid="manual-share-input"
              @focus="($event.target as HTMLInputElement).select()"
            />
          </div>
        </section>

        <p v-if="shareStatus" class="status-feedback" role="status" aria-live="polite" data-testid="transfer-status">
          {{ shareStatus }}
        </p>

        <details v-if="showShareSections" class="import-disclosure">
          <summary class="import-summary">Import backup or link</summary>
          <div class="import-disclosure-body">
            <input
              ref="fileInputRef"
              class="sr-only"
              type="file"
              accept="application/json,.json"
              tabindex="-1"
              aria-label="Choose JSON backup file"
              data-testid="import-file-input"
              @change="handleFileChange"
            />
            <button
              class="secondary-button full-width"
              type="button"
              data-testid="choose-json-file-button"
              @click="openFilePicker"
            >
              Choose JSON file
            </button>
            <details
              class="paste-details"
              :open="pasteExpanded"
              @toggle="pasteExpanded = ($event.target as HTMLDetailsElement).open"
            >
              <summary class="paste-summary" data-testid="toggle-paste-import">
                Paste backup JSON or share link
              </summary>
              <div class="paste-body">
                <label for="paste-import-input" class="sr-only">Backup JSON or share link</label>
                <textarea
                  id="paste-import-input"
                  v-model="pasteText"
                  class="paste-textarea"
                  rows="4"
                  placeholder="Paste a share link (#import=...) or JSON backup"
                  data-testid="paste-import-textarea"
                />
                <button
                  class="secondary-button full-width"
                  type="button"
                  :disabled="parsingImport"
                  data-testid="preview-paste-import"
                  @click="handlePasteImport"
                >
                  Preview import
                </button>
              </div>
            </details>
            <p v-if="importError" class="inline-warning" role="alert" data-testid="transfer-import-error">
              {{ importError }}
            </p>
          </div>
        </details>

        <section v-else class="transfer-card" aria-labelledby="import-section-heading">
          <h4 id="import-section-heading">Choose a JSON backup</h4>
          <p class="card-desc">
            You’ll see a preview before anything is added or replaced.
          </p>

          <input
            ref="fileInputRef"
            class="sr-only"
            type="file"
            accept="application/json,.json"
            tabindex="-1"
            aria-label="Choose JSON backup file"
            data-testid="import-file-input"
            @change="handleFileChange"
          />

          <button
            class="primary-button full-width"
            type="button"
            data-testid="choose-json-file-button"
            @click="openFilePicker"
          >
            Choose JSON file
          </button>

          <details
            class="paste-details"
            :open="pasteExpanded"
            @toggle="pasteExpanded = ($event.target as HTMLDetailsElement).open"
          >
            <summary class="paste-summary" data-testid="toggle-paste-import">
              Paste backup JSON or share link
            </summary>
            <div class="paste-body">
              <label for="paste-import-input" class="sr-only">Backup JSON or share link</label>
              <textarea
                id="paste-import-input"
                v-model="pasteText"
                class="paste-textarea"
                rows="4"
                placeholder="Paste a share link (#import=...) or JSON backup"
                data-testid="paste-import-textarea"
              />
              <button
                class="secondary-button full-width"
                type="button"
                :disabled="parsingImport"
                data-testid="preview-paste-import"
                @click="handlePasteImport"
              >
                Preview import
              </button>
            </div>
          </details>

          <p v-if="importError" class="inline-warning" role="alert" data-testid="transfer-import-error">
            {{ importError }}
          </p>
        </section>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.transfer-dialog {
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

.transfer-dialog::backdrop {
  background: #20202080;
}

.transfer-dialog-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.transfer-dialog-head {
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

.transfer-dialog-head h3 {
  margin: 0;
  font-size: 1.0625rem;
  line-height: 1.25;
  font-weight: 700;
}

.head-subtitle {
  margin: 0;
  font-size: var(--font-xs);
  line-height: 1.45;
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
  touch-action: manipulation;
}

.transfer-dialog-body {
  padding: var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 0;
}

.transfer-primary-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.share-summary {
  margin: 0;
  font-size: var(--font-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.primary-action-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.import-disclosure {
  border-top: 1px solid var(--border);
  padding-top: var(--space-2);
}

.import-summary {
  min-height: var(--size-touch-target);
  display: flex;
  align-items: center;
  font-size: var(--font-sm);
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
}

.import-disclosure-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.transfer-card {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.transfer-card h4 {
  margin: 0;
  font-size: var(--font-sm);
  font-weight: 700;
  line-height: 1.25;
  color: var(--text);
}

.card-desc {
  margin: -4px 0 0;
  font-size: var(--font-xs);
  line-height: 1.45;
  color: var(--text-secondary);
}

.card-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-2);
}

.card-actions.split {
  grid-template-columns: 1fr 1fr;
}

.full-width {
  width: 100%;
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

.primary-button {
  border: 0;
  background: var(--highlight-background);
  color: var(--highlight-text);
}

.primary-button:disabled,
.secondary-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.status-feedback {
  margin: 0;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: var(--font-xs);
  font-weight: 650;
  line-height: 1.4;
}

.inline-warning {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--danger);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--danger);
  font-size: var(--font-xs);
  line-height: 1.45;
}

.manual-copy-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--text-secondary);
}

.manual-copy-input,
.paste-textarea {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text);
  font-family: inherit;
  font-size: max(16px, 1rem);
  line-height: 1.4;
}

.paste-details {
  border-top: 1px solid var(--border);
  padding-top: var(--space-2);
}

.paste-summary {
  min-height: var(--size-touch-target);
  display: flex;
  align-items: center;
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--text-link);
  cursor: pointer;
  touch-action: manipulation;
}

.paste-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.paste-textarea {
  resize: vertical;
  min-height: 5.5rem;
}

@media (max-width: 39.999rem) {
  .transfer-dialog {
    width: 100%;
    max-width: 100%;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
  }

  .transfer-dialog-shell {
    max-height: 88dvh;
  }

  .transfer-dialog-body {
    padding-bottom: calc(var(--space-4) + env(safe-area-inset-bottom, 0px));
  }
}
</style>
