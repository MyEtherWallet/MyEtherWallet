import configs from '@/configs'

/**
 * The link from Settings to the wallet export page, and what that page reads
 * from it: the wallet the page is opened for.
 *
 * The address goes after the "#". The browser keeps that part to itself, so
 * it is not sent to the server with the request for the page.
 */
const OPENED_FOR = 'for'
/** An address of any network the app knows: letters and digits, no more. */
const ADDRESS = /^[a-zA-Z0-9]{20,100}$/

/** The export page's address, naming the wallet it is opened for, if any. */
export const walletExportLink = (address?: string | null): string =>
  address && ADDRESS.test(address)
    ? `${configs.WALLET_EXPORT_PAGE}#${OPENED_FOR}=${address}`
    : configs.WALLET_EXPORT_PAGE

/**
 * The wallet named after the "#" of the export page's address, or null. What
 * is there comes from outside the page: anything but an address is nothing.
 */
export const exportedWalletIn = (hash: string): string | null => {
  const named = new URLSearchParams(hash.replace(/^#/, '')).get(OPENED_FOR)
  return named && ADDRESS.test(named) ? named : null
}

/**
 * The network whose wallet is exported. A Privy account has a wallet on each,
 * both from one seed. The export page shows the recovery phrase for the
 * Ethereum wallet, and that phrase restores the Bitcoin wallet too. For the
 * Bitcoin wallet it shows that wallet's private key alone.
 */
export type ExportNetwork = 'ethereum' | 'bitcoin'

/**
 * What the user asks to see: the account's recovery phrase, or the private
 * key of its Bitcoin wallet.
 */
export type ExportSecret = 'phrase' | 'key'

/**
 * The network of the wallet with this address. Settings and the export page
 * both ask here, so the page exports what Settings said it would. No wallet
 * is the page opened by its address alone, which exports the phrase.
 */
export const exportNetworkOf = (address?: string | null): ExportNetwork =>
  !address || /^0x/i.test(address) ? 'ethereum' : 'bitcoin'
