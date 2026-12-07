<script setup lang="ts">
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import type { TokenBalance } from '@/mew_api/types'
import { avatarTypeOf } from '../helpers/holdings'

/**
 * Up to three token logos overlapping left to right, the last one on top
 * (Balance card rows, Breakdown categories).
 */
withDefaults(
  defineProps<{ tokens: TokenBalance[]; size?: 's' | 'm' | 'l' }>(),
  {
    size: 'm',
  },
)

// Each logo leaves a quarter of the one under it showing (6px of 24, 8 of 32, 10 of 40).
const OVERLAP_CLASS = { s: '-ml-[18px]', m: '-ml-6', l: '-ml-[30px]' } as const
</script>

<template>
  <div class="flex shrink-0" aria-hidden="true">
    <AppAvatar
      v-for="(token, index) in tokens.slice(0, 3)"
      :key="token.contract || token.symbol"
      :type="avatarTypeOf(token)"
      :url="token.logo_url"
      :symbol="token.symbol"
      :size="size"
      class="rounded-full ring-1 ring-background-alternative"
      :class="{ [OVERLAP_CLASS[size]]: index > 0 }"
    />
  </div>
</template>
