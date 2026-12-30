<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type PrimaryWorkspaceTab = 'home' | 'explore'
export type WorkspaceTab = PrimaryWorkspaceTab | 'loans'

const props = defineProps<{
  activeTab: WorkspaceTab
  totalLoanCount: number
  includedLoanCount: number
  warningLoanCount: number
  portfolioRevision: number
}>()

const emit = defineEmits<{
  selectTab: [tab: WorkspaceTab]
  beforeLeaveExplore: []
  beforeLeaveLoans: []
}>()

const DESKTOP_QUERY = '(min-width: 64rem)'
const isDesktop = ref(false)
const homeTabButton = ref<HTMLButtonElement | null>(null)
const exploreTabButton = ref<HTMLButtonElement | null>(null)
const loansTabButton = ref<HTMLButtonElement | null>(null)
const desktopHomeTabButton = ref<HTMLButtonElement | null>(null)
const desktopExploreTabButton = ref<HTMLButtonElement | null>(null)
const homePanel = ref<HTMLElement | null>(null)
const explorePanel = ref<HTMLElement | null>(null)
const loansPanel = ref<HTMLElement | null>(null)

const lastPrimaryTab = ref<PrimaryWorkspaceTab>(props.activeTab === 'explore' ? 'explore' : 'home')
const rovingTab = ref<WorkspaceTab>(props.activeTab)
const desktopRovingTab = ref<PrimaryWorkspaceTab>(lastPrimaryTab.value)

const scrollPositions: Record<WorkspaceTab, number> = { home: 0, explore: 0, loans: 0 }
let primaryRevisionAtLeave = props.portfolioRevision
let mediaQuery: MediaQueryList | null = null

const activePrimaryTab = computed<PrimaryWorkspaceTab>(() =>
  props.activeTab === 'loans' ? lastPrimaryTab.value : props.activeTab,
)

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
  if (tab === 'home' || tab === 'explore') {
    lastPrimaryTab.value = tab
    desktopRovingTab.value = tab
  }
})

function safeScrollTo(top: number) {
  try { window.scrollTo({ top, behavior: 'auto' }) } catch { /* Ignore unimplemented jsdom scrollTo. */ }
}

function safeScrollIntoView(element: HTMLElement | null) {
  try { element?.scrollIntoView({ behavior: 'auto', block: 'start' }) } catch { /* Ignore unimplemented jsdom scrollIntoView. */ }
}

function focusPrimaryHeading(tab: PrimaryWorkspaceTab) {
  const headingId = tab === 'home' ? 'home-heading' : 'action-heading'
  const cardSelector = tab === 'home' ? '[data-testid="home-hero-card"]' : '[data-testid="action-card"]'
  const card = document.querySelector<HTMLElement>(cardSelector)
  const heading = document.getElementById(headingId)
  safeScrollIntoView(card ?? heading)
  heading?.focus({ preventScroll: true })
}

async function switchTab(nextTab: WorkspaceTab, options: { restoreScroll?: boolean; focusPrimary?: boolean } = {}) {
  const { restoreScroll = true, focusPrimary = false } = options

  if (isDesktop.value) {
    if (nextTab === 'loans') return
    if (nextTab === activePrimaryTab.value) {
      if (focusPrimary) {
        await nextTick()
        focusPrimaryHeading(nextTab)
      }
      return
    }
    if (activePrimaryTab.value === 'explore') {
      emit('beforeLeaveExplore')
    }
    lastPrimaryTab.value = nextTab
    desktopRovingTab.value = nextTab
    emit('selectTab', nextTab)
    await nextTick()
    if (focusPrimary) {
      focusPrimaryHeading(nextTab)
    }
    return
  }

  if (nextTab === props.activeTab) {
    if (nextTab === 'home' || nextTab === 'explore') {
      focusPrimaryHeading(nextTab)
    }
    return
  }

  const leaving = props.activeTab
  scrollPositions[leaving] = window.scrollY || 0

  if (leaving === 'explore') {
    primaryRevisionAtLeave = props.portfolioRevision
    emit('beforeLeaveExplore')
  } else if (leaving === 'home') {
    primaryRevisionAtLeave = props.portfolioRevision
  } else {
    emit('beforeLeaveLoans')
  }

  // Wait a microtask so any blur-commit triggered by beforeLeaveLoans updates portfolioRevision first.
  await nextTick()
  const changedWhileOnLoans = leaving === 'loans' && props.portfolioRevision !== primaryRevisionAtLeave

  if (nextTab === 'home' || nextTab === 'explore') {
    lastPrimaryTab.value = nextTab
    desktopRovingTab.value = nextTab
  }
  emit('selectTab', nextTab)
  await nextTick()

  if (!restoreScroll) return

  if (nextTab === 'home' || nextTab === 'explore') {
    if (focusPrimary || changedWhileOnLoans) {
      safeScrollTo(0)
      document.getElementById(nextTab === 'home' ? 'home-heading' : 'action-heading')?.focus({ preventScroll: true })
    } else {
      safeScrollTo(scrollPositions[nextTab])
    }
  } else {
    safeScrollTo(scrollPositions.loans)
  }
}

const MOBILE_TAB_ORDER: readonly WorkspaceTab[] = ['home', 'explore', 'loans']

function focusMobileTabButton(tab: WorkspaceTab) {
  if (tab === 'home') homeTabButton.value?.focus()
  else if (tab === 'explore') exploreTabButton.value?.focus()
  else loansTabButton.value?.focus()
}

function handleMobileTabKeydown(event: KeyboardEvent) {
  const currentIdx = MOBILE_TAB_ORDER.indexOf(rovingTab.value)
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    const next = MOBILE_TAB_ORDER[(currentIdx + 1) % MOBILE_TAB_ORDER.length]!
    rovingTab.value = next
    focusMobileTabButton(next)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    const next = MOBILE_TAB_ORDER[(currentIdx - 1 + MOBILE_TAB_ORDER.length) % MOBILE_TAB_ORDER.length]!
    rovingTab.value = next
    focusMobileTabButton(next)
  } else if (event.key === 'Home') {
    event.preventDefault()
    rovingTab.value = 'home'
    focusMobileTabButton('home')
  } else if (event.key === 'End') {
    event.preventDefault()
    rovingTab.value = 'loans'
    focusMobileTabButton('loans')
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    void switchTab(rovingTab.value)
  }
}

function handleDesktopTabKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    event.preventDefault()
    const next: PrimaryWorkspaceTab = desktopRovingTab.value === 'home' ? 'explore' : 'home'
    desktopRovingTab.value = next
    ;(next === 'home' ? desktopHomeTabButton.value : desktopExploreTabButton.value)?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    desktopRovingTab.value = 'home'
    desktopHomeTabButton.value?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    desktopRovingTab.value = 'explore'
    desktopExploreTabButton.value?.focus()
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    void switchTab(desktopRovingTab.value)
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

async function navigateToExplore() {
  await switchTab('explore', { restoreScroll: true, focusPrimary: true })
}

async function navigateToPlanTop() {
  const target = activePrimaryTab.value
  if (!isDesktop.value && props.activeTab !== target) {
    await switchTab(target, { restoreScroll: true, focusPrimary: true })
    return
  }
  await nextTick()
  focusPrimaryHeading(target)
}

function handleMediaChange(event: MediaQueryListEvent) {
  const active = document.activeElement
  const wasDesktop = isDesktop.value
  const nextDesktop = event.matches
  if (wasDesktop === nextDesktop) return

  if (!wasDesktop && nextDesktop) {
    const focusedHomeTab = active === homeTabButton.value
    const focusedExploreTab = active === exploreTabButton.value
    const focusedLoansTab = active === loansTabButton.value
    isDesktop.value = true
    if (props.activeTab === 'loans') {
      emit('selectTab', lastPrimaryTab.value)
    }
    if (focusedLoansTab) {
      void nextTick(() => {
        document.getElementById('loans-heading')?.focus({ preventScroll: true })
      })
    } else if (focusedHomeTab || focusedExploreTab) {
      void nextTick(() => {
        ;(focusedExploreTab ? desktopExploreTabButton.value : desktopHomeTabButton.value)?.focus({ preventScroll: true })
      })
    }
    return
  }

  // Narrowing desktop -> mobile: keep whichever panel currently contains keyboard focus, and clean up hidden panels.
  let targetTab: WorkspaceTab = activePrimaryTab.value
  if (active && loansPanel.value?.contains(active)) {
    targetTab = 'loans'
  } else if (active && explorePanel.value?.contains(active)) {
    targetTab = 'explore'
  } else if (active && homePanel.value?.contains(active)) {
    targetTab = 'home'
  }
  if (targetTab !== 'explore' && activePrimaryTab.value === 'explore') emit('beforeLeaveExplore')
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
  navigateToExplore,
  navigateToPlanTop,
  isDesktop,
})
</script>

<template>
  <div class="overview" :class="{ desktop: isDesktop }">
    <div v-if="!isDesktop" class="mobile-tabs-bar">
      <div class="segmented-tabs cols-3" role="tablist" aria-label="Workspace sections" @keydown="handleMobileTabKeydown">
        <button
          id="tab-home"
          ref="homeTabButton"
          class="segmented-tab"
          type="button"
          role="tab"
          :aria-selected="activeTab === 'home'"
          aria-controls="panel-home"
          :tabindex="rovingTab === 'home' ? 0 : -1"
          @click="switchTab('home')"
        >
          Home
        </button>
        <button
          id="tab-explore"
          ref="exploreTabButton"
          class="segmented-tab"
          type="button"
          role="tab"
          :aria-selected="activeTab === 'explore'"
          aria-controls="panel-explore"
          :tabindex="rovingTab === 'explore' ? 0 : -1"
          @click="switchTab('explore')"
        >
          Explore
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
      <div class="plan-column">
        <div v-if="isDesktop" class="desktop-tabs-bar">
          <div class="segmented-tabs cols-2" role="tablist" aria-label="Planning views" @keydown="handleDesktopTabKeydown">
            <button
              id="desktop-tab-home"
              ref="desktopHomeTabButton"
              class="segmented-tab"
              type="button"
              role="tab"
              :aria-selected="activePrimaryTab === 'home'"
              aria-controls="panel-home"
              :tabindex="desktopRovingTab === 'home' ? 0 : -1"
              @click="switchTab('home')"
            >
              Home
            </button>
            <button
              id="desktop-tab-explore"
              ref="desktopExploreTabButton"
              class="segmented-tab"
              type="button"
              role="tab"
              :aria-selected="activePrimaryTab === 'explore'"
              aria-controls="panel-explore"
              :tabindex="desktopRovingTab === 'explore' ? 0 : -1"
              @click="switchTab('explore')"
            >
              Explore
            </button>
          </div>
        </div>

        <div
          id="panel-home"
          ref="homePanel"
          role="tabpanel"
          :aria-labelledby="isDesktop ? 'desktop-tab-home' : 'tab-home'"
          :hidden="isDesktop ? activePrimaryTab !== 'home' : activeTab !== 'home'"
        >
          <slot name="home" />
        </div>

        <div
          id="panel-explore"
          ref="explorePanel"
          role="tabpanel"
          :aria-labelledby="isDesktop ? 'desktop-tab-explore' : 'tab-explore'"
          :hidden="isDesktop ? activePrimaryTab !== 'explore' : activeTab !== 'explore'"
        >
          <slot name="explore" />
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
  padding: 0 0 var(--space-3);
}

.desktop-tabs-bar {
  margin-bottom: var(--space-4);
  max-width: 16rem;
}

.segmented-tabs {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-1);
  min-height: var(--size-touch-target);
  border-radius: var(--radius-md);
  background: #e6e6e6;
}

.segmented-tabs.cols-2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.segmented-tabs.cols-3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.segmented-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: 2.25rem;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-sm);
  font-weight: 600;
  white-space: nowrap;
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
  width: 0.4375rem;
  height: 0.4375rem;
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
