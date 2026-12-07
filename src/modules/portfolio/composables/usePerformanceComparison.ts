import { computed, ref, type Ref } from 'vue'
import { MOCK_PERFORMANCE_1Y } from '../mocks/performance'

export const BENCHMARK_LABELS = {
  sp500: 'S&P 500',
  nasdaq100: 'Nasdaq-100',
  dowJones: 'Dow Jones',
  russell2000: 'Russell 2000',
  msciWorld: 'MSCI World',
  bitcoin: 'Bitcoin',
} as const

export type BenchmarkId = keyof typeof BENCHMARK_LABELS

export const BENCHMARKS = Object.keys(BENCHMARK_LABELS) as BenchmarkId[]

export const PORTFOLIO_PARTS = ['whole', 'stocks', 'crypto'] as const

export type PortfolioPart = (typeof PORTFOLIO_PARTS)[number]

/** 1Y return of a benchmark vs a part of the portfolio, in percent. */
export const usePerformanceComparison = (
  benchmark: Ref<BenchmarkId>,
  part: Ref<PortfolioPart>,
) => {
  // TODO(BE): fetch from the performance comparison endpoint when it ships
  const isLoading = ref(false)
  const benchmarkReturn = computed(
    () => MOCK_PERFORMANCE_1Y.benchmarks[benchmark.value],
  )
  const partReturn = computed(() => MOCK_PERFORMANCE_1Y.parts[part.value])
  // Rounded so 8.46 - 6.03 reads 2.43, not 2.4299999999999997.
  const gapPts = computed(
    () => Math.round((partReturn.value - benchmarkReturn.value) * 100) / 100,
  )

  return { benchmarkReturn, partReturn, gapPts, isLoading }
}
