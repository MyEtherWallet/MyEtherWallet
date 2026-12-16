import { nextTick } from 'vue'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useGlobalStore } from '@/stores/globalStore'
import { useWatchOnlyStore } from '@/stores/watchOnlyStore'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import WatchOnlyWallet from '@/providers/common/watchOnlyWallet'
import {
  promoteNext,
  type SavedAccount,
  type PersistedEntry,
} from '@/stores/saved_accounts/savedAccountsLogic'
import type { Chain, ChainType } from '@/mew_api/types'
import { WalletType } from '@/providers/types'
import { useAuthStore } from '@/stores/authStore'
import i18n from '@/i18n'

export function useAccountSwitch() {
  const walletStore = useWalletStore()
  const chainsStore = useChainsStore()
  const globalStore = useGlobalStore()
  const watchOnlyStore = useWatchOnlyStore()
  const toastStore = useToastStore()

  const chainForType = (chainType: string): Chain | undefined =>
    chainsStore.chains.find((c: Chain) => c.type === chainType)

  const followNetworkIfNeeded = (account: SavedAccount): void => {
    if (chainsStore.selectedChain?.type === account.chainType) return
    const target = chainForType(account.chainType)
    if (!target) return
    // The wallet store answers a change of network type by falling back to
    // the address it remembers for that type. Without this that is whichever
    // account was last active there, and it lands after the one picked here.
    walletStore.rememberActiveAddress(account.chainType, account.address)
    globalStore.setSelectedNetwork(target.name)
    toastStore.addToastMessage({
      text: i18n.global.t('common.network_switched_title'),
      textSecondary: i18n.global.t('common.network_switched_to_view', {
        network: target.nameLong ?? target.name,
      }),
      type: ToastType.Info,
    })
  }

  const activateReadOnly = async (
    address: string,
    chain: Chain,
    walletType: WalletType,
    chainType: ChainType,
    walletName: string,
    configType: SavedAccount['walletConfigType'],
  ): Promise<void> => {
    const wallet = new WatchOnlyWallet(address, chain, walletType, chainType, walletName)
    await walletStore.setWallet(wallet, walletName, configType)
  }

  const switchTo = async (account: SavedAccount): Promise<void> => {
    if (account.id === watchOnlyStore.activeId) return
    followNetworkIfNeeded(account)
    const chain = chainsStore.selectedChain as Chain | undefined
    if (!chain) return

    // A Privy address whose login still holds its wallet gets that signing
    // wallet back: viewing another address did not disconnect it. The wallet
    // store answers a change of network type (just above) with a watch-only
    // wallet of its own, a tick later; the signing wallet is asked for after
    // that, so that it is the one that stays.
    if (account.providerType === WalletType.PRIVY) {
      await nextTick()
      if (await useAuthStore().resumeWallet(account.address, chain)) return
    }
    // Selecting any other row only VIEWS the address (read-only) and updates the active card —
    // it never launches the connect/unlock flow. Only the card's "Connect address"
    // button triggers connecting (handled separately via useAddAccount).
    await activateReadOnly(
      account.address, chain, account.providerType,
      account.chainType, account.walletName, account.walletConfigType,
    )
  }

  // After a deletion frees a cap slot, persist the connected address if it couldn't
  // be saved earlier because the cap was full (the over-cap "unsaved" connection).
  const saveConnectedIfUnsaved = (): void => {
    const address = walletStore.walletAddress
    const type = chainsStore.selectedChain?.type as ChainType | undefined
    if (
      !address ||
      !type ||
      walletStore.isWatchOnly ||
      !walletStore.isWalletConnected
    )
      return
    const alreadySaved = (watchOnlyStore.watchOnlyAddresses[type] ?? []).some(
      (e: PersistedEntry) => e.address.toLowerCase() === address.toLowerCase(),
    )
    if (alreadySaved) return
    const res = watchOnlyStore.tryAddAddress(
      address,
      chainsStore.selectedChain as Chain,
      walletStore.wallet?.getWalletType() ?? '',
      type,
      walletStore.walletName,
    )
    if (res.added) watchOnlyStore.recordConnection(address, type)
  }

  const deleteAccount = async (account: SavedAccount): Promise<void> => {
    // Deleting a Privy address also ends its login, as disconnecting it does.
    // Best effort: the address is deleted even if Privy cannot be reached.
    if (account.providerType === WalletType.PRIVY) {
      await useAuthStore()
        .endLoginFor(account.address)
        .catch(() => undefined)
    }
    const wasActive = account.id === watchOnlyStore.activeId
    watchOnlyStore.removeWallet(account.address, { type: account.chainType } as Chain)
    if (!wasActive) {
      // Deleting a non-active address just freed a slot — save the connected
      // (over-cap) address that we couldn't persist before, if any.
      saveConnectedIfUnsaved()
      return
    }
    const next: PersistedEntry | null = promoteNext(
      watchOnlyStore.watchOnlyAddresses,
      account.chainType,
      account.address,
    )
    if (next) {
      await activateReadOnly(
        next.address, next.chain, next.walletType as WalletType,
        next.type, next.walletName, account.walletConfigType,
      )
    } else {
      walletStore.disconnectWallet()
    }
  }

  return { switchTo, deleteAccount }
}
