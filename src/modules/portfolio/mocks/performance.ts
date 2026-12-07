import type {
  BenchmarkId,
  PortfolioPart,
} from '../composables/usePerformanceComparison'

// TODO(BE): replace with the performance comparison endpoint when it ships
/** 1Y returns in percent. */
export const MOCK_PERFORMANCE_1Y: {
  benchmarks: Record<BenchmarkId, number>
  parts: Record<PortfolioPart, number>
} = {
  benchmarks: {
    sp500: 6.03,
    nasdaq100: 9.87,
    dowJones: 4.12,
    russell2000: 2.35,
    msciWorld: 5.21,
    bitcoin: 18.4,
  },
  parts: {
    whole: 7.18,
    stocks: 8.46,
    crypto: 4.95,
  },
}
