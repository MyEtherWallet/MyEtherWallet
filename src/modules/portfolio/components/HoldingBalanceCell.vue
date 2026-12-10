<script setup lang="ts">
import AppTableCell from '@/components/table/AppTableCell.vue'
import { useCurrency } from '@/composables/useCurrency'
import { formatFloatingPointValue } from '@/utils/numberFormatHelper'
import type { Holding } from '../helpers/holdings'

/** Fiat value over the token amount; "-" when the token has no price. */
defineProps<{ holding: Holding }>()

const { formatFiat } = useCurrency()
</script>

<template>
  <AppTableCell column="balance">
    <p class="max-w-full truncate text-label-base text-text-default">
      {{ holding.price ? formatFiat(holding.fiat).display : '-' }}
    </p>
    <p class="max-w-full truncate text-text-xs text-text-subtle">
      {{ formatFloatingPointValue(holding.balance).value }}
      {{ holding.symbol }}
    </p>
  </AppTableCell>
</template>
