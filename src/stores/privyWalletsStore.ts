import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { WalletInterface } from '@/providers/common/walletInterface'

/**
 * The signing wallets the Privy login has connected since the page loaded.
 *
 * A wallet is the wallet store's only while its address is the one in view.
 * This is where a Privy wallet stays while another saved address is viewed,
 * so that it is still the login's signing wallet when its address is picked
 * again. The auth store puts a wallet here once it is connected and empties
 * this when the login ends; a reload starts with none. The wallet store
 * empties it too when a signing wallet that is not Privy's becomes the one in
 * use: one wallet signs at a time, and the login is then in the tab with no
 * wallet connected, as it is after a reload.
 *
 * Kept apart from the auth store so the saved-address list can ask it
 * without importing the login and everything that comes with it.
 */
export const usePrivyWalletsStore = defineStore('privyWallets', () => {
  /** By address, in lower case. */
  const wallets = shallowRef<ReadonlyMap<string, WalletInterface>>(new Map())

  /** The wallet the login holds for an address, or null. */
  const walletOf = (address: string): WalletInterface | null =>
    wallets.value.get(address.toLowerCase()) ?? null

  /** Whether the login holds the signing wallet of an address. */
  const holds = (address: string): boolean => walletOf(address) !== null

  const keep = (address: string, wallet: WalletInterface): void => {
    wallets.value = new Map(wallets.value).set(address.toLowerCase(), wallet)
  }

  /**
   * The login holds no wallet from here on: it has ended, or another wallet
   * has become the signing one.
   */
  const clear = (): void => {
    wallets.value = new Map()
  }

  return { walletOf, holds, keep, clear }
})
