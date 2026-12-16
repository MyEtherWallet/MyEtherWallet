/**
 * Shared values for the Google / email / passkey login flow (MEW-2289).
 * Timings live here in one place so design can tune them.
 */

/** How long "Connected to Google" / "Success!" / "Logged in" stays up before advancing. */
export const CONNECTED_HOLD_MS = 1200
/** Minimum time "Setting up your wallet…" shows, so it never flashes. */
export const WALLET_SETUP_MIN_MS = 800
/** How long the Google verification may take before it is called a timeout. */
export const GOOGLE_VERIFY_TIMEOUT_MS = 30_000
/**
 * The longest the view waits to learn whether a login in the tab is still
 * valid, before it shows the entry screen anyway. The wallets are behind that
 * screen, so a Privy that is slow to answer must not keep the user from them.
 */
export const EXISTING_LOGIN_CHECK_MS = 5000
/** Seconds before "Resend code" can be used again. */
export const RESEND_COOLDOWN_SECONDS = 30

/** sessionStorage key for the route to return to after the Google redirect. */
export const RETURN_TO_KEY = 'mew:auth:return_to'

/** Query parameters Privy adds to the callback URL after a Google login. */
export const OAUTH_CODE_PARAM = 'privy_oauth_code'
export const OAUTH_STATE_PARAM = 'privy_oauth_state'

/**
 * One state per screen of the flow; `existing_login` is the "Continue as"
 * prompt, and `checking` the wait before it: the tab may hold a login, and
 * Privy is being asked whether it is still valid.
 */
export type OnboardingState =
  | 'entry'
  | 'checking'
  | 'existing_login'
  | 'google.verifying'
  | 'google.connected'
  | 'email.code'
  | 'email.code.error'
  | 'email.code.success'
  | 'passkey.verifying'
  | 'passkey.connected'
  | 'wallet.setup'
  | 'account.ready'
  | 'done'
  | 'error'

/** What went wrong, for the generic error screen. */
export type OnboardingError =
  'google' | 'passkey' | 'timeout' | 'wallet' | 'storage' | 'generic'
