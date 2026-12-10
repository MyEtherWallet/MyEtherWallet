<script setup lang="ts">
import { computed } from 'vue'
import AppTableCell from '@/components/table/AppTableCell.vue'

/**
 * A row's slice of the portfolio. The slice starts where the row above ended
 * (`offset`), so down a Breakdown sorted by share the bars step like stairs.
 */
const props = defineProps<{ offset: number; share: number }>()

const label = computed(() =>
  props.share > 0 && props.share < 1 ? '<1%' : `${Math.round(props.share)}%`,
)
</script>

<template>
  <AppTableCell column="allocation">
    <div class="flex w-full items-center gap-2">
      <div
        class="relative h-6 min-w-0 flex-1 overflow-hidden bg-background-default"
        aria-hidden="true"
      >
        <div
          data-testid="allocation-segment"
          class="absolute inset-y-0 bg-background-brand"
          :style="{ left: `${offset}%`, width: `${share}%` }"
        />
      </div>
      <span class="w-8 shrink-0 text-right text-label-xs text-text-default">
        {{ label }}
      </span>
    </div>
  </AppTableCell>
</template>
