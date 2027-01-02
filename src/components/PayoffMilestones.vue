<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { formatDate } from '../format'
import type { MilestoneRowView, PayoffMilestonesViewModel } from '../presenters/payoffMilestonesView'

const props = defineProps<{
  model: PayoffMilestonesViewModel
  pinnedDate: string | null
  showRolloverBadge?: boolean
}>()

const emit = defineEmits<{
  selectInWindow: [date: string]
}>()

const expanded = ref(false)
const listRef = ref<HTMLUListElement | null>(null)
const expandBtnRef = ref<HTMLButtonElement | null>(null)

async function expandMilestones() {
  const firstRevealedDate = props.model.items[3]?.date
  expanded.value = true
  await nextTick()
  if (firstRevealedDate) {
    listRef.value?.querySelector<HTMLElement>(`[data-milestone-date="${firstRevealedDate}"]`)?.focus({ preventScroll: true })
  }
}

async function collapseMilestones() {
  expanded.value = false
  await nextTick()
  expandBtnRef.value?.focus({ preventScroll: true })
}

watch(() => props.model.items.length, (length) => {
  if (length < 5) expanded.value = false
})

const isCollapsed = computed(() => props.model.items.length >= 5 && !expanded.value)

const hiddenItems = computed(() =>
  isCollapsed.value ? props.model.items.slice(3, -1) : [],
)

const hiddenHasPinned = computed(() =>
  Boolean(props.pinnedDate && hiddenItems.value.some((item) => item.date === props.pinnedDate && item.inWindow)),
)

const hiddenLabel = computed(() => {
  const count = props.model.hiddenCountWhenCollapsed
  const base = count === 1 ? 'Show 1 more milestone' : `Show ${count} more milestones`
  return hiddenHasPinned.value ? `Includes selected date · ${base}` : base
})

const leadingItems = computed(() =>
  isCollapsed.value ? props.model.items.slice(0, 3) : props.model.items,
)

const trailingFinalItem = computed(() =>
  isCollapsed.value ? props.model.items[props.model.items.length - 1] ?? null : null,
)

const unresolvedSummary = computed(() => {
  const names = props.model.unresolvedNames
  if (names.length === 0) return ''
  if (names.length <= 2) {
    return `No estimated payoff within the projection limit for ${names.join(' and ')}.`
  }
  return `${names.length} loans have no estimated payoff within the projection limit.`
})

function handleRowClick(item: MilestoneRowView) {
  if (!item.inWindow) return
  emit('selectInWindow', item.date)
}

function rowAriaLabel(item: MilestoneRowView): string {
  const parts = [item.accessibleTitle, formatDate(item.date), item.summaryText]
  if (item.timingText) parts.push(item.timingText)
  return parts.join(', ')
}
</script>

<template>
  <section class="panel milestones-card" aria-labelledby="milestones-heading" data-testid="payoff-milestones">
    <div class="milestones-header">
      <h3 id="milestones-heading">Payoff milestones</h3>
      <span
        v-if="showRolloverBadge && model.items.length > 0"
        class="rollover-pill"
        :class="{ active: model.hasActiveRollover }"
      >
        {{ model.rolloverEnabled ? 'Rollover on' : 'Rollover off' }}
      </span>
    </div>

    <p v-if="model.items.length === 0" class="milestones-empty">
      No loan payoffs are projected within this timeframe.
    </p>

    <ul v-else ref="listRef" class="milestones-list">
      <li v-for="item in leadingItems" :key="item.date" class="milestone-item">
        <button
          v-if="item.inWindow"
          type="button"
          class="milestone-row"
          :class="{ selected: pinnedDate === item.date }"
          :aria-pressed="pinnedDate === item.date"
          :aria-label="rowAriaLabel(item)"
          :data-milestone-date="item.date"
          @click="handleRowClick(item)"
        >
          <span class="milestone-rail" aria-hidden="true">
            <span class="milestone-dot" :class="{ final: item.isFinal }" />
          </span>
          <span class="milestone-content">
            <span class="milestone-top">
              <span class="milestone-title">{{ item.title }}</span>
              <span class="milestone-date">{{ formatDate(item.date) }}</span>
            </span>
            <span class="milestone-sub">
              <strong v-if="item.rolloverHighlight" class="rollover-copy">{{ item.rolloverHighlight }}</strong>
              <span v-else>{{ item.summaryText }}</span>
              <span
                v-if="item.timingText"
                class="milestone-timing"
                :class="item.timingTone"
              > · {{ item.timingText }}</span>
            </span>
          </span>
        </button>
        <div
          v-else
          class="milestone-row milestone-row-static"
          tabindex="-1"
          :data-milestone-date="item.date"
        >
          <span class="milestone-rail" aria-hidden="true">
            <span class="milestone-dot out" :class="{ final: item.isFinal }" />
          </span>
          <span class="milestone-content">
            <span class="milestone-top">
              <span class="milestone-title">{{ item.title }}</span>
              <span class="milestone-date">{{ formatDate(item.date) }}</span>
            </span>
            <span class="milestone-sub">
              <strong v-if="item.rolloverHighlight" class="rollover-copy">{{ item.rolloverHighlight }}</strong>
              <span v-else>{{ item.summaryText }}</span>
              <span
                v-if="item.timingText"
                class="milestone-timing"
                :class="item.timingTone"
              > · {{ item.timingText }}</span>
              <span> · Beyond this chart</span>
            </span>
          </span>
        </div>
      </li>

      <li v-if="isCollapsed" class="milestone-expand-item">
        <button
          ref="expandBtnRef"
          type="button"
          class="milestone-expand-button"
          :class="{ 'has-pinned': hiddenHasPinned }"
          :aria-expanded="false"
          data-testid="expand-milestones"
          @click="expandMilestones"
        >
          <span>{{ hiddenLabel }}</span>
          <span aria-hidden="true">▾</span>
        </button>
      </li>

      <li v-if="trailingFinalItem" :key="trailingFinalItem.date" class="milestone-item">
        <button
          v-if="trailingFinalItem.inWindow"
          type="button"
          class="milestone-row"
          :class="{ selected: pinnedDate === trailingFinalItem.date }"
          :aria-pressed="pinnedDate === trailingFinalItem.date"
          :aria-label="rowAriaLabel(trailingFinalItem)"
          :data-milestone-date="trailingFinalItem.date"
          @click="handleRowClick(trailingFinalItem)"
        >
          <span class="milestone-rail" aria-hidden="true">
            <span class="milestone-dot" :class="{ final: trailingFinalItem.isFinal }" />
          </span>
          <span class="milestone-content">
            <span class="milestone-top">
              <span class="milestone-title">{{ trailingFinalItem.title }}</span>
              <span class="milestone-date">{{ formatDate(trailingFinalItem.date) }}</span>
            </span>
            <span class="milestone-sub">
              <strong v-if="trailingFinalItem.rolloverHighlight" class="rollover-copy">{{ trailingFinalItem.rolloverHighlight }}</strong>
              <span v-else>{{ trailingFinalItem.summaryText }}</span>
              <span
                v-if="trailingFinalItem.timingText"
                class="milestone-timing"
                :class="trailingFinalItem.timingTone"
              > · {{ trailingFinalItem.timingText }}</span>
            </span>
          </span>
        </button>
        <div
          v-else
          class="milestone-row milestone-row-static"
          tabindex="-1"
          :data-milestone-date="trailingFinalItem.date"
        >
          <span class="milestone-rail" aria-hidden="true">
            <span class="milestone-dot out" :class="{ final: trailingFinalItem.isFinal }" />
          </span>
          <span class="milestone-content">
            <span class="milestone-top">
              <span class="milestone-title">{{ trailingFinalItem.title }}</span>
              <span class="milestone-date">{{ formatDate(trailingFinalItem.date) }}</span>
            </span>
            <span class="milestone-sub">
              <strong v-if="trailingFinalItem.rolloverHighlight" class="rollover-copy">{{ trailingFinalItem.rolloverHighlight }}</strong>
              <span v-else>{{ trailingFinalItem.summaryText }}</span>
              <span
                v-if="trailingFinalItem.timingText"
                class="milestone-timing"
                :class="trailingFinalItem.timingTone"
              > · {{ trailingFinalItem.timingText }}</span>
              <span> · Beyond this chart</span>
            </span>
          </span>
        </div>
      </li>
    </ul>

    <div v-if="expanded && model.items.length >= 5" class="milestones-collapse-footer">
      <button
        type="button"
        class="milestone-collapse-button"
        @click="collapseMilestones"
      >
        Show fewer milestones
      </button>
    </div>

    <p v-if="unresolvedSummary" class="milestones-unresolved" data-testid="milestones-unresolved">
      {{ unresolvedSummary }}
    </p>
  </section>
</template>

<style scoped>
.milestones-card {
  overflow: hidden;
  min-width: 0;
}

.milestones-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 14px 14px 8px;
}

.milestones-header h3 {
  margin: 0;
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
}

.rollover-pill {
  padding: 2px 8px;
  border-radius: var(--radius-full);
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: 0.6875rem;
  font-weight: 650;
  white-space: nowrap;
}

.rollover-pill.active {
  background: var(--savings-surface);
  color: var(--savings-text);
}

.milestones-empty {
  margin: 0;
  padding: 6px 14px 14px;
  font-size: var(--font-xs);
  color: var(--text-secondary);
}

.milestones-list {
  list-style: none;
  margin: 0;
  padding: 0 0 6px;
}

.milestone-row {
  appearance: none;
  width: 100%;
  min-height: 3.375rem;
  padding: 9px 14px;
  border: 0;
  background: transparent;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 10px;
  text-align: left;
  color: var(--text);
  transition: background 120ms ease;
}

@media (hover: hover) and (pointer: fine) {
  .milestone-row:hover {
    background: #fafafa;
  }

  .milestone-row-static:hover {
    background: transparent;
  }
}

.milestone-row.selected {
  background: #eef6f2;
}

.milestone-rail {
  position: relative;
  display: flex;
  justify-content: center;
  padding-top: 5px;
}

.milestone-rail::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 1.5px;
  transform: translateX(-50%);
  background: var(--border);
}

.milestone-item:first-child .milestone-rail::before {
  top: 10px;
}

.milestone-item:last-child .milestone-rail::before {
  bottom: calc(100% - 10px);
}

.milestone-dot {
  position: relative;
  z-index: 1;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--surface);
  border: 2px solid var(--savings);
}

.milestone-dot.final {
  width: 10px;
  height: 10px;
  background: var(--highlight-background);
  border-color: var(--highlight-background);
}

.milestone-dot.out {
  border-color: var(--text-placeholder);
}

.milestone-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.milestone-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.milestone-title {
  font-size: var(--font-sm);
  font-weight: 650;
  color: var(--text);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.milestone-date {
  margin-left: auto;
  font-size: var(--font-xs);
  font-weight: 600;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.milestone-sub {
  font-size: var(--font-xs);
  color: var(--text-muted);
  line-height: 1.38;
  overflow-wrap: anywhere;
}

.rollover-copy {
  color: var(--savings-text);
  font-weight: 650;
}

.milestone-timing.later {
  color: var(--danger);
  font-weight: 600;
}

.milestone-expand-button {
  appearance: none;
  width: 100%;
  min-height: var(--size-touch-target);
  padding: 8px 14px 8px 42px;
  border: 0;
  border-top: 1px dashed var(--border);
  border-bottom: 1px dashed var(--border);
  background: #fafafa;
  color: var(--text-link);
  font-size: var(--font-xs);
  font-weight: 650;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

@media (hover: hover) and (pointer: fine) {
  .milestone-expand-button:hover {
    background: var(--surface-muted);
  }
}

.milestone-expand-button.has-pinned {
  background: #eef6f2;
  color: var(--savings-text);
}

.milestones-collapse-footer {
  border-top: 1px solid var(--border);
  background: #fafafa;
}

.milestone-collapse-button {
  appearance: none;
  width: 100%;
  min-height: var(--size-touch-target);
  padding: 8px 14px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-xs);
  font-weight: 650;
  text-align: left;
}

@media (hover: hover) and (pointer: fine) {
  .milestone-collapse-button:hover {
    background: var(--surface-muted);
  }
}

.milestones-unresolved {
  margin: 0;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--border);
  background: #fafafa;
  font-size: var(--font-xs);
  color: var(--text-secondary);
  line-height: 1.38;
}

@container timeline (max-width: 21rem) {
  .milestones-header {
    padding: 12px 12px 6px;
  }

  .milestone-row {
    padding: 9px 12px;
  }

  .milestone-expand-button {
    padding-inline: 40px 12px;
  }

  .milestones-unresolved {
    padding: 10px 12px;
  }
}
</style>
