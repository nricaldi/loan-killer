<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  text: string
}>()

interface SlotToken {
  readonly id: string
  readonly value: string
  readonly prev: string | null
  readonly animatable: boolean
  readonly rev: number
}

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
}

function tokenize(input: string): Array<{ value: string; animatable: boolean }> {
  const parts: Array<{ value: string; animatable: boolean }> = []
  let index = 0
  while (index < input.length) {
    const rest = input.slice(index)
    const monthMatch = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.exec(rest)
    if (monthMatch && (index === 0 || !/[A-Za-z]/.test(input[index - 1]!))) {
      parts.push({ value: monthMatch[0], animatable: true })
      index += monthMatch[0].length
      continue
    }
    const ch = input[index]!
    if (ch >= '0' && ch <= '9') {
      parts.push({ value: ch, animatable: true })
      index++
      continue
    }
    let end = index + 1
    while (end < input.length) {
      const nextCh = input[end]!
      if (nextCh >= '0' && nextCh <= '9') break
      const ahead = input.slice(end)
      if (
        /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.exec(ahead)
        && !/[A-Za-z]/.test(input[end - 1]!)
      ) {
        break
      }
      end++
    }
    parts.push({ value: input.slice(index, end), animatable: false })
    index = end
  }
  return parts
}

function extractComparableOrder(text: string): number | null {
  const monthYear = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s+(\d{1,2}),)?\s+(\d{4})/.exec(text)
  if (monthYear) {
    const month = MONTHS[monthYear[1]!] ?? 0
    const day = monthYear[2] ? Number(monthYear[2]) : 1
    const year = Number(monthYear[3])
    return year * 400 + month * 32 + day
  }
  const num = text.replace(/[^0-9.-]/g, '')
  if (!num || num === '-' || num === '.') return null
  const parsed = Number(num)
  return Number.isFinite(parsed) ? parsed : null
}

function makeInitialTokens(text: string): SlotToken[] {
  return tokenize(text).map((part, idx) => ({
    id: `t-${idx}`,
    value: part.value,
    prev: null,
    animatable: part.animatable,
    rev: 0,
  }))
}

const tokens = ref<SlotToken[]>(makeInitialTokens(props.text))
const direction = ref<'up' | 'down'>('down')
let lastText = props.text
let clearTimer: ReturnType<typeof setTimeout> | undefined
let revision = 0

watch(() => props.text, (nextText) => {
  if (nextText === lastText) return
  const prevParts = tokenize(lastText)
  const nextParts = tokenize(nextText)

  const prevOrder = extractComparableOrder(lastText)
  const nextOrder = extractComparableOrder(nextText)
  direction.value = prevOrder !== null && nextOrder !== null && nextOrder > prevOrder ? 'up' : 'down'

  revision++
  // Align from the right when both values are currency/number-shaped so digit reels stay aligned.
  const alignFromRight = prevParts.length !== nextParts.length
  const nextTokens: SlotToken[] = nextParts.map((part, idx) => {
    const prevIdx = alignFromRight ? idx - (nextParts.length - prevParts.length) : idx
    const prevPart = prevIdx >= 0 ? prevParts[prevIdx] : undefined
    const changed = part.animatable && prevPart !== undefined && prevPart.value !== part.value
    return {
      id: `t-${idx}`,
      value: part.value,
      prev: changed ? prevPart.value : null,
      animatable: part.animatable,
      rev: changed ? revision : 0,
    }
  })

  tokens.value = nextTokens
  lastText = nextText

  clearTimeout(clearTimer)
  clearTimer = setTimeout(() => {
    tokens.value = tokens.value.map((token) => (token.prev ? { ...token, prev: null } : token))
  }, 320)
})

onBeforeUnmount(() => {
  clearTimeout(clearTimer)
})
</script>

<template>
  <span class="slot-value" :class="`dir-${direction}`">
    <template v-for="token in tokens" :key="`${token.id}-${token.rev}`">
      <span
        v-if="token.animatable"
        class="slot-reel"
        :class="{ 'is-rolling': token.prev !== null }"
      >
        <span
          class="slot-glyph"
          :data-prev="token.prev ?? undefined"
        >{{ token.value }}</span>
      </span>
      <span v-else class="slot-static">{{ token.value }}</span>
    </template>
  </span>
</template>

<style scoped>
.slot-value {
  display: inline;
  font-variant-numeric: tabular-nums;
}

.slot-reel {
  display: inline-block;
  overflow: hidden;
  vertical-align: bottom;
  line-height: inherit;
}

.slot-glyph {
  display: inline-block;
  position: relative;
}

.slot-reel.is-rolling .slot-glyph {
  animation-duration: 280ms;
  animation-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  animation-fill-mode: both;
}

.slot-reel.is-rolling .slot-glyph::before {
  content: attr(data-prev);
  position: absolute;
  left: 0;
  right: 0;
  text-align: center;
  pointer-events: none;
}

.dir-down .slot-reel.is-rolling .slot-glyph {
  animation-name: slot-roll-down;
}

.dir-down .slot-reel.is-rolling .slot-glyph::before {
  top: -110%;
}

.dir-up .slot-reel.is-rolling .slot-glyph {
  animation-name: slot-roll-up;
}

.dir-up .slot-reel.is-rolling .slot-glyph::before {
  top: 110%;
}

@keyframes slot-roll-down {
  0% {
    transform: translateY(110%);
    opacity: 0.72;
  }
  100% {
    transform: translateY(0%);
    opacity: 1;
  }
}

@keyframes slot-roll-up {
  0% {
    transform: translateY(-110%);
    opacity: 0.72;
  }
  100% {
    transform: translateY(0%);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .slot-reel.is-rolling .slot-glyph {
    animation: none !important;
  }
  .slot-reel.is-rolling .slot-glyph::before {
    display: none;
  }
}
</style>
