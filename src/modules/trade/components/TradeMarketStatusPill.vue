<template>
  <div
    ref="pillRef"
    class="relative w-full flex items-center justify-between bg-white border-1 border-border-default rounded-full px-3 py-2"
    @mouseenter="onHoverStart"
    @mouseleave="onHoverEnd"
  >
    <!-- Hovering the pill opens the popover; clicking anywhere on it pins it
         open (or closes a pinned one). The popover holds a link and a close
         button, so it can't live inside a <button>: this one covers the pill
         underneath the (click-through) labels instead. -->
    <button
      type="button"
      :aria-label="$t('trade.market_status.info_label')"
      :aria-expanded="infoOpen"
      class="absolute inset-0 rounded-full hoverNoBG"
      @click="onClick"
    />
    <div class="relative flex items-center gap-1 pointer-events-none">
      <p
        :class="[
          'text-s-12 font-semibold leading-[18px] tracking-[-0.24px]',
          statusColorClass,
        ]"
      >
        {{ $t(`trade.market_status.${status}`) }}
      </p>
      <template v-if="isLimited">
        <p class="text-s-12 text-text-subtle leading-[18px]">•</p>
        <p class="text-s-12 text-text-subtle leading-[18px]">
          {{ $t('trade.market_status.limited') }}
        </p>
      </template>
      <!-- The popover is anchored to this wrapper so its arrow stays under the
           info icon regardless of how wide the translated status label is. -->
      <span class="relative flex">
        <span class="flex items-center justify-center w-5 h-5">
          <AppIcon name="information-circle" size="xxs" />
        </span>
        <trade-market-status-popover
          v-if="infoOpen"
          :status="status"
          :next-open-text="nextOpenText"
          :day-label="dayLabel"
          :marker-pct="markerPct"
          :time-label="timeLabel"
          :session-ranges="sessionRanges"
          :boundary="pillRef"
          class="pointer-events-auto"
          @close="infoOpen = false"
        />
      </span>
    </div>
    <p class="relative text-s-12 text-text-subtle leading-[18px] pointer-events-none">
      {{ untilText }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { onClickOutside, onKeyStroke } from '@vueuse/core'
import TradeMarketStatusPopover from './TradeMarketStatusPopover.vue'
import type { TimelineSessionRanges } from './TradeMarketTimeline.vue'

import AppIcon from '@/components/icon/AppIcon.vue'
export type MarketStatusVariant =
  'regular' | 'premarket' | 'postmarket' | 'overnight' | 'weekend' | 'paused'

const props = defineProps<{
  status: MarketStatusVariant
  untilText: string
  nextOpenText?: string
  dayLabel?: string
  markerPct?: number
  timeLabel?: string
  sessionRanges?: TimelineSessionRanges
}>()

const infoOpen = defineModel<boolean>('infoOpen', { default: false })

// The pill holds both the toggle and the popover, so clicks on either don't
// count as outside.
const pillRef = ref<HTMLElement | null>(null)

// The popover otherwise only closes via its own X button and stays up while
// the user interacts with the rest of the panel.
onClickOutside(pillRef, () => {
  if (infoOpen.value) infoOpen.value = false
})
onKeyStroke('Escape', () => {
  if (infoOpen.value) infoOpen.value = false
})

// Hover opens it, leaving closes it after a short grace period (so the pointer
// can cross the gap into the popover, which lives inside the pill). A click
// pins it: it then stays until a second click, the X, Esc or an outside click.
const HOVER_CLOSE_DELAY_MS = 150
const pinned = ref(false)
let closeTimer: ReturnType<typeof setTimeout> | undefined
const cancelClose = () => {
  clearTimeout(closeTimer)
  closeTimer = undefined
}
const onHoverStart = () => {
  cancelClose()
  infoOpen.value = true
}
const onHoverEnd = () => {
  if (pinned.value) return
  cancelClose()
  closeTimer = setTimeout(() => (infoOpen.value = false), HOVER_CLOSE_DELAY_MS)
}
const onClick = () => {
  cancelClose()
  if (infoOpen.value && pinned.value) {
    infoOpen.value = false
  } else {
    infoOpen.value = true
    pinned.value = true
  }
}
// However it closes (X, Esc, outside click, second click), the next hover
// starts unpinned.
watch(infoOpen, open => {
  if (!open) pinned.value = false
})
onBeforeUnmount(cancelClose)

const isLimited = computed(() =>
  ['premarket', 'postmarket', 'overnight', 'weekend'].includes(props.status),
)

const statusColorClass = computed(() => {
  if (props.status === 'paused') return 'text-text-subtle'
  return isLimited.value ? 'text-text-warning' : 'text-text-success'
})
</script>
