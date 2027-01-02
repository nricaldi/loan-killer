<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import HomeWhyDialog from './components/HomeWhyDialog.vue'
import ImportPreviewDialog from './components/ImportPreviewDialog.vue'
import LoanForm from './components/LoanForm.vue'
import LoanList from './components/LoanList.vue'
import LoanModal from './components/LoanModal.vue'
import LoanOverview, { type WorkspaceTab } from './components/LoanOverview.vue'
import LoanStorageNotice from './components/LoanStorageNotice.vue'
import LoanTransferDialog from './components/LoanTransferDialog.vue'
import PaymentInstructionsCard from './components/PaymentInstructionsCard.vue'
import PayoffTimelineDialog from './components/PayoffTimelineDialog.vue'
import PlanAccordion from './components/PlanAccordion.vue'
import PlanHeroCard from './components/PlanHeroCard.vue'
import StrategySheetDialog from './components/StrategySheetDialog.vue'
import { useFocusModality } from './composables/useFocusModality'
import { useLoanStorage } from './composables/useLoanStorage'
import { usePaymentSimulator } from './composables/usePaymentSimulator'
import { summarizePortfolioFreshness } from './domain/balanceFreshness'
import { currentLoan } from './domain/currentLoan'
import { today } from './domain/dates'
import type { Loan } from './domain/loan'
import { createExampleLoans } from './domain/loanForm'
import type { PlanPreferences } from './domain/oneTimePayment'
import { paymentWarning } from './domain/paymentWarning'
import { projectPortfolio, type LoanRecord } from './domain/portfolio'
import { formatDate, money } from './format'
import { computeDuplicateOrdinals, formatLoanName } from './presenters/actionPlan'
import { buildPlanWhyModel } from './presenters/homePlan'
import type { PortableLoan } from './storage/loanStorage'
import {
  decodeSharePayload,
  extractSharePayloadFromHash,
  materializeImportedLoans,
  MAX_TRANSFER_LOANS,
  SHARE_HASH_PREFIX,
} from './storage/loanTransfer'

useFocusModality()
const { loans: savedLoans, issue: storageIssue, requiresReplacement, setLoans, retrySaving, replaceSavedCopy } = useLoanStorage()
const currentDate = ref(today())
const loans = computed(() => savedLoans.value.map(loan => currentLoan(loan, currentDate.value)))
const portfolioViewRevision = ref(0)

function refreshDate() {
  const date = today()
  if (currentDate.value === date) return
  currentDate.value = date
  portfolioViewRevision.value++
  simulator.notifyDateRollover()
}

let dateTimer: ReturnType<typeof setInterval> | undefined
let highlightTimer: ReturnType<typeof setTimeout> | undefined
let revealTimer: ReturnType<typeof setTimeout> | undefined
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
  simulator.dispose()
  window.removeEventListener('focus', refreshDate)
  document.removeEventListener('visibilitychange', refreshDate)
  window.removeEventListener('hashchange', checkHashImport)
  clearInterval(dateTimer)
  clearTimeout(highlightTimer)
  clearTimeout(revealTimer)
})

const editingId = ref<string | null>(null)
const activeTab = ref<WorkspaceTab>('plan')
const highlightedLoanId = ref<string | null>(null)

const overviewRef = ref<InstanceType<typeof LoanOverview> | null>(null)
const accordionRef = ref<InstanceType<typeof PlanAccordion> | null>(null)
const loanListRef = ref<InstanceType<typeof LoanList> | null>(null)
const strategyTriggerRef = ref<HTMLButtonElement | null>(null)
const timelineTriggerRef = ref<HTMLElement | null>(null)

const editorOpen = ref(false)
const editorInitialFocus = ref<'name' | 'payment'>('name')
const addButton = ref<HTMLButtonElement | null>(null)
let editorTrigger: HTMLElement | null = null
const lastAction = ref('')

const transferOpen = ref(false)
const transferMode = ref<'share' | 'import'>('share')
let transferTrigger: HTMLElement | null = null

const timelineOpen = ref(false)
const strategyOpen = ref(false)
const whyOpen = ref(false)
const planJustRevealed = ref(false)
const pendingRevealGeneration = ref<number | null>(null)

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

const sortedLoans = computed(() =>
  [...loans.value].sort((left, right) => left.name.localeCompare(right.name, 'en', { numeric: true, sensitivity: 'base' })),
)

const freshness = computed(() =>
  summarizePortfolioFreshness(
    savedLoans.value,
    sortedLoans.value.map(loan => loan.id),
    currentDate.value,
  ),
)

const portfolio = computed(() => projectPortfolio(sortedLoans.value))
const editingLoan = computed(() => savedLoans.value.find((loan) => loan.id === editingId.value) ?? null)
const editingFreshness = computed(() => editingId.value ? (freshness.value.byLoanId[editingId.value] ?? null) : null)
const ordinals = computed(() => computeDuplicateOrdinals(sortedLoans.value))

const warningLoans = computed(() =>
  (portfolio.value?.loans ?? []).filter(({ projection }) => paymentWarning(projection) !== null),
)

// Single unified simulator driving Plan hero, accordion, timeline, payment plan, AND Loans tab
const simulator = usePaymentSimulator(
  () => sortedLoans.value,
  () => sortedLoans.value,
  {
    freshness: () => freshness.value,
    currentDate: () => currentDate.value,
  },
)

const {
  goal,
  publishedGoal,
  drafts,
  preferences,
  preferenceNotice,
  goalDeltaNotice,
  generation,
  userOneTimeCents,
  userMonthlyCents,
  effectiveMonthlyCents,
  solvedMonthlyCents,
  goalPayoffDate,
  errors,
  activeRecommendation,
  unavailable,
  isCalculating,
  goalFailure,
  hasInvalidDraft,
  isCoveredBudget,
  leftoverCents,
  fullPayoff,
  canReset,
  previewData,
  trajectoryComparison,
  baselinePortfolio,
  goalAnchor,
  goalMaxMonths,
  currentProjectedPayoffMonth,
  planIsActive,
  actionPlan,
  chartStaleReason,
} = simulator

const activePortfolio = computed(() => previewData.value?.portfolio ?? null)
const displayedLoans = computed(() => (activePortfolio.value ?? portfolio.value)?.loans ?? [])
const hasActiveVisualPlan = computed(() =>
  Boolean(activePortfolio.value) && (planIsActive.value || fullPayoff.value !== null),
)

const planWhy = computed(() => buildPlanWhyModel({
  includedLoans: sortedLoans.value,
  baselinePortfolio: baselinePortfolio.value,
  recommendation: activeRecommendation.value,
  fullPayoff: fullPayoff.value,
  ordinals: actionPlan.value.ordinals,
  explanation: actionPlan.value.explanation,
}))

const showStrategyButton = computed(() => sortedLoans.value.length >= 2)
watch(planWhy, (next) => { if (!next) whyOpen.value = false })
watch(showStrategyButton, (show) => { if (!show) strategyOpen.value = false })
watch(() => Boolean(baselinePortfolio.value), (hasBase) => { if (!hasBase) timelineOpen.value = false })
const hasCustomStrategy = computed(() =>
  preferences.value.strategy.kind !== 'auto' || preferences.value.rollFreedMinimums,
)
const strategyButtonLabel = computed(() => {
  const strat = preferences.value.strategy
  if (strat.kind === 'highest-rate') return 'Highest rate first'
  if (strat.kind === 'smallest-balance') return 'Smallest balance first'
  if (strat.kind === 'target-loan') {
    const loan = sortedLoans.value.find(item => item.id === strat.loanId)
    return loan ? `Focus: ${formatLoanName(loan, ordinals.value)}` : 'Focus on a specific loan'
  }
  return 'Save the most interest'
})

const hasValidPlan = computed(() =>
  Boolean(actionPlan.value.instructions)
  && actionPlan.value.instructions?.kind !== 'invalid'
  && !hasInvalidDraft.value
  && !goalFailure.value
  && !isCalculating.value,
)

const paymentPlanTitle = computed(() => {
  const instructions = actionPlan.value.instructions
  if (!instructions) return undefined
  if (instructions.kind === 'invalid') return 'Check your payment amounts'
  if (instructions.kind === 'full-payoff') return 'To pay off today'
  if (publishedGoal.value.kind === 'by-month') {
    return `To pay off by ${formatDate(`${publishedGoal.value.month}-01`, true)}`
  }
  return undefined
})

const showIdleGuide = computed(() =>
  !actionPlan.value.instructions
  && !isCalculating.value
  && !hasInvalidDraft.value
  && !goalFailure.value
  && !errors.value.general
  && !(planIsActive.value && unavailable.value),
)

const announcement = computed(() => {
  if (!portfolio.value) return 'Enter a loan to see your estimate.'
  if (actionPlan.value.hero.kind === 'invalid' || actionPlan.value.hero.updating) return ''
  if (actionPlan.value.announcement) {
    const scenarioLabel = previewData.value ? `${previewData.value.label}.` : ''
    return [scenarioLabel, actionPlan.value.announcement].filter(Boolean).join(' ')
  }
  const active = activePortfolio.value ?? portfolio.value
  const { projection } = active
  const count = `${loans.value.length} ${loans.value.length === 1 ? 'loan' : 'loans'}`
  if (projection.status !== 'paid-off') {
    return `${count}. At least one loan does not pay off with the current payments.`
  }
  const balanceCents = active.principalCents + active.accruedInterestCents
  const owedPhrase = active.accruedInterestCents > 0
    ? `${money(balanceCents)} owed, including ${money(active.accruedInterestCents)} unpaid interest.`
    : `${money(balanceCents)} owed.`
  return [
    `${count}.`,
    owedPhrase,
    `${money(projection.futureInterestCents)} total interest.`,
    `${money(projection.totalPaymentsCents)} estimated total to repay.`,
    `Estimated debt-free date ${formatDate(projection.payoffDate)}.`,
  ].join(' ')
})

function tryFocusVisible(element: HTMLElement | null, preventScroll = false): boolean {
  if (!element?.isConnected || element.closest('[hidden]')) return false
  element.focus(preventScroll ? { preventScroll: true } : undefined)
  return document.activeElement === element
}

function cancelPendingReveal() {
  pendingRevealGeneration.value = null
}

function openTimeline(event?: MouseEvent) {
  cancelPendingReveal()
  timelineTriggerRef.value = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null
  timelineOpen.value = true
}

async function closeTimeline() {
  timelineOpen.value = false
  await nextTick()
  tryFocusVisible(timelineTriggerRef.value, true)
}

function openStrategy() {
  if (!showStrategyButton.value) return
  cancelPendingReveal()
  accordionRef.value?.stop()
  strategyOpen.value = true
}

async function closeStrategy() {
  strategyOpen.value = false
  await nextTick()
  tryFocusVisible(strategyTriggerRef.value, true)
}

function handleApplyStrategy(next: PlanPreferences) {
  strategyOpen.value = false
  simulator.applyPreferences(next)
  void nextTick(() => tryFocusVisible(strategyTriggerRef.value, true))
}

function openWhy() {
  if (!planWhy.value) return
  cancelPendingReveal()
  whyOpen.value = true
}

async function closeWhy() {
  whyOpen.value = false
  await nextTick()
  document.querySelector<HTMLElement>('[data-testid="payment-plan-why-trigger"]')?.focus({ preventScroll: true })
}

function handleResetPlan() {
  cancelPendingReveal()
  planJustRevealed.value = false
  clearTimeout(revealTimer)
  accordionRef.value?.collapseAll()
  simulator.resetExtras()
}

function completeReveal() {
  cancelPendingReveal()
  if (
    !actionPlan.value.instructions
    || actionPlan.value.instructions.kind === 'invalid'
    || goalFailure.value
    || timelineOpen.value
    || strategyOpen.value
    || whyOpen.value
    || editorOpen.value
    || transferOpen.value
    || importPreview.value.open
  ) return
  planJustRevealed.value = true
  clearTimeout(revealTimer)
  revealTimer = setTimeout(() => { planJustRevealed.value = false }, 350)
  void nextTick(() => {
    const card = document.querySelector<HTMLElement>('[data-testid="payment-plan-card"]')
    if (!card) return
    document.getElementById('payment-plan-heading')?.focus({ preventScroll: true })
    const rect = card.getBoundingClientRect()
    const stickyClearance = (overviewRef.value?.isDesktop ?? false) ? 16 : 72
    let scrollDelta = 0
    if (rect.top < stickyClearance) {
      scrollDelta = rect.top - stickyClearance
    } else {
      const overflow = rect.bottom - (window.innerHeight - 12)
      if (overflow > 0) {
        scrollDelta = Math.min(overflow, rect.top - stickyClearance)
      }
    }
    if (scrollDelta !== 0 && typeof window.scrollBy === 'function') {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      window.scrollBy({ top: scrollDelta, behavior: reduced ? 'instant' : 'smooth' })
    }
  })
}

watch(
  [isCalculating, generation, goalFailure, () => actionPlan.value.instructions],
  ([calculating, gen, failure]) => {
    if (pendingRevealGeneration.value === null) return
    if (failure || gen !== pendingRevealGeneration.value) {
      cancelPendingReveal()
      return
    }
    if (calculating) return
    completeReveal()
  },
)

function handleRevealPlan() {
  simulator.flushComparison()
  if (isCalculating.value) {
    pendingRevealGeneration.value = generation.value
    return
  }
  completeReveal()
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
    const cardsList = Array.from(document.querySelectorAll<HTMLElement>('[data-loan-heading]'))
    const card = cardsList.find((el) => el.dataset.loanHeading === closedLoanId) ?? null
    if (tryFocusVisible(card)) return
  }
  if (closedLoanId && !loansVisible) {
    if (tryFocusVisible(document.getElementById('plan-heading'), true)) return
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
  if (wasEmpty) activeTab.value = 'plan'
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
  if (wasEmpty) activeTab.value = 'plan'
  if (editorOpen.value) await closeEditor()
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
  recordPortfolioChange(`Removed ${removed?.name ?? 'loan'} from the plan.`)
  if (savedLoans.value.length === 0) activeTab.value = 'plan'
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
  const firstAttention = warningLoans.value[0]?.loan.id ?? freshness.value.firstStaleIncludedLoanId ?? null
  if (firstAttention) flashHighlight(firstAttention)
  await overviewRef.value?.navigateToMinimums(firstAttention)
}

function clearImportHash() {
  if (!window.location.hash.startsWith(SHARE_HASH_PREFIX)) return
  try {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  } catch { /* Ignore restricted history APIs. */ }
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
    recordPortfolioChange(`Added ${records.length} ${records.length === 1 ? 'loan' : 'loans'}.`)
  } else {
    setLoans(records)
    simulator.notifyPortfolioReplaced()
    recordPortfolioChange(`Imported ${records.length} ${records.length === 1 ? 'loan' : 'loans'}.`)
  }

  if (wasEmpty) activeTab.value = 'plan'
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

    <LoanModal v-if="editorOpen" :editing="!!editingLoan" :from-example="editingLoan?.fromExample" :initial-focus="editorInitialFocus" @close="closeEditor">
      <LoanForm
        embedded
        :initial-loan="editingLoan"
        :from-example="editingLoan?.fromExample"
        :current-date="currentDate"
        :freshness="editingFreshness"
        @submit="saveLoan"
        @example="loadExample"
        @cancel="closeEditor"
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

    <PayoffTimelineDialog
      :open="timelineOpen"
      :portfolio="baselinePortfolio"
      :comparison="trajectoryComparison"
      :ordinals="actionPlan.ordinals"
      :stale-reason="chartStaleReason"
      @close="closeTimeline"
    />

    <StrategySheetDialog
      :open="strategyOpen"
      :loans="sortedLoans"
      :ordinals="ordinals"
      :preferences="preferences"
      @close="closeStrategy"
      @apply="handleApplyStrategy"
    />

    <HomeWhyDialog
      :open="whyOpen"
      :why="planWhy"
      @close="closeWhy"
    />

    <main id="main">
      <h1 class="sr-only">Loan payoff dashboard</h1>
      <div class="workspace">
        <div v-if="portfolio" class="results-area">
          <LoanOverview
            ref="overviewRef"
            :active-tab="activeTab"
            :total-loan-count="portfolio.loans.length"
            :warning-loan-count="warningLoans.length"
            :has-active-plan="hasActiveVisualPlan"
            :portfolio-revision="portfolioViewRevision"
            @select-tab="activeTab = $event"
            @before-leave-plan="() => { cancelPendingReveal(); accordionRef?.stop(); simulator.flushComparison() }"
            @before-leave-loans="loanListRef?.prepareToHide()"
          >
            <template #hero>
              <PlanHeroCard
                :baseline="baselinePortfolio"
                :active-portfolio="activePortfolio"
                :is-active-plan="hasActiveVisualPlan"
                :updating="isCalculating"
                :invalid-draft="hasInvalidDraft"
                :leftover-cents="leftoverCents"
                :breakdown="actionPlan.hero.breakdown ?? null"
                :warning-loan-count="warningLoans.length"
                :invalid-message="errors.amount ?? errors.monthly"
                :unavailable-message="errors.general ?? (planIsActive ? (unavailable ?? undefined) : undefined)"
                @open-timeline="openTimeline()"
                @review-minimums="reviewMinimums"
              />
            </template>

            <template #accordion>
              <PlanAccordion
                ref="accordionRef"
                :user-one-time-cents="userOneTimeCents"
                :user-monthly-cents="userMonthlyCents"
                :effective-monthly-cents="effectiveMonthlyCents"
                :solved-monthly-cents="solvedMonthlyCents"
                :goal="goal"
                :goal-payoff-date="goalPayoffDate"
                :goal-failure="goalFailure"
                :drafts="drafts"
                :is-covered-budget="isCoveredBudget"
                :full-payoff-total-cents="fullPayoff?.totalCents ?? null"
                :disabled="!sortedLoans.length"
                :balance-cents="baselinePortfolio ? baselinePortfolio.principalCents + baselinePortfolio.accruedInterestCents : 0"
                :minimum-cents="baselinePortfolio?.monthlyPaymentCents ?? 0"
                :goal-anchor="goalAnchor"
                :goal-max-months="goalMaxMonths"
                :current-projected-payoff-month="currentProjectedPayoffMonth"
                :is-calculating="isCalculating"
                :goal-disabled="!sortedLoans.length || Boolean(unavailable)"
                :has-valid-plan="hasValidPlan"
                :errors="errors"
                :preference-notice="preferenceNotice"
                :goal-delta-notice="goalDeltaNotice"
                @edit-one-time="simulator.editOneTime"
                @edit-monthly="simulator.editMonthly"
                @clear-row="simulator.clearRow"
                @adopt-solved-monthly="simulator.adoptSolvedMonthly"
                @set-goal="simulator.setGoal"
                @clear-goal="simulator.clearGoal"
                @commit="simulator.flushComparison"
                @open="cancelPendingReveal"
                @reveal="handleRevealPlan"
              />
            </template>

            <template #plan>
              <div class="plan-lower">
                <p v-if="actionPlan.hero.staleNotice" class="stale-notice-row" data-testid="plan-stale-notice">
                  <span>{{ actionPlan.hero.staleNotice.text }}</span>
                  <span aria-hidden="true">·</span>
                  <button
                    class="stale-review-link"
                    type="button"
                    @click="inspectLoan(actionPlan.hero.staleNotice.targetLoanId)"
                  >
                    {{ actionPlan.hero.staleNotice.actionLabel }} <span aria-hidden="true">›</span>
                  </button>
                </p>

                <PaymentInstructionsCard
                  v-if="actionPlan.instructions"
                  :model="actionPlan.instructions"
                  :can-open-why="Boolean(planWhy) && actionPlan.instructions.kind !== 'invalid'"
                  :goal-title="paymentPlanTitle"
                  :highlighted="planJustRevealed"
                  @inspect-loan="inspectLoan"
                  @open-why="openWhy"
                />
                <p v-else-if="showIdleGuide" class="plan-idle-guide" data-testid="plan-idle-guide">
                  Pick an option above to see where to send your money.
                </p>

                <div class="plan-footer-stack">
                  <div v-if="showStrategyButton" class="strategy-pill-wrap">
                    <button
                      ref="strategyTriggerRef"
                      class="strategy-pill"
                      :class="{ chosen: hasCustomStrategy }"
                      type="button"
                      aria-haspopup="dialog"
                      data-testid="strategy-trigger"
                      @click="openStrategy"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 7h9m5 0h4M3 17h4m5 0h9M17 7a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0M12 17a2.5 2.5 0 1 0-5 0 2.5 2.5 0 1 0 5 0" />
                      </svg>
                      <span class="strategy-pill-label">{{ strategyButtonLabel }}</span>
                      <span v-if="preferences.rollFreedMinimums" class="rollover-badge" data-testid="strategy-rollover-badge">Rollover</span>
                      <span class="strategy-pill-caret" aria-hidden="true">▾</span>
                    </button>
                  </div>

                  <div class="utility-bar" data-testid="plan-utility-bar">
                    <button
                      class="utility-button"
                      type="button"
                      aria-haspopup="dialog"
                      data-testid="open-timeline-button"
                      @click="openTimeline($event)"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 4v16h18M7 7l4 5 4-2 5 6" />
                      </svg>
                      <span>Payoff timeline</span>
                    </button>

                    <template v-if="canReset">
                      <span class="utility-sep" aria-hidden="true" />
                      <button
                        class="utility-button"
                        type="button"
                        data-testid="reset-plan-button"
                        @click="handleResetPlan"
                      >
                        Reset
                      </button>
                    </template>
                  </div>
                </div>
              </div>
            </template>

            <template #loans>
              <div class="loan-controls">
                <LoanList
                  ref="loanListRef"
                  :loans="displayedLoans"
                  :editing-id="editingId"
                  :allocations="actionPlan.allocations"
                  :has-active-plan="hasActiveVisualPlan"
                  :ordinals="ordinals"
                  :highlighted-loan-id="highlightedLoanId"
                  :freshness="freshness"
                  @edit="editLoan"
                  @share-backup="openTransferSheet('share', $event)"
                />
                <p id="loan-payment-help" class="sr-only">Select any loan to edit its balance, monthly minimum, or removal. Extra payments in Plan are hypothetical.</p>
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
.app-shell { max-width: 78rem; margin: 0 auto; padding: 0 clamp(1.5rem, 10vw - 5rem, 2.5rem); }
.site-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
.brand { display: flex; align-items: center; gap: var(--space-3); min-height: var(--size-touch-target); color: var(--text); text-decoration: none; font-size: 1.5rem; letter-spacing: -0.055em; font-weight: 700; }
.brand-icon { width: 2.5rem; height: 2.5rem; display: grid; place-items: center; background: var(--surface-muted); border: 1px solid var(--border-strong); border-radius: var(--radius-control); }
.brand-icon svg { width: 1.75rem; height: 1.75rem; }
.brand-light { font-weight: 400; }
.brand-period { color: var(--chart-line); }
.header-add { display: inline-flex; align-items: center; justify-content: center; min-height: var(--size-touch-target); padding: 0 var(--space-3); background: var(--surface); color: var(--text); border: 1px solid var(--border-strong); border-radius: var(--radius-control); font: inherit; font-size: var(--font-sm); font-weight: 650; line-height: 1; text-box-trim: trim-both; text-box-edge: cap alphabetic; white-space: nowrap; }
@media (hover: hover) and (pointer: fine) {
  .header-add:hover { background: var(--surface-muted); }
}
main { display: flex; flex-direction: column; gap: var(--space-5); padding-block: var(--space-5); }
.workspace, .results-area { display: flex; flex-direction: column; gap: var(--space-5); min-width: 0; }
.storage-status.needs-attention { order: -1; }
.loan-controls { min-width: 0; }

.plan-lower {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.plan-footer-stack {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
}

.strategy-pill-wrap {
  display: flex;
  justify-content: center;
  width: 100%;
}

.strategy-pill {
  position: relative;
  min-height: 2.25rem;
  max-width: 100%;
  padding: 0.375rem 0.75rem;
  border: 1px solid #d8d8d8;
  border-radius: var(--radius-full);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: var(--font-sm);
  font-weight: 600;
  line-height: 1.25rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.375rem;
  box-shadow: var(--shadow-sm);
  transition: border-color 140ms ease, background 140ms ease;
}

/* Expand hit target to >=44px vertically (34px padding box + 2×5px = 44px) */
.strategy-pill::after {
  content: '';
  position: absolute;
  inset: -5px -4px;
}

@media (hover: hover) and (pointer: fine) {
  .strategy-pill:hover {
    border-color: var(--border-strong);
    background: #fafafa;
  }
}

.strategy-pill.chosen {
  border-color: var(--savings-text);
  background: #f5fbf8;
  color: var(--savings-text);
}

.strategy-pill-label {
  overflow-wrap: anywhere;
}

.strategy-pill-caret {
  line-height: 1;
}

.rollover-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: var(--radius-full);
  background: var(--savings-surface);
  color: var(--savings-text);
  font-size: 0.6875rem;
  font-weight: 700;
  line-height: 0.875rem;
  white-space: nowrap;
}

.utility-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 2.75rem;
}

.utility-button {
  min-height: var(--size-touch-target);
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: #4f4f4f;
  font-size: var(--font-sm);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  white-space: nowrap;
}

@media (hover: hover) and (pointer: fine) {
  .utility-button:hover {
    background: #ececec;
    color: var(--text);
  }
}

.utility-sep {
  width: 1px;
  height: 1rem;
  background: #d4d4d4;
  flex-shrink: 0;
}

.plan-idle-guide {
  margin: 0;
  padding: var(--space-2) var(--space-1);
  text-align: center;
  font-size: 0.8125rem;
  line-height: 1.25rem;
  color: var(--text-secondary);
}

.stale-notice-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.4;
}

.stale-review-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: var(--size-touch-target);
  margin-block: -0.625rem;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.empty-state { padding: var(--space-9) var(--space-6); display: flex; flex-direction: column; align-items: center; text-align: center; }
.empty-state h2 { font-size: clamp(1.5rem, 3vw, 2rem); }
.empty-state > p:not(.eyebrow) { max-width: 30rem; color: var(--text-muted); font-size: var(--font-sm); line-height: 1.8; margin: var(--space-3) 0 var(--space-5); }
.empty-secondary-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: var(--space-1) var(--space-5); margin-top: var(--space-3); }

@media (max-width: 35rem) {
  .app-shell { padding-inline: var(--space-4); }
  .site-header { padding: var(--space-1) 0; }
  main { padding-top: var(--space-3); }
  .brand { font-size: 1.25rem; gap: var(--space-2); }
  .brand-icon { width: 2rem; height: 2rem; }
  .empty-state { padding: var(--space-7) var(--space-4); }
}
</style>
