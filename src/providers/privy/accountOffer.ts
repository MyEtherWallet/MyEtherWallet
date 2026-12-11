/**
 * Parts of the Privy account that can be offered to users or held back. Each
 * is one answer here, so it is turned on or off in one place; the code behind
 * it stays in the tree either way. Kept apart from the modules that load the
 * Privy SDK so it can be asked anywhere.
 */

/**
 * Whether a user can add a passkey: the button in Settings › Login methods
 * and the prompt on Home. Off ("hide passkey and mfa integration for now",
 * 2026-12-11); it was on for one day. An account that already has a passkey
 * is still asked for it when its wallet signs.
 */
export const passkeysOffered = (): boolean => false

/**
 * Whether a user can add an authenticator app as a check on the wallet, in
 * Settings › Login methods. Off since 2026-12-11, with the passkeys. An
 * account that already has the check is still asked for it when its wallet
 * signs.
 */
export const authenticatorCheckOffered = (): boolean => false

/**
 * Whether a user can add a phone number, for a code by text message, as a
 * check on the wallet. Off since 2026-12-11, and it behaves as the
 * authenticator app does. Privy allows a text message as a check only while
 * it is not also a way to log in.
 */
export const smsCheckOffered = (): boolean => false

/**
 * Whether Settings shows "Login methods" to a connected Privy account: the
 * row, and the screen behind it (how the account logs in, its passkeys and
 * its code checks). Off since 2026-12-11, as it was from 2026-12-02 ("hide
 * the login methods tab") until the checks were turned on for a day. Off, an
 * account that already has a passkey or a code check has nowhere in the app
 * to see or remove it.
 */
export const loginMethodsOffered = (): boolean => false

/**
 * Whether Log in/Sign Up offers logging in with a passkey. Off since
 * 2026-12-11, with the passkeys. On, a passkey logs in to the account it was
 * added to, and never creates one.
 */
export const passkeyLoginOffered = (): boolean => false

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
