/**
 * What Sentry may be given of the app's own data. Errors are reported for
 * every user, whatever their tracking choice, so nothing sent with one may
 * say who the user is: no email address, no Privy account.
 */

type StoreStates = Record<string, unknown>
type StoreState = Record<string, unknown>

const FILTERED = '[Filtered]'

/**
 * The fields of the auth store that go to Sentry: how far the login got and
 * by which method. Everything else in that store is the user's (email
 * address, Privy user record, passkeys, checks) or may quote it (the last
 * error). A list of what is kept, so a field the store gains later stays out
 * until it is added here.
 */
const AUTH_FIELDS_KEPT = ['status', 'loginMethod']

const asState = (value: unknown): StoreState | undefined =>
  typeof value === 'object' && value !== null
    ? (value as StoreState)
    : undefined

/**
 * The state of every store as Sentry gets it, with an event and after each
 * store action (`createSentryPiniaPlugin`'s `stateTransformer`).
 */
export const piniaStateForSentry = (state: StoreStates): StoreStates => {
  const sent: StoreStates = { ...state }

  const authStore = asState(state.authStore)
  if (authStore) {
    sent.authStore = Object.fromEntries(
      AUTH_FIELDS_KEPT.filter(field => field in authStore).map(field => [
        field,
        authStore[field],
      ]),
    )
  }

  // The live wallet instance holds provider and account internals (and
  // potentially sensitive material) that must never leave the client.
  const walletStore = asState(state.walletStore)
  if (walletStore && 'wallet' in walletStore) {
    sent.walletStore = { ...walletStore, wallet: FILTERED }
  }

  // Too large to send.
  if ('purchase' in state) sent.purchase = null
  const chainsStore = asState(state.chainsStore)
  if (chainsStore) {
    sent.chainsStore = { ...chainsStore, allChains: null, chains: null }
  }

  return sent
}

/**
 * Options of Sentry's Vue integration that decide what is sent with an error
 * thrown in a component. By default that includes the component's props, and
 * props carry what the user typed or is shown: the login screens are handed
 * the email address.
 */
export const VUE_ERROR_OPTIONS = { attachProps: false } as const
