/**
 * Parts of the Privy account that can be offered to users or held back. Each
 * is one answer here, so it is turned on or off in one place; the code behind
 * it stays in the tree either way. Kept apart from the modules that load the
 * Privy SDK so it can be asked anywhere.
 */

/**
 * Whether a user can add a passkey: the button in Settings › Login methods
 * and the prompt on Home. On since 2026-12-10 ("enable passkey mfa"); it was
 * off by design's call of 2026-11-19. Off, an account that already has a
 * passkey still sees it, can remove it, and is still asked for it when its
 * wallet signs.
 */
export const passkeysOffered = (): boolean => true

/**
 * Whether a user can add an authenticator app as a check on the wallet, in
 * Settings › Login methods. On since 2026-12-10 ("enable passkey, sms, and
 * authenticator mfa"). Off, an account that already has the check still sees
 * it, can remove it, and is still asked for it when its wallet signs.
 */
export const authenticatorCheckOffered = (): boolean => true

/**
 * Whether a user can add a phone number, for a code by text message, as a
 * check on the wallet. On since 2026-12-10, and off it behaves as the
 * authenticator app does. Privy allows a text message as a check only while
 * it is not also a way to log in.
 */
export const smsCheckOffered = (): boolean => true

/**
 * Whether Settings shows "Login methods" to a connected Privy account: the
 * row, and the screen behind it (how the account logs in, its passkeys and
 * its code checks). On with the checks, which are added, listed and removed
 * there; it was off
 * from 2026-12-02 ("hide the login methods tab").
 */
export const loginMethodsOffered = (): boolean => true

/**
 * Whether Log in/Sign Up offers logging in with a passkey. On since
 * 2026-12-10 ("enable passkey logins but not for sign up"): a passkey logs in
 * to the account it was added to, and never creates one.
 */
export const passkeyLoginOffered = (): boolean => true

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
