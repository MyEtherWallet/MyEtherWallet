import { computed, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import BigNumber from 'bignumber.js'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import {
  useFetchMewWalletApi,
  type PortfolioBalanceHistoryResponse,
} from '@/composables/useFetchMewWalletApi'
import { useFetchMewApi } from '@/composables/useFetchMewApi'
import type { PortfolioHistoryResponse } from '@/mew_api/types'
import configs from '@/configs.js'

export const PORTFOLIO_PERIODS = ['1D', '7D', '1M', '1Y', 'YTD', 'ALL'] as const
export type PortfolioPeriod = (typeof PORTFOLIO_PERIODS)[number]

export interface ValuePoint {
  timestamp: number
  value: number
}

/** Chains the v5 balance-history endpoint serves; others only have the 7d series. */
export const CHAIN_TO_ZERION_MAP: Record<string, string> = {
  ETHEREUM: 'ETH',
  BSC: 'BSC',
  BNB: 'BNB',
  POLYGON: 'POLYGON',
  ZKSYNC: 'ZKSYNC_MAINNET',
  ARBITRUM: 'ARB',
  BASE: 'BASE',
  OPTIMISTIC_ETHEREUM: 'OP',
  FANTOM: 'FTM',
}

/** Periods served by the hourly 7d back-projection instead of `period=max`. */
const HOURLY_PERIODS: PortfolioPeriod[] = ['1D', '7D']

const DAY = 86_400_000

/** First timestamp a period keeps, counted back from the newest point. */
export const periodStart = (period: PortfolioPeriod, last: number): number => {
  const date = new Date(last)
  switch (period) {
    case '1D':
      return last - DAY
    case '7D':
      return last - 7 * DAY
    case '1M':
      return date.setMonth(date.getMonth() - 1)
    case '1Y':
      return date.setFullYear(date.getFullYear() - 1)
    case 'YTD':
      return new Date(date.getFullYear(), 0, 1).getTime()
    case 'ALL':
      return -Infinity
  }
}

const isEvmAddress = (address: string): boolean =>
  /^0x[0-9a-fA-F]{40}$/.test(address)

/**
 * Portfolio value history for the selected chain + address, sliced to
 * `period`. 1D/7D read the hourly 7d back-projection; longer periods slice the
 * coarse `period=max` balance history (the 7d series when the chain isn't
 * Zerion-mapped). Only the source the period needs is requested.
 */
export function usePortfolioValueHistory(period: Ref<PortfolioPeriod>) {
  const { walletAddress } = storeToRefs(useWalletStore())
  const { selectedChain } = storeToRefs(useChainsStore())

  const zerionChain = computed(
    () => CHAIN_TO_ZERION_MAP[selectedChain.value?.name ?? ''] ?? '',
  )

  // An EVM (0x…) address with BITCOIN selected (multi-address flow) is
  // rejected by the API (INVALID_BTC_ADDRESS_FORMAT), so skip the request.
  const addressMatchesChain = computed(() => {
    const chain = selectedChain.value
    const address = walletAddress.value
    if (!chain?.name || !address) return false
    return (chain.type === 'EVM') === isEvmAddress(address)
  })

  const usesMaxHistory = computed(
    () => !!zerionChain.value && !HOURLY_PERIODS.includes(period.value),
  )

  const maxHistoryUrl = computed(() =>
    addressMatchesChain.value && usesMaxHistory.value
      ? `${configs.MEW_PURCHASE_BASE_URL}/v5/portfolio/balance-history?address=${walletAddress.value}&period=max&chain=${zerionChain.value}`
      : '',
  )

  const hourlyHistoryUrl = computed(() =>
    addressMatchesChain.value && !usesMaxHistory.value
      ? `/v1/web/chains/${selectedChain.value!.name}/addresses/${walletAddress.value}/7d-balances-back-projection`
      : '',
  )

  // `refetch` would request the bare API root for an empty URL.
  const skipWhenEmpty =
    (url: Ref<string>) =>
    ({ cancel }: { cancel: () => void }) => {
      if (!url.value) cancel()
    }

  const { useMEWWalletFetch } = useFetchMewWalletApi()
  const { useMEWFetch } = useFetchMewApi()

  const { data: maxHistory, isFetching: isFetchingMax } = useMEWWalletFetch(
    maxHistoryUrl,
    { refetch: true, beforeFetch: skipWhenEmpty(maxHistoryUrl) },
  )
    .get()
    .json<PortfolioBalanceHistoryResponse>()

  const { data: hourlyHistory, isFetching: isFetchingHourly } = useMEWFetch(
    hourlyHistoryUrl,
    { refetch: true, beforeFetch: skipWhenEmpty(hourlyHistoryUrl) },
  )
    .get()
    .json<PortfolioHistoryResponse>()

  const series = computed<ValuePoint[]>(() => {
    if (!addressMatchesChain.value) return []
    if (usesMaxHistory.value) {
      const balances = maxHistory.value?.balances
      return Array.isArray(balances)
        ? balances.map(([timestamp, value]) => ({
            timestamp: new Date(timestamp).getTime(),
            value: Number(value),
          }))
        : []
    }
    const hourly = hourlyHistory.value
    return Array.isArray(hourly?.timestamps)
      ? hourly.timestamps.map((timestamp, index) => ({
          timestamp,
          value: hourly.values[index],
        }))
      : []
  })

  const points = computed<ValuePoint[]>(() => {
    const all = series.value
    if (!all.length) return []
    const start = periodStart(period.value, all[all.length - 1].timestamp)
    return all.filter(point => point.timestamp >= start)
  })

  const change = computed(() => {
    const list = points.value
    const first = new BigNumber(list[0]?.value ?? 0)
    const fiat = new BigNumber(list[list.length - 1]?.value ?? 0).minus(first)
    const percent = first.isZero()
      ? new BigNumber(0)
      : fiat.div(first).multipliedBy(100)
    return { fiat, percent }
  })

  const isLoading = computed(() =>
    usesMaxHistory.value ? isFetchingMax.value : isFetchingHourly.value,
  )

  return { points, change, isLoading }
}
