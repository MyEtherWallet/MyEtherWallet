import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia, defineStore } from 'pinia'
import { ref, type Ref } from 'vue'

// walletStore / chainsStore pull in the Ledger stack; minimal stand-ins.
const walletAddress = ref('')
const selectedChain = ref<{ name: string; type: string } | undefined>()

vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({ walletAddress })),
}))
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: defineStore('chains', () => ({ selectedChain })),
}))

// Each fetch factory records the URL ref + options it was handed and returns
// controllable data, so tests can read which URL would be requested.
interface FetchCall {
  url: Ref<string>
  options: { beforeFetch: (ctx: { cancel: () => void }) => void }
}
const fakeFetch = () => {
  const state = {
    call: null as FetchCall | null,
    data: ref<unknown>(null),
    isFetching: ref(false),
  }
  const factory = (url: Ref<string>, options: FetchCall['options']) => {
    state.call = { url, options }
    return {
      get: () => ({
        json: () => ({ data: state.data, isFetching: state.isFetching }),
      }),
    }
  }
  return { state, factory }
}
const walletApi = fakeFetch()
const mewApi = fakeFetch()

vi.mock('@/composables/useFetchMewWalletApi', () => ({
  useFetchMewWalletApi: () => ({ useMEWWalletFetch: walletApi.factory }),
}))
vi.mock('@/composables/useFetchMewApi', () => ({
  useFetchMewApi: () => ({ useMEWFetch: mewApi.factory }),
}))

const { usePortfolioValueHistory } =
  await import('@/modules/portfolio/composables/usePortfolioValueHistory')
type Period = Parameters<typeof usePortfolioValueHistory>[0]['value']

const EVM_ADDRESS = '0x' + 'a'.repeat(40)
const HOUR = 3_600_000

const setup = (period: Period) => {
  const periodRef = ref<Period>(period)
  const history = usePortfolioValueHistory(periodRef)
  return {
    periodRef,
    ...history,
    maxUrl: () => walletApi.state.call!.url.value,
    hourlyUrl: () => mewApi.state.call!.url.value,
  }
}

// Daily `period=max` series in local time, newest 2026-06-15.
const maxSeries: [Date, number][] = [
  [new Date(2024, 5, 1), 10],
  [new Date(2025, 5, 1), 20],
  [new Date(2025, 5, 20), 30],
  [new Date(2025, 11, 31), 40],
  [new Date(2026, 0, 1), 50],
  [new Date(2026, 4, 20), 60],
  [new Date(2026, 5, 15), 66],
]
const setMaxSeries = (series: [Date, number][]) => {
  walletApi.state.data.value = {
    balances: series.map(([date, value]) => [date.toISOString(), `${value}`]),
  }
}

// Hourly 7d back-projection.
const LAST = new Date(2026, 5, 15, 12).getTime()
const setHourlySeries = () => {
  const timestamps = [-48, -25, -24, -1, 0].map(h => LAST + h * HOUR)
  mewApi.state.data.value = { timestamps, values: [1, 2, 3, 4, 5] }
}

describe('usePortfolioValueHistory', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    walletAddress.value = EVM_ADDRESS
    selectedChain.value = { name: 'ETHEREUM', type: 'EVM' }
    for (const api of [walletApi, mewApi]) {
      api.state.call = null
      api.state.data.value = null
      api.state.isFetching.value = false
    }
  })

  describe('requests', () => {
    it.each(['1D', '7D'] as const)('%s uses the hourly 7d endpoint', p => {
      const { maxUrl, hourlyUrl } = setup(p)
      expect(hourlyUrl()).toBe(
        `/v1/web/chains/ETHEREUM/addresses/${EVM_ADDRESS}/7d-balances-back-projection`,
      )
      expect(maxUrl()).toBe('')
    })

    it.each(['1M', '1Y', 'YTD', 'ALL'] as const)(
      '%s uses balance-history period=max',
      p => {
        const { maxUrl, hourlyUrl } = setup(p)
        expect(maxUrl()).toContain(
          `/v5/portfolio/balance-history?address=${EVM_ADDRESS}&period=max&chain=ETH`,
        )
        expect(hourlyUrl()).toBe('')
      },
    )

    it('switches source when the period changes', () => {
      const { periodRef, maxUrl, hourlyUrl } = setup('1Y')
      periodRef.value = '1D'
      expect(maxUrl()).toBe('')
      expect(hourlyUrl()).toContain('7d-balances-back-projection')
    })

    it('falls back to the 7d series for long periods on unmapped chains', () => {
      selectedChain.value = { name: 'ROOTSTOCK', type: 'EVM' }
      const { maxUrl, hourlyUrl } = setup('1Y')
      expect(maxUrl()).toBe('')
      expect(hourlyUrl()).toBe(
        `/v1/web/chains/ROOTSTOCK/addresses/${EVM_ADDRESS}/7d-balances-back-projection`,
      )
    })

    it('skips both requests when the address does not match the chain type', () => {
      selectedChain.value = { name: 'BITCOIN', type: 'BITCOIN' }
      setHourlySeries()
      const { maxUrl, hourlyUrl, points } = setup('7D')
      expect(maxUrl()).toBe('')
      expect(hourlyUrl()).toBe('')
      expect(points.value).toEqual([])
    })

    it('cancels the fetch while its URL is empty', () => {
      setup('1D')
      const cancel = vi.fn()
      walletApi.state.call!.options.beforeFetch({ cancel })
      expect(cancel).toHaveBeenCalled()
      cancel.mockClear()
      mewApi.state.call!.options.beforeFetch({ cancel })
      expect(cancel).not.toHaveBeenCalled()
    })

    it('reports loading for the active source only', () => {
      const { periodRef, isLoading } = setup('1Y')
      mewApi.state.isFetching.value = true
      expect(isLoading.value).toBe(false)
      periodRef.value = '7D'
      expect(isLoading.value).toBe(true)
    })
  })

  describe('slicing', () => {
    const values = (p: Period) => setup(p).points.value.map(pt => pt.value)

    it('slices the max series by date', () => {
      setMaxSeries(maxSeries)
      expect(values('1M')).toEqual([60, 66])
      expect(values('1Y')).toEqual([30, 40, 50, 60, 66])
      expect(values('YTD')).toEqual([50, 60, 66])
      expect(values('ALL')).toEqual([10, 20, 30, 40, 50, 60, 66])
    })

    it('slices the hourly series to the last 24h for 1D', () => {
      setHourlySeries()
      expect(values('1D')).toEqual([3, 4, 5])
      expect(values('7D')).toEqual([1, 2, 3, 4, 5])
    })

    it('ignores an error body in place of the series', () => {
      walletApi.state.data.value = { message: 'Bad request' }
      expect(values('1Y')).toEqual([])
    })
  })

  describe('change', () => {
    it('is last minus first, percent relative to first', () => {
      setMaxSeries(maxSeries)
      const { change } = setup('1Y')
      expect(change.value.fiat.toNumber()).toBe(36)
      expect(change.value.percent.toNumber()).toBe(120)
    })

    it('is negative when the period ends lower', () => {
      setMaxSeries([
        [new Date(2026, 5, 1), 80],
        [new Date(2026, 5, 15), 60],
      ])
      const { change } = setup('1M')
      expect(change.value.fiat.toNumber()).toBe(-20)
      expect(change.value.percent.toNumber()).toBe(-25)
    })

    it('has a 0 percent when the first point is 0', () => {
      setMaxSeries([
        [new Date(2026, 5, 1), 0],
        [new Date(2026, 5, 15), 50],
      ])
      const { change } = setup('1M')
      expect(change.value.fiat.toNumber()).toBe(50)
      expect(change.value.percent.toNumber()).toBe(0)
    })
  })
})
