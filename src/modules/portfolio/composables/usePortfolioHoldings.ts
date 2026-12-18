import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { createSharedComposable } from '@vueuse/core'
import BigNumber from 'bignumber.js'
import { formatUnits } from 'viem'
import { captureException } from '@sentry/vue'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import {
  useCustomTokenStore,
  type StoredCustomToken,
} from '@/stores/customTokenStore'
import { useCurrency } from '@/composables/useCurrency'
import { getAPIPath } from '@/utils/constructAPIPath'
import { formatFloatingPointValue } from '@/utils/numberFormatHelper'
import { SENTRY_MODULE_TAGS } from '@/sentry/constants'
import type { GetErc20AddressBalanceResponse } from '@/mew_api/types'
import { mergeHoldings, type CustomTokenBalance } from '../helpers/holdings'

/**
 * The wallet's holdings as the Portfolio page shows them, shared by its
 * sections (one fetch of the custom token balances for all of them).
 */
export const usePortfolioHoldings = createSharedComposable(() => {
  const { allTokens, walletAddress, hasBalances, isLoadingBalances } =
    storeToRefs(useWalletStore())
  const { selectedChain } = storeToRefs(useChainsStore())
  const { customTokens } = storeToRefs(useCustomTokenStore())
  const { formatFiat } = useCurrency()

  const chainCustomTokens = computed<StoredCustomToken[]>(
    () => customTokens.value[selectedChain.value?.name ?? ''] ?? [],
  )

  // Custom tokens the balances API doesn't list get their balance one by one.
  const customBalances = ref<Record<string, CustomTokenBalance>>({})
  watch([selectedChain, walletAddress], () => (customBalances.value = {}))

  const fetchCustomBalance = async (
    token: StoredCustomToken,
  ): Promise<CustomTokenBalance> => {
    const response = await fetch(
      getAPIPath(
        `/v1/evm/chains/${selectedChain.value?.chainID}/erc20/${token.address}/addresses/${walletAddress.value}/balance`,
      ),
    )
    if (!response.ok) throw new Error('Failed to fetch balance')
    const { nativeValue, priceFiatPerNative } =
      (await response.json()) as GetErc20AddressBalanceResponse
    return {
      balance: formatUnits(BigInt(nativeValue), token.decimals),
      price: priceFiatPerNative ?? undefined,
    }
  }

  // Wallet tokens by lower-cased contract, to tell listed custom tokens apart.
  const listed = computed(
    () =>
      new Map(
        allTokens.value.map(token => [token.contract?.toLowerCase(), token]),
      ),
  )

  watch(
    [chainCustomTokens, listed, walletAddress],
    async () => {
      if (!walletAddress.value) return
      for (const token of chainCustomTokens.value) {
        const address = token.address.toLowerCase()
        if (listed.value.has(address) || customBalances.value[address]) continue
        try {
          customBalances.value[address] = await fetchCustomBalance(token)
        } catch (e) {
          captureException(e, {
            ...SENTRY_MODULE_TAGS.PORTFOLIO,
            extra: {
              title: 'Error fetching custom token balance',
              tokenAddress: token.address,
              chainId: selectedChain.value?.chainID,
            },
          })
        }
      }
    },
    { immediate: true },
  )

  const holdings = computed(() =>
    mergeHoldings(
      allTokens.value,
      chainCustomTokens.value,
      customBalances.value,
    ),
  )

  /** Every custom token on this chain, hidden ones included, for the Custom assets list. */
  const customAssetRows = computed(() =>
    chainCustomTokens.value.map(custom => {
      const address = custom.address.toLowerCase()
      const token = listed.value.get(address)
      const balance = token?.balance ?? customBalances.value[address]?.balance
      const price = token?.price ?? customBalances.value[address]?.price
      return {
        address: custom.address,
        symbol: custom.symbol,
        name: custom.name,
        balance: `${formatFloatingPointValue(balance ?? '0').value} ${custom.symbol}`,
        fiat: formatFiat(BigNumber(price ?? 0).times(balance ?? 0)).display,
        hidden: Boolean(custom.hidden),
        logoUrl: token?.logo_url,
      }
    }),
  )

  const hiddenCount = computed(
    () => chainCustomTokens.value.filter(token => token.hidden).length,
  )

  // Custom tokens count: a wallet holding only those is not empty.
  const isEmpty = computed(
    () =>
      !isLoadingBalances.value && !hasBalances.value && !holdings.value.length,
  )

  return { holdings, customAssetRows, hiddenCount, isEmpty }
})
