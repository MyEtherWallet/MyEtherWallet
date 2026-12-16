import type { Storage } from '@privy-io/js-sdk-core'

/**
 * Privy storage adapter backed by `sessionStorage`, so a login belongs to one
 * tab: it survives the Google redirect and a reload, and is never shared with
 * another tab. Mirrors the SDK's own `LocalStorage` adapter (JSON values,
 * `undefined` for a missing key).
 */
export const tabStorage: Storage = {
  get: key => {
    const raw = sessionStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  },
  put: (key, value) =>
    value === undefined
      ? sessionStorage.removeItem(key)
      : sessionStorage.setItem(key, JSON.stringify(value)),
  del: key => sessionStorage.removeItem(key),
  getKeys: () => Object.keys(sessionStorage),
}

/**
 * Where the SDK keeps the state of the Google login it began in this tab,
 * until that login is completed. The name is the SDK's own and not part of
 * its public API; a test checks it against the installed SDK.
 */
export const OAUTH_STATE_KEY = 'privy:state_code'

/**
 * The state a reply from Google must carry to answer a login begun in this
 * tab, or undefined when none was begun (or storage cannot be read).
 */
export const startedOAuthState = (): string | undefined => {
  try {
    const state: unknown = tabStorage.get(OAUTH_STATE_KEY)
    return typeof state === 'string' && state ? state : undefined
  } catch {
    return undefined
  }
}

/**
 * Where the SDK keeps the tokens of a login. The names are the SDK's own and
 * not part of its public API; a test checks them against the installed SDK.
 */
const LOGIN_TOKEN_KEYS = ['privy:token', 'privy:refresh_token']

/**
 * Whether this tab holds the tokens of a Privy login. They may have run out:
 * only Privy can say whether the login is still valid. Without them there is
 * no login, and that is known at once, without loading the SDK.
 */
export const tabHoldsPrivyLogin = (): boolean => {
  try {
    return LOGIN_TOKEN_KEYS.some(key => sessionStorage.getItem(key) !== null)
  } catch {
    // Storage is blocked: nothing can be held.
    return false
  }
}

/** Every key the Privy SDK writes through the adapter starts with this. */
const STORAGE_PREFIX = 'privy:'

/**
 * Whether Privy has stored anything in this tab. Lets the app decide whether
 * a login could be there without loading the SDK to find out.
 */
export const tabHoldsPrivyData = (): boolean => {
  try {
    return Object.keys(sessionStorage).some(key =>
      key.startsWith(STORAGE_PREFIX),
    )
  } catch {
    // Storage is blocked: nothing can be held.
    return false
  }
}
