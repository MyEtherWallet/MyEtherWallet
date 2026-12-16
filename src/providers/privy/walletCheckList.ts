import type { PrivyUser } from './user'

/**
 * A check Privy asks for before the wallet is used (Privy's "MFA method"): a
 * passkey, a code from an authenticator app (`totp`), or a code sent by text
 * message (`sms`).
 */
export type WalletCheckMethod = 'passkey' | 'totp' | 'sms'
/** A check answered with a six-digit code. */
export type CodeCheckMethod = Exclude<WalletCheckMethod, 'passkey'>

/** The order the checks are offered in, whatever order Privy lists them in. */
const OFFER_ORDER: WalletCheckMethod[] = ['passkey', 'totp', 'sms']

/**
 * The checks this user has, among the ones the app can answer. Privy also
 * knows an email check; the app has no screen for it, so it is left out.
 */
export const walletChecksOf = (user: PrivyUser | null): WalletCheckMethod[] => {
  const enrolled = new Set<string>(
    (user?.mfa_methods ?? []).map(method => method.type),
  )
  return OFFER_ORDER.filter(method => enrolled.has(method))
}
