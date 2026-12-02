/**
 * Parts of the Privy account that are built and tested but not offered to
 * users yet, by design's call of 2026-11-19. Each is one answer here, so it
 * is turned on in one place; the code behind it stays in the tree. Kept apart
 * from the modules that load the Privy SDK so it can be asked anywhere.
 */

/**
 * Whether a user can add a passkey: the button in Settings › Login methods
 * and the prompt on Home. Off ("disable passkeys"). An account that already
 * has a passkey still sees it, can remove it, and is still asked for it when
 * its wallet signs.
 */
export const passkeysOffered = (): boolean => false

/**
 * Whether Settings shows "Login methods" to a connected Privy account: the
 * row, and the screen behind it (how the account logs in, and its passkeys).
 * Off ("hide the login methods tab", 2026-12-02): Settings renders neither.
 */
export const loginMethodsOffered = (): boolean => false

/**
 * Whether the account menu shows "Buy crypto" and "Deposit from wallet" to
 * an empty Privy wallet. Off ("don't update address dropdown for now").
 */
export const fundActionsOffered = (): boolean => false

/** A network, as far as offering the Privy wallet on it goes. */
export type PrivyNetwork = { type: string; name: string; chainID?: string }

/** The one Bitcoin-like network Privy's Bitcoin wallet is a wallet of. */
const BITCOIN_MAINNET = 'BITCOIN'

/**
 * Whether the Privy wallet (Google / email login) can be connected on this
 * network: every EVM network, and Bitcoin itself. Litecoin, Dogecoin and the
 * Bitcoin test network work like Bitcoin in the app, but Privy's Bitcoin
 * wallet is a Bitcoin mainnet one.
 */
export const privyWalletOffered = (
  chain: PrivyNetwork | null | undefined,
): chain is PrivyNetwork =>
  chain?.type === 'EVM' ||
  (chain?.type === 'BITCOIN' && chain.name === BITCOIN_MAINNET)
