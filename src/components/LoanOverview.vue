<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type WorkspaceTab = 'plan' | 'loans'

const props = withDefaults(defineProps<{
  activeTab: WorkspaceTab
  totalLoanCount: number
  warningLoanCount: number
  hasActivePlan?: boolean
  portfolioRevision: number
}>(), {
  hasActivePlan: false,
})

const emit = defineEmits<{
  selectTab: [tab: WorkspaceTab]
  beforeLeavePlan: []
  beforeLeaveLoans: []
}>()

const DESKTOP_QUERY = '(min-width: 64rem)'
const isDesktop = ref(false)
const planTabButton = ref<HTMLButtonElement | null>(null)
const loansTabButton = ref<HTMLButtonElement | null>(null)
const loansPanel = ref<HTMLElement | null>(null)

const rovingTab = ref<WorkspaceTab>(props.activeTab)
const scrollPositions: Record<WorkspaceTab, number> = { plan: 0, loans: 0 }
let planRevisionAtLeave = props.portfolioRevision
let mediaQuery: MediaQueryList | null = null

const loansAccessibleContext = computed(() => {
  const parts = [`${props.totalLoanCount} ${props.totalLoanCount === 1 ? 'loan' : 'loans'}`]
  if (props.warningLoanCount > 0) {
    parts.push(`${props.warningLoanCount} ${props.warningLoanCount === 1 ? 'loan needs' : 'loans need'} attention`)
  } else if (props.hasActivePlan) {
    parts.push('plan active')
  }
  return parts.join(', ')
})

watch(() => props.activeTab, (tab) => {
  rovingTab.value = tab
})

function safeScrollTo(top: number) {
  try { window.scrollTo({ top, behavior: 'auto' }) } catch { /* Ignore unimplemented jsdom scrollTo. */ }
}

function safeScrollIntoView(element: HTMLElement | null) {
  try { element?.scrollIntoView({ behavior: 'auto', block: 'start' }) } catch { /* Ignore unimplemented jsdom scrollIntoView. */ }
}

function focusPlanHeading() {
  const card = document.querySelector<HTMLElement>('[data-testid="plan-hero-card"]')
  const heading = document.getElementById('plan-heading')
  safeScrollIntoView(card ?? heading)
  heading?.focus({ preventScroll: true })
}

async function switchTab(nextTab: WorkspaceTab, options: { restoreScroll?: boolean; focusPlan?: boolean } = {}) {
  const { restoreScroll = true, focusPlan = false } = options

  if (isDesktop.value) {
    if (nextTab === 'plan' && focusPlan) {
      await nextTick()
      focusPlanHeading()
    }
    return
  }

  if (nextTab === props.activeTab) {
    if (nextTab === 'plan') focusPlanHeading()
    return
  }

  const leaving = props.activeTab
  scrollPositions[leaving] = window.scrollY || 0

  if (leaving === 'plan') {
    planRevisionAtLeave = props.portfolioRevision
    emit('beforeLeavePlan')
  } else {
    emit('beforeLeaveLoans')
  }

  await nextTick()
  const changedWhileOnLoans = leaving === 'loans' && props.portfolioRevision !== planRevisionAtLeave

  emit('selectTab', nextTab)
  await nextTick()

  if (!restoreScroll) return

  if (nextTab === 'plan') {
    if (focusPlan || changedWhileOnLoans) {
      safeScrollTo(0)
      document.getElementById('plan-heading')?.focus({ preventScroll: true })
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

async function ensureLoansVisible() {
  if (!isDesktop.value && props.activeTab !== 'loans') {
    await switchTab('loans', { restoreScroll: false })
  } else {
    await nextTick()
  }
}

async function navigateToLoan(loanId: string) {
  await ensureLoansVisible()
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
  await ensureLoansVisible()
  const heading = document.getElementById('loans-heading')
  safeScrollIntoView(heading)
  heading?.focus({ preventScroll: true })
}

async function navigateToPlanTop() {
  if (!isDesktop.value && props.activeTab !== 'plan') {
    await switchTab('plan', { restoreScroll: true, focusPlan: true })
    return
  }
  await nextTick()
  focusPlanHeading()
}

function handleMediaChange(event: MediaQueryListEvent) {
  const active = document.activeElement
  const wasDesktop = isDesktop.value
  const nextDesktop = event.matches
  if (wasDesktop === nextDesktop) return

  if (!wasDesktop && nextDesktop) {
    const focusedLoansTab = active === loansTabButton.value
    const focusedPlanTab = active === planTabButton.value
    isDesktop.value = true
    if (props.activeTab !== 'plan') {
      emit('selectTab', 'plan')
    }
    if (focusedLoansTab) {
      void nextTick(() => {
        document.getElementById('loans-heading')?.focus({ preventScroll: true })
      })
    } else if (focusedPlanTab) {
      void nextTick(() => {
        document.getElementById('plan-heading')?.focus({ preventScroll: true })
      })
    }
    return
  }

  let targetTab: WorkspaceTab = 'plan'
  if (active && loansPanel.value?.contains(active)) {
    targetTab = 'loans'
  }
  if (targetTab !== 'plan') emit('beforeLeavePlan')
  if (targetTab !== 'loans') emit('beforeLeaveLoans')
  if (targetTab !== props.activeTab) emit('selectTab', targetTab)
  isDesktop.value = false
}

onMounted(() => {
  if (typeof window.matchMedia === 'function') {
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
          <span class="tab-count" aria-hidden="true">({{ totalLoanCount }})</span>
          <span v-if="warningLoanCount > 0" class="tab-warn-dot" aria-hidden="true" />
          <span v-else-if="hasActivePlan" class="tab-active-dot" aria-hidden="true" />
          <span class="sr-only">, {{ loansAccessibleContext }}</span>
        </button>
      </div>
    </div>

    <div class="overview-columns">
      <div class="plan-column">
        <div class="hero-stack">
          <slot name="hero" />
          <div :hidden="!isDesktop && activeTab !== 'plan'">
            <slot name="accordion" />
          </div>
        </div>

        <div
          id="panel-plan"
          :role="isDesktop ? undefined : 'tabpanel'"
          :aria-labelledby="isDesktop ? undefined : 'tab-plan'"
          :hidden="!isDesktop && activeTab !== 'plan'"
        >
          <slot name="plan" />
        </div>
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
          Back to top ↑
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
  margin-top: -6px;
  padding: 6px 0 var(--space-3);
}

.segmented-tabs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-1);
  padding: var(--space-1);
  min-height: var(--size-touch-target);
  border-radius: 1rem;
  background: #e6e6e6;
}

.segmented-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: 2.25rem;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.9375rem;
  font-weight: 600;
  white-space: nowrap;
}

/* Expand 36px borderless tab to 44px effective touch height */
.segmented-tab::after {
  content: '';
  position: absolute;
  inset: -4px 0;
}

.segmented-tab[aria-selected='true'] {
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.06);
}

.tab-count {
  font-size: var(--font-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.tab-warn-dot,
.tab-active-dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: var(--radius-full);
  flex-shrink: 0;
}

.tab-warn-dot {
  background: var(--danger);
}

.tab-active-dot {
  background: var(--savings);
}

.overview-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.plan-column {
  container-name: plan;
  container-type: inline-size;
  min-width: 0;
}

.hero-stack {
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
    grid-template-columns: minmax(0, 1fr) 24rem;
    gap: var(--space-6);
    align-items: start;
  }
}
</style>
