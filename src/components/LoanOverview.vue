<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type WorkspaceTab = 'plan' | 'loans'

const props = defineProps<{
  activeTab: WorkspaceTab
  totalLoanCount: number
  includedLoanCount: number
  warningLoanCount: number
  portfolioRevision: number
}>()

const emit = defineEmits<{
  selectTab: [tab: WorkspaceTab]
  beforeLeavePlan: []
  beforeLeaveLoans: []
}>()

const DESKTOP_QUERY = '(min-width: 64rem)'
const isDesktop = ref(false)
const planTabButton = ref<HTMLButtonElement | null>(null)
const loansTabButton = ref<HTMLButtonElement | null>(null)
const planPanel = ref<HTMLElement | null>(null)
const loansPanel = ref<HTMLElement | null>(null)
const rovingTab = ref<WorkspaceTab>(props.activeTab)

const scrollPositions: Record<WorkspaceTab, number> = { plan: 0, loans: 0 }
let planRevisionAtLeave = props.portfolioRevision
let mediaQuery: MediaQueryList | null = null

const hasHidden = computed(() => props.includedLoanCount < props.totalLoanCount)
const loansCountBadge = computed(() =>
  hasHidden.value ? `${props.includedLoanCount}/${props.totalLoanCount}` : `${props.totalLoanCount}`,
)
const loansAccessibleContext = computed(() => {
  const parts: string[] = []
  if (hasHidden.value) parts.push(`${props.includedLoanCount} of ${props.totalLoanCount} loans included`)
  else parts.push(`${props.totalLoanCount} ${props.totalLoanCount === 1 ? 'loan' : 'loans'}`)
  if (props.warningLoanCount > 0) {
    parts.push(`${props.warningLoanCount} ${props.warningLoanCount === 1 ? 'loan needs' : 'loans need'} attention`)
  }
  return parts.join(', ')
})

watch(() => props.activeTab, (tab) => {
  rovingTab.value = tab
})

function safeScrollTo(top: number) {
  if (typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top, behavior: 'auto' })
    } catch {
      /* Ignore unimplemented jsdom scrollTo. */
    }
  }
}

function safeScrollIntoView(element: HTMLElement | null) {
  if (!element || typeof element.scrollIntoView !== 'function') return
  try {
    element.scrollIntoView({ behavior: 'auto', block: 'start' })
  } catch {
    /* Ignore unimplemented jsdom scrollIntoView. */
  }
}

function currentScrollY() {
  return typeof window !== 'undefined' ? window.scrollY || 0 : 0
}

async function switchTab(nextTab: WorkspaceTab, options: { restoreScroll?: boolean; focusPlanHeading?: boolean } = {}) {
  const { restoreScroll = true, focusPlanHeading = false } = options
  if (isDesktop.value) {
    if (nextTab === 'plan' && focusPlanHeading) {
      await nextTick()
      const heading = document.getElementById('action-heading')
      safeScrollIntoView(heading)
      heading?.focus({ preventScroll: true })
    }
    return
  }

  if (nextTab === props.activeTab) {
    if (nextTab === 'plan') {
      const heading = document.getElementById('action-heading')
      safeScrollIntoView(heading)
      heading?.focus({ preventScroll: true })
    }
    return
  }

  const leaving = props.activeTab
  scrollPositions[leaving] = currentScrollY()

  if (leaving === 'plan') {
    planRevisionAtLeave = props.portfolioRevision
    emit('beforeLeavePlan')
  } else {
    emit('beforeLeaveLoans')
  }

  // Wait a microtask so any blur-commit triggered by beforeLeaveLoans updates portfolioRevision first.
  await nextTick()
  const changedWhileOnLoans = leaving === 'loans' && props.portfolioRevision !== planRevisionAtLeave

  emit('selectTab', nextTab)
  await nextTick()

  if (!restoreScroll) return

  if (nextTab === 'plan') {
    if (focusPlanHeading || changedWhileOnLoans) {
      safeScrollTo(0)
      document.getElementById('action-heading')?.focus({ preventScroll: true })
    } else {
      safeScrollTo(scrollPositions.plan)
    }
  } else {
    safeScrollTo(scrollPositions.loans)
  }
}

function handleTabKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault()
    const next: WorkspaceTab = rovingTab.value === 'plan' ? 'loans' : 'plan'
    rovingTab.value = next
    ;(next === 'plan' ? planTabButton.value : loansTabButton.value)?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    rovingTab.value = 'plan'
    planTabButton.value?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    rovingTab.value = 'loans'
    loansTabButton.value?.focus()
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    void switchTab(rovingTab.value)
  }
}

async function navigateToLoan(loanId: string) {
  if (!isDesktop.value && props.activeTab !== 'loans') {
    await switchTab('loans', { restoreScroll: false })
  } else {
    await nextTick()
  }
  const items = Array.from(loansPanel.value?.querySelectorAll<HTMLElement>('[data-loan-id]') ?? [])
  const card = items.find(el => el.dataset.loanId === loanId) ?? null
  const heading = card?.querySelector<HTMLElement>('[data-loan-heading]') ?? card
  safeScrollIntoView(card)
  heading?.focus({ preventScroll: true })
}

async function navigateToMinimums(firstWarningLoanId: string | null) {
  if (firstWarningLoanId) {
    await navigateToLoan(firstWarningLoanId)
    return
  }
  if (!isDesktop.value && props.activeTab !== 'loans') {
    await switchTab('loans', { restoreScroll: false })
  } else {
    await nextTick()
  }
  const heading = document.getElementById('loans-heading')
  safeScrollIntoView(heading)
  heading?.focus({ preventScroll: true })
}

async function navigateToPlanTop() {
  if (!isDesktop.value && props.activeTab !== 'plan') {
    await switchTab('plan', { restoreScroll: true, focusPlanHeading: true })
    return
  }
  await nextTick()
  const heading = document.getElementById('action-heading')
  safeScrollIntoView(heading)
  heading?.focus({ preventScroll: true })
}

function handleMediaChange(event: MediaQueryListEvent) {
  const active = document.activeElement
  const wasDesktop = isDesktop.value
  const nextDesktop = event.matches
  if (wasDesktop === nextDesktop) return

  if (!wasDesktop && nextDesktop) {
    // Widening mobile -> desktop: if focus was on a disappearing tab button, move it to that section's heading.
    const focusedPlanTab = active === planTabButton.value
    const focusedLoansTab = active === loansTabButton.value
    isDesktop.value = true
    if (focusedPlanTab || focusedLoansTab) {
      void nextTick(() => {
        document.getElementById(focusedLoansTab ? 'loans-heading' : 'action-heading')?.focus({ preventScroll: true })
      })
    }
    return
  }

  // Narrowing desktop -> mobile: keep whichever panel currently contains keyboard focus, and clean up the hidden panel.
  let targetTab: WorkspaceTab = props.activeTab
  if (active && loansPanel.value?.contains(active)) {
    targetTab = 'loans'
  } else if (active && planPanel.value?.contains(active)) {
    targetTab = 'plan'
  }
  if (targetTab === 'loans') emit('beforeLeavePlan')
  else emit('beforeLeaveLoans')
  if (targetTab !== props.activeTab) emit('selectTab', targetTab)
  isDesktop.value = false
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia(DESKTOP_QUERY)
    isDesktop.value = mediaQuery.matches
    mediaQuery.addEventListener('change', handleMediaChange)
  }
})

onBeforeUnmount(() => {
  mediaQuery?.removeEventListener('change', handleMediaChange)
  mediaQuery = null
})

defineExpose({
  navigateToLoan,
  navigateToMinimums,
  navigateToPlanTop,
  isDesktop,
})
</script>

<template>
  <div class="overview" :class="{ desktop: isDesktop }">
    <div v-if="!isDesktop" class="mobile-tabs-bar">
      <div class="segmented-tabs" role="tablist" aria-label="Workspace sections" @keydown="handleTabKeydown">
        <button
          id="tab-plan"
          ref="planTabButton"
          class="segmented-tab"
          type="button"
          role="tab"
          :aria-selected="activeTab === 'plan'"
          aria-controls="panel-plan"
          :tabindex="rovingTab === 'plan' ? 0 : -1"
          @click="switchTab('plan')"
        >
          Plan
        </button>
        <button
          id="tab-loans"
          ref="loansTabButton"
          class="segmented-tab"
          type="button"
          role="tab"
          :aria-selected="activeTab === 'loans'"
          aria-controls="panel-loans"
          :tabindex="rovingTab === 'loans' ? 0 : -1"
          @click="switchTab('loans')"
        >
          <span>Loans</span>
          <span class="tab-count" aria-hidden="true">({{ loansCountBadge }})</span>
          <span v-if="warningLoanCount > 0" class="tab-warn-dot" aria-hidden="true" />
          <span class="sr-only">, {{ loansAccessibleContext }}</span>
        </button>
      </div>
    </div>

    <div class="overview-columns">
      <div
        id="panel-plan"
        ref="planPanel"
        class="plan-column"
        :role="isDesktop ? undefined : 'tabpanel'"
        :aria-labelledby="isDesktop ? undefined : 'tab-plan'"
        :hidden="!isDesktop && activeTab !== 'plan'"
      >
        <slot name="plan" />
      </div>

      <div
        id="panel-loans"
        ref="loansPanel"
        class="loans-column"
        :role="isDesktop ? undefined : 'tabpanel'"
        :aria-labelledby="isDesktop ? undefined : 'tab-loans'"
        :hidden="!isDesktop && activeTab !== 'loans'"
      >
        <slot name="loans" />
        <button
          v-if="isDesktop && totalLoanCount >= 6"
          class="back-to-plan-button text-button"
          type="button"
          @click="navigateToPlanTop"
        >
          Back to plan ↑
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overview {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mobile-tabs-bar {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--background);
  padding: 0 0 var(--space-3);
  margin-inline: -2px;
  padding-inline: 2px;
}

.segmented-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  min-height: var(--size-touch-target);
  border-radius: var(--radius-md);
  background: #e6e6e6;
}

.segmented-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 2.25rem;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-sm);
  font-weight: 600;
}

.segmented-tab[aria-selected='true'] {
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}

.tab-count {
  font-size: var(--font-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.tab-warn-dot {
  width: 7px;
  height: 7px;
  border-radius: var(--radius-full);
  background: var(--danger);
  flex-shrink: 0;
}

.overview-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-6);
  min-width: 0;
}

.plan-column {
  container-name: plan;
  container-type: inline-size;
  min-width: 0;
}

.loans-column {
  container-name: loans;
  container-type: inline-size;
  min-width: 0;
}

.back-to-plan-button {
  margin-top: var(--space-4);
  min-height: var(--size-touch-target);
  display: inline-flex;
  align-items: center;
  font-size: var(--font-sm);
  font-weight: 600;
  color: var(--text-link);
}

@media (min-width: 64rem) {
  .mobile-tabs-bar {
    display: none;
  }

  .overview-columns {
    grid-template-columns: minmax(0, 1fr) 23rem;
    align-items: start;
  }
}
</style>
