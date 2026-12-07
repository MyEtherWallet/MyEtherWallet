<script setup lang="ts">
import type BigNumber from 'bignumber.js'
import AppTableCell from '@/components/table/AppTableCell.vue'
import { formatChange, trendOf } from '@/components/cell/cellSizes'
import { useCurrency } from '@/composables/useCurrency'

/** A change as a percent over the fiat it moved, coloured by direction. */
const props = defineProps<{
  column: string
  percent?: number
  fiat?: BigNumber
}>()

const { formatFiatChange } = useCurrency()

const TREND_CLASS = {
  up: 'text-text-success',
  down: 'text-text-error',
  neutral: 'text-text-subtle',
} as const
</script>

<template>
  <AppTableCell v-if="props.percent == null" :column="column" value="-" />
  <AppTableCell v-else :column="column">
    <p class="max-w-full truncate text-label-base text-text-default">
      {{ formatChange(props.percent) }}
    </p>
    <p
      v-if="fiat"
      class="max-w-full truncate text-label-xs"
      :class="TREND_CLASS[trendOf(fiat.toNumber())]"
    >
      {{ formatFiatChange(fiat) }}
    </p>
  </AppTableCell>
</template>
