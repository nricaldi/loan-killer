<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { PortfolioProjection } from '../domain/portfolio'
import type { RecurringExtraEvent } from '../domain/recurringPayments'
import { formatDate, money } from '../format'
import { buildAmortizationSchedule } from '../presenters/amortizationSchedule'

const props = defineProps<{
  open: boolean
  portfolio: PortfolioProjection
  recurringExtraEvents: readonly RecurringExtraEvent[]
  oneTimeLoanOrder?: readonly string[]
  ordinals: Record<string, number>
  pinnedDate: string | null
  targetDate: string | null
}>()

const emit = defineEmits<{
  close: []
}>()

const dialogRef = ref<HTMLDialogElement | null>(null)
const shellRef = ref<HTMLElement | null>(null)
const titleRef = ref<HTMLElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)

const selectedScopeLoanId = ref<string | null>(null)
const expandedYears = ref<Set<number>>(new Set())
const expandedMonths = ref<Set<string>>(new Set())

let previousBodyOverflow = ''
let bodyLocked = false

const schedule = computed(() =>
  buildAmortizationSchedule({
    portfolio: props.portfolio,
    recurringExtraEvents: props.recurringExtraEvents,
    oneTimeLoanOrder: props.oneTimeLoanOrder,
    ordinals: props.ordinals,
    scopeLoanId: selectedScopeLoanId.value,
    pinnedDate: props.pinnedDate,
    targetDate: props.targetDate,
  }),
)

const activeFocusMonthKey = computed(() => {
  const focus = props.targetDate ?? props.pinnedDate
  return focus ? focus.slice(0, 7) : null
})

const hasWideAmounts = computed(() => {
  let maxCents = 0
  for (const year of schedule.value.years) {
    if (year.balanceAfterCents > maxCents) maxCents = year.balanceAfterCents
    for (const month of year.months) {
      if (month.totalPaidCents > maxCents) maxCents = month.totalPaidCents
      if (month.balanceAfterCents > maxCents) maxCents = month.balanceAfterCents
    }
  }
  return money(maxCents).length >= 12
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

function seedExpandedState() {
  const nextYears = new Set<number>()
  const nextMonths = new Set<string>()
  const target = schedule.value.openTarget
  if (target.year !== null) nextYears.add(target.year)
  if (target.monthKey !== null) nextMonths.add(target.monthKey)
  expandedYears.value = nextYears
  expandedMonths.value = nextMonths
}

function scrollTargetMonthIntoView() {
  const key = schedule.value.openTarget.monthKey
  if (!key) {
    if (bodyRef.value) bodyRef.value.scrollTop = 0
    if (shellRef.value) shellRef.value.scrollTop = 0
    return
  }
  if (!bodyRef.value) return
  const targetEl = bodyRef.value.querySelector<HTMLElement>(`[data-month-key="${key}"]`)
  if (!targetEl) return
  try {
    const prefersReduced = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    targetEl.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'nearest' })
  } catch {
    /* Ignore unimplemented jsdom scrollIntoView. */
  }
}

watch(() => props.open, async (isOpen) => {
  if (isOpen) {
    selectedScopeLoanId.value = null
    seedExpandedState()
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
    // Focus the dialog title rather than the loan <select> so iOS never auto-summons the native picker.
    titleRef.value?.focus({ preventScroll: true })
    scrollTargetMonthIntoView()
  } else {
    closeDialogElement()
  }
}, { immediate: true })

watch(
  () => [props.portfolio, props.pinnedDate, props.targetDate, selectedScopeLoanId.value] as const,
  async () => {
    if (!props.open) return
    seedExpandedState()
    await nextTick()
    scrollTargetMonthIntoView()
  },
)

function handleScopeChange(event: Event) {
  const select = event.target as HTMLSelectElement
  const option = schedule.value.scopeOptions[select.selectedIndex]
  selectedScopeLoanId.value = option ? option.id : null
}

function toggleYear(year: number) {
  const next = new Set(expandedYears.value)
  if (next.has(year)) next.delete(year)
  else next.add(year)
  expandedYears.value = next
}

function toggleMonth(monthKey: string) {
  const next = new Set(expandedMonths.value)
  if (next.has(monthKey)) next.delete(monthKey)
  else next.add(monthKey)
  expandedMonths.value = next
}

function handleClose() {
  emit('close')
}

function containFocus(event: KeyboardEvent) {
  const tabbable = Array.from(
    dialogRef.value?.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]') ?? [],
  ).filter((element) => !element.matches(':disabled') && element.tabIndex >= 0)

  const first = tabbable[0]
  const last = tabbable[tabbable.length - 1]
  if (!first || !last) return
  const active = document.activeElement as HTMLElement | null
  if (event.shiftKey && (!active || active === first || !tabbable.includes(active))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (!active || active === last || !tabbable.includes(active))) {
    event.preventDefault()
    first.focus()
  }
}

onBeforeUnmount(() => {
  closeDialogElement()
})
</script>

<template>
  <dialog
    v-if="open"
    ref="dialogRef"
    class="schedule-dialog"
    aria-labelledby="schedule-dialog-title"
    data-testid="schedule-dialog"
    @cancel.prevent="handleClose"
    @click.self="handleClose"
    @keydown.tab="containFocus"
  >
    <div ref="shellRef" class="schedule-shell">
      <div class="schedule-head">
        <h3 id="schedule-dialog-title" ref="titleRef" tabindex="-1">Payment schedule</h3>
        <button
          class="dialog-close"
          type="button"
          aria-label="Close payment schedule"
          @click="handleClose"
        >
          ×
        </button>
      </div>

      <div class="schedule-controls">
        <label v-if="schedule.scopeOptions.length > 1" class="scope-field">
          <span class="sr-only">Filter schedule by loan</span>
          <select
            class="scope-select"
            :value="selectedScopeLoanId ?? ''"
            data-testid="schedule-loan-filter"
            @change="handleScopeChange"
          >
            <option
              v-for="(option, index) in schedule.scopeOptions"
              :key="option.id ?? `all-${index}`"
              :value="option.id ?? ''"
            >
              {{ option.label }}
            </option>
          </select>
        </label>

        <div class="summary-strip" data-testid="schedule-summary">
          <div class="summary-top">
            <span>{{ schedule.summaryHeading }}</span>
            <span v-if="schedule.summaryBalanceCents !== null" class="summary-balance">
              Balance {{ money(schedule.summaryBalanceCents) }}
            </span>
          </div>
          <div class="summary-figures">
            <span>Principal <strong>{{ money(schedule.summaryPrincipalCents) }}</strong></span>
            <span>Interest <strong>{{ money(schedule.summaryInterestCents) }}</strong></span>
          </div>
        </div>

        <p
          v-if="schedule.openTarget.postPayoffNotice"
          class="schedule-notice notice-paid"
          data-testid="schedule-post-payoff-notice"
        >
          {{ schedule.openTarget.postPayoffNotice }}
        </p>
        <p
          v-else-if="schedule.openTarget.missingMonthNotice"
          class="schedule-notice"
          data-testid="schedule-missing-month-notice"
        >
          {{ schedule.openTarget.missingMonthNotice }}
        </p>

        <p class="accrual-note">
          Balances are shown after each payment. Interest may accrue between payments.
        </p>
      </div>

      <div ref="bodyRef" class="schedule-body">
        <p v-if="schedule.totalTransactions === 0" class="schedule-empty" data-testid="schedule-empty">
          No payments are projected under this plan.
        </p>

        <div v-else class="year-list">
          <section v-for="yearGroup in schedule.years" :key="yearGroup.year" class="year-card">
            <button
              type="button"
              class="year-toggle"
              :aria-expanded="expandedYears.has(yearGroup.year)"
              :data-year="yearGroup.year"
              @click="toggleYear(yearGroup.year)"
            >
              <span class="year-left">
                <span class="year-label">{{ yearGroup.year }}</span>
                <span class="year-sub">
                  Principal {{ money(yearGroup.principalPaidCents) }} · Interest {{ money(yearGroup.interestPaidCents) }}
                </span>
              </span>
              <span class="year-right">
                <span class="year-balance-wrap">
                  <span class="year-balance">{{ money(yearGroup.balanceAfterCents) }}</span>
                  <span class="year-after">{{ yearGroup.afterDateLabel }}</span>
                </span>
                <span class="chevron" aria-hidden="true">{{ expandedYears.has(yearGroup.year) ? '▴' : '▾' }}</span>
              </span>
            </button>

            <div v-if="expandedYears.has(yearGroup.year)" class="month-list" :class="{ 'wide-amounts': hasWideAmounts }">
              <div class="month-header-row" aria-hidden="true">
                <span>Date</span>
                <span class="num">Paid</span>
                <span class="num">Balance</span>
                <span />
              </div>

              <div
                v-for="month in yearGroup.months"
                :key="month.key"
                class="month-group"
                :class="{ highlighted: activeFocusMonthKey === month.key }"
                :data-month-key="month.key"
              >
                <div v-if="month.isSingleEvent" class="month-row month-row-static">
                  <div class="month-main">
                    <div class="month-title">
                      {{ formatDate(month.events[0]!.date) }}<template v-if="schedule.scopeLoanId === null && schedule.scopeOptions.length > 1"> · {{ month.events[0]!.loanName }}</template>
                    </div>
                    <div class="month-sub">
                      {{ month.events[0]!.kindLabel }} · Principal {{ money(month.events[0]!.principalPaidCents) }} · Interest {{ money(month.events[0]!.interestPaidCents) }}
                    </div>
                    <div v-if="month.events[0]!.fundingNote" class="month-funding">
                      {{ month.events[0]!.fundingNote }}
                    </div>
                  </div>
                  <div class="month-paid">{{ money(month.events[0]!.paymentCents) }}</div>
                  <div class="month-balance-cell">
                    <div class="month-balance">{{ money(month.balanceAfterCents) }}</div>
                    <div class="month-after">After payment</div>
                  </div>
                  <span class="month-chevron-gutter" aria-hidden="true" />
                </div>

                <template v-else>
                  <button
                    type="button"
                    class="month-row month-row-button"
                    :aria-expanded="expandedMonths.has(month.key)"
                    @click="toggleMonth(month.key)"
                  >
                    <span class="month-main">
                      <span class="month-title">{{ month.label }}</span>
                      <span class="month-sub">
                        {{ month.events.length }} payments · Principal {{ money(month.principalPaidCents) }} · Interest {{ money(month.interestPaidCents) }}
                      </span>
                    </span>
                    <span class="month-paid">{{ money(month.totalPaidCents) }}</span>
                    <span class="month-balance-cell">
                      <span class="month-balance">{{ money(month.balanceAfterCents) }}</span>
                      <span class="month-after">{{ month.afterDateLabel }}</span>
                    </span>
                    <span class="month-chevron-gutter" aria-hidden="true">
                      {{ expandedMonths.has(month.key) ? '▴' : '▾' }}
                    </span>
                  </button>

                  <div v-if="expandedMonths.has(month.key)" class="event-list">
                    <div
                      v-for="ev in month.events"
                      :key="ev.id"
                      class="event-item"
                      :class="`tone-${ev.tone}`"
                    >
                      <div class="event-left">
                        <div class="event-title">
                          {{ formatDate(ev.date) }}<template v-if="schedule.scopeLoanId === null"> · {{ ev.loanName }}</template>
                        </div>
                        <div class="event-meta">
                          {{ ev.kindLabel }} · Principal {{ money(ev.principalPaidCents) }} · Interest {{ money(ev.interestPaidCents) }}
                        </div>
                        <div v-if="ev.fundingNote" class="event-funding">
                          {{ ev.fundingNote }}
                        </div>
                      </div>
                      <div class="event-right">
                        <div class="event-paid">{{ money(ev.paymentCents) }}</div>
                        <div class="event-balance">
                          {{ ev.paidOffLoan ? 'Loan paid off' : (schedule.scopeLoanId === null ? `Loan left ${money(ev.loanBalanceAfterCents)}` : money(ev.loanBalanceAfterCents)) }}
                        </div>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.schedule-dialog {
  width: min(42rem, calc(100% - var(--space-6)));
  max-width: calc(100% - var(--space-6));
  max-height: calc(100dvh - var(--space-6));
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
  overflow: hidden;
}

.schedule-dialog::backdrop {
  background: #20202080;
}

.schedule-shell {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - var(--space-6));
}

.schedule-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 12px 10px 10px 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

.schedule-head h3 {
  margin: 0;
  font-size: var(--font-md);
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text);
}

.schedule-head h3:focus {
  outline: none;
}

.dialog-close {
  width: var(--size-touch-target);
  height: var(--size-touch-target);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  font-size: 1.5rem;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.dialog-close:hover {
  background: var(--surface-muted);
  color: var(--text);
}

.schedule-controls {
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
  background: #fafafa;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.scope-select {
  width: 100%;
  min-height: var(--size-touch-target);
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-size: max(16px, 1rem);
  font-weight: 600;
}

.summary-strip {
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.summary-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--text);
}

.summary-balance {
  font-variant-numeric: tabular-nums;
}

.summary-figures {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.summary-figures strong {
  color: var(--text);
  font-weight: 700;
}

.schedule-notice {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: var(--font-xs);
  font-weight: 600;
  line-height: 1.35;
}

.schedule-notice.notice-paid {
  background: var(--savings-surface);
  color: var(--savings-text);
}

.accrual-note {
  margin: 0;
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.35;
}

.schedule-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 14px 24px;
}

.schedule-empty {
  margin: 0;
  padding: 28px 12px;
  text-align: center;
  font-size: var(--font-sm);
  color: var(--text-secondary);
}

.year-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.year-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  overflow: hidden;
}

.year-toggle {
  appearance: none;
  width: 100%;
  min-height: 3.375rem;
  padding: 10px 12px;
  border: 0;
  background: #fafafa;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  text-align: left;
  color: var(--text);
}

.year-toggle:hover {
  background: var(--surface-muted);
}

.year-toggle:focus-visible,
.month-row-button:focus-visible {
  outline-offset: -3px;
}

.year-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.year-label {
  font-size: var(--font-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.year-sub {
  font-size: var(--font-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.year-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  text-align: right;
}

.year-balance-wrap {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.year-balance {
  font-size: var(--font-sm);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.year-after {
  font-size: 0.6875rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.chevron {
  width: 14px;
  text-align: center;
  color: var(--text-muted);
  font-size: var(--font-xs);
}

.month-list {
  border-top: 1px solid var(--border);
}

.month-header-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(5.25rem, max-content) minmax(5.75rem, max-content) 1rem;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--surface-muted);
  background: #fcfcfc;
  font-size: 0.6875rem;
  font-weight: 650;
  color: var(--text-muted);
}

.month-header-row .num {
  text-align: right;
}

.month-group {
  border-bottom: 1px solid var(--surface-muted);
}

.month-group:last-child {
  border-bottom: 0;
}

.month-group.highlighted {
  background: #f3faf6;
}

.month-row {
  width: 100%;
  padding: 10px 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(5.25rem, max-content) minmax(5.75rem, max-content) 1rem;
  gap: 8px;
  align-items: start;
  text-align: left;
}

.month-row-button {
  appearance: none;
  border: 0;
  background: transparent;
  min-height: 3.25rem;
  color: var(--text);
}

.month-row-button:hover {
  background: rgba(32, 32, 32, 0.025);
}

.month-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.month-title {
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
  line-height: 1.25;
}

.month-sub {
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.month-funding {
  font-size: 0.72rem;
  color: var(--savings-text);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.month-paid,
.month-balance {
  text-align: right;
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  white-space: nowrap;
}

.month-balance-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.month-after {
  font-size: 0.6875rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.month-chevron-gutter {
  display: inline-block;
  width: 1rem;
  text-align: center;
  color: var(--text-muted);
  font-size: var(--font-xs);
  padding-top: 2px;
}

.event-list {
  background: #fafafa;
  border-top: 1px dashed var(--border);
  padding: 8px 12px 10px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.event-item {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding-left: 10px;
  border-left: 2px solid var(--border-strong);
}

.event-item.tone-extra {
  border-left-color: var(--savings);
}

.event-item.tone-onetime {
  border-left-color: var(--highlight-background);
}

.event-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.event-title {
  font-size: var(--font-xs);
  font-weight: 650;
  color: var(--text);
  overflow-wrap: anywhere;
}

.event-meta {
  font-size: 0.72rem;
  color: var(--text-muted);
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.event-funding {
  font-size: 0.72rem;
  color: var(--savings-text);
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.event-right {
  text-align: right;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.event-paid {
  font-size: var(--font-xs);
  font-weight: 700;
  color: var(--text);
}

.event-balance {
  font-size: 0.6875rem;
  color: var(--text-muted);
}

@media (max-width: 39.999rem) {
  .schedule-dialog {
    width: 100%;
    max-width: 100%;
    max-height: 88dvh;
    margin: auto 0 0;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
  }

  .schedule-shell {
    max-height: 88dvh;
  }

  .schedule-body {
    padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px));
  }
}

@media (max-width: 36rem) {
  .month-list.wide-amounts .month-header-row {
    display: none;
  }

  .month-list.wide-amounts .month-row {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 1rem;
    row-gap: 6px;
  }

  .month-list.wide-amounts .month-main {
    grid-column: 1 / 3;
  }

  .month-list.wide-amounts .month-chevron-gutter {
    grid-column: 3;
    grid-row: 1;
  }

  .month-list.wide-amounts .month-paid {
    grid-column: 1;
    grid-row: 2;
    text-align: left;
  }

  .month-list.wide-amounts .month-paid::before {
    content: 'Paid ';
    font-weight: 500;
    color: var(--text-muted);
  }

  .month-list.wide-amounts .month-balance-cell {
    grid-column: 2 / 4;
    grid-row: 2;
  }
}

@media (max-width: 24rem) {
  .month-header-row,
  .month-row {
    grid-template-columns: minmax(0, 1fr) minmax(4.5rem, max-content) minmax(5rem, max-content) 0.875rem;
    gap: 6px;
    padding-inline: 10px;
  }

  .month-paid,
  .month-balance {
    font-size: var(--font-xs);
  }
}

@media (max-height: 34rem) {
  .schedule-shell {
    overflow-y: auto;
  }

  .schedule-head {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--surface);
  }

  .schedule-body {
    flex: 0 0 auto;
    overflow: visible;
  }
}
</style>
