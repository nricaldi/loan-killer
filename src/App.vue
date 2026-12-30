<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import HomeOverview from './components/HomeOverview.vue'
import ImportPreviewDialog from './components/ImportPreviewDialog.vue'
import LoanForm from './components/LoanForm.vue'
import LoanList from './components/LoanList.vue'
import LoanModal from './components/LoanModal.vue'
import LoanOverview, { type WorkspaceTab } from './components/LoanOverview.vue'
import LoanStorageNotice from './components/LoanStorageNotice.vue'
import LoanTransferDialog from './components/LoanTransferDialog.vue'
import PaymentSimulator from './components/PaymentSimulator.vue'
import { useLoanStorage } from './composables/useLoanStorage'
import { summarizePortfolioFreshness } from './domain/balanceFreshness'
import { currentLoan } from './domain/currentLoan'
import { today } from './domain/dates'
import type { Loan } from './domain/loan'
import { createExampleLoans } from './domain/loanForm'
import { DEFAULT_PLAN_PREFERENCES, type PlanPreferences } from './domain/oneTimePayment'
import { paymentWarning } from './domain/paymentWarning'
import { projectPortfolio, type LoanRecord, type PortfolioProjection } from './domain/portfolio'
import { formatDate, money } from './format'
import { computeDuplicateOrdinals, type CanonicalLoanAllocation } from './presenters/actionPlan'
import type { PortableLoan } from './storage/loanStorage'
import {
  decodeSharePayload,
  extractSharePayloadFromHash,
  materializeImportedLoans,
  MAX_TRANSFER_LOANS,
  SHARE_HASH_PREFIX,
} from './storage/loanTransfer'

const { loans: savedLoans, issue: storageIssue, requiresReplacement, setLoans, retrySaving, replaceSavedCopy } = useLoanStorage()
const currentDate = ref(today())
const loans = computed(() => savedLoans.value.map(loan => currentLoan(loan, currentDate.value)))
const portfolioViewRevision = ref(0)

function refreshDate() {
  const date = today()
  if (currentDate.value === date) return
  currentDate.value = date
  portfolioViewRevision.value++
}

let dateTimer: ReturnType<typeof setInterval> | undefined
let highlightTimer: ReturnType<typeof setTimeout> | undefined
let hashImportSeq = 0

onMounted(() => {
  window.addEventListener('focus', refreshDate)
  document.addEventListener('visibilitychange', refreshDate)
  window.addEventListener('hashchange', checkHashImport)
  dateTimer = setInterval(refreshDate, 30_000)
  void checkHashImport()
})
onUnmounted(() => {
  hashImportSeq++
  window.removeEventListener('focus', refreshDate)
  document.removeEventListener('visibilitychange', refreshDate)
  window.removeEventListener('hashchange', checkHashImport)
  clearInterval(dateTimer)
  clearTimeout(highlightTimer)
})

const HIDDEN_LOANS_STORAGE_KEY = 'loan-killer.hidden-loans'

function loadHiddenLoanIds(validIds: Set<string>): string[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_LOANS_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string' && validIds.has(item)))]
  } catch {
    return []
  }
}

const editingId = ref<string | null>(null)
const hiddenLoanIds = ref<string[]>(loadHiddenLoanIds(new Set(savedLoans.value.map(loan => loan.id))))
const allocations = ref<CanonicalLoanAllocation[]>([])
const simulatorPreferences = shallowRef<PlanPreferences>(DEFAULT_PLAN_PREFERENCES)
const activeTab = ref<WorkspaceTab>('home')
const highlightedLoanId = ref<string | null>(null)
const actionAnnouncement = ref('')
const announcementSuppressed = ref(false)

const overviewRef = ref<InstanceType<typeof LoanOverview> | null>(null)
const simulatorRef = ref<InstanceType<typeof PaymentSimulator> | null>(null)
const loanListRef = ref<InstanceType<typeof LoanList> | null>(null)

watch(() => savedLoans.value.map(loan => loan.id), (ids) => {
  const valid = new Set(ids)
  const pruned = hiddenLoanIds.value.filter(id => valid.has(id))
  if (pruned.length !== hiddenLoanIds.value.length) hiddenLoanIds.value = pruned
})
watch(hiddenLoanIds, (ids) => {
  try {
    if (!ids.length) window.localStorage.removeItem(HIDDEN_LOANS_STORAGE_KEY)
    else window.localStorage.setItem(HIDDEN_LOANS_STORAGE_KEY, JSON.stringify(ids))
  } catch { /* Ignore inaccessible storage for UI preference state. */ }
})

const editorOpen = ref(false)
const editorInitialFocus = ref<'name' | 'payment'>('name')
const addButton = ref<HTMLButtonElement | null>(null)
let editorTrigger: HTMLElement | null = null
const lastAction = ref('')

const transferOpen = ref(false)
const transferMode = ref<'share' | 'import'>('share')
let transferTrigger: HTMLElement | null = null

const importPreview = ref<{
  open: boolean
  source: 'link' | 'file' | 'paste'
  fromHash: boolean
  loans: PortableLoan[] | null
  errorMessage: string | null
}>({
  open: false,
  source: 'link',
  fromHash: false,
  loans: null,
  errorMessage: null,
})

const sortedLoans = computed(() => [...loans.value].sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true, sensitivity: 'base' })))
const selectedLoans = computed(() => sortedLoans.value.filter(loan => !hiddenLoanIds.value.includes(loan.id)))
const freshness = computed(() =>
  summarizePortfolioFreshness(
    savedLoans.value,
    selectedLoans.value.map(loan => loan.id),
    currentDate.value,
  ),
)
const portfolio = computed(() => projectPortfolio(sortedLoans.value))
const preview = shallowRef<{ portfolio: PortfolioProjection; label: string } | null>(null)
const editingLoan = computed(() => savedLoans.value.find((loan) => loan.id === editingId.value) ?? null)
const editingFreshness = computed(() => editingId.value ? (freshness.value.byLoanId[editingId.value] ?? null) : null)
const editingHidden = computed(() => editingId.value ? hiddenLoanIds.value.includes(editingId.value) : false)
const visiblePortfolio = computed(() => projectPortfolio(selectedLoans.value))
const ordinals = computed(() => computeDuplicateOrdinals(sortedLoans.value))

const includedWarningLoans = computed(() =>
  (visiblePortfolio.value?.loans ?? []).filter(({ projection }) => paymentWarning(projection) !== null),
)

const announcement = computed(() => {
  if (!portfolio.value) return 'Enter a loan to see your estimate.'
  if (!visiblePortfolio.value) {
    const allHidden = loans.value.length === 1 ? 'Your loan is hidden.' : `All ${loans.value.length} loans are hidden.`
    return `${allHidden} Include a loan to see your estimate.`
  }
  if (announcementSuppressed.value) return ''
  if (actionAnnouncement.value) {
    const scenarioLabel = preview.value ? `${preview.value.label}.` : ''
    return [scenarioLabel, actionAnnouncement.value].filter(Boolean).join(' ')
  }
  const active = preview.value?.portfolio ?? visiblePortfolio.value
  const { projection } = active
  const includedCount = selectedLoans.value.length
  const totalCount = loans.value.length
  const count = includedCount === totalCount
    ? `${totalCount} ${totalCount === 1 ? 'loan' : 'loans'}`
    : `${includedCount} of ${totalCount} loans included`
  const scenarioLabel = preview.value ? `${preview.value.label}.` : ''
  if (projection.status !== 'paid-off') {
    return [`${count}.`, scenarioLabel, 'At least one included loan does not pay off with the current payments.'].filter(Boolean).join(' ')
  }
  const balanceCents = active.principalCents + active.accruedInterestCents
  const owedPhrase = active.accruedInterestCents > 0
    ? `${money(balanceCents)} owed, including ${money(active.accruedInterestCents)} unpaid interest.`
    : `${money(balanceCents)} owed.`
  return [
    `${count}.`,
    scenarioLabel,
    owedPhrase,
    `${money(projection.futureInterestCents)} future interest.`,
    `${money(projection.totalPaymentsCents)} estimated total to repay.`,
    `${projection.paymentCount} ${projection.paymentCount === 1 ? 'payment' : 'payments'} remaining.`,
    `Estimated debt-free date ${formatDate(projection.payoffDate)}.`,
  ].filter(Boolean).join(' ')
})

function updateActionAnnouncement(text: string, suppressed: boolean) {
  actionAnnouncement.value = text
  announcementSuppressed.value = suppressed
}

function tryFocusVisible(element: HTMLElement | null, preventScroll = false): boolean {
  if (!element?.isConnected || element.closest('[hidden]')) return false
  element.focus(preventScroll ? { preventScroll: true } : undefined)
  return document.activeElement === element
}

async function closeEditor() {
  const closedLoanId = editingId.value
  editorOpen.value = false
  editingId.value = null
  editorInitialFocus.value = 'name'
  await nextTick()
  if (extractSharePayloadFromHash(window.location.hash) !== null) {
    void checkHashImport()
    return
  }
  if (tryFocusVisible(editorTrigger)) return
  const loansVisible = (overviewRef.value?.isDesktop ?? false) || activeTab.value === 'loans'
  if (closedLoanId && loansVisible) {
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-loan-heading]'))
    const card = cards.find((el) => el.dataset.loanHeading === closedLoanId) ?? null
    if (tryFocusVisible(card)) return
  }
  if (closedLoanId && !loansVisible) {
    const primaryHeadingId = activeTab.value === 'explore' ? 'action-heading' : 'home-heading'
    if (tryFocusVisible(document.getElementById(primaryHeadingId), true)) return
  }
  addButton.value?.focus()
}

function recordPortfolioChange(message: string) {
  portfolioViewRevision.value++
  if (message) lastAction.value = message
}

async function saveLoan(loan: Loan, addAnother = false) {
  const wasEmpty = savedLoans.value.length === 0
  const isNew = !editingLoan.value
  const record: LoanRecord = { ...loan, id: editingId.value ?? crypto.randomUUID(), fromExample: false }
  setLoans(isNew ? [...savedLoans.value, record] : savedLoans.value.map((item) => item.id === record.id ? record : item))
  recordPortfolioChange(`${isNew ? 'Added' : 'Updated'} ${record.name}.`)
  if (wasEmpty) activeTab.value = 'home'

  if (!addAnother) await closeEditor()
}

function addLoan(event: MouseEvent) {
  editorTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  editingId.value = null
  editorInitialFocus.value = 'name'
  editorOpen.value = true
}

function editLoan(id: string, event: MouseEvent, initialFocus: 'name' | 'payment' = 'name') {
  editorTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  editingId.value = id
  editorInitialFocus.value = initialFocus
  editorOpen.value = true
}

async function loadExample() {
  refreshDate()
  const wasEmpty = savedLoans.value.length === 0
  const records: LoanRecord[] = createExampleLoans(currentDate.value).map((loan) => ({
    ...loan,
    id: crypto.randomUUID(),
    fromExample: true,
  }))
  const nextLoans = [...savedLoans.value, ...records]
  setLoans(nextLoans)
  recordPortfolioChange(wasEmpty
    ? `Added ${records.length} example loans.`
    : `Added ${records.length} example loans (${nextLoans.length} total).`)
  if (wasEmpty) activeTab.value = 'home'
  if (editorOpen.value) await closeEditor()
}

function showAllLoans() {
  hiddenLoanIds.value = []
  recordPortfolioChange('Included all loans.')
}

function toggleLoan(id: string) {
  const loan = savedLoans.value.find(item => item.id === id)
  const hiding = !hiddenLoanIds.value.includes(id)
  preview.value = null
  allocations.value = []
  hiddenLoanIds.value = hiding
    ? [...hiddenLoanIds.value, id]
    : hiddenLoanIds.value.filter(item => item !== id)
  recordPortfolioChange(loan ? `${hiding ? 'Hid' : 'Included'} ${loan.name}.` : '')
}

function updatePreview(portfolio: PortfolioProjection | null, label: string) {
  preview.value = portfolio ? { portfolio, label } : null
}

async function recoverStorage(replace: boolean) {
  if (replace) replaceSavedCopy()
  else retrySaving()
  if (!storageIssue.value) {
    lastAction.value = 'Saved in this browser.'
    await nextTick()
    addButton.value?.focus()
  }
}

async function removeLoan(id: string) {
  const removed = savedLoans.value.find((loan) => loan.id === id)
  const wasEditing = editingId.value === id
  setLoans(savedLoans.value.filter((loan) => loan.id !== id))
  if (wasEditing) {
    editorOpen.value = false
    editingId.value = null
    editorInitialFocus.value = 'name'
  }
  hiddenLoanIds.value = hiddenLoanIds.value.filter(item => item !== id)
  recordPortfolioChange(`Removed ${removed?.name ?? 'loan'} from the plan.`)
  if (savedLoans.value.length === 0) activeTab.value = 'home'
  await nextTick()
  if (wasEditing && extractSharePayloadFromHash(window.location.hash) !== null) {
    void checkHashImport()
    return
  }
  addButton.value?.focus()
}

function flashHighlight(loanId: string) {
  highlightedLoanId.value = loanId
  clearTimeout(highlightTimer)
  highlightTimer = setTimeout(() => { highlightedLoanId.value = null }, 1600)
}

async function inspectLoan(loanId: string) {
  flashHighlight(loanId)
  await overviewRef.value?.navigateToLoan(loanId)
}

async function reviewMinimums() {
  const firstAttention = includedWarningLoans.value[0]?.loan.id ?? freshness.value.firstStaleIncludedLoanId ?? null
  if (firstAttention) flashHighlight(firstAttention)
  await overviewRef.value?.navigateToMinimums(firstAttention)
}

function clearImportHash() {
  if (!window.location.hash.startsWith(SHARE_HASH_PREFIX)) return
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  } catch {
    // Ignore restricted history APIs.
  }
}

async function checkHashImport() {
  const seq = ++hashImportSeq
  const payload = extractSharePayloadFromHash(window.location.hash)
  if (payload === null) {
    if (importPreview.value.open && importPreview.value.fromHash) {
      importPreview.value = { open: false, source: 'link', fromHash: false, loans: null, errorMessage: null }
    }
    return
  }
  if (editorOpen.value) return

  const decoded = await decodeSharePayload(payload)
  if (seq !== hashImportSeq || editorOpen.value) return

  if (transferOpen.value) {
    transferOpen.value = false
    await nextTick()
    if (seq !== hashImportSeq || editorOpen.value) return
  }

  transferTrigger = null
  importPreview.value = decoded.ok
    ? { open: true, source: 'link', fromHash: true, loans: decoded.loans, errorMessage: null }
    : { open: true, source: 'link', fromHash: true, loans: null, errorMessage: decoded.message }
}

function openTransferSheet(mode: 'share' | 'import', event: MouseEvent) {
  transferTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  transferMode.value = mode
  transferOpen.value = true
}

async function closeTransferSheet() {
  transferOpen.value = false
  await nextTick()
  if (tryFocusVisible(transferTrigger)) return
  addButton.value?.focus()
}

async function handleTransferImportReady(payload: { source: 'link' | 'file' | 'paste'; loans: PortableLoan[] }) {
  transferOpen.value = false
  await nextTick()
  importPreview.value = {
    open: true,
    source: payload.source,
    fromHash: false,
    loans: payload.loans,
    errorMessage: null,
  }
}

async function dismissImportPreview() {
  const wasFromHash = importPreview.value.fromHash
  importPreview.value = { open: false, source: 'link', fromHash: false, loans: null, errorMessage: null }
  if (wasFromHash) clearImportHash()
  await nextTick()
  if (tryFocusVisible(transferTrigger)) return
  addButton.value?.focus()
}

async function confirmImport(mode: 'replace' | 'add') {
  const incoming = importPreview.value.loans
  if (!incoming?.length) {
    await dismissImportPreview()
    return
  }
  const wasEmpty = savedLoans.value.length === 0
  if (mode === 'add' && !wasEmpty && savedLoans.value.length + incoming.length > MAX_TRANSFER_LOANS) {
    return
  }
  const wasFromHash = importPreview.value.fromHash
  const records = materializeImportedLoans(incoming)

  if (mode === 'add' && !wasEmpty) {
    setLoans([...savedLoans.value, ...records])
    preview.value = null
    allocations.value = []
    recordPortfolioChange(`Added ${records.length} ${records.length === 1 ? 'loan' : 'loans'}.`)
  } else {
    setLoans(records)
    hiddenLoanIds.value = []
    preview.value = null
    allocations.value = []
    recordPortfolioChange(`Imported ${records.length} ${records.length === 1 ? 'loan' : 'loans'}.`)
  }

  if (wasEmpty) activeTab.value = 'home'
  importPreview.value = { open: false, source: 'link', fromHash: false, loans: null, errorMessage: null }
  if (wasFromHash) clearImportHash()
  await nextTick()
  if (tryFocusVisible(transferTrigger)) return
  addButton.value?.focus()
}
</script>

<template>
  <a class="skip-link" href="#main">Skip to content</a>
  <div class="app-shell">
    <header class="site-header">
      <a class="brand" href="./" aria-label="loankiller. home">
        <span class="brand-icon" aria-hidden="true">
          <svg viewBox="0 0 32 32" fill="none">
            <path d="M8 8v17h17M12 12l6 6 8-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </span>
        <span>loan<span class="brand-light">killer</span><span class="brand-period">.</span></span>
      </a>
      <button v-if="portfolio" ref="addButton" class="add-button header-add" type="button" @click="addLoan">+ Add loan</button>
    </header>

    <LoanModal v-if="editorOpen" :editing="!!editingLoan" :initial-focus="editorInitialFocus" @close="closeEditor">
      <LoanForm
        :initial-loan="editingLoan"
        :from-example="editingLoan?.fromExample"
        :current-date="currentDate"
        :freshness="editingFreshness"
        :is-hidden="editingHidden"
        @submit="saveLoan"
        @example="loadExample"
        @cancel="closeEditor"
        @toggle-hidden="editingId && toggleLoan(editingId)"
        @remove="editingId && removeLoan(editingId)"
      />
    </LoanModal>

    <LoanTransferDialog
      :open="transferOpen"
      :loans="savedLoans"
      :mode="transferMode"
      @close="closeTransferSheet"
      @import-ready="handleTransferImportReady"
    />

    <ImportPreviewDialog
      :open="importPreview.open"
      :source="importPreview.source"
      :loans="importPreview.loans"
      :error-message="importPreview.errorMessage"
      :existing-loan-count="savedLoans.length"
      @close="dismissImportPreview"
      @confirm="confirmImport"
    />

    <main id="main">
      <h1 class="sr-only">Loan payoff dashboard</h1>
      <div class="workspace">
        <div v-if="portfolio" class="results-area">
          <LoanOverview
            ref="overviewRef"
            :active-tab="activeTab"
            :total-loan-count="portfolio.loans.length"
            :included-loan-count="selectedLoans.length"
            :warning-loan-count="includedWarningLoans.length"
            :portfolio-revision="portfolioViewRevision"
            @select-tab="activeTab = $event"
            @before-leave-explore="simulatorRef?.stopMotion()"
            @before-leave-loans="loanListRef?.prepareToHide()"
          >
            <template #home>
              <HomeOverview
                :loans="selectedLoans"
                :all-loans="sortedLoans"
                :current-date="currentDate"
                :preferences="simulatorPreferences"
                :freshness="freshness"
                @open-explore="overviewRef?.navigateToExplore()"
                @inspect-loan="inspectLoan"
                @review-minimums="reviewMinimums"
                @include-all="showAllLoans"
              />
            </template>
            <template #explore>
              <PaymentSimulator
                ref="simulatorRef"
                :loans="selectedLoans"
                :all-loans="sortedLoans"
                :freshness="freshness"
                @preview="updatePreview"
                @allocations="allocations = $event"
                @announcement="updateActionAnnouncement"
                @preferences="simulatorPreferences = $event"
                @inspect-loan="inspectLoan"
                @edit-loan="(id, event) => editLoan(id, event, 'payment')"
                @review-minimums="reviewMinimums"
                @include-all="showAllLoans"
              />
            </template>
            <template #loans>
              <div class="loan-controls">
                <LoanList
                  ref="loanListRef"
                  :loans="portfolio.loans"
                  :editing-id="editingId"
                  :hidden-loan-ids="hiddenLoanIds"
                  :allocations="allocations"
                  :ordinals="ordinals"
                  :highlighted-loan-id="highlightedLoanId"
                  :freshness="freshness"
                  @edit="editLoan"
                  @show-all="showAllLoans"
                  @share-backup="openTransferSheet('share', $event)"
                />
                <p id="loan-payment-help" class="sr-only">Select any loan to edit its balance, monthly minimum, plan inclusion, or removal. Extra payments in Plan are hypothetical.</p>
              </div>
            </template>
          </LoanOverview>
        </div>
        <section v-else class="panel empty-state" aria-labelledby="empty-heading">
          <p class="eyebrow">YOUR PATH TO ZERO</p>
          <h2 id="empty-heading">There’s a finish line. Let’s find yours.</h2>
          <p>See your total repayment cost, how much goes to interest, and when you could be debt-free.</p>
          <button ref="addButton" class="primary-button add-button" type="button" @click="addLoan">Add your first loan</button>
          <div class="empty-secondary-actions">
            <button class="text-button try-example-button" type="button" @click="loadExample">Just exploring? Try example loans</button>
            <button
              class="text-button import-backup-button"
              type="button"
              aria-haspopup="dialog"
              data-testid="empty-import-button"
              @click="openTransferSheet('import', $event)"
            >
              Import backup
            </button>
          </div>
        </section>
      </div>

      <LoanStorageNotice
        v-if="storageIssue"
        class="storage-status"
        :class="{ 'needs-attention': storageIssue }"
        :issue="storageIssue"
        :requires-replacement="requiresReplacement"
        :loan-count="loans.length"
        @retry="recoverStorage(false)"
        @replace="recoverStorage(true)"
      />

      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="plan-status">{{ announcement }}</p>
      <div class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="portfolio-status">{{ lastAction }}</div>
    </main>
  </div>
</template>

<style scoped>
.app-shell { max-width: 78rem; margin: 0 auto; padding: 0 var(--space-8); }
.site-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
.brand { display: flex; align-items: center; gap: var(--space-3); color: var(--text); text-decoration: none; font-size: 1.5rem; letter-spacing: -0.055em; font-weight: 700; }
.brand-icon { width: 2.5rem; height: 2.5rem; display: grid; place-items: center; background: var(--surface-muted); border: 1px solid var(--border-strong); border-radius: var(--radius-md); }
.brand-icon svg { width: 1.75rem; height: 1.75rem; }
.brand-light { font-weight: 400; }
.brand-period { color: var(--chart-line); }
.header-add { display: inline-flex; align-items: center; justify-content: center; min-height: var(--size-touch-target); padding: 0 var(--space-3); background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); border-radius: var(--radius-sm); font: inherit; font-size: var(--font-sm); font-weight: 650; line-height: 1; text-box-trim: trim-both; text-box-edge: cap alphabetic; white-space: nowrap; }
.header-add:hover { background: var(--surface-muted); }
main { display: flex; flex-direction: column; gap: var(--space-5); padding-block: var(--space-5); }
.workspace, .results-area { display: flex; flex-direction: column; gap: var(--space-5); min-width: 0; }
.storage-status.needs-attention { order: -1; }
.loan-controls { min-width: 0; }
.empty-state { padding: var(--space-9) var(--space-6); display: flex; flex-direction: column; align-items: center; text-align: center; }
.empty-state h2 { font-size: clamp(1.5rem, 3vw, 2rem); }
.empty-state > p:not(.eyebrow) { max-width: 30rem; color: var(--text-muted); font-size: var(--font-sm); line-height: 1.8; margin: var(--space-3) 0 var(--space-5); }
.empty-secondary-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--space-1) var(--space-5); margin-top: var(--space-3); }
@media (max-width: 65rem) { .app-shell { padding-inline: var(--space-6); } }
@media (max-width: 35rem) {
  .app-shell { padding-inline: var(--space-4); }
  .site-header { padding: var(--space-1) 0; }
  main { padding-top: var(--space-3); }
  .brand { font-size: 1.25rem; gap: var(--space-2); }
  .brand-icon { width: 2rem; height: 2rem; }
  .empty-state { padding: var(--space-7) var(--space-4); }
}
</style>
