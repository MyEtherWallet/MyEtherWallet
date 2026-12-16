import type { User } from '@privy-io/react-auth'
import { exportedWalletIn } from '@/utils/walletExportLink'

/**
 * Which wallet the export page was opened for.
 *
 * Settings opens the page for the wallet that is connected there. Whoever
 * logs in on the page may be logged in to another account of theirs, and
 * would then save a phrase that is not the one of the wallet they are using.
 * So the page is told the wallet, and shows a phrase only to a login to the
 * account that wallet belongs to. Opened by its address alone, the page
 * knows no wallet and shows the phrase of whoever logs in.
 */

/** Where the tab keeps the wallet: it has to survive the trip to Google. */
export const OPENED_FOR_KEY = 'mew-export-for'

/**
 * The wallet this tab's page was opened for, or null.
 *
 * It is taken out of the page's address as it is read. Privy sends the
 * browser back to the address a login left from, and with the wallet still
 * in it that would be an address Privy has not been told about.
 */
export const takeOpenedFor = (): string | null => {
  const named = exportedWalletIn(window.location.hash)
  if (window.location.hash) {
    const { pathname, search } = window.location
    window.history.replaceState(window.history.state, '', pathname + search)
  }
  try {
    if (named) sessionStorage.setItem(OPENED_FOR_KEY, named)
    return sessionStorage.getItem(OPENED_FOR_KEY)
  } catch {
    // Storage that cannot be reached keeps nothing: what the address said.
    return named
  }
}

/**
 * The wallet's address the way Privy writes it, when the wallet is one of
 * this account's own, made for it by Privy. Null when it is not.
 */
export const ownWallet = (
  user: User | null,
  address: string,
): string | null => {
  for (const account of user?.linkedAccounts ?? []) {
    if (
      account.type === 'wallet' &&
      account.walletClientType === 'privy' &&
      account.address.toLowerCase() === address.toLowerCase()
    )
      return account.address
  }
  return null
}

/** An address short enough to say which wallet is meant. */
export const shortAddress = (address: string): string =>
  `${address.slice(0, 6)}…${address.slice(-4)}`
