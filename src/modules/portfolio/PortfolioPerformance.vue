<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDropdown from '@/components/dropdown/AppDropdown.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppSkeleton from '@/components/skeleton/AppSkeleton.vue'
import { formatChange, trendOf } from '@/components/cell/cellSizes'
import {
  BENCHMARK_LABELS,
  BENCHMARKS,
  PORTFOLIO_PARTS,
  usePerformanceComparison,
  type BenchmarkId,
  type PortfolioPart,
} from './composables/usePerformanceComparison'

const { t } = useI18n()

const benchmark = ref<BenchmarkId>('sp500')
const part = ref<PortfolioPart>('stocks')

const { benchmarkReturn, partReturn, gapPts, isLoading } =
  usePerformanceComparison(benchmark, part)

const PART_OPTION_KEY: Record<PortfolioPart, string> = {
  whole: 'portfolio.performance.part.whole',
  stocks: 'portfolio.performance.part.stocks',
  crypto: 'portfolio.performance.part.crypto',
}
const PART_TILE_KEY: Record<PortfolioPart, string> = {
  whole: 'portfolio.performance.tile.whole',
  stocks: 'portfolio.performance.tile.stocks',
  crypto: 'portfolio.performance.tile.crypto',
}
// The sentence subject carries its verb ("Your stocks are" / "Your crypto is").
const PART_SUBJECT_KEY: Record<PortfolioPart, string> = {
  whole: 'portfolio.performance.subject.whole',
  stocks: 'portfolio.performance.subject.stocks',
  crypto: 'portfolio.performance.subject.crypto',
}
const SENTENCE_KEY = {
  up: 'portfolio.performance.ahead',
  down: 'portfolio.performance.behind',
  neutral: 'portfolio.performance.level',
} as const
const GAP_COLOR_CLASS = {
  up: 'text-text-success',
  down: 'text-text-error',
  neutral: 'text-text-subtle',
} as const

const gapTrend = computed(() => trendOf(gapPts.value))

const sentence = computed(() =>
  t(SENTENCE_KEY[gapTrend.value], {
    subject: t(PART_SUBJECT_KEY[part.value]),
    gap: Math.abs(gapPts.value).toFixed(2),
    benchmark: BENCHMARK_LABELS[benchmark.value],
  }),
)

// formatChange gives "+2.43%"; the gap is in points, not percent.
const gapLabel = computed(() =>
  t('portfolio.performance.pts', {
    value: formatChange(gapPts.value).replace('%', ''),
  }),
)
</script>

<template>
  <section
    class="flex flex-col gap-10 rounded-16 bg-background-alternative p-4"
    data-testid="portfolio-performance"
  >
    <header class="flex flex-col gap-1 p-2">
      <h2 class="text-heading-base text-text-default">
        {{ t('portfolio.performance.title') }}
      </h2>
      <AppSkeleton v-if="isLoading" class="h-4 w-3/4" />
      <p
        v-else
        class="text-text-base text-text-subtle"
        data-testid="performance-sentence"
      >
        {{ sentence }}
      </p>
    </header>

    <div class="flex gap-4">
      <div
        class="flex h-[140px] min-w-0 flex-1 flex-col items-start justify-between rounded-16 bg-background-default p-4"
      >
        <AppDropdown bare :title="BENCHMARK_LABELS[benchmark]">
          <template #title>
            <span class="text-text-sm text-text-subtle">
              {{ BENCHMARK_LABELS[benchmark] }}
            </span>
          </template>
          <AppCell
            v-for="id in BENCHMARKS"
            :key="id"
            size="small"
            inset
            role="option"
            :aria-selected="id === benchmark"
            :title="BENCHMARK_LABELS[id]"
            @click="benchmark = id"
          />
        </AppDropdown>
        <AppSkeleton v-if="isLoading" class="h-8 w-24" />
        <p
          v-else
          class="text-heading-xl text-text-default"
          data-testid="benchmark-return"
        >
          {{ formatChange(benchmarkReturn) }}
        </p>
      </div>

      <div
        class="flex h-[140px] min-w-0 flex-1 flex-col items-start justify-between rounded-16 bg-background-default p-4"
      >
        <AppDropdown bare menu-align="end" :title="t(PART_TILE_KEY[part])">
          <template #title>
            <span class="text-text-sm text-text-subtle">
              {{ t(PART_TILE_KEY[part]) }}
            </span>
          </template>
          <AppCell
            v-for="id in PORTFOLIO_PARTS"
            :key="id"
            size="small"
            inset
            role="option"
            :aria-selected="id === part"
            :title="t(PART_OPTION_KEY[id])"
            @click="part = id"
          />
        </AppDropdown>
        <AppSkeleton v-if="isLoading" class="h-[56px] w-24" />
        <div v-else class="flex flex-col gap-1">
          <p
            class="text-label-sm"
            :class="GAP_COLOR_CLASS[gapTrend]"
            data-testid="performance-gap"
          >
            {{ gapLabel }}
          </p>
          <p
            class="text-heading-xl text-text-default"
            data-testid="part-return"
          >
            {{ formatChange(partReturn) }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>
