import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { WalletType } from '@/providers/types'
import { useAuthStore } from '@/stores/authStore'
import { useWalletStore } from '@/stores/walletStore'

/**
 * The Privy (Google / email) account, while its wallet is the connected one.
 *
 * The wallet type alone does not say that. A saved Privy address that is only
 * being viewed is a watch-only wallet that keeps its saved type, and the login
 * outlives a switch to another saved account. So `email` and `loginMethod`
 * are null unless the connected, signing wallet is the Privy one: nothing that
 * reads them can put this login's email over another account's address. The
 * same goes for `emailNotifications`, whether the login's address gets email
 * updates, and for `ethereumAddress`, the login's Ethereum wallet, through
 * which its recovery phrase is handed out.
 */
export const usePrivyAccount = () => {
  const { wallet, isWatchOnly } = storeToRefs(useWalletStore())
  const { email, loginMethod, emailOptIn, ethereumAddress } =
    storeToRefs(useAuthStore())

  const isPrivyConnected = computed(
    () =>
      !isWatchOnly.value && wallet.value?.getWalletType() === WalletType.PRIVY,
  )

  return {
    isPrivyConnected,
    email: computed(() => (isPrivyConnected.value ? email.value : null)),
    loginMethod: computed(() =>
      isPrivyConnected.value ? loginMethod.value : null,
    ),
    /** On when the account's address gets email updates; not known counts as off. */
    emailNotifications: computed(
      () => isPrivyConnected.value && emailOptIn.value === true,
    ),
    /** The address of the login's Ethereum wallet; null until it has one. */
    ethereumAddress: computed(() =>
      isPrivyConnected.value ? ethereumAddress.value : null,
    ),
  }
}
