import { useLocalStorage } from '@vueuse/core'
import { defineStore } from 'pinia'

export interface StoredCustomToken {
  name: string
  symbol: string
  address: string
  decimals: number
  /** Kept in the list but left out of Your assets and Breakdown. */
  hidden?: boolean
}
export const useCustomTokenStore = defineStore('customTokenStore', () => {
  const customTokens = useLocalStorage<Record<string, Array<StoredCustomToken>>>(
    'customTokens',
    {},
    {
      mergeDefaults: true,
    },
  )
  const addCustomToken = (chainName: string, tokenInfo: StoredCustomToken) => {
    if (customTokens.value[chainName]) {
      customTokens.value[chainName].push(tokenInfo)
    } else {
      customTokens.value[chainName] = [tokenInfo]
    }
  }

  const deleteCustomToken = (chainName: string, tokenAddress: string) => {
    if (customTokens.value[chainName]) {
      customTokens.value[chainName] = customTokens.value[chainName].filter(
        token => token.address.toLowerCase() !== tokenAddress.toLowerCase(),
      )
    }
  }
  const setCustomTokenHidden = (
    chainName: string,
    tokenAddress: string,
    hidden: boolean,
  ) => {
    const token = customTokens.value[chainName]?.find(
      t => t.address.toLowerCase() === tokenAddress.toLowerCase(),
    )
    if (token) token.hidden = hidden
  }

  const isStoredToken = (chainName: string, tokenAddress: string): boolean => {
    if (customTokens.value[chainName]) {
      return customTokens.value[chainName].some(
        token => token.address.toLowerCase() === tokenAddress.toLowerCase(),
      )
    }
    return false
  }

  return {
    addCustomToken,
    deleteCustomToken,
    setCustomTokenHidden,
    customTokens,
    isStoredToken,
  }
})
