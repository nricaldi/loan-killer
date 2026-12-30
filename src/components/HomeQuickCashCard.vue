<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  modelValue: string
  activeCents: number
  error: string | null
  disabled?: boolean
}>(), {
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  toggleChip: [amountCents: number]
  clear: []
}>()

const PRESET_AMOUNTS = [
  { cents: 10_000, label: '+$100' },
  { cents: 30_000, label: '+$300' },
  { cents: 50_000, label: '+$500' },
] as const

const hasText = computed(() => props.modelValue.trim().length > 0)

function handleInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}
</script>

<template>
  <section class="quick-cash-card" aria-labelledby="quick-cash-heading" data-testid="home-quick-cash-card">
    <div class="quick-cash-head">
      <h3 id="quick-cash-heading" class="quick-cash-title">Got extra cash right now?</h3>
      <p class="quick-cash-sub">See exactly which loan to pay and what it saves.</p>
    </div>

    <div class="cash-input-wrap" :class="{ 'has-error': Boolean(error) }">
      <label class="sr-only" for="home-cash-amount">Extra cash available today</label>
      <span class="cash-prefix" aria-hidden="true">$</span>
      <input
        id="home-cash-amount"
        class="cash-input"
        type="text"
        inputmode="decimal"
        autocomplete="off"
        placeholder="Enter amount"
        :value="modelValue"
        :disabled="disabled"
        :aria-invalid="error ? 'true' : 'false'"
        :aria-describedby="error ? 'home-cash-error' : undefined"
        data-testid="home-cash-input"
        @input="handleInput"
      />
      <button
        type="button"
        class="clear-cash-button"
        :class="{ 'is-hidden': !hasText }"
        :disabled="!hasText || disabled"
        :tabindex="hasText ? 0 : -1"
        aria-label="Clear extra cash amount"
        data-testid="home-cash-clear"
        @click="emit('clear')"
      >
        Clear
      </button>
    </div>

    <p v-if="error" id="home-cash-error" class="cash-error" role="alert" data-testid="home-cash-error">
      {{ error }}
    </p>

    <div class="chip-row" role="group" aria-label="Quick extra cash amounts">
      <button
        v-for="preset in PRESET_AMOUNTS"
        :key="preset.cents"
        type="button"
        class="preset-chip"
        :class="{ 'is-active': !error && activeCents === preset.cents }"
        :aria-pressed="!error && activeCents === preset.cents"
        :disabled="disabled"
        :data-testid="`home-cash-chip-${preset.cents / 100}`"
        @click="emit('toggleChip', preset.cents)"
      >
        {{ preset.label }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.quick-cash-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.quick-cash-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.quick-cash-title {
  margin: 0;
  font-size: var(--font-md);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.3;
  color: var(--text);
}

.quick-cash-sub {
  margin: 0;
  font-size: var(--font-xs);
  line-height: 1.4;
  color: var(--text-secondary);
}

.cash-input-wrap {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3rem;
  padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: #fafafa;
  transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
}

.cash-input-wrap:focus-within {
  border-color: var(--focus);
  background: var(--surface);
  box-shadow: 0 0 0 2px rgba(41, 41, 41, 0.14);
}

.cash-input-wrap.has-error {
  border-color: var(--danger);
}

.cash-prefix {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--text-muted);
  user-select: none;
  flex-shrink: 0;
}

.cash-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font-size: max(16px, 1.125rem);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  padding: var(--space-1) 0;
}

.cash-input:focus-visible {
  outline: none;
}

.cash-input::placeholder {
  color: var(--text-placeholder);
  font-weight: 500;
}

.clear-cash-button {
  min-height: 2.25rem;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--surface-muted);
  color: var(--text-secondary);
  font-size: var(--font-xs);
  font-weight: 650;
  white-space: nowrap;
  flex-shrink: 0;
  transition: opacity 120ms ease, background 120ms ease;
}

.clear-cash-button:hover:not(:disabled) {
  background: #e6e6e6;
  color: var(--text);
}

.clear-cash-button.is-hidden {
  opacity: 0;
  pointer-events: none;
}

.cash-error {
  margin: calc(var(--space-1) * -1) 0 0;
  font-size: var(--font-xs);
  font-weight: 600;
  line-height: 1.4;
  color: var(--danger);
}

.chip-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-2);
}

.preset-chip {
  min-height: var(--size-touch-target);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-full);
  background: var(--surface-muted);
  color: var(--text);
  font-size: var(--font-sm);
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}

.preset-chip:hover:not(:disabled):not(.is-active) {
  background: #e8e8e8;
  border-color: #b8b8b8;
}

.preset-chip.is-active {
  background: var(--highlight-background);
  border-color: var(--highlight-background);
  color: var(--highlight-text);
}
</style>
