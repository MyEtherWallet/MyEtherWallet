import { defineStore } from 'pinia'
import { computed, ref, shallowRef, toRaw } from 'vue'
import { captureException } from '@sentry/vue'
import { analytics } from '@/analytics'
import {
  AccountSecurityEvent,
  OnboardingEvent,
  type PasskeySource,
} from '@/analytics/events'
import { WalletConfigType } from '@/modules/access/common/walletConfigs'
import type { WalletInterface } from '@/providers/common/walletInterface'
import PrivyWallet from '@/providers/ethereum/privyWallet'
import {
  privyWalletOffered,
  type PrivyNetwork,
} from '@/providers/privy/accountOffer'
import type { AuthenticatorSetup } from '@/providers/privy/codeChecks'
import type {
  WalletCheckOutcome,
  WalletCheckPrompt,
} from '@/providers/privy/mfaChallenge'
import type { PasskeyLoginProof } from '@/providers/privy/passkey'
import { passkeysOf } from '@/providers/privy/passkeyList'
import { phoneNumberOf } from '@/providers/privy/phoneNumber'
import {
  startedOAuthState,
  tabHoldsPrivyData,
  tabHoldsPrivyLogin,
} from '@/providers/privy/tabStorage'
import type { PrivySession, PrivyUser } from '@/providers/privy/user'
import {
  walletChecksOf,
  type CodeCheckMethod,
  type WalletCheckMethod,
} from '@/providers/privy/walletCheckList'
import { WalletType, type HexPrefixedString } from '@/providers/types'
import { ROUTES_AUTH } from '@/router/routeNames'
import { useChainsStore } from '@/stores/chainsStore'
import { usePrivyWalletsStore } from '@/stores/privyWalletsStore'
import { useWalletCheckStore } from '@/stores/walletCheckStore'
import { useWalletStore } from '@/stores/walletStore'
import {
  isSubscribedToEmailUpdates,
  subscribeToEmailUpdates,
  unsubscribeFromEmailUpdates,
} from '@/utils/emailUpdates'

export type AuthStatus = 'anonymous' | 'authenticated'
export type LoginMethod = 'google' | 'email'

/** Shown in the saved-address list and sent to analytics as the wallet name. */
const WALLET_NAME = 'Privy'
/** The longest a logout waits for the wallet iframe to forget a passkey check. */
const FORGET_CHECK_TIMEOUT_MS = 2000
/**
 * The same when a wallet is being connected. Longer: the iframe has only just
 * been mounted, and the wallet waits on it in any case.
 */
const FORGET_CHECK_AT_LOGIN_TIMEOUT_MS = 10_000
/** The app creates the wallet itself in the wallet-setup step, never at login. */
const NO_WALLET_AT_LOGIN = {
  embedded: { ethereum: { createOnLogin: 'off' } },
} as const

/**
 * The Privy SDK and everything built on it, loaded on first use so it stays
 * out of the startup bundle, and initialized before it is handed out.
 */
const importPrivy = async () => {
  const [client, users, bitcoin, iframe, passkey, mfa, codes] =
    await Promise.all([
      import('@/providers/privy/client'),
      import('@/providers/privy/user'),
      import('@/providers/privy/bitcoinWallet'),
      import('@/providers/privy/walletIframe'),
      import('@/providers/privy/passkey'),
      import('@/providers/privy/mfaChallenge'),
      import('@/providers/privy/codeChecks'),
    ])
  return {
    privy: client.privy,
    ready: client.privyReady,
    ...users,
    ...bitcoin,
    ...iframe,
    ...passkey,
    ...mfa,
    ...codes,
  }
}
type PrivyModules = Awaited<ReturnType<typeof importPrivy>>
/** The modules once loaded, for the parts that must not wait on a network call. */
let loadedModules: PrivyModules | undefined
/**
 * The one import of the modules, shared by every caller, overlapping ones
 * included. An import that failed is forgotten, so a later caller can retry.
 */
let importing: Promise<PrivyModules> | undefined
const importPrivyOnce = (): Promise<PrivyModules> => {
  importing ??= importPrivy().catch((error: unknown) => {
    importing = undefined
    throw error
  })
  return importing
}

const loadPrivy = async (): Promise<PrivyModules> => {
  loadedModules = await importPrivyOnce()
  await loadedModules.ready()
  // From here on Privy may hold a wallet request until the user passes their
  // check (a passkey, or a code); without an answer that request waits out a
  // five minute timeout.
  loadedModules.answerWalletChecks(countWalletCheck, WALLET_CHECK_PROMPT)
  return loadedModules
}

/**
 * Count how a wallet check ended. A check that ended before the user gave
 * any answer was the app's code prompt, so it counts as a code check.
 */
const countWalletCheck = (
  outcome: WalletCheckOutcome,
  method: WalletCheckMethod | null,
): void => {
  if (method === 'passkey') {
    void analytics.trackAccountSecurityEvent(
      {
        passed: AccountSecurityEvent.PASSKEY_CHECK_PASSED,
        failed: AccountSecurityEvent.PASSKEY_CHECK_FAILED,
        cancelled: AccountSecurityEvent.PASSKEY_CHECK_CANCELLED,
      }[outcome],
    )
    return
  }
  void analytics.trackAccountSecurityEvent(
    {
      passed: AccountSecurityEvent.CODE_CHECK_PASSED,
      failed: AccountSecurityEvent.CODE_CHECK_FAILED,
      cancelled: AccountSecurityEvent.CODE_CHECK_CANCELLED,
    }[outcome],
    method ? { method } : undefined,
  )
}

/**
 * The app's prompt for a check a code can answer, as Privy's check handler
 * takes it. The stores are looked up when a check comes, not when the SDK
 * loads.
 */
const WALLET_CHECK_PROMPT: WalletCheckPrompt = {
  methods: () => walletChecksOf(useAuthStore().user),
  ask: request => useWalletCheckStore().ask(request),
  close: () => useWalletCheckStore().close(),
}

/**
 * One of the user's embedded wallets, found or created, and not yet opened.
 * A login has an Ethereum wallet for the EVM networks and a Bitcoin wallet
 * for Bitcoin; which one is connected follows the network.
 */
type WalletToConnect = {
  /** The user as Privy has them now that the wallet exists. */
  account: PrivyUser
  address: string
  /** Build the app's wallet for it. Asked only once it may be handed out. */
  open: () => Promise<WalletInterface>
}

/** Whether `wallet` is the wallet of a Privy login, on whichever network. */
const isPrivyWallet = (wallet: unknown): boolean =>
  (wallet as Partial<WalletInterface> | null)?.getWalletType?.() ===
  WalletType.PRIVY

/**
 * Tell MEW's email service whether this account wants email updates: put its
 * address on the updates list, or take it off.
 *
 * @param address the login's email address
 * @param subscribed the choice made
 */
const saveEmailNotifications = async (
  address: string | null,
  subscribed: boolean,
): Promise<void> => {
  if (!address) throw new Error('The account has no email address')
  await (subscribed
    ? subscribeToEmailUpdates(address)
    : unsubscribeFromEmailUpdates(address))
}

const errorCode = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : 'unknown'
}

/**
 * Google / email login through Privy (MEW-2289), and logging in to such an
 * account with a passkey added to it.
 *
 * The login behaves like every other wallet connection: there is no separate
 * logout (the Privy wallet's `disconnect()` ends it), and after a reload the
 * wallet is watch-only. The login itself stays in the tab until then or until
 * the tab closes, so the user can be asked whether to continue with it; it is
 * never reused without that. The connect modal is a pure consumer of this
 * store.
 *
 * Until the page is reloaded the login also keeps the wallets it connected
 * (see `usePrivyWalletsStore`): viewing another saved address does not turn a
 * Privy wallet watch-only, and picking its address again gives it back.
 * Connecting another signing wallet does: the login then holds no wallet and
 * stays in the tab, to be continued with from the connect modal.
 */
export const useAuthStore = defineStore('authStore', () => {
  const status = ref<AuthStatus>('anonymous')
  const user = shallowRef<PrivyUser | null>(null)
  /** The logged-in user's email, shown in the header in place of the address. */
  const email = ref<string | null>(null)
  const walletAddress = ref<string | null>(null)
  /**
   * The address of the login's Ethereum wallet, or null while it has none.
   * The account's Recovery Phrase is handed out through that wallet, on the
   * wallet export page, so a Bitcoin connection asks for it by this address.
   */
  const ethereumAddress = ref<string | null>(null)
  /** Whether the logged-in user already has an embedded wallet. */
  const hasWallet = ref(false)
  /** Analytics only: the flow branches on `hasWallet`. */
  const isNew = ref(false)
  const loginMethod = ref<LoginMethod | null>(null)
  /**
   * Whether the account's address gets email updates: what the email service
   * holds for it, asked at login (see readEmailUpdates), then the choices made
   * in this login ("Get updates", the Settings switch). null = not known: the
   * service has not answered, or could not.
   */
  const emailOptIn = ref<boolean | null>(null)
  /**
   * The value of `emailOptIn` that is not waiting on the email service: what
   * the switch goes back to when a change cannot be saved.
   */
  let settledOptIn: boolean | null = null
  /**
   * Changes to email updates on their way to the service. They are sent one
   * after another: two at once could arrive in either order, and leave the
   * list saying the opposite of the switch.
   */
  let emailSaves: Promise<void> = Promise.resolve()
  /** Counts those changes, so a refused one knows whether a later one replaced it. */
  let emailChanges = 0
  /** Privy error code of the last failed step, for the screens to map. */
  const error = ref<string | null>(null)
  /**
   * The account's passkeys. A passkey is the second check Privy asks for
   * before the wallet signs or is exported. It also logs in to the account
   * (see `loginWithPasskey`).
   */
  const passkeys = computed(() => passkeysOf(user.value))
  /**
   * The checks Privy asks this account for before its wallet is used: a
   * passkey, a code from an authenticator app, a code sent by text message.
   */
  const walletChecks = computed(() => walletChecksOf(user.value))
  /** A passkey was just added and the user has not been told yet. */
  const passkeyAdded = ref(false)
  /**
   * Identifies the current login. Work that awaits compares it afterwards, so
   * nothing is applied to the store for a login that has ended meanwhile.
   */
  let loginEpoch = 0
  /**
   * Logouts that have begun and not finished. The tokens of the login they
   * end stay in the tab for a moment, so that login still looks alive.
   */
  let logoutsInFlight = 0

  const reset = (): void => {
    loginEpoch += 1
    usePrivyWalletsStore().clear()
    status.value = 'anonymous'
    user.value = null
    email.value = null
    walletAddress.value = null
    ethereumAddress.value = null
    hasWallet.value = false
    isNew.value = false
    loginMethod.value = null
    emailOptIn.value = null
    settledOptIn = null
    error.value = null
    passkeyAdded.value = false
  }

  /**
   * The login being completed, if any, as something to wait for.
   *
   * Privy cannot be told to call a login off, and its answer becomes the
   * tab's login whenever it comes: on top of a login made in the meantime,
   * whose wallet the user is by then using. So one login is completed at a
   * time. The next one waits for it, however it ends, and then ends what it
   * left in the tab like any other login found there (`dropExistingLogin`).
   */
  let completing: Promise<unknown> = Promise.resolve()
  const oneLoginAtATime = <T>(complete: () => Promise<T>): Promise<T> => {
    const mine = completing.then(complete)
    completing = mine.catch(() => undefined)
    return mine
  }

  /** Run a Privy step, recording its error code before rethrowing. */
  const attempt = async <T>(step: () => Promise<T>): Promise<T> => {
    error.value = null
    try {
      return await step()
    } catch (e) {
      error.value = errorCode(e)
      throw e
    }
  }

  /**
   * The Privy login still valid in this tab, if any. A tab that has not used
   * Privy answers without loading the SDK. `user.get()` throws when logged
   * out, so the access token is what tells a login from leftover data.
   *
   * A login that is being logged out is not one: neither when the logout
   * began before this was asked, nor when it began while Privy was answering.
   * Nothing is then built on a login that is about to be gone.
   */
  const liveLogin = async () => {
    if (logoutsInFlight > 0 || !tabHoldsPrivyData()) return null
    const epoch = loginEpoch
    const loaded = await loadPrivy()
    if (!(await loaded.privy.getAccessToken())) return null
    const current = await loaded.privy.user.get().then(
      result => result.user,
      () => null,
    )
    if (epoch !== loginEpoch) return null
    return { loaded, user: current }
  }

  /** Whether Privy asks this user for a second check before the wallet is used. */
  const hasWalletCheck = (account: PrivyUser): boolean =>
    account.mfa_methods.length > 0 ||
    passkeysOf(account).some(passkey => passkey.active)

  /**
   * Have the wallet iframe forget a passkey check this user has passed. Privy
   * keeps a passed check for a while on the device; left there, the next
   * login to the account from this browser could use the wallet without the
   * passkey. Never rejects and never waits longer than `timeoutMs`; resolves
   * whether the iframe confirmed it. A logout goes on either way, so that it
   * neither fails nor hangs; a connection does not (see `provisionWallet`).
   */
  const forgetPasskeyCheck = (
    userId: string,
    timeoutMs: number = FORGET_CHECK_TIMEOUT_MS,
  ): Promise<boolean> =>
    new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      const settle = (forgotten: boolean) => (): void => {
        clearTimeout(timer)
        resolve(forgotten)
      }
      if (!loadedModules) return settle(false)()
      void loadedModules.privy.mfa
        .clearMfa({ userId })
        .then(settle(true), settle(false))
    })

  /**
   * End the Privy login. This is the Privy wallet's `disconnect()`.
   *
   * The store forgets the login and the wallet iframe goes before Privy is
   * told. A logout that answers late therefore cannot wipe a login made in
   * the meantime. The SDK clears the local tokens before it contacts Privy,
   * so the login is gone even offline. No user id is passed to the SDK's
   * logout: with one it waits on the wallet iframe, up to fifteen seconds,
   * to clear the passkey check. For a user who has that check the iframe is
   * asked here instead, briefly, while it is still there.
   */
  const endLogin = async (): Promise<void> => {
    const checkedUser =
      user.value && hasWalletCheck(user.value) ? user.value.id : null
    reset()
    logoutsInFlight += 1
    try {
      if (checkedUser) await forgetPasskeyCheck(checkedUser)
      loadedModules?.teardownWalletIframe()
      const { privy } = await loadPrivy()
      await privy.auth.logout()
    } finally {
      logoutsInFlight -= 1
    }
  }

  /**
   * End the login and, if its wallet is the active one, leave it watch-only.
   *
   * Done only once the wallet is watch-only: what comes next (the next login
   * connecting its wallet, the address being deleted) must not have that
   * switch land on top of it. A switch that fails is not this caller's
   * failure, and the outcome of the logout is what is reported.
   *
   * "Its wallet" is the one connected as the logout begins. A wallet that
   * has taken its place by the time the logout is over, another login's
   * Privy wallet included, is not this login's to take away.
   */
  const dropLogin = async (): Promise<void> => {
    const walletStore = useWalletStore()
    // The store holds its wallet behind a reactive proxy: keep the wallet
    // itself, to compare with.
    const ownWallet = toRaw(walletStore.wallet)
    try {
      await endLogin()
    } finally {
      const stillConnected =
        isPrivyWallet(ownWallet) && toRaw(walletStore.wallet) === ownWallet
      if (stillConnected) {
        await walletStore.setWatchOnlyIfExist().catch(() => undefined)
      }
    }
  }

  /**
   * A request of the Privy wallet failed: say whether its login is gone, and
   * if so drop it, which leaves the wallet's address watch-only. An answer
   * Privy cannot give (offline) counts as "still there": a signing wallet is
   * not taken away on a guess.
   */
  const dropLoginIfLost = async (): Promise<boolean> => {
    try {
      const { privy } = await loadPrivy()
      if (await privy.getAccessToken()) return false
    } catch {
      return false
    }
    // The wallet is watch-only even when Privy could not be told.
    await dropLogin().catch(() => undefined)
    return true
  }

  /**
   * A new login never lands on top of an old one: the old one is ended first.
   *
   * Done as the new login is completed, not as it is begun. Asking for a code
   * or leaving for Google is not a login yet, and a user who goes no further
   * keeps the login they had.
   */
  const dropExistingLogin = async (): Promise<void> => {
    if (await liveLogin()) await dropLogin()
  }

  const applyUser = (loggedIn: PrivyUser, loaded: PrivyModules): void => {
    user.value = loggedIn
    email.value = loaded.primaryEmail(loggedIn) ?? null
    const ethereum = loaded.embeddedWallet(loggedIn)
    ethereumAddress.value = ethereum?.address ?? null
    // Either wallet makes an account that is set up: the other is made
    // behind the first connection (see `makeOtherWallet`).
    hasWallet.value =
      ethereum !== null || loaded.embeddedBitcoinWallet(loggedIn) !== null
    status.value = 'authenticated'
  }

  /**
   * Ask the email service whether this login's address gets email updates, so
   * that the Settings switch starts from what the list holds: a choice made
   * in an earlier login or on another device, or the website's own form.
   *
   * The login does not wait for the answer. The switch is off until it is in,
   * and stays off when the service cannot say, which is reported. An answer
   * is dropped when the login has ended meanwhile, and when a choice was made
   * in it meanwhile: the choice is newer than what the service knew.
   */
  const readEmailUpdates = (): void => {
    const address = email.value
    if (!address) return
    const epoch = loginEpoch
    const changes = emailChanges
    void isSubscribedToEmailUpdates(address).then(subscribed => {
      if (epoch !== loginEpoch || changes !== emailChanges) return
      emailOptIn.value = subscribed
      settledOptIn = subscribed
    }, captureException)
  }

  const applySession = (
    session: PrivySession,
    method: LoginMethod | null,
    loaded: PrivyModules,
  ): void => {
    applyUser(session.user, loaded)
    isNew.value = loaded.isNewUser(session)
    loginMethod.value = method
    readEmailUpdates()
  }

  /**
   * Prepare a Google login and return the URL to leave for; the browser
   * returns on the callback route. The caller navigates, so it can decide
   * not to when the user has closed the modal meanwhile.
   */
  const startGoogleLogin = (): Promise<string> =>
    attempt(async () => {
      const { privy } = await loadPrivy()
      const { url } = await privy.auth.oauth.generateURL(
        'google',
        `${window.location.origin}${ROUTES_AUTH.CALLBACK.PATH}`,
      )
      return url
    })

  /**
   * Finish a Google login with the code and state from the callback URL.
   *
   * A reply that answers no Google login begun in this tab is refused before
   * anything else is done. Privy refuses it as well, but is only asked once
   * the login still in the tab has been ended, and anyone can make a link to
   * the callback page.
   */
  const completeOAuth = (code: string, state: string): Promise<void> =>
    attempt(async () => {
      if (startedOAuthState() !== state) {
        throw Object.assign(
          new Error('The reply answers no Google login begun in this tab'),
          { code: 'pkce_state_code_mismatch' },
        )
      }
      await oneLoginAtATime(async () => {
        await dropExistingLogin()
        const loaded = await loadPrivy()
        const session = await loaded.privy.auth.oauth.loginWithCode(
          code,
          state,
          undefined,
          undefined,
          'login-or-sign-up',
          NO_WALLET_AT_LOGIN,
        )
        applySession(session, 'google', loaded)
      })
    })

  const sendEmailCode = (email: string): Promise<void> =>
    attempt(async () => {
      const { privy } = await loadPrivy()
      await privy.auth.email.sendCode(email)
    })

  const loginWithEmailCode = (email: string, otp: string): Promise<void> =>
    attempt(() =>
      oneLoginAtATime(async () => {
        await dropExistingLogin()
        const loaded = await loadPrivy()
        const session = await loaded.privy.auth.email.loginWithCode(
          email,
          otp,
          'login-or-sign-up',
          NO_WALLET_AT_LOGIN,
        )
        applySession(session, 'email', loaded)
      }),
    )

  /**
   * Log in with a passkey, to the account it was added to. A passkey never
   * creates an account: one that Privy does not know is refused.
   *
   * The browser's prompt comes first and changes nothing. Dismissing it
   * resolves `'cancelled'`, and a login still valid in the tab is kept. That
   * login is ended only once a passkey has been proven, right before the new
   * one is made.
   *
   * How the account logs in stays its email or Google login: the passkey is
   * listed with the account's passkeys.
   *
   * @param stillWanted asked once the user has answered the prompt; when the
   *   screen that asked is gone by then, nothing is done with the proof
   */
  const loginWithPasskey = (
    stillWanted: () => boolean = () => true,
  ): Promise<'logged_in' | 'cancelled'> =>
    attempt(async () => {
      const loaded = await loadPrivy()
      let proof: PasskeyLoginProof
      try {
        proof = await loaded.passkeyLoginProof()
      } catch (e) {
        if (e instanceof loaded.PasskeyCancelledError) return 'cancelled'
        throw e
      }
      if (!stillWanted()) return 'cancelled'
      // Not the browser's prompt above: that waits on the user, not on Privy.
      return oneLoginAtATime(async () => {
        await dropExistingLogin()
        const session = await loaded.privy.auth.passkey.loginWithPasskey(
          proof.assertion,
          proof.challenge,
          proof.relyingParty,
          NO_WALLET_AT_LOGIN,
        )
        applySession(session, loaded.loginMethodOf(session.user), loaded)
        return 'logged_in' as const
      })
    })

  /**
   * The user once they have an Ethereum wallet: as they are, or with the
   * wallet created for a user who has none.
   *
   * @param stopIfEnded throws once the login this is done for has ended
   */
  const withEthereumWallet = async (
    loaded: PrivyModules,
    signedIn: PrivyUser,
    stopIfEnded: () => void,
  ): Promise<PrivyUser> => {
    if (loaded.embeddedWallet(signedIn)) return signedIn
    const created = await loaded.privy.embeddedWallet.create({
      idempotencyKey: await loaded.walletIdempotencyKey(signedIn),
    })
    stopIfEnded()
    applyUser(created.user, loaded)
    return created.user
  }

  /**
   * The user's Ethereum wallet, created first for a user who has none.
   *
   * @param stopIfEnded throws once the login this is done for has ended
   */
  const ethereumWalletToConnect = async (
    loaded: PrivyModules,
    signedIn: PrivyUser,
    chainId: string,
    stopIfEnded: () => void,
  ): Promise<WalletToConnect> => {
    const account = await withEthereumWallet(loaded, signedIn, stopIfEnded)
    const input = loaded.walletProviderInput(account)
    if (!input) throw new Error('The embedded wallet was not created')
    const address = input.wallet.address as HexPrefixedString
    return {
      account,
      address,
      open: async () =>
        new PrivyWallet({
          provider:
            await loaded.privy.embeddedWallet.getEthereumProvider(input),
          address,
          chainId,
          logout: endLogin,
          loginLost: dropLoginIfLost,
        }),
    }
  }

  /**
   * The user once they have a Bitcoin wallet: as they are, or with the
   * wallet created for a user who has none.
   *
   * @param stopIfEnded throws once the login this is done for has ended
   */
  const withBitcoinWallet = async (
    loaded: PrivyModules,
    signedIn: PrivyUser,
    stopIfEnded: () => void,
  ): Promise<PrivyUser> => {
    if (loaded.embeddedBitcoinWallet(signedIn)) return signedIn
    await loaded.createBitcoinWallet(loaded.privy, signedIn)
    stopIfEnded()
    // Privy lists the new wallet among the user's accounts: read them again.
    const { user: withWallet } = await loaded.privy.user.get()
    stopIfEnded()
    applyUser(withWallet, loaded)
    return withWallet
  }

  /**
   * The user's Bitcoin wallet, created first for a user who has none. Privy
   * only signs with it: MEW's API builds and broadcasts the transactions, as
   * for every other Bitcoin wallet (see `PrivyBitcoinWallet`).
   *
   * It needs no Ethereum wallet to be made: a user who signs up on Bitcoin
   * gets this one first, and their Ethereum wallet behind it (see
   * `makeOtherWallet`). Privy makes both from the account's one seed.
   *
   * @param stopIfEnded throws once the login this is done for has ended
   */
  const bitcoinWalletToConnect = async (
    loaded: PrivyModules,
    signedIn: PrivyUser,
    chainName: string,
    stopIfEnded: () => void,
  ): Promise<WalletToConnect> => {
    const account = await withBitcoinWallet(loaded, signedIn, stopIfEnded)
    const bitcoin = loaded.embeddedBitcoinWallet(account)
    if (!bitcoin) throw new Error('The embedded wallet was not created')
    return {
      account,
      address: bitcoin.address,
      open: async () => {
        // The Bitcoin libraries are loaded for the users who need them.
        const { default: PrivyBitcoinWallet } =
          await import('@/providers/bitcoin/privyBitcoinWallet')
        return new PrivyBitcoinWallet({
          chainName,
          publicKey: bitcoin.publicKey,
          address: bitcoin.address,
          signHash: loaded.bitcoinHashSigner(loaded.privy, bitcoin.id),
          logout: endLogin,
          loginLost: dropLoginIfLost,
        })
      },
    }
  }

  /**
   * The wallet of this login on the other kind of network being made, as
   * something to wait for (see `makeOtherWallet`). Settles either way.
   */
  let makingOtherWallet: Promise<void> = Promise.resolve()

  /**
   * Make the account's wallet on the other kind of network, for an account
   * that has none: the Bitcoin wallet behind a connection on an EVM network,
   * the Ethereum wallet behind one on Bitcoin. An account then has both from
   * its first connection on, whichever network it signed up on.
   *
   * Privy makes the wallets of an account from one seed, so its Recovery
   * Phrase restores both; the phrase is handed out through the Ethereum
   * wallet, which is why a Bitcoin account needs that one too.
   *
   * Nothing waits for it and nothing fails with it: the wallet connected on
   * is in use by now. A wallet that could not be made is reported, and is
   * asked for again at the next connection.
   *
   * @param stopIfEnded throws once the login this is done for has ended
   * @param loginEnded whether that login has ended
   */
  const makeOtherWallet = (
    loaded: PrivyModules,
    account: PrivyUser,
    connectedOnBitcoin: boolean,
    stopIfEnded: () => void,
    loginEnded: () => boolean,
  ): void => {
    const make = connectedOnBitcoin ? withEthereumWallet : withBitcoinWallet
    makingOtherWallet = make(loaded, account, stopIfEnded).then(
      () => undefined,
      failure => {
        // A login that ended is not a failure to make the wallet.
        if (!loginEnded()) captureException(failure)
      },
    )
  }

  /**
   * A wallet connection failed, and Privy's wallet iframe may be why: one
   * that did not load, or stopped answering, fails every request after the
   * SDK has waited fifteen seconds on it, and nothing brings it back. The
   * failure does not say whether it was the iframe, so after any failure the
   * next connection starts the iframe afresh. A login that ends takes the
   * iframe away, and the next connection then mounts a new one.
   */
  let walletFrameSuspect = false
  const suspectWalletFrame = (failure: unknown): never => {
    walletFrameSuspect = true
    throw failure
  }

  /**
   * Connect the embedded wallet of a network, creating it first for a user
   * who has none: the Bitcoin wallet on Bitcoin, the Ethereum wallet on every
   * EVM network. The account's other wallet is made behind the connection,
   * for an account that has only one (see `makeOtherWallet`).
   *
   * Safe to retry. Privy is asked for the user before anything is created,
   * because a create whose answer was lost has still made the wallet, and the
   * create itself carries a key that makes repeating it harmless. A retry
   * starts the wallet iframe afresh (see `walletFrameSuspect`).
   *
   * @param chain network the wallet is connected on; defaults to the
   *   selected one
   */
  const provisionWallet = (chain?: PrivyNetwork): Promise<void> =>
    attempt(async () => {
      const epoch = loginEpoch
      const loginEnded = (): boolean => epoch !== loginEpoch
      const ended = () => new Error('The Privy login ended')
      const stopIfEnded = (): void => {
        if (loginEnded()) throw ended()
      }

      const loaded = await loadPrivy()
      // The wallet of the network may be the one an earlier connection is
      // still making in the background: it is waited for, not asked for a
      // second time while the first request is on its way.
      await makingOtherWallet
      if (!user.value || loginEnded()) throw ended()
      const network = chain ?? useChainsStore().selectedChain
      const onBitcoin = network?.type === 'BITCOIN'
      if (!privyWalletOffered(network) || (!onBitcoin && !network.chainID)) {
        throw new Error('No chain to connect the wallet on')
      }
      if (walletFrameSuspect) {
        walletFrameSuspect = false
        loaded.reloadWalletIframe()
      } else {
        loaded.mountWalletIframe()
      }

      const latest = await loaded.privy.user.get().then(
        result => result.user,
        () => null,
      )
      stopIfEnded()
      if (latest) applyUser(latest, loaded)

      const { account, address, open } = onBitcoin
        ? await bitcoinWalletToConnect(
            loaded,
            user.value,
            network.name,
            stopIfEnded,
          )
        : await ethereumWalletToConnect(
            loaded,
            user.value,
            String(network.chainID),
            stopIfEnded,
          )
      // Every connection starts with no passed check. A logout clears it too,
      // but a tab can be closed, or reloaded, without one: whoever logs in
      // next in this browser is asked for the passkey themselves. A clearing
      // that is not confirmed may have left that check standing, so no
      // wallet is handed out on it: the connection fails and can be retried.
      if (hasWalletCheck(account)) {
        const forgotten = await forgetPasskeyCheck(
          account.id,
          FORGET_CHECK_AT_LOGIN_TIMEOUT_MS,
        )
        stopIfEnded()
        if (!forgotten) {
          throw Object.assign(
            new Error('The passkey check could not be cleared'),
            { code: 'passkey_check_not_cleared' },
          )
        }
      }
      const wallet = await open()
      stopIfEnded()

      const walletStore = useWalletStore()
      await walletStore.setWallet(
        wallet,
        WALLET_NAME,
        WalletConfigType.SOFTWARE,
      )
      if (loginEnded()) {
        // The login was dropped while the wallet store was connecting: a
        // signing wallet must not outlive it.
        // The store holds its wallet behind a reactive proxy: compare the
        // wallet itself.
        if (toRaw(walletStore.wallet) === wallet) {
          walletStore.setWatchOnlyIfExist()
        }
        throw ended()
      }
      walletAddress.value = address
      hasWallet.value = true
      // Kept for as long as the login lasts (see `resumeWallet`).
      usePrivyWalletsStore().keep(address, wallet)
      makeOtherWallet(loaded, account, onBitcoin, stopIfEnded, loginEnded)
    }).catch(suspectWalletFrame)

  /**
   * A saved address is picked again: make the wallet this login connected
   * for it the wallet in use, on the network the user is now on. It is the
   * same wallet as before another address was viewed, so Privy is not asked
   * anything and nothing is asked of the user.
   *
   * Resolves whether that wallet is now the one in use. It is not when the
   * login holds no wallet for the address, on a network the Privy wallet is
   * not offered on, and when the login ended while the wallet store was
   * taking the wallet: the address is then left watch-only.
   */
  const resumeWallet = async (
    address: string,
    chain: PrivyNetwork | null | undefined,
  ): Promise<boolean> => {
    const wallet = usePrivyWalletsStore().walletOf(address)
    if (!wallet || !privyWalletOffered(chain)) return false
    const epoch = loginEpoch
    if (chain.type === 'EVM' && chain.chainID) {
      wallet.updateChainId(chain.chainID)
    }
    const walletStore = useWalletStore()
    await walletStore.setWallet(wallet, WALLET_NAME, WalletConfigType.SOFTWARE)
    if (epoch === loginEpoch) return true
    // A signing wallet must not outlive its login (see `provisionWallet`).
    if (toRaw(walletStore.wallet) === wallet) {
      await walletStore.setWatchOnlyIfExist()
    }
    return false
  }

  /**
   * Whether `findExistingLogin` could find a login, said at once and without
   * Privy: the tab holds a login's tokens and no logout is under way. "No" is
   * certain. "Yes" is for Privy to confirm, so a screen can wait for that
   * answer and not show something else in the meantime.
   */
  const mayHoldLogin = (): boolean =>
    logoutsInFlight === 0 && tabHoldsPrivyLogin()

  /** The email of a login still valid in this tab, to offer "Continue as". */
  const findExistingLogin = async (): Promise<{
    email: string | undefined
  } | null> => {
    const login = await liveLogin()
    if (!login?.user) return null
    return { email: login.loaded.primaryEmail(login.user) }
  }

  /** Reuse the login still valid in this tab. Only ever on the user's say-so. */
  const continueWithExistingLogin = (): Promise<void> =>
    attempt(() =>
      oneLoginAtATime(async () => {
        const login = await liveLogin()
        if (!login?.user) throw new Error('No Privy login to continue with')
        applyUser(login.user, login.loaded)
        isNew.value = false
        loginMethod.value = login.loaded.loginMethodOf(login.user)
        readEmailUpdates()
      }),
    )

  /** Drop the login still valid in this tab so another account can log in. */
  const useDifferentAccount = (): Promise<void> => attempt(dropLogin)

  /**
   * A saved Privy address is being deleted: end the login it belongs to, if
   * that login is still in this tab, the way disconnecting the wallet does.
   * The address may be the login's Ethereum wallet or its Bitcoin one. A
   * login for another Privy account is left alone, and a tab that has not
   * used Privy answers without loading the SDK. When the login's addresses
   * cannot be read, it is ended: deleting must not leave a login behind.
   *
   * An address whose wallet this login holds is the login's own without
   * asking Privy, which may no longer answer for a login that has run out.
   * This is also how such an address is disconnected from the address list
   * while another address is the one in view.
   */
  const endLoginFor = async (address: string): Promise<void> => {
    if (usePrivyWalletsStore().holds(address)) return dropLogin()
    const login = await liveLogin()
    if (!login) return
    const owned = [
      login.loaded.embeddedWallet(login.user)?.address,
      login.loaded.embeddedBitcoinWallet(login.user)?.address,
    ].filter(own => own !== undefined)
    const isOwn = owned.some(own => own.toLowerCase() === address.toLowerCase())
    if (owned.length > 0 && !isOwn) return
    await dropLogin()
  }

  /**
   * Take the user as Privy has them now, after a change to their passkeys.
   *
   * @param epoch the login the change was made under, read BEFORE the change
   *   was sent. A logout forgets the login at once while the tab still holds
   *   its tokens for a moment, so Privy would answer for a login that is
   *   over: nothing is asked or applied once that login has ended.
   */
  const refreshUser = async (
    loaded: PrivyModules,
    epoch: number,
  ): Promise<void> => {
    if (epoch !== loginEpoch) return
    const { user: latest } = await loaded.privy.user.get()
    if (epoch === loginEpoch) applyUser(latest, loaded)
  }

  /**
   * Make every passkey of the account the check. Privy takes the whole list
   * at once, so the ones already in use are named again with a new one.
   *
   * @param epoch the login this is done for (see refreshUser)
   * @throws when that login ended while Privy was answering, so the caller
   *   reports nothing as added
   */
  const enrollLinkedPasskeys = async (
    loaded: PrivyModules,
    epoch: number,
  ): Promise<void> => {
    await loaded.enrollPasskeys(
      passkeys.value.map(passkey => passkey.credentialId),
    )
    if (epoch !== loginEpoch) throw new Error('The Privy login ended')
    await refreshUser(loaded, epoch)
  }

  /**
   * Add a passkey: the user makes one on this device, and it joins the
   * account's passkeys as the check. Resolves `'cancelled'` when the user
   * dismisses the browser's prompt, which changes nothing.
   *
   * When the passkey is made but cannot be made the check, this rejects and
   * the passkey stays listed as not active; `activatePasskeys()` tries the
   * second half again.
   */
  const addPasskey = (source: PasskeySource): Promise<'added' | 'cancelled'> =>
    attempt(async () => {
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.PASSKEY_ADD_STARTED,
        { source },
      )
      try {
        const epoch = loginEpoch
        const loaded = await loadPrivy()
        if (!user.value) throw new Error('No Privy login to add a passkey to')
        let withPasskey: PrivyUser
        try {
          withPasskey = await loaded.linkPasskey()
        } catch (e) {
          if (e instanceof loaded.PasskeyCancelledError) return 'cancelled'
          throw e
        }
        if (epoch !== loginEpoch) throw new Error('The Privy login ended')
        applyUser(withPasskey, loaded)
        await enrollLinkedPasskeys(loaded, epoch)
        passkeyAdded.value = true
        void analytics.trackAccountSecurityEvent(
          AccountSecurityEvent.PASSKEY_ADD_SUCCEEDED,
          { source },
        )
        return 'added'
      } catch (e) {
        void analytics.trackAccountSecurityEvent(
          AccountSecurityEvent.PASSKEY_ADD_FAILED,
          { source, reason: errorCode(e) },
        )
        throw e
      }
    })

  /**
   * Make the linked passkeys the check, after an add that stopped half way.
   * This is what completes that add, so it ends the way an add does.
   */
  const activatePasskeys = (source: PasskeySource): Promise<void> =>
    attempt(async () => {
      const epoch = loginEpoch
      await enrollLinkedPasskeys(await loadPrivy(), epoch)
      passkeyAdded.value = true
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.PASSKEY_ADD_SUCCEEDED,
        { source },
      )
    })

  /**
   * Remove a passkey from the account. Privy asks for a passkey first.
   * Removing the last one turns the check off.
   */
  const removePasskey = (credentialId: string): Promise<void> =>
    attempt(async () => {
      const epoch = loginEpoch
      const loaded = await loadPrivy()
      await loaded.unlinkPasskey(credentialId)
      await refreshUser(loaded, epoch)
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.PASSKEY_REMOVED,
      )
    })

  /** Run the first or second half of adding a code check, counting a failure. */
  const addingCodeCheck = <T>(
    method: CodeCheckMethod,
    step: () => Promise<T>,
  ): Promise<T> =>
    attempt(async () => {
      try {
        return await step()
      } catch (e) {
        void analytics.trackAccountSecurityEvent(
          AccountSecurityEvent.CODE_CHECK_ADD_FAILED,
          { method, reason: errorCode(e) },
        )
        throw e
      }
    })

  /** What was typed as the phone number, as Privy takes it. */
  const phoneNumberTyped = (typed: string): string => {
    const phoneNumber = phoneNumberOf(typed)
    if (phoneNumber) return phoneNumber
    throw Object.assign(new Error('Not a phone number with a country code'), {
      code: 'invalid_phone_number',
    })
  }

  /**
   * Start adding a phone number as a check: Privy texts a code to it. An
   * account that has a check already is asked for it first.
   *
   * @param typed the number with its country code, however it is spaced
   */
  const beginSmsCheck = (typed: string): Promise<void> =>
    addingCodeCheck('sms', async () => {
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.CODE_CHECK_ADD_STARTED,
        { method: 'sms' },
      )
      const phoneNumber = phoneNumberTyped(typed)
      const loaded = await loadPrivy()
      if (!user.value) throw new Error('No Privy login to add a check to')
      await loaded.beginSmsCheck(phoneNumber)
    })

  /**
   * Start adding an authenticator app as a check: Privy makes a key for the
   * app to be set up with. The key is a secret: it is handed to the screen
   * that shows it and kept nowhere else.
   */
  const beginAuthenticatorCheck = (): Promise<AuthenticatorSetup> =>
    addingCodeCheck('totp', async () => {
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.CODE_CHECK_ADD_STARTED,
        { method: 'totp' },
      )
      const loaded = await loadPrivy()
      if (!user.value) throw new Error('No Privy login to add a check to')
      return loaded.beginAuthenticatorCheck()
    })

  /**
   * Finish adding a code check, with the code the user got: by text message
   * at the number being added, or from the authenticator app just set up.
   */
  const confirmCodeCheck = (
    check:
      | { method: 'sms'; phoneNumber: string; code: string }
      | { method: 'totp'; code: string },
  ): Promise<void> =>
    addingCodeCheck(check.method, async () => {
      const epoch = loginEpoch
      const loaded = await loadPrivy()
      if (check.method === 'sms') {
        await loaded.confirmSmsCheck(
          phoneNumberTyped(check.phoneNumber),
          check.code,
        )
      } else {
        await loaded.confirmAuthenticatorCheck(check.code)
      }
      if (epoch !== loginEpoch) throw new Error('The Privy login ended')
      await refreshUser(loaded, epoch)
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.CODE_CHECK_ADD_SUCCEEDED,
        { method: check.method },
      )
    })

  /** Remove a code check from the account. Privy asks for a check first. */
  const removeCodeCheck = (method: CodeCheckMethod): Promise<void> =>
    attempt(async () => {
      const epoch = loginEpoch
      const loaded = await loadPrivy()
      await loaded.removeCodeCheck(method)
      await refreshUser(loaded, epoch)
      void analytics.trackAccountSecurityEvent(
        AccountSecurityEvent.CODE_CHECK_REMOVED,
        { method },
      )
    })

  const acknowledgePasskeyAdded = (): void => {
    passkeyAdded.value = false
  }

  /**
   * Show a choice about email updates at once and send it to the email
   * service, after the changes made before it. A change the service refuses
   * is reported, the switch goes back to what the service has, and the
   * failure is passed on. A change made for a login that has since ended is
   * still sent, and no longer touches the store.
   */
  const changeEmailUpdates = (value: boolean): Promise<void> => {
    const epoch = loginEpoch
    const change = ++emailChanges
    const address = email.value
    emailOptIn.value = value
    const saved = emailSaves
      .then(() => saveEmailNotifications(address, value))
      .then(
        () => {
          if (epoch === loginEpoch) settledOptIn = value
        },
        (failure: unknown) => {
          captureException(failure)
          // A later change is the switch's value now: that one stays.
          if (epoch === loginEpoch && change === emailChanges) {
            emailOptIn.value = settledOptIn
          }
          throw failure
        },
      )
    emailSaves = saved.catch(() => {})
    return saved
  }

  /**
   * The "Get updates" / "Create account only" answer at account creation,
   * counted in analytics. "Get updates" puts the account's address on the
   * updates list. That is not waited for and its failure is not passed on:
   * creating the account does not depend on the mailing list. "Create account
   * only" sends nothing. It is not a request to leave the list, which the
   * address may be on from the website's own form: the switch then keeps
   * showing that it is.
   */
  const setOptIn = (value: boolean): void => {
    void analytics.trackOnboardingEvent(OnboardingEvent.OPT_IN, { value })
    if (value) changeEmailUpdates(true).catch(() => {})
  }

  /**
   * The "Email notifications" switch in Settings. It starts from what the
   * email service holds for the account's address and puts that address on
   * the updates list or takes it off.
   *
   * @throws when the change could not be saved; the switch is back by then
   */
  const setEmailNotifications = (value: boolean): Promise<void> =>
    changeEmailUpdates(value)

  return {
    status,
    user,
    email,
    walletAddress,
    ethereumAddress,
    hasWallet,
    isNew,
    loginMethod,
    emailOptIn,
    error,
    passkeys,
    passkeyAdded,
    addPasskey,
    activatePasskeys,
    removePasskey,
    acknowledgePasskeyAdded,
    walletChecks,
    beginSmsCheck,
    beginAuthenticatorCheck,
    confirmCodeCheck,
    removeCodeCheck,
    startGoogleLogin,
    completeOAuth,
    sendEmailCode,
    loginWithEmailCode,
    loginWithPasskey,
    provisionWallet,
    resumeWallet,
    mayHoldLogin,
    findExistingLogin,
    continueWithExistingLogin,
    useDifferentAccount,
    endLoginFor,
    setOptIn,
    setEmailNotifications,
  }
})
