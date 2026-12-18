<template>
  <section
    ref="cardEl"
    data-testid="portfolio-value-chart"
    class="flex min-h-[478px] flex-col overflow-hidden rounded-16 bg-background-alternative"
  >
    <div
      class="flex gap-3 px-4 pt-4"
      :class="isWide ? 'items-start justify-between' : 'flex-col'"
    >
      <AppContentGroup
        size="l"
        :title="t('portfolio.value_chart.title')"
        :description="description"
        :loading="isLoading"
        class="flex-1"
      >
        <template #description>
          <i18n-t :keypath="changeKey">
            <template #percent>
              <span
                class="text-label-base"
                :class="isUp ? 'text-text-success' : 'text-text-error'"
                >{{ percentLabel }}</span
              >
            </template>
          </i18n-t>
        </template>
      </AppContentGroup>
      <AppSegmentedControl
        v-model="period"
        :items="periodItems"
        :size="isWide ? 'default' : 'small'"
        :label="t('common.chart_range')"
      />
    </div>
    <div class="mt-auto h-[364px] pb-2">
      <AppSkeleton
        v-if="isLoading"
        shape="rectangle-rounded"
        class="mx-4 mt-2 h-[calc(100%-8px)]"
      />
      <div
        v-else-if="points.length < 2"
        data-testid="portfolio-value-chart-empty"
        class="mx-4 mt-2 flex h-[calc(100%-8px)] items-center justify-center rounded-12 bg-background-default"
      >
        <p class="text-center text-text-sm text-text-subtle">
          {{ t('portfolio.value_chart.no_data') }}
        </p>
      </div>
      <ValueChart v-else :data="points" :tone="isUp ? 'success' : 'error'" />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useElementSize } from '@vueuse/core'
import AppContentGroup from '@components/content_group/AppContentGroup.vue'
import AppSegmentedControl from '@components/segmented_control/AppSegmentedControl.vue'
import AppSkeleton from '@components/skeleton/AppSkeleton.vue'
import ValueChart from './components/ValueChart.vue'
import {
  PORTFOLIO_PERIODS,
  usePortfolioValueHistory,
  type PortfolioPeriod,
} from './composables/usePortfolioValueHistory'
import { formatChange } from '@components/cell/cellSizes'

const { t } = useI18n()

const period = ref<PortfolioPeriod>('1Y')
const { points, change, isLoading } = usePortfolioValueHistory(period)

const periodItems = computed(() =>
  PORTFOLIO_PERIODS.map(value => ({
    value,
    label: t(`portfolio.value_chart.period_${value.toLowerCase()}`),
  })),
)

// The control sits beside the title only when the card is wide enough.
const { width } = useElementSize(useTemplateRef('cardEl'))
const isWide = computed(() => width.value >= 560)

const isUp = computed(() => !change.value.fiat.isNegative())
// Starting from $0 there's no percent to give: the account was just funded.
const changeKey = computed(() =>
  change.value.fiat.gt(0) && change.value.percent.isZero()
    ? 'portfolio.value_chart.funded'
    : isUp.value
      ? 'portfolio.value_chart.up'
      : 'portfolio.value_chart.down',
)
const percentLabel = computed(() =>
  formatChange(change.value.percent.toNumber()),
)
// Empty string drops the description row (no data, nothing to compare).
const description = computed(() =>
  isLoading.value || points.value.length > 1
    ? t(changeKey.value, { percent: percentLabel.value })
    : '',
)
</script>
