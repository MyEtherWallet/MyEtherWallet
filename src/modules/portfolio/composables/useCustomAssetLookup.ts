import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useDebounceFn } from '@vueuse/core'
import { useChainsStore } from '@/stores/chainsStore'
import {
  useCustomTokenStore,
  type StoredCustomToken,
} from '@/stores/customTokenStore'
import { isAddress, toChecksumAddress } from '@/utils/addressUtils'
import { getAPIPath } from '@/utils/constructAPIPath'
import type { GetErc20ContractMetadataResponse } from '@/mew_api/types'

export type CustomAssetLookupState =
  | 'idle'
  | 'invalid'
  | 'duplicate'
  | 'loading'
  | 'found'
  | 'not-found'

/** What the user can correct on a found token before adding it. */
export type CustomAssetDetails = Pick<
  StoredCustomToken,
  'name' | 'symbol' | 'decimals'
>

/**
 * Contract address → ERC-20 metadata for the "Add custom asset" flow, on the
 * selected chain. Validation waits for a short pause in typing so a
 * half-typed address doesn't flash an error.
 */
export const useCustomAssetLookup = () => {
  const { selectedChain } = storeToRefs(useChainsStore())
  const { isStoredToken, addCustomToken } = useCustomTokenStore()

  const address = ref('')
  const state = ref<CustomAssetLookupState>('idle')
  const token = ref<GetErc20ContractMetadataResponse | null>(null)
  const chainName = computed(() => selectedChain.value?.name ?? '')

  // Bumped on every edit so a slow response for an old address is dropped.
  let lookupId = 0

  const lookup = async () => {
    const id = lookupId
    const adr = address.value.trim()
    if (!adr) return
    if (!isAddress(adr, chainName.value)) {
      state.value = 'invalid'
      return
    }
    if (isStoredToken(chainName.value, adr)) {
      state.value = 'duplicate'
      return
    }
    state.value = 'loading'
    try {
      const res = await fetch(
        getAPIPath(
          `/v1/evm/chains/${selectedChain.value?.chainID}/erc20/${adr}/metadata`,
        ),
      )
      if (!res.ok) throw new Error('metadata lookup failed')
      const meta: GetErc20ContractMetadataResponse = await res.json()
      if (id !== lookupId) return
      token.value = meta
      state.value = 'found'
    } catch {
      if (id === lookupId) state.value = 'not-found'
    }
  }

  const debouncedLookup = useDebounceFn(lookup, 350)

  watch(address, () => {
    lookupId++
    token.value = null
    state.value = 'idle'
    debouncedLookup()
  })

  /** Saves the token at the looked-up address with the details the user kept. */
  const save = (details: CustomAssetDetails) =>
    addCustomToken(chainName.value, {
      address: toChecksumAddress(address.value.trim(), chainName.value),
      ...details,
    })

  const reset = () => {
    address.value = ''
  }

  return { address, state, token, save, reset }
}
