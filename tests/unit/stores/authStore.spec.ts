import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'

const fake = vi.hoisted(() => ({
  privy: {
    getAccessToken: vi.fn(),
    user: { get: vi.fn() },
    auth: {
      logout: vi.fn(),
      email: { sendCode: vi.fn(), loginWithCode: vi.fn() },
      oauth: { generateURL: vi.fn(), loginWithCode: vi.fn() },
      passkey: { loginWithPasskey: vi.fn() },
    },
    embeddedWallet: { create: vi.fn(), getEthereumProvider: vi.fn() },
    mfa: { clearMfa: vi.fn() },
  },
  privyReady: vi.fn(),
  mountWalletIframe: vi.fn(),
  reloadWalletIframe: vi.fn(),
  teardownWalletIframe: vi.fn(),
  chain: {
    selectedChain: undefined as
      { chainID?: string; name: string; type: string } | undefined,
  },
  walletStore: {
    setWallet: vi.fn(),
    setWatchOnlyIfExist: vi.fn(),
    wallet: undefined as unknown,
  },
  trackOnboardingEvent: vi.fn(),
  trackAccountSecurityEvent: vi.fn(),
  linkPasskey: vi.fn(),
  passkeyLoginProof: vi.fn(),
  enrollPasskeys: vi.fn(),
  unlinkPasskey: vi.fn(),
  answerWalletChecks: vi.fn(),
  beginSmsCheck: vi.fn(),
  confirmSmsCheck: vi.fn(),
  beginAuthenticatorCheck: vi.fn(),
  confirmAuthenticatorCheck: vi.fn(),
  removeCodeCheck: vi.fn(),
  createBitcoinWallet: vi.fn(),
  bitcoinHashSigner: vi.fn(),
  subscribeToEmailUpdates: vi.fn(),
  unsubscribeFromEmailUpdates: vi.fn(),
  isSubscribedToEmailUpdates: vi.fn(),
  captureException: vi.fn(),
}))
/**
 * Stands in for the Privy Bitcoin wallet, keeping what the store built it
 * with. The real one does its elliptic curve work on Node Buffers, which the
 * library refuses under jsdom; it has its own spec, run under Node.
 */
const FakeBitcoinWallet = vi.hoisted(
  () =>
    class {
      constructor(
        readonly options: {
          chainName: string
          publicKey: string
          address: string
          signHash: unknown
          logout: () => Promise<void>
          loginLost: () => Promise<boolean>
        },
      ) {}
      getWalletType = () => 'PRIVY'
      getAddress = async () => this.options.address
      disconnect = () =>
        this.options.logout().then(
          () => true,
          () => false,
        )
    },
)
/** The error the passkey module raises for a dismissed browser prompt. */
class PasskeyCancelledError extends Error {}

vi.mock('@/providers/privy/client', () => ({
  privy: fake.privy,
  privyReady: fake.privyReady,
}))
vi.mock('@/providers/privy/walletIframe', () => ({
  mountWalletIframe: fake.mountWalletIframe,
  reloadWalletIframe: fake.reloadWalletIframe,
  teardownWalletIframe: fake.teardownWalletIframe,
}))
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: () => fake.walletStore,
}))
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: () => fake.chain,
}))
// Finding the wallet among the user's accounts is the real thing; the two
// calls that reach Privy are faked, and have their own spec.
vi.mock('@/providers/privy/bitcoinWallet', async orig => ({
  ...(await orig<typeof import('@/providers/privy/bitcoinWallet')>()),
  createBitcoinWallet: fake.createBitcoinWallet,
  bitcoinHashSigner: fake.bitcoinHashSigner,
}))
vi.mock('@/providers/bitcoin/privyBitcoinWallet', () => ({
  default: FakeBitcoinWallet,
}))
vi.mock('@/providers/privy/passkey', () => ({
  linkPasskey: fake.linkPasskey,
  passkeyLoginProof: fake.passkeyLoginProof,
  enrollPasskeys: fake.enrollPasskeys,
  unlinkPasskey: fake.unlinkPasskey,
  PasskeyCancelledError,
}))
vi.mock('@/providers/privy/mfaChallenge', () => ({
  answerWalletChecks: fake.answerWalletChecks,
}))
vi.mock('@/providers/privy/codeChecks', () => ({
  beginSmsCheck: fake.beginSmsCheck,
  confirmSmsCheck: fake.confirmSmsCheck,
  beginAuthenticatorCheck: fake.beginAuthenticatorCheck,
  confirmAuthenticatorCheck: fake.confirmAuthenticatorCheck,
  removeCodeCheck: fake.removeCodeCheck,
  sendSmsCheckCode: vi.fn(),
}))
// The requests to MEW's email service; they have their own spec.
vi.mock('@/utils/emailUpdates', () => ({
  subscribeToEmailUpdates: fake.subscribeToEmailUpdates,
  unsubscribeFromEmailUpdates: fake.unsubscribeFromEmailUpdates,
  isSubscribedToEmailUpdates: fake.isSubscribedToEmailUpdates,
}))
vi.mock('@sentry/vue', () => ({ captureException: fake.captureException }))
vi.mock('@/analytics', () => ({
  analytics: {
    trackOnboardingEvent: fake.trackOnboardingEvent,
    trackAccountSecurityEvent: fake.trackAccountSecurityEvent,
  },
}))
// The wallet configs reach the hardware-wallet SDK — unavailable under jsdom.
vi.mock('@/modules/access/common/walletConfigs', () => ({
  WalletConfigType: { SOFTWARE: 'software' },
}))

import { useWalletCheckStore } from '@/stores/walletCheckStore'
import { useAuthStore } from '@/stores/authStore'
import PrivyWallet from '@/providers/ethereum/privyWallet'

const ADDRESS = '0x1111111111111111111111111111111111111111'
const NO_WALLET_AT_LOGIN = { embedded: { ethereum: { createOnLogin: 'off' } } }

const emailAccount = { type: 'email', address: 'ada@example.com' }
const walletAccount = {
  type: 'wallet',
  id: 'w-1',
  address: ADDRESS,
  chain_id: 'eip155:1',
  chain_type: 'ethereum',
  connector_type: 'embedded',
  wallet_client: 'privy',
  wallet_client_type: 'privy',
  wallet_index: 0,
  delegated: false,
  imported: false,
  recovery_method: 'privy',
  user_can_sign: true,
}
const BITCOIN_ADDRESS = 'bc1qfm6x0yhghl5dy25hx5ygvfhc6x5k32d9hqfm5s'
const BITCOIN_PUBLIC_KEY =
  '034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa'
const bitcoinAccount = {
  ...walletAccount,
  id: 'btc-1',
  address: BITCOIN_ADDRESS,
  chain_id: 'bip122:000000000019d6689c085ae165831e93',
  chain_type: 'bitcoin-segwit',
  public_key: BITCOIN_PUBLIC_KEY,
  recovery_method: 'privy-v2',
}
const BITCOIN = { name: 'BITCOIN', type: 'BITCOIN' }
const userWith = (accounts: unknown[]) => ({
  id: 'did:privy:1',
  created_at: 1,
  linked_accounts: accounts,
  mfa_methods: [],
})
const passkeyAccount = (credentialId: string, enrolled: boolean) => ({
  type: 'passkey',
  credential_id: credentialId,
  enrolled_in_mfa: enrolled,
  authenticator_name: 'iCloud Keychain',
  created_with_device: 'Macintosh',
  first_verified_at: 1_794_000_000,
  latest_verified_at: 1_794_000_000,
  verified_at: 1_794_000_000,
})
const newUser = userWith([emailAccount])
const userWithWallet = userWith([emailAccount, walletAccount])
const userWithBitcoin = userWith([emailAccount, bitcoinAccount])
const userWithBoth = userWith([emailAccount, walletAccount, bitcoinAccount])

/** Put the tab in the state leaving for Google leaves behind. */
const leftForGoogle = (state = 'state-1') =>
  sessionStorage.setItem('privy:state_code', JSON.stringify(state))

/** Put the tab in the state a completed login leaves behind. */
const holdLogin = (user: unknown) => {
  sessionStorage.setItem('privy:token', '"tok"')
  fake.privy.getAccessToken.mockResolvedValue('tok')
  fake.privy.user.get.mockResolvedValue({ user })
}

/** A request to the email service that is answered when the test says so. */
const pendingRequest = () => {
  let accept!: () => void
  let refuse!: (error: Error) => void
  const promise = new Promise<void>((resolve, reject) => {
    accept = resolve
    refuse = reject
  })
  return { promise, accept, refuse }
}
/** The email service's word on an address, given when the test says so. */
const pendingStatus = () => {
  let answer!: (subscribed: boolean) => void
  let fail!: (error: Error) => void
  const promise = new Promise<boolean>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  return { promise, answer, fail }
}
/** What the email service answers a change it cannot make with. */
const REFUSED = new Error('Response status: 424')
/** Lets work that nobody awaits run to its end. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

const loggedInStore = async (user: unknown, isNew = false) => {
  fake.privy.auth.email.loginWithCode.mockResolvedValue({
    user,
    is_new_user: isNew,
  })
  const store = useAuthStore()
  await store.loginWithEmailCode('ada@example.com', '123456')
  return store
}

describe('authStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
    vi.clearAllMocks()
    fake.privyReady.mockResolvedValue(undefined)
    fake.privy.getAccessToken.mockResolvedValue(null)
    fake.privy.user.get.mockRejectedValue(
      Object.assign(new Error('No tokens found in storage'), {
        code: 'missing_or_invalid_token',
      }),
    )
    fake.privy.auth.logout.mockResolvedValue(undefined)
    fake.privy.mfa.clearMfa.mockResolvedValue({})
    fake.privy.auth.email.sendCode.mockResolvedValue({ success: true })
    fake.privy.auth.oauth.generateURL.mockResolvedValue({
      url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1',
    })
    fake.privy.embeddedWallet.getEthereumProvider.mockResolvedValue({
      request: vi.fn(),
    })
    fake.createBitcoinWallet.mockResolvedValue(undefined)
    fake.bitcoinHashSigner.mockReturnValue(async () => new Uint8Array(64))
    fake.subscribeToEmailUpdates.mockReset().mockResolvedValue(undefined)
    fake.unsubscribeFromEmailUpdates.mockReset().mockResolvedValue(undefined)
    // An address that is not on the updates list, unless the test says so.
    fake.isSubscribedToEmailUpdates.mockReset().mockResolvedValue(false)
    fake.walletStore.setWallet.mockResolvedValue(undefined)
    fake.walletStore.setWatchOnlyIfExist.mockResolvedValue(undefined)
    fake.walletStore.wallet = undefined
    fake.chain.selectedChain = { chainID: '1', name: 'ETHEREUM', type: 'EVM' }
  })

  afterEach(async () => {
    window.history.replaceState({}, '', '/')
    // A connection leaves work behind it: the account's other wallet is made
    // in the background, and its request is keyed by a hash the browser
    // computes off the main thread. Let that run to its end here, so that it
    // does not land on the next test's fakes.
    await crypto.subtle.digest('SHA-256', new Uint8Array(1))
    await settled()
  })

  describe('startGoogleLogin', () => {
    it('returns the Google login URL Privy gives for this app', async () => {
      const store = useAuthStore()

      const url = await store.startGoogleLogin()

      expect(fake.privy.auth.oauth.generateURL).toHaveBeenCalledWith(
        'google',
        `${window.location.origin}/auth/callback`,
      )
      expect(url).toBe('https://accounts.google.com/o/oauth2/v2/auth?x=1')
    })

    // Leaving for Google is not a login yet: the user may never come back
    // with one.
    it('leaves a login still valid in the tab alone', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().startGoogleLogin()

      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it('does not relabel a login in use as a Google one', async () => {
      holdLogin(userWithWallet)
      const store = useAuthStore()
      await store.continueWithExistingLogin()

      await store.startGoogleLogin()

      expect(store.loginMethod).toBe('email')
    })
  })

  describe('completeOAuth', () => {
    beforeEach(() => leftForGoogle('state-1'))

    it('logs out a login still valid in the tab before it completes the Google login', async () => {
      holdLogin(userWithWallet)
      fake.privy.auth.oauth.loginWithCode.mockResolvedValue({
        user: userWithWallet,
        is_new_user: false,
      })

      await useAuthStore().completeOAuth('code-1', 'state-1')

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.logout.mock.invocationCallOrder[0]).toBeLessThan(
        fake.privy.auth.oauth.loginWithCode.mock.invocationCallOrder[0],
      )
    })

    it('completes a Google login without creating a wallet at login', async () => {
      fake.privy.auth.oauth.loginWithCode.mockResolvedValue({
        user: userWithWallet,
        is_new_user: false,
      })
      const store = useAuthStore()

      await store.completeOAuth('code-1', 'state-1')

      expect(fake.privy.auth.oauth.loginWithCode).toHaveBeenCalledWith(
        'code-1',
        'state-1',
        undefined,
        undefined,
        'login-or-sign-up',
        NO_WALLET_AT_LOGIN,
      )
      expect(store.status).toBe('authenticated')
      expect(store.loginMethod).toBe('google')
      expect(store.hasWallet).toBe(true)
      expect(store.isNew).toBe(false)
    })

    it('records the error code of a failed Google login and stays logged out', async () => {
      fake.privy.auth.oauth.loginWithCode.mockRejectedValue(
        Object.assign(new Error('refused'), { code: 'invalid_data' }),
      )
      const store = useAuthStore()

      await expect(store.completeOAuth('code-1', 'state-1')).rejects.toThrow(
        'refused',
      )

      expect(store.error).toBe('invalid_data')
      expect(store.status).not.toBe('authenticated')
    })

    // Anyone can make a link to the callback page. One that answers no
    // Google login begun in this tab must not cost the user the login the
    // tab still holds: Privy refuses such a reply, but only once asked.
    describe('a reply that answers no Google login begun in this tab', () => {
      it.each([
        ['another state', () => leftForGoogle('state-1')],
        ['no login begun at all', () => sessionStorage.clear()],
      ])('ends no login and asks Privy nothing: %s', async (_case, arrange) => {
        arrange()
        holdLogin(userWithWallet)
        const store = useAuthStore()

        await expect(
          store.completeOAuth('code-x', 'state-of-a-stranger'),
        ).rejects.toThrow()

        expect(fake.privy.auth.logout).not.toHaveBeenCalled()
        expect(fake.privy.auth.oauth.loginWithCode).not.toHaveBeenCalled()
        expect(await store.findExistingLogin()).toEqual({
          email: 'ada@example.com',
        })
      })

      it('is recorded as the mismatch it is', async () => {
        const store = useAuthStore()

        await store
          .completeOAuth('code-x', 'state-of-a-stranger')
          .catch(() => undefined)

        expect(store.error).toBe('pkce_state_code_mismatch')
        expect(store.status).not.toBe('authenticated')
      })
    })
  })

  // Privy cannot be told to call a login off, and its answer becomes the
  // tab's login whenever it comes. An answer that came after a newer login
  // was made would replace that login in the tab, and with it the wallet the
  // user is by then using.
  describe('a login Privy has not answered yet', () => {
    const googleUser = userWith([
      { type: 'google_oauth', email: 'ada@gmail.example' },
      walletAccount,
    ])
    /** A Google login Privy has been asked for, answered when the test says so. */
    const stalledGoogleLogin = async () => {
      let answer!: () => void
      let refuse!: (error: Error) => void
      fake.privy.auth.oauth.loginWithCode.mockReturnValue(
        new Promise((resolve, reject) => {
          answer = () => {
            // Its tokens are the tab's from here on.
            holdLogin(googleUser)
            resolve({ user: googleUser, is_new_user: false })
          }
          refuse = reject
        }),
      )
      leftForGoogle('state-1')
      const store = useAuthStore()
      const login = store.completeOAuth('code-1', 'state-1')
      await vi.waitFor(() =>
        expect(fake.privy.auth.oauth.loginWithCode).toHaveBeenCalled(),
      )
      return { store, login, answer, refuse }
    }
    beforeEach(() => {
      fake.privy.auth.email.loginWithCode.mockResolvedValue({
        user: userWithWallet,
        is_new_user: false,
      })
    })

    it('keeps a later login waiting', async () => {
      const { store } = await stalledGoogleLogin()

      void store.loginWithEmailCode('ada@example.com', '123456')
      await settled()

      expect(fake.privy.auth.email.loginWithCode).not.toHaveBeenCalled()
    })

    it('is ended in the tab before the later login is made, which then stands', async () => {
      const { store, login, answer } = await stalledGoogleLogin()
      const later = store.loginWithEmailCode('ada@example.com', '123456')

      answer()
      await login
      await later

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.logout.mock.invocationCallOrder[0]).toBeLessThan(
        fake.privy.auth.email.loginWithCode.mock.invocationCallOrder[0],
      )
      expect(store.status).toBe('authenticated')
      expect(store.email).toBe('ada@example.com')
      expect(store.loginMethod).toBe('email')
    })

    // What the sign-in flow does with a Google login that answers after its
    // time was up: it drops it. The login made meanwhile is not what goes.
    it('can be dropped as it answers without taking the later login with it', async () => {
      const { store, login, answer } = await stalledGoogleLogin()
      const later = store.loginWithEmailCode('ada@example.com', '123456')

      answer()
      await login
      await store.useDifferentAccount()
      await later

      expect(store.status).toBe('authenticated')
      expect(store.email).toBe('ada@example.com')
    })

    it('does not hold the later login back once it has failed', async () => {
      const { store, login, refuse } = await stalledGoogleLogin()
      const later = store.loginWithEmailCode('ada@example.com', '123456')

      refuse(new Error('offline'))
      await login.catch(() => undefined)
      await later

      expect(store.status).toBe('authenticated')
      expect(store.email).toBe('ada@example.com')
    })

    it('keeps "Continue as" waiting too', async () => {
      const { store } = await stalledGoogleLogin()
      holdLogin(userWithWallet)

      void store.continueWithExistingLogin().catch(() => undefined)
      await settled()

      expect(store.status).not.toBe('authenticated')
    })

    it('keeps a passkey login waiting once the passkey is proven', async () => {
      fake.passkeyLoginProof.mockResolvedValue({
        assertion: { id: 'bmV3', rawId: 'bmV3', type: 'public-key' },
        challenge: 'bG9naW4',
        relyingParty: 'https://localhost:8080',
      })
      const { store } = await stalledGoogleLogin()

      void store.loginWithPasskey().catch(() => undefined)
      await settled()

      expect(fake.passkeyLoginProof).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.passkey.loginWithPasskey).not.toHaveBeenCalled()
    })

    it('does not keep a code from being sent, or Google from being left for', async () => {
      const { store } = await stalledGoogleLogin()

      await store.sendEmailCode('ada@example.com')
      await store.startGoogleLogin()

      expect(fake.privy.auth.email.sendCode).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.oauth.generateURL).toHaveBeenCalledTimes(1)
    })
  })

  describe('email login', () => {
    it('sends the confirmation code to the email address', async () => {
      const store = useAuthStore()

      await store.sendEmailCode('ada@example.com')

      expect(fake.privy.auth.email.sendCode).toHaveBeenCalledWith(
        'ada@example.com',
      )
    })

    // Asking for a code is not a login yet: the user may never enter it.
    it('leaves a login still valid in the tab alone when a code is asked for', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().sendEmailCode('grace@example.com')

      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it('does not relabel a login in use as an email one when a code is asked for', async () => {
      holdLogin(
        userWith([
          { type: 'google_oauth', email: 'ada@example.com', subject: 'g-1' },
          walletAccount,
        ]),
      )
      const store = useAuthStore()
      await store.continueWithExistingLogin()

      await store.sendEmailCode('grace@example.com')

      expect(store.loginMethod).toBe('google')
    })

    it('logs out a login still valid in the tab before it logs in with the code', async () => {
      holdLogin(userWithWallet)

      await loggedInStore(userWithWallet)

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.logout.mock.invocationCallOrder[0]).toBeLessThan(
        fake.privy.auth.email.loginWithCode.mock.invocationCallOrder[0],
      )
    })

    it('knows the user logged in by email once the code is accepted', async () => {
      const store = await loggedInStore(userWithWallet)

      expect(store.loginMethod).toBe('email')
    })

    it('logs in with the code and records a new user who has no wallet yet', async () => {
      const store = await loggedInStore(newUser, true)

      expect(fake.privy.auth.email.loginWithCode).toHaveBeenCalledWith(
        'ada@example.com',
        '123456',
        'login-or-sign-up',
        NO_WALLET_AT_LOGIN,
      )
      expect(store.status).toBe('authenticated')
      expect(store.hasWallet).toBe(false)
      expect(store.isNew).toBe(true)
    })

    it('knows the email of the logged-in user, and forgets it when the login ends', async () => {
      const store = await loggedInStore(userWithWallet)
      expect(store.email).toBe('ada@example.com')

      await store.useDifferentAccount()

      expect(store.email).toBeNull()
    })

    it('records the error code of a wrong confirmation code', async () => {
      fake.privy.auth.email.loginWithCode.mockRejectedValue(
        Object.assign(new Error('Invalid code'), {
          code: 'invalid_credentials',
        }),
      )
      const store = useAuthStore()

      await expect(
        store.loginWithEmailCode('ada@example.com', '000000'),
      ).rejects.toThrow('Invalid code')

      expect(store.error).toBe('invalid_credentials')
    })
  })

  describe('passkey login', () => {
    /** What the passkey module hands over once the user has proven a passkey. */
    const PROOF = {
      assertion: { id: 'bmV3', rawId: 'bmV3', type: 'public-key' },
      challenge: 'bG9naW4',
      relyingParty: 'https://localhost:8080',
    }
    const userWithPasskey = userWith([
      emailAccount,
      walletAccount,
      passkeyAccount('cred-a', true),
    ])

    beforeEach(() => {
      fake.passkeyLoginProof.mockReset().mockResolvedValue(PROOF)
      fake.privy.auth.passkey.loginWithPasskey.mockResolvedValue({
        user: userWithPasskey,
        is_new_user: false,
      })
    })

    it('logs in to the account the passkey belongs to, without creating a wallet at login', async () => {
      const store = useAuthStore()

      const outcome = await store.loginWithPasskey()

      expect(fake.privy.auth.passkey.loginWithPasskey).toHaveBeenCalledWith(
        PROOF.assertion,
        PROOF.challenge,
        PROOF.relyingParty,
        NO_WALLET_AT_LOGIN,
      )
      expect(outcome).toBe('logged_in')
      expect(store.status).toBe('authenticated')
      expect(store.hasWallet).toBe(true)
      expect(store.email).toBe('ada@example.com')
    })

    // The passkey is listed with the account's passkeys; "how you log in" in
    // Settings stays the email or Google login the account was made with.
    it('keeps naming the email login as how the account logs in', async () => {
      const store = useAuthStore()

      await store.loginWithPasskey()

      expect(store.loginMethod).toBe('email')
    })

    it('logs nobody in when the user dismisses the browser prompt', async () => {
      fake.passkeyLoginProof.mockRejectedValue(new PasskeyCancelledError())
      const store = useAuthStore()

      const outcome = await store.loginWithPasskey()

      expect(outcome).toBe('cancelled')
      expect(fake.privy.auth.passkey.loginWithPasskey).not.toHaveBeenCalled()
      expect(store.status).toBe('anonymous')
      expect(store.error).toBeNull()
    })

    it('leaves a login still valid in the tab alone when the prompt is dismissed', async () => {
      holdLogin(userWithWallet)
      fake.passkeyLoginProof.mockRejectedValue(new PasskeyCancelledError())

      await useAuthStore().loginWithPasskey()

      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it('logs out a login still valid in the tab once the passkey is proven, before it logs in', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().loginWithPasskey()

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      const loggedOut = fake.privy.auth.logout.mock.invocationCallOrder[0]
      expect(fake.passkeyLoginProof.mock.invocationCallOrder[0]).toBeLessThan(
        loggedOut,
      )
      expect(loggedOut).toBeLessThan(
        fake.privy.auth.passkey.loginWithPasskey.mock.invocationCallOrder[0],
      )
    })

    // The screen that asked was left while the browser's prompt was up.
    it('does nothing with a proof that is no longer wanted', async () => {
      holdLogin(userWithWallet)
      const store = useAuthStore()

      const outcome = await store.loginWithPasskey(() => false)

      expect(outcome).toBe('cancelled')
      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
      expect(fake.privy.auth.passkey.loginWithPasskey).not.toHaveBeenCalled()
    })

    it('records the error code when Privy refuses the passkey', async () => {
      fake.privy.auth.passkey.loginWithPasskey.mockRejectedValue(
        Object.assign(new Error('Unknown passkey'), {
          code: 'invalid_credentials',
        }),
      )
      const store = useAuthStore()

      await expect(store.loginWithPasskey()).rejects.toThrow('Unknown passkey')

      expect(store.error).toBe('invalid_credentials')
      expect(store.status).toBe('anonymous')
    })

    it('records the error code when the prompt itself fails', async () => {
      fake.passkeyLoginProof.mockRejectedValue(
        Object.assign(new Error('offline'), { code: 'network_error' }),
      )
      const store = useAuthStore()

      await expect(store.loginWithPasskey()).rejects.toThrow('offline')

      expect(store.error).toBe('network_error')
    })
  })

  describe('provisionWallet', () => {
    it('creates the embedded wallet for a user who has none and connects it', async () => {
      const store = await loggedInStore(newUser, true)
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithWallet,
      })

      await store.provisionWallet()

      expect(fake.mountWalletIframe).toHaveBeenCalled()
      expect(fake.privy.embeddedWallet.create).toHaveBeenCalledWith({
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
      const connected = fake.walletStore.setWallet.mock.calls[0][0]
      expect(connected).toBeInstanceOf(PrivyWallet)
      expect(await connected.getAddress()).toBe(ADDRESS)
      expect(store.walletAddress).toBe(ADDRESS)
      expect(store.hasWallet).toBe(true)
    })

    it('connects an existing wallet without creating another', async () => {
      const store = await loggedInStore(userWithWallet)

      await store.provisionWallet()

      expect(fake.privy.embeddedWallet.create).not.toHaveBeenCalled()
      expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
    })

    it('does not create a second wallet when retried after a failure', async () => {
      const store = await loggedInStore(newUser, true)
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithWallet,
      })
      fake.privy.embeddedWallet.getEthereumProvider.mockRejectedValueOnce(
        Object.assign(new Error('iframe blocked'), {
          code: 'embedded_wallet_webview_not_loaded',
        }),
      )

      await expect(store.provisionWallet()).rejects.toThrow('iframe blocked')
      await store.provisionWallet()

      expect(fake.privy.embeddedWallet.create).toHaveBeenCalledTimes(1)
      expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      expect(store.error).toBeNull()
    })

    // An iframe that did not load, or stopped answering, never recovers by
    // itself: every further try would wait on it and fail the same way.
    describe('after a connection that failed', () => {
      const failOnce = () =>
        fake.privy.embeddedWallet.getEthereumProvider.mockRejectedValueOnce(
          new Error('Embedded wallet WebView failed to become ready'),
        )

      it('starts the wallet iframe afresh for the next try', async () => {
        const store = await loggedInStore(userWithWallet)
        failOnce()
        await expect(store.provisionWallet()).rejects.toThrow()
        expect(fake.reloadWalletIframe).not.toHaveBeenCalled()

        await store.provisionWallet()

        expect(fake.reloadWalletIframe).toHaveBeenCalledTimes(1)
        expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      })

      it('starts it afresh before it asks the iframe for anything', async () => {
        const store = await loggedInStore(userWithWallet)
        failOnce()
        await expect(store.provisionWallet()).rejects.toThrow()

        await store.provisionWallet()

        expect(
          fake.reloadWalletIframe.mock.invocationCallOrder[0],
        ).toBeLessThan(
          fake.privy.embeddedWallet.getEthereumProvider.mock
            .invocationCallOrder[1],
        )
      })

      it('starts it afresh again when the next try fails too', async () => {
        const store = await loggedInStore(userWithWallet)
        failOnce()
        await expect(store.provisionWallet()).rejects.toThrow()
        failOnce()
        await expect(store.provisionWallet()).rejects.toThrow()

        await store.provisionWallet()

        expect(fake.reloadWalletIframe).toHaveBeenCalledTimes(2)
      })

      it('leaves the iframe alone once a connection has worked', async () => {
        const store = await loggedInStore(userWithWallet)
        failOnce()
        await expect(store.provisionWallet()).rejects.toThrow()
        await store.provisionWallet()

        await store.provisionWallet()

        expect(fake.reloadWalletIframe).toHaveBeenCalledTimes(1)
      })
    })

    it('leaves a working wallet iframe alone when the wallet is connected again', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()

      await store.provisionWallet()

      expect(fake.reloadWalletIframe).not.toHaveBeenCalled()
      expect(fake.mountWalletIframe).toHaveBeenCalledTimes(2)
    })

    it('gives the connected wallet a disconnect that ends the Privy login', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      const connected = fake.walletStore.setWallet.mock
        .calls[0][0] as PrivyWallet

      expect(await connected.disconnect()).toBe(true)

      // No user id: with one the SDK waits on the wallet iframe to clear MFA.
      expect(fake.privy.auth.logout).toHaveBeenCalledWith()
      expect(fake.teardownWalletIframe).toHaveBeenCalled()
      expect(store.status).toBe('anonymous')
      expect(store.user).toBeNull()
      expect(store.walletAddress).toBeNull()
    })

    it('asks Privy for the wallet before creating one, so a create that failed late is not repeated', async () => {
      const store = await loggedInStore(newUser, true)
      // The first create reaches Privy and makes the wallet, but its answer is lost.
      fake.privy.embeddedWallet.create.mockRejectedValueOnce(
        Object.assign(new Error('timeout'), {
          code: 'embedded_wallet_creation_error',
        }),
      )
      fake.privy.user.get
        .mockResolvedValueOnce({ user: newUser })
        .mockResolvedValue({ user: userWithWallet })

      await expect(store.provisionWallet()).rejects.toThrow('timeout')
      await store.provisionWallet()

      expect(fake.privy.embeddedWallet.create).toHaveBeenCalledTimes(1)
      expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
    })

    it('does not leave a signing wallet behind when the login ends while it connects', async () => {
      const store = await loggedInStore(userWithWallet)
      let finishConnect: () => void = () => undefined
      fake.walletStore.setWallet.mockImplementation(
        (wallet: unknown) =>
          new Promise<void>(resolve => {
            finishConnect = () => {
              // As the real store holds it: behind a reactive proxy.
              fake.walletStore.wallet = reactive(wallet as object)
              resolve()
            }
          }),
      )

      const connecting = store.provisionWallet()
      await vi.waitFor(() =>
        expect(fake.walletStore.setWallet).toHaveBeenCalled(),
      )
      await store.useDifferentAccount()
      finishConnect()

      await expect(connecting).rejects.toThrow()
      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalled()
      expect(store.walletAddress).toBeNull()
      expect(store.hasWallet).toBe(false)
    })

    describe('for a user whose wallet has a passkey check', () => {
      const protectedUser = userWith([
        emailAccount,
        walletAccount,
        passkeyAccount('cred-a', true),
      ])

      it('starts every connection with no passed check, before the wallet can be used', async () => {
        // A check passed earlier in this browser (a closed tab, a reload,
        // another login) must not carry over to whoever logs in now.
        const store = await loggedInStore(protectedUser)
        fake.privy.user.get.mockResolvedValue({ user: protectedUser })

        await store.provisionWallet()

        expect(fake.privy.mfa.clearMfa.mock.calls).toEqual([
          [{ userId: 'did:privy:1' }],
        ])
        expect(
          fake.privy.mfa.clearMfa.mock.invocationCallOrder[0],
        ).toBeLessThan(
          fake.privy.embeddedWallet.getEthereumProvider.mock
            .invocationCallOrder[0],
        )
      })

      // A check that may still stand is one the wallet would sign on: no
      // wallet is handed out unless the clearing is known to have happened.
      it('does not connect when the wallet does not answer the clearing', async () => {
        const store = await loggedInStore(protectedUser)
        fake.privy.user.get.mockResolvedValue({ user: protectedUser })
        fake.privy.mfa.clearMfa.mockReturnValue(new Promise(() => undefined))
        vi.useFakeTimers()
        try {
          const connecting = store.provisionWallet()
          const refused = expect(connecting).rejects.toThrow()
          await vi.advanceTimersByTimeAsync(10_000)
          await refused
        } finally {
          vi.useRealTimers()
        }

        expect(
          fake.privy.embeddedWallet.getEthereumProvider,
        ).not.toHaveBeenCalled()
        expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
        expect(store.error).toBe('passkey_check_not_cleared')
      })

      it('does not connect when the clearing fails', async () => {
        const store = await loggedInStore(protectedUser)
        fake.privy.user.get.mockResolvedValue({ user: protectedUser })
        fake.privy.mfa.clearMfa.mockRejectedValue(new Error('not loaded'))

        await expect(store.provisionWallet()).rejects.toThrow()

        expect(
          fake.privy.embeddedWallet.getEthereumProvider,
        ).not.toHaveBeenCalled()
        expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
      })

      it('connects on a later try, once the clearing is confirmed', async () => {
        const store = await loggedInStore(protectedUser)
        fake.privy.user.get.mockResolvedValue({ user: protectedUser })
        fake.privy.mfa.clearMfa.mockRejectedValueOnce(new Error('not loaded'))
        await expect(store.provisionWallet()).rejects.toThrow()

        await store.provisionWallet()

        expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      })
    })

    it('clears nothing when connecting a user with no passkey check', async () => {
      const store = await loggedInStore(userWithWallet)

      await store.provisionWallet()

      expect(fake.privy.mfa.clearMfa).not.toHaveBeenCalled()
    })

    it('refuses to connect when there is no chain to connect on', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.chain.selectedChain = undefined

      await expect(store.provisionWallet()).rejects.toThrow()
      expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
    })

    it('connects on the network it is given, whatever network the app is on', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.chain.selectedChain = BITCOIN

      await store.provisionWallet({
        chainID: '137',
        name: 'POLYGON',
        type: 'EVM',
      })

      const connected = fake.walletStore.setWallet.mock.calls[0][0]
      expect(connected).toBeInstanceOf(PrivyWallet)
      expect(connected.chainId).toBe('137')
    })

    it.each([
      ['Litecoin', { name: 'LITECOIN', type: 'BITCOIN' }],
      ['Solana', { name: 'SOLANA', type: 'SOLANA' }],
    ])(
      'refuses to connect on %s, which has no Privy wallet',
      async (_network, chain) => {
        const store = await loggedInStore(userWithBoth)

        await expect(store.provisionWallet(chain)).rejects.toThrow()

        expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
        expect(fake.createBitcoinWallet).not.toHaveBeenCalled()
        expect(fake.privy.embeddedWallet.create).not.toHaveBeenCalled()
      },
    )

    describe('on the Bitcoin network', () => {
      const connectedBitcoinWallet = () => {
        const [wallet] = fake.walletStore.setWallet.mock.calls[0]
        expect(wallet).toBeInstanceOf(FakeBitcoinWallet)
        return wallet as InstanceType<typeof FakeBitcoinWallet>
      }

      it("connects the user's Bitcoin wallet, built on the key and address Privy lists", async () => {
        const store = await loggedInStore(userWithBoth)

        await store.provisionWallet(BITCOIN)

        expect(fake.mountWalletIframe).toHaveBeenCalled()
        expect(fake.walletStore.setWallet).toHaveBeenCalledExactlyOnceWith(
          expect.any(FakeBitcoinWallet),
          'Privy',
          'software',
        )
        expect(connectedBitcoinWallet().options).toMatchObject({
          chainName: 'BITCOIN',
          publicKey: BITCOIN_PUBLIC_KEY,
          address: BITCOIN_ADDRESS,
        })
        expect(store.walletAddress).toBe(BITCOIN_ADDRESS)
        expect(store.hasWallet).toBe(true)
      })

      it('connects it when Bitcoin is the network the app is on and none is given', async () => {
        const store = await loggedInStore(userWithBoth)
        fake.chain.selectedChain = BITCOIN

        await store.provisionWallet()

        expect(connectedBitcoinWallet()).toBeInstanceOf(FakeBitcoinWallet)
      })

      it('has that wallet sign through Privy with the Bitcoin wallet, not the Ethereum one', async () => {
        const signHash = async () => new Uint8Array(64)
        fake.bitcoinHashSigner.mockReturnValue(signHash)
        const store = await loggedInStore(userWithBoth)

        await store.provisionWallet(BITCOIN)

        expect(fake.bitcoinHashSigner).toHaveBeenCalledExactlyOnceWith(
          fake.privy,
          'btc-1',
        )
        expect(connectedBitcoinWallet().options.signHash).toBe(signHash)
        expect(
          fake.privy.embeddedWallet.getEthereumProvider,
        ).not.toHaveBeenCalled()
      })

      it('does not create the Bitcoin wallet again for a user who has one', async () => {
        const store = await loggedInStore(userWithBitcoin)
        fake.privy.embeddedWallet.create.mockResolvedValue({
          user: userWithBoth,
        })

        await store.provisionWallet(BITCOIN)
        await settled()

        expect(fake.createBitcoinWallet).not.toHaveBeenCalled()
      })

      it('creates the Bitcoin wallet for a user who has only an Ethereum one, and connects it', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.privy.user.get
          .mockResolvedValueOnce({ user: userWithWallet })
          .mockResolvedValue({ user: userWithBoth })

        await store.provisionWallet(BITCOIN)

        // Asked for by its network alone: Privy makes it from the account's
        // seed without being told which wallet to derive it from.
        expect(fake.createBitcoinWallet).toHaveBeenCalledExactlyOnceWith(
          fake.privy,
          userWithWallet,
        )
        await settled()
        expect(fake.privy.embeddedWallet.create).not.toHaveBeenCalled()
        expect(connectedBitcoinWallet().options.address).toBe(BITCOIN_ADDRESS)
        expect(store.user).toEqual(userWithBoth)
      })

      // Someone who signs up on Bitcoin is connected with the Bitcoin
      // wallet without waiting for an Ethereum one: that one is made behind
      // the connection (see "the account's wallet on the other kind of
      // network").
      it('creates the Bitcoin wallet for a new user and connects it, with no Ethereum wallet needed first', async () => {
        const store = await loggedInStore(newUser, true)
        expect(store.hasWallet).toBe(false)
        fake.privy.user.get
          .mockResolvedValueOnce({ user: newUser })
          .mockResolvedValue({ user: userWithBitcoin })
        // The Ethereum wallet is never made in this test.
        fake.privy.embeddedWallet.create.mockReturnValue(new Promise(() => {}))

        await store.provisionWallet(BITCOIN)

        expect(fake.createBitcoinWallet).toHaveBeenCalledExactlyOnceWith(
          fake.privy,
          newUser,
        )
        expect(connectedBitcoinWallet().options.address).toBe(BITCOIN_ADDRESS)
        expect(store.hasWallet).toBe(true)
        expect(store.walletAddress).toBe(BITCOIN_ADDRESS)
      })

      it('makes the Bitcoin wallet whatever the Ethereum wallet is like', async () => {
        // A wallet with no id is not one Privy's wallet API can name. Nothing
        // is asked of it any more.
        const withUnnamedWallet = userWith([
          emailAccount,
          { ...walletAccount, id: null },
        ])
        const store = await loggedInStore(withUnnamedWallet)
        fake.privy.user.get
          .mockResolvedValueOnce({ user: withUnnamedWallet })
          .mockResolvedValue({ user: userWithBoth })

        await store.provisionWallet(BITCOIN)

        expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(1)
        expect(connectedBitcoinWallet().options.address).toBe(BITCOIN_ADDRESS)
      })

      it('creates it again for a new user when the first create failed, and a connection that failed makes no Ethereum wallet', async () => {
        const store = await loggedInStore(newUser, true)
        fake.createBitcoinWallet.mockRejectedValueOnce(new Error('timeout'))
        fake.privy.user.get
          .mockResolvedValueOnce({ user: newUser })
          .mockResolvedValueOnce({ user: newUser })
          .mockResolvedValue({ user: userWithBitcoin })

        await expect(store.provisionWallet(BITCOIN)).rejects.toThrow('timeout')
        await settled()
        expect(fake.privy.embeddedWallet.create).not.toHaveBeenCalled()
        await store.provisionWallet(BITCOIN)

        expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(2)
        expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      })

      it('asks Privy for the wallet before creating one, so a create that failed late is not repeated', async () => {
        const store = await loggedInStore(userWithWallet)
        // The first create reaches Privy and makes the wallet, but its answer is lost.
        fake.createBitcoinWallet.mockRejectedValueOnce(new Error('timeout'))
        fake.privy.user.get
          .mockResolvedValueOnce({ user: userWithWallet })
          .mockResolvedValue({ user: userWithBoth })

        await expect(store.provisionWallet(BITCOIN)).rejects.toThrow('timeout')
        await store.provisionWallet(BITCOIN)

        expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(1)
        expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      })

      it('does not connect when Privy still lists no Bitcoin wallet after the create', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.privy.user.get.mockResolvedValue({ user: userWithWallet })

        await expect(store.provisionWallet(BITCOIN)).rejects.toThrow()

        expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
      })

      it('gives the connected wallet a disconnect that ends the Privy login', async () => {
        const store = await loggedInStore(userWithBoth)
        await store.provisionWallet(BITCOIN)

        expect(await connectedBitcoinWallet().disconnect()).toBe(true)

        expect(fake.privy.auth.logout).toHaveBeenCalledWith()
        expect(store.status).toBe('anonymous')
        expect(store.walletAddress).toBeNull()
      })

      it('tells the wallet whether a failed request lost its login', async () => {
        const store = await loggedInStore(userWithBoth)
        await store.provisionWallet(BITCOIN)
        const wallet = connectedBitcoinWallet()
        fake.walletStore.wallet = wallet

        fake.privy.getAccessToken.mockResolvedValue('tok')
        expect(await wallet.options.loginLost()).toBe(false)
        expect(store.status).toBe('authenticated')

        fake.privy.getAccessToken.mockResolvedValue(null)
        expect(await wallet.options.loginLost()).toBe(true)
        expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
        expect(store.status).toBe('anonymous')
      })

      it('does not leave a signing wallet behind when the login ends while it connects', async () => {
        const store = await loggedInStore(userWithBoth)
        let finishConnect: () => void = () => undefined
        fake.walletStore.setWallet.mockImplementation(
          (wallet: unknown) =>
            new Promise<void>(resolve => {
              finishConnect = () => {
                fake.walletStore.wallet = reactive(wallet as object)
                resolve()
              }
            }),
        )

        const connecting = store.provisionWallet(BITCOIN)
        await vi.waitFor(() =>
          expect(fake.walletStore.setWallet).toHaveBeenCalled(),
        )
        await store.useDifferentAccount()
        finishConnect()

        await expect(connecting).rejects.toThrow()
        connectedBitcoinWallet()
        expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalled()
        expect(store.walletAddress).toBeNull()
      })

      it('starts the connection with no passed passkey check, for a user who has one', async () => {
        const store = await loggedInStore(
          userWith([
            emailAccount,
            walletAccount,
            bitcoinAccount,
            passkeyAccount('cred-1', true),
          ]),
        )

        await store.provisionWallet(BITCOIN)

        connectedBitcoinWallet()
        expect(fake.privy.mfa.clearMfa).toHaveBeenCalledWith({
          userId: 'did:privy:1',
        })
        expect(
          fake.privy.mfa.clearMfa.mock.invocationCallOrder[0],
        ).toBeLessThan(fake.walletStore.setWallet.mock.invocationCallOrder[0])
      })

      it('does not connect when that check could not be cleared', async () => {
        const store = await loggedInStore(
          userWith([
            emailAccount,
            bitcoinAccount,
            passkeyAccount('cred-1', true),
          ]),
        )
        fake.privy.mfa.clearMfa.mockRejectedValue(new Error('no answer'))

        await expect(store.provisionWallet(BITCOIN)).rejects.toMatchObject({
          code: 'passkey_check_not_cleared',
        })
        expect(fake.walletStore.setWallet).not.toHaveBeenCalled()
      })

      it('turns the Bitcoin wallet watch-only when another account is chosen', async () => {
        const store = await loggedInStore(userWithBoth)
        await store.provisionWallet(BITCOIN)
        fake.walletStore.wallet = connectedBitcoinWallet()

        await store.useDifferentAccount()

        expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
      })
    })
  })

  // Both wallets come from one seed, which the Recovery Phrase holds. An
  // account gets both, whichever network it was made on: the one it connects
  // with first, and the other one behind it.
  describe("the account's wallet on the other kind of network", () => {
    /** A create that is answered when the test says so. */
    const pendingCreate = () => {
      let finish!: () => void
      let fail!: (error: Error) => void
      const promise = new Promise<void>((resolve, reject) => {
        finish = resolve
        fail = reject
      })
      return { promise, finish, fail }
    }

    it('is the Bitcoin wallet, made too for a user who connects on an EVM network', async () => {
      const store = await loggedInStore(newUser, true)
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithWallet,
      })
      fake.privy.user.get
        .mockResolvedValueOnce({ user: newUser })
        .mockResolvedValue({ user: userWithBoth })

      await store.provisionWallet()
      await settled()

      expect(fake.createBitcoinWallet).toHaveBeenCalledExactlyOnceWith(
        fake.privy,
        userWithWallet,
      )
      expect(store.user).toEqual(userWithBoth)
      // The wallet in use is still the one of the network connected on.
      expect(fake.walletStore.setWallet).toHaveBeenCalledExactlyOnceWith(
        expect.any(PrivyWallet),
        'Privy',
        'software',
      )
      expect(store.walletAddress).toBe(ADDRESS)
    })

    it('is the Ethereum wallet, made too for a user who connects on Bitcoin', async () => {
      const store = await loggedInStore(newUser, true)
      fake.privy.user.get
        .mockResolvedValueOnce({ user: newUser })
        .mockResolvedValue({ user: userWithBitcoin })
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithBoth,
      })

      await store.provisionWallet(BITCOIN)
      await settled()

      expect(fake.privy.embeddedWallet.create).toHaveBeenCalledExactlyOnceWith({
        idempotencyKey: expect.stringMatching(/^[0-9a-f]{64}$/),
      })
      expect(store.user).toEqual(userWithBoth)
      expect(fake.walletStore.setWallet).toHaveBeenCalledExactlyOnceWith(
        expect.any(FakeBitcoinWallet),
        'Privy',
        'software',
      )
      expect(store.walletAddress).toBe(BITCOIN_ADDRESS)
    })

    it('is made after the wallet connected on, never before it', async () => {
      const store = await loggedInStore(newUser, true)
      fake.privy.user.get
        .mockResolvedValueOnce({ user: newUser })
        .mockResolvedValue({ user: userWithBitcoin })
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithBoth,
      })

      await store.provisionWallet(BITCOIN)
      await settled()

      expect(fake.createBitcoinWallet.mock.invocationCallOrder[0]).toBeLessThan(
        fake.privy.embeddedWallet.create.mock.invocationCallOrder[0],
      )
      expect(
        fake.walletStore.setWallet.mock.invocationCallOrder[0],
      ).toBeLessThan(
        fake.privy.embeddedWallet.create.mock.invocationCallOrder[0],
      )
    })

    it('is not waited for: the wallet is connected while the other is still being made', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
      const making = pendingCreate()
      fake.createBitcoinWallet.mockReturnValue(making.promise)

      await store.provisionWallet()

      expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      expect(store.walletAddress).toBe(ADDRESS)
      making.finish()
    })

    it('is not made again for an account that has both', async () => {
      const store = await loggedInStore(userWithBoth)
      fake.privy.user.get.mockResolvedValue({ user: userWithBoth })

      await store.provisionWallet()
      await store.provisionWallet(BITCOIN)
      await settled()

      expect(fake.createBitcoinWallet).not.toHaveBeenCalled()
      expect(fake.privy.embeddedWallet.create).not.toHaveBeenCalled()
    })

    describe('when it cannot be made', () => {
      const failure = new Error('wallet api is down')

      it('leaves the connection as it is, and reports the failure', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
        fake.createBitcoinWallet.mockRejectedValue(failure)

        await store.provisionWallet()
        await settled()

        expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
        expect(store.walletAddress).toBe(ADDRESS)
        expect(store.error).toBeNull()
        expect(fake.captureException).toHaveBeenCalledExactlyOnceWith(failure)
      })

      // Only a connection that failed starts the wallet iframe afresh.
      it('does not make the next connection start the wallet iframe afresh', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
        fake.createBitcoinWallet.mockRejectedValueOnce(failure)

        await store.provisionWallet()
        await settled()
        await store.provisionWallet()

        expect(fake.reloadWalletIframe).not.toHaveBeenCalled()
      })

      it('is tried again at the next connection', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
        fake.createBitcoinWallet.mockRejectedValueOnce(failure)

        await store.provisionWallet()
        await settled()
        fake.privy.user.get
          .mockResolvedValueOnce({ user: userWithWallet })
          .mockResolvedValue({ user: userWithBoth })
        await store.provisionWallet()
        await settled()

        expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(2)
        expect(store.user).toEqual(userWithBoth)
      })
    })

    it('changes nothing for a login that ended while it was being made', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
      const making = pendingCreate()
      fake.createBitcoinWallet.mockReturnValue(making.promise)
      await store.provisionWallet()

      await store.useDifferentAccount()
      fake.privy.user.get.mockClear()
      making.finish()
      await settled()

      expect(store.status).toBe('anonymous')
      expect(store.user).toBeNull()
      expect(fake.privy.user.get).not.toHaveBeenCalled()
      expect(fake.captureException).not.toHaveBeenCalled()
    })

    // The wallet is made, and Privy is being asked for the user who now has
    // it, when the login ends: that answer belongs to nobody.
    it('changes nothing for a login that ended while the new wallet was being read back', async () => {
      const store = await loggedInStore(userWithWallet)
      let answer!: (result: { user: typeof userWithBoth }) => void
      fake.privy.user.get
        .mockResolvedValueOnce({ user: userWithWallet })
        .mockReturnValueOnce(new Promise(resolve => (answer = resolve)))
      await store.provisionWallet()
      await vi.waitFor(() =>
        expect(fake.privy.user.get).toHaveBeenCalledTimes(2),
      )

      await store.useDifferentAccount()
      answer({ user: userWithBoth })
      await settled()

      expect(store.status).toBe('anonymous')
      expect(store.user).toBeNull()
      expect(store.ethereumAddress).toBeNull()
      expect(fake.captureException).not.toHaveBeenCalled()
    })

    // The user goes to the other network while its wallet is still being
    // made: it is waited for and connected, not asked for a second time.
    it('is waited for by a connection on its own network, and not asked for twice', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
      const making = pendingCreate()
      fake.createBitcoinWallet.mockReturnValue(making.promise)
      await store.provisionWallet()
      await vi.waitFor(() =>
        expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(1),
      )

      const connecting = store.provisionWallet(BITCOIN)
      await settled()
      expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(1)
      expect(fake.walletStore.setWallet).toHaveBeenCalledTimes(1)
      fake.privy.user.get.mockResolvedValue({ user: userWithBoth })
      making.finish()
      await connecting

      expect(fake.createBitcoinWallet).toHaveBeenCalledTimes(1)
      expect(fake.walletStore.setWallet.mock.calls[1][0]).toBeInstanceOf(
        FakeBitcoinWallet,
      )
      expect(store.walletAddress).toBe(BITCOIN_ADDRESS)
    })
  })

  // The Recovery Phrase is handed out through the Ethereum wallet, on the
  // wallet export page: a Bitcoin connection needs to know that wallet.
  describe("the address of the login's Ethereum wallet", () => {
    it('is known from the login on, whichever wallet is then connected', async () => {
      const store = await loggedInStore(userWithBoth)

      expect(store.ethereumAddress).toBe(ADDRESS)
    })

    it('is not known for an account that has no Ethereum wallet yet', async () => {
      const store = await loggedInStore(userWithBitcoin)

      expect(store.ethereumAddress).toBeNull()
    })

    it('is known once that wallet has been made behind a Bitcoin connection', async () => {
      const store = await loggedInStore(userWithBitcoin)
      fake.privy.user.get.mockResolvedValue({ user: userWithBitcoin })
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithBoth,
      })

      await store.provisionWallet(BITCOIN)
      await settled()

      expect(store.ethereumAddress).toBe(ADDRESS)
    })

    it('is forgotten with the login', async () => {
      const store = await loggedInStore(userWithBoth)

      await store.useDifferentAccount()

      expect(store.ethereumAddress).toBeNull()
    })
  })

  describe('a user who has only a Bitcoin wallet', () => {
    it('counts as having a wallet at login, so the account is not set up a second time', async () => {
      const store = await loggedInStore(userWithBitcoin)

      expect(store.hasWallet).toBe(true)
    })

    it('gets the Ethereum wallet made when connecting on an EVM network', async () => {
      const store = await loggedInStore(userWithBitcoin)
      fake.privy.embeddedWallet.create.mockResolvedValue({
        user: userWithBoth,
      })

      await store.provisionWallet()
      await settled()

      expect(fake.privy.embeddedWallet.create).toHaveBeenCalledTimes(1)
      expect(fake.createBitcoinWallet).not.toHaveBeenCalled()
      expect(fake.walletStore.setWallet.mock.calls[0][0]).toBeInstanceOf(
        PrivyWallet,
      )
    })
  })

  describe('ending a login', () => {
    it('does not wipe a login made while the logout was still in flight', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      const connected = fake.walletStore.setWallet.mock
        .calls[0][0] as PrivyWallet
      let finishLogout: () => void = () => undefined
      fake.privy.auth.logout.mockImplementation(
        () => new Promise<void>(resolve => (finishLogout = resolve)),
      )

      const disconnecting = connected.disconnect()
      await vi.waitFor(() => expect(fake.privy.auth.logout).toHaveBeenCalled())
      await store.loginWithEmailCode('ada@example.com', '654321')
      finishLogout()
      await disconnecting

      expect(store.status).toBe('authenticated')
      expect(store.user).not.toBeNull()
    })

    it('turns an active Privy wallet watch-only when another account is chosen', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      fake.walletStore.wallet = fake.walletStore.setWallet.mock.calls[0][0]

      await store.useDifferentAccount()

      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
    })

    it('still turns it watch-only when the logout fails', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      fake.walletStore.wallet = fake.walletStore.setWallet.mock.calls[0][0]
      fake.privy.auth.logout.mockRejectedValue(new Error('offline'))

      await expect(store.useDifferentAccount()).rejects.toThrow('offline')

      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
    })

    describe('with its wallet as the connected one', () => {
      const connectedStore = async () => {
        const store = await loggedInStore(userWithWallet)
        await store.provisionWallet()
        holdLogin(userWithWallet)
        fake.walletStore.wallet = fake.walletStore.setWallet.mock.calls[0][0]
        return store
      }

      it('has the wallet watch-only before the next login takes its first step', async () => {
        // A switch still under way when the next login connects its wallet
        // would land on top of that wallet.
        const store = await connectedStore()
        let finishSwitch: () => void = () => undefined
        fake.walletStore.setWatchOnlyIfExist.mockImplementation(
          () => new Promise<void>(resolve => (finishSwitch = resolve)),
        )

        // The first login in this test has used the code check once.
        const loggingIn = store.loginWithEmailCode(
          'grace@example.com',
          '654321',
        )
        await vi.waitFor(() =>
          expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalled(),
        )
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(fake.privy.auth.email.loginWithCode).toHaveBeenCalledTimes(1)

        finishSwitch()
        await loggingIn
        expect(fake.privy.auth.email.loginWithCode).toHaveBeenCalledTimes(2)
      })

      it('leaves alone a wallet that took its place while the logout was on its way', async () => {
        // Another login connected meanwhile: that wallet is not this login's.
        const store = await connectedStore()
        let finishLogout: () => void = () => undefined
        fake.privy.auth.logout.mockImplementation(
          () => new Promise<void>(resolve => (finishLogout = resolve)),
        )

        const dropping = store.useDifferentAccount()
        await vi.waitFor(() =>
          expect(fake.privy.auth.logout).toHaveBeenCalled(),
        )
        fake.walletStore.wallet = new PrivyWallet({
          provider: { request: vi.fn() },
          address: ADDRESS,
          chainId: '1',
          logout: async () => undefined,
          loginLost: async () => false,
        })
        finishLogout()
        await dropping

        expect(fake.walletStore.setWatchOnlyIfExist).not.toHaveBeenCalled()
      })

      it('does not fail the next login when the switch to watch-only does', async () => {
        const store = await connectedStore()
        fake.walletStore.setWatchOnlyIfExist.mockRejectedValue(
          new Error('could not restore'),
        )

        await store.loginWithEmailCode('grace@example.com', '654321')

        // Once for the first login in this test, once for this one.
        expect(fake.privy.auth.email.loginWithCode).toHaveBeenCalledTimes(2)
        expect(store.status).toBe('authenticated')
      })
    })

    describe('for a user whose wallet has a passkey check', () => {
      const protectedUser = userWith([
        emailAccount,
        walletAccount,
        passkeyAccount('cred-a', true),
      ])
      const connect = async () => {
        const store = await loggedInStore(protectedUser)
        fake.privy.user.get.mockResolvedValue({ user: protectedUser })
        await store.provisionWallet()
        // Connecting clears a passed check too; these tests are about logout.
        fake.privy.mfa.clearMfa.mockClear()
        return fake.walletStore.setWallet.mock.calls[0][0] as PrivyWallet
      }

      it('has the wallet forget a check it has passed, so the next login on this device is asked again', async () => {
        const connected = await connect()

        await connected.disconnect()

        expect(fake.privy.mfa.clearMfa.mock.calls).toEqual([
          [{ userId: 'did:privy:1' }],
        ])
        // It is the wallet iframe that forgets: it must still be there.
        expect(
          fake.privy.mfa.clearMfa.mock.invocationCallOrder[0],
        ).toBeLessThan(fake.teardownWalletIframe.mock.invocationCallOrder[0])
        expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      })

      it('logs out all the same when the wallet cannot forget it', async () => {
        const connected = await connect()
        fake.privy.mfa.clearMfa.mockRejectedValue(new Error('not loaded'))

        await connected.disconnect()

        expect(fake.teardownWalletIframe).toHaveBeenCalledTimes(1)
        expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      })

      it('does not wait long on a wallet that does not answer', async () => {
        const connected = await connect()
        fake.privy.mfa.clearMfa.mockReturnValue(new Promise(() => undefined))
        vi.useFakeTimers()
        try {
          const disconnecting = connected.disconnect()
          await vi.advanceTimersByTimeAsync(2000)
          await disconnecting
        } finally {
          vi.useRealTimers()
        }

        expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      })
    })

    it('asks nothing of the wallet when the user has no passkey check', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: userWithWallet })
      await store.provisionWallet()
      const connected = fake.walletStore.setWallet.mock
        .calls[0][0] as PrivyWallet

      await connected.disconnect()

      expect(fake.privy.mfa.clearMfa).not.toHaveBeenCalled()
      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    })

    it('leaves another wallet alone when a login that is not active is dropped', async () => {
      holdLogin(userWithWallet)
      fake.walletStore.wallet = { getWalletType: () => 'INJECTED' }

      await useAuthStore().useDifferentAccount()

      expect(fake.walletStore.setWatchOnlyIfExist).not.toHaveBeenCalled()
    })
  })

  describe('a login lost while its wallet is connected', () => {
    /** A connected Privy wallet whose every request Privy fails with `error`. */
    const connectedWalletFailingWith = async (error: Error) => {
      fake.privy.embeddedWallet.getEthereumProvider.mockResolvedValue({
        request: vi.fn().mockRejectedValue(error),
      })
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      const wallet = fake.walletStore.setWallet.mock.calls[0][0] as PrivyWallet
      fake.walletStore.wallet = wallet
      return { store, wallet }
    }

    it('leaves the wallet watch-only and reports the expired login when signing fails without a login', async () => {
      const { store, wallet } = await connectedWalletFailingWith(
        new Error('Missing privy token. User must be logged in'),
      )
      fake.privy.getAccessToken.mockResolvedValue(null)

      await expect(wallet.SignMessage({ message: 'hello' })).rejects.toThrow(
        'Your login has expired. Log in again to continue.',
      )

      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(store.status).toBe('anonymous')
    })

    it('keeps the wallet connected when signing fails for another reason', async () => {
      const { store, wallet } = await connectedWalletFailingWith(
        new Error('rate limited'),
      )
      fake.privy.getAccessToken.mockResolvedValue('tok')

      await expect(wallet.SignMessage({ message: 'hello' })).rejects.toThrow(
        'rate limited',
      )

      expect(fake.walletStore.setWatchOnlyIfExist).not.toHaveBeenCalled()
      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
      expect(store.status).toBe('authenticated')
    })

    it('still leaves the wallet watch-only when Privy cannot be told the login ended', async () => {
      const { wallet } = await connectedWalletFailingWith(
        new Error('Missing privy token. User must be logged in'),
      )
      fake.privy.getAccessToken.mockResolvedValue(null)
      fake.privy.auth.logout.mockRejectedValue(new Error('offline'))

      await expect(wallet.SignMessage({ message: 'hello' })).rejects.toThrow(
        'Your login has expired. Log in again to continue.',
      )

      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
    })

    it('treats the login as still there when Privy cannot say either way', async () => {
      const { wallet } = await connectedWalletFailingWith(new Error('offline'))
      fake.privy.getAccessToken.mockRejectedValue(new Error('offline'))

      await expect(wallet.SignMessage({ message: 'hello' })).rejects.toThrow(
        'offline',
      )

      expect(fake.walletStore.setWatchOnlyIfExist).not.toHaveBeenCalled()
    })
  })

  describe('passkeys', () => {
    it("starts answering Privy's passkey checks as soon as the SDK is loaded", async () => {
      await loggedInStore(userWithWallet)

      expect(fake.answerWalletChecks).toHaveBeenCalled()
    })

    it("lists the account's passkeys, and whether each one is in use as the check", async () => {
      const store = await loggedInStore(
        userWith([
          emailAccount,
          walletAccount,
          passkeyAccount('cred-a', true),
          passkeyAccount('cred-b', false),
        ]),
      )

      expect(store.passkeys).toEqual([
        {
          credentialId: 'cred-a',
          name: 'iCloud Keychain',
          addedAt: 1_794_000_000,
          active: true,
        },
        {
          credentialId: 'cred-b',
          name: 'iCloud Keychain',
          addedAt: 1_794_000_000,
          active: false,
        },
      ])
    })

    it('adds a passkey: links the new one, then makes every passkey of the account the check', async () => {
      const store = await loggedInStore(
        userWith([emailAccount, walletAccount, passkeyAccount('cred-a', true)]),
      )
      fake.linkPasskey.mockResolvedValue(
        userWith([
          emailAccount,
          walletAccount,
          passkeyAccount('cred-a', true),
          passkeyAccount('cred-new', false),
        ]),
      )
      fake.enrollPasskeys.mockResolvedValue(undefined)
      fake.privy.user.get.mockResolvedValue({
        user: userWith([
          emailAccount,
          walletAccount,
          passkeyAccount('cred-a', true),
          passkeyAccount('cred-new', true),
        ]),
      })

      expect(await store.addPasskey('settings')).toBe('added')

      expect(fake.enrollPasskeys).toHaveBeenCalledWith(['cred-a', 'cred-new'])
      expect(store.passkeys.map(passkey => passkey.active)).toEqual([
        true,
        true,
      ])
      expect(store.passkeyAdded).toBe(true)
    })

    it('changes nothing when the user dismisses the browser prompt', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.linkPasskey.mockRejectedValue(new PasskeyCancelledError())

      expect(await store.addPasskey('settings')).toBe('cancelled')

      expect(fake.enrollPasskeys).not.toHaveBeenCalled()
      expect(store.passkeys).toEqual([])
      expect(store.passkeyAdded).toBe(false)
      expect(store.error).toBeNull()
    })

    it('keeps a passkey that was linked but could not be made the check, so that can be tried again', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.linkPasskey.mockResolvedValue(
        userWith([
          emailAccount,
          walletAccount,
          passkeyAccount('cred-new', false),
        ]),
      )
      fake.enrollPasskeys.mockRejectedValueOnce(new Error('offline'))

      await expect(store.addPasskey('settings')).rejects.toThrow('offline')
      expect(store.passkeys).toEqual([
        expect.objectContaining({ credentialId: 'cred-new', active: false }),
      ])

      fake.enrollPasskeys.mockResolvedValue(undefined)
      fake.privy.user.get.mockResolvedValue({
        user: userWith([
          emailAccount,
          walletAccount,
          passkeyAccount('cred-new', true),
        ]),
      })
      expect(store.passkeyAdded).toBe(false)
      await store.activatePasskeys('settings')

      expect(fake.enrollPasskeys).toHaveBeenLastCalledWith(['cred-new'])
      expect(store.passkeys[0].active).toBe(true)
      // The add is complete only now, and the user is told so.
      expect(store.passkeyAdded).toBe(true)
      expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
        'Passkey_Add_Succeeded',
        { source: 'settings' },
      )
    })

    it('removes a passkey and shows the account without it', async () => {
      const store = await loggedInStore(
        userWith([emailAccount, walletAccount, passkeyAccount('cred-a', true)]),
      )
      fake.unlinkPasskey.mockResolvedValue(undefined)
      fake.privy.user.get.mockResolvedValue({ user: userWithWallet })

      await store.removePasskey('cred-a')

      expect(fake.unlinkPasskey).toHaveBeenCalledWith('cred-a')
      expect(store.passkeys).toEqual([])
    })

    // A logout forgets the login at once, but the tab holds its tokens for a
    // moment longer, so Privy still answers "who is logged in" with that user.
    describe('a passkey change that finishes after its login has ended', () => {
      const withPasskey = userWith([
        emailAccount,
        walletAccount,
        passkeyAccount('cred-a', true),
      ])
      /** Keep a Privy call open until the test lets it finish. */
      const hold = (call: ReturnType<typeof vi.fn>) => {
        let finish: () => void = () => undefined
        call.mockImplementation(
          () => new Promise<void>(resolve => (finish = resolve)),
        )
        return () => finish()
      }

      it('does not bring the login back after a removal', async () => {
        const store = await loggedInStore(withPasskey)
        fake.privy.user.get.mockResolvedValue({ user: withPasskey })
        const finishRemoval = hold(fake.unlinkPasskey)
        const removing = store.removePasskey('cred-a')
        await vi.waitFor(() => expect(fake.unlinkPasskey).toHaveBeenCalled())

        await store.useDifferentAccount()
        finishRemoval()
        await removing.catch(() => undefined)

        expect(store.status).toBe('anonymous')
        expect(store.user).toBeNull()
        expect(store.email).toBeNull()
      })

      it('does not bring the login back, or announce a passkey, after an add', async () => {
        const store = await loggedInStore(userWithWallet)
        fake.linkPasskey.mockResolvedValue(withPasskey)
        fake.privy.user.get.mockResolvedValue({ user: withPasskey })
        const finishEnrolling = hold(fake.enrollPasskeys)
        const adding = store.addPasskey('settings')
        await vi.waitFor(() => expect(fake.enrollPasskeys).toHaveBeenCalled())

        await store.useDifferentAccount()
        finishEnrolling()
        await adding.catch(() => undefined)

        expect(store.status).toBe('anonymous')
        expect(store.user).toBeNull()
        expect(store.passkeyAdded).toBe(false)
      })

      it('does not bring the login back, or announce a passkey, after an activation', async () => {
        const store = await loggedInStore(
          userWith([
            emailAccount,
            walletAccount,
            passkeyAccount('cred-a', false),
          ]),
        )
        fake.privy.user.get.mockResolvedValue({ user: withPasskey })
        const finishEnrolling = hold(fake.enrollPasskeys)
        const activating = store.activatePasskeys('settings')
        await vi.waitFor(() => expect(fake.enrollPasskeys).toHaveBeenCalled())

        await store.useDifferentAccount()
        finishEnrolling()
        await activating.catch(() => undefined)

        expect(store.status).toBe('anonymous')
        expect(store.user).toBeNull()
        expect(store.passkeyAdded).toBe(false)
      })
    })

    it('reports adding a passkey to analytics with where it started and never with a credential', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.linkPasskey.mockRejectedValue(
        Object.assign(new Error('nope'), { code: 'failed_to_create_passkey' }),
      )

      await expect(store.addPasskey('home_prompt')).rejects.toThrow('nope')

      expect(fake.trackAccountSecurityEvent.mock.calls).toEqual([
        ['Passkey_Add_Started', { source: 'home_prompt' }],
        [
          'Passkey_Add_Failed',
          { source: 'home_prompt', reason: 'failed_to_create_passkey' },
        ],
      ])
    })
  })

  describe('code checks (text message and authenticator app)', () => {
    const withChecks = (...types: string[]) => ({
      ...userWithWallet,
      mfa_methods: types.map(type => ({ type, verified_at: 1 })),
    })
    const SETUP = { authUrl: 'otpauth://totp/MEW?secret=ABC', secret: 'ABC' }
    /** Everything sent to analytics, as one string to search. */
    const tracked = () =>
      JSON.stringify(fake.trackAccountSecurityEvent.mock.calls)

    beforeEach(() => {
      fake.beginSmsCheck.mockResolvedValue(undefined)
      fake.confirmSmsCheck.mockResolvedValue(undefined)
      fake.beginAuthenticatorCheck.mockResolvedValue(SETUP)
      fake.confirmAuthenticatorCheck.mockResolvedValue(undefined)
      fake.removeCodeCheck.mockResolvedValue(undefined)
    })

    it("lists the account's checks", async () => {
      const store = await loggedInStore(withChecks('sms', 'totp'))

      expect(store.walletChecks).toEqual(['totp', 'sms'])
    })

    it('has a code sent to the number typed, as Privy takes it', async () => {
      const store = await loggedInStore(userWithWallet)

      await store.beginSmsCheck('+1 (415) 555-2671')

      expect(fake.beginSmsCheck).toHaveBeenCalledWith('+14155552671')
    })

    it('sends nothing for what is not a phone number', async () => {
      const store = await loggedInStore(userWithWallet)

      await expect(store.beginSmsCheck('415 555')).rejects.toMatchObject({
        code: 'invalid_phone_number',
      })

      expect(fake.beginSmsCheck).not.toHaveBeenCalled()
      expect(store.error).toBe('invalid_phone_number')
    })

    it('adds the number with its code and shows the account with the check', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: withChecks('sms') })

      await store.confirmCodeCheck({
        method: 'sms',
        phoneNumber: '+1 415 555 2671',
        code: '123456',
      })

      expect(fake.confirmSmsCheck).toHaveBeenCalledWith(
        '+14155552671',
        '123456',
      )
      expect(store.walletChecks).toEqual(['sms'])
      expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
        'Code_Check_Add_Succeeded',
        { method: 'sms' },
      )
    })

    it('never sends the phone number or a code to analytics', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: withChecks('sms') })

      await store.beginSmsCheck('+1 415 555 2671')
      await store.confirmCodeCheck({
        method: 'sms',
        phoneNumber: '+1 415 555 2671',
        code: '123456',
      })

      expect(tracked()).not.toMatch(/415|2671|123456/)
    })

    it('gets what the authenticator app is set up with', async () => {
      const store = await loggedInStore(userWithWallet)

      await expect(store.beginAuthenticatorCheck()).resolves.toEqual(SETUP)

      expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
        'Code_Check_Add_Started',
        { method: 'totp' },
      )
      expect(tracked()).not.toContain('ABC')
    })

    it('adds the authenticator app with a code it shows', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: withChecks('totp') })

      await store.confirmCodeCheck({ method: 'totp', code: '654321' })

      expect(fake.confirmAuthenticatorCheck).toHaveBeenCalledWith('654321')
      expect(store.walletChecks).toEqual(['totp'])
    })

    it('adds nothing, and says why to analytics, when Privy refuses the code', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.confirmAuthenticatorCheck.mockRejectedValue(
        Object.assign(new Error('wrong'), { code: 'invalid_mfa_code' }),
      )

      await expect(
        store.confirmCodeCheck({ method: 'totp', code: '000000' }),
      ).rejects.toThrow('wrong')

      expect(store.walletChecks).toEqual([])
      expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
        'Code_Check_Add_Failed',
        { method: 'totp', reason: 'invalid_mfa_code' },
      )
    })

    it('removes a check and shows the account without it', async () => {
      const store = await loggedInStore(withChecks('totp', 'sms'))
      fake.privy.user.get.mockResolvedValue({ user: withChecks('sms') })

      await store.removeCodeCheck('totp')

      expect(fake.removeCodeCheck).toHaveBeenCalledWith('totp')
      expect(store.walletChecks).toEqual(['sms'])
      expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
        'Code_Check_Removed',
        { method: 'totp' },
      )
    })

    it('does not bring a login back when a check is added after it ended', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.privy.user.get.mockResolvedValue({ user: withChecks('totp') })
      let finish: () => void = () => undefined
      fake.confirmAuthenticatorCheck.mockImplementation(
        () => new Promise<void>(resolve => (finish = resolve)),
      )
      const adding = store.confirmCodeCheck({ method: 'totp', code: '654321' })
      await vi.waitFor(() =>
        expect(fake.confirmAuthenticatorCheck).toHaveBeenCalled(),
      )

      await store.useDifferentAccount()
      finish()
      await expect(adding).rejects.toThrow()

      expect(store.status).toBe('anonymous')
      expect(store.user).toBeNull()
      expect(tracked()).not.toContain('Code_Check_Add_Succeeded')
    })

    describe("answering Privy's check", () => {
      type Prompt = {
        methods: () => string[]
        ask: (request: {
          methods: string[]
          refused: boolean
        }) => Promise<unknown>
        close: () => void
      }
      const handedToPrivy = () =>
        fake.answerWalletChecks.mock.calls[0] as [
          (outcome: string, method: string | null) => void,
          Prompt,
        ]

      it("names the logged-in account's checks when Privy asks", async () => {
        await loggedInStore(withChecks('passkey', 'sms'))

        expect(handedToPrivy()[1].methods()).toEqual(['passkey', 'sms'])
      })

      it("asks through the app's prompt, and puts it away after", async () => {
        await loggedInStore(withChecks('totp'))
        const [, prompt] = handedToPrivy()
        const prompted = useWalletCheckStore()

        void prompt.ask({ methods: ['totp'], refused: false }).catch(() => {})
        expect(prompted.isOpen).toBe(true)

        prompt.close()
        expect(prompted.isOpen).toBe(false)
      })

      it.each([
        ['passed', 'Code_Check_Passed'],
        ['failed', 'Code_Check_Failed'],
        ['cancelled', 'Code_Check_Cancelled'],
      ])(
        'counts a code check that %s, with its kind',
        async (outcome, event) => {
          await loggedInStore(withChecks('totp'))

          handedToPrivy()[0](outcome, 'totp')

          expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
            event,
            {
              method: 'totp',
            },
          )
        },
      )

      it('counts a prompt closed before any answer as a cancelled code check', async () => {
        await loggedInStore(withChecks('totp'))

        handedToPrivy()[0]('cancelled', null)

        expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
          'Code_Check_Cancelled',
          undefined,
        )
      })

      it('still counts a passkey check as one', async () => {
        await loggedInStore(withChecks('passkey'))

        handedToPrivy()[0]('passed', 'passkey')

        expect(fake.trackAccountSecurityEvent).toHaveBeenLastCalledWith(
          'Passkey_Check_Passed',
        )
      })
    })
  })

  describe('a login that is still valid in the tab', () => {
    it('reports its email so the user can be asked to continue', async () => {
      holdLogin(userWithWallet)

      expect(await useAuthStore().findExistingLogin()).toEqual({
        email: 'ada@example.com',
      })
    })

    it('reports nothing, without loading Privy, when the tab holds no Privy data', async () => {
      expect(await useAuthStore().findExistingLogin()).toBeNull()
      expect(fake.privyReady).not.toHaveBeenCalled()
    })

    it('reports nothing when the stored data is not a login', async () => {
      sessionStorage.setItem('privy:caid', '"c"')

      expect(await useAuthStore().findExistingLogin()).toBeNull()
    })

    describe('whether the tab may hold one, said at once and without Privy', () => {
      it('may, while the tab holds a token', () => {
        holdLogin(userWithWallet)

        expect(useAuthStore().mayHoldLogin()).toBe(true)
        expect(fake.privyReady).not.toHaveBeenCalled()
      })

      it('does not, in a tab that holds nothing', () => {
        expect(useAuthStore().mayHoldLogin()).toBe(false)
      })

      it('does not, when the stored data is not a login', () => {
        sessionStorage.setItem('privy:caid', '"c"')

        expect(useAuthStore().mayHoldLogin()).toBe(false)
      })
    })

    it('adopts the login when the user chooses to continue with it', async () => {
      holdLogin(userWithWallet)
      const store = useAuthStore()

      await store.continueWithExistingLogin()

      expect(store.status).toBe('authenticated')
      expect(store.hasWallet).toBe(true)
      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it('knows how the user logged in, though no login step ran this time', async () => {
      holdLogin(userWithWallet)
      const store = useAuthStore()

      await store.continueWithExistingLogin()

      expect(store.loginMethod).toBe('email')
    })

    it('tells a Google login from an email one when it continues with it', async () => {
      holdLogin(
        userWith([
          { type: 'google_oauth', email: 'ada@example.com', subject: 'g-1' },
          walletAccount,
        ]),
      )
      const store = useAuthStore()

      await store.continueWithExistingLogin()

      expect(store.loginMethod).toBe('google')
    })

    it('names the way the user logged in last when the account has both', async () => {
      holdLogin(
        userWith([
          { ...emailAccount, latest_verified_at: 1_794_000_000 },
          {
            type: 'google_oauth',
            email: 'ada@example.com',
            subject: 'g-1',
            latest_verified_at: 1_794_000_500,
          },
          walletAccount,
        ]),
      )
      const store = useAuthStore()

      await store.continueWithExistingLogin()

      expect(store.loginMethod).toBe('google')
    })

    describe('while that login is being logged out', () => {
      // The tokens stay in the tab for a moment after the logout began.
      const logOutSlowly = async () => {
        const store = await loggedInStore(userWithWallet)
        await store.provisionWallet()
        holdLogin(userWithWallet)
        const connected = fake.walletStore.setWallet.mock
          .calls[0][0] as PrivyWallet
        let finishLogout: () => void = () => undefined
        fake.privy.auth.logout.mockImplementation(
          () => new Promise<void>(resolve => (finishLogout = resolve)),
        )
        const disconnecting = connected.disconnect()
        await vi.waitFor(() =>
          expect(fake.privy.auth.logout).toHaveBeenCalled(),
        )
        return {
          store,
          finish: async () => {
            finishLogout()
            await disconnecting
          },
        }
      }

      it('is not offered', async () => {
        const { store, finish } = await logOutSlowly()

        expect(await store.findExistingLogin()).toBeNull()

        await finish()
      })

      it('is not waited for either, its token still in the tab', async () => {
        const { store, finish } = await logOutSlowly()
        sessionStorage.setItem('privy:token', '"tok"')

        expect(store.mayHoldLogin()).toBe(false)

        await finish()
      })

      it('is not adopted', async () => {
        const { store, finish } = await logOutSlowly()

        await expect(store.continueWithExistingLogin()).rejects.toThrow()
        expect(store.status).toBe('anonymous')
        expect(store.user).toBeNull()

        await finish()
      })
    })

    it('is not adopted when it is logged out while it is being looked up', async () => {
      holdLogin(userWithWallet)
      let answer: (value: unknown) => void = () => undefined
      fake.privy.user.get.mockImplementation(
        () => new Promise(resolve => (answer = resolve)),
      )
      const store = useAuthStore()

      const refused = expect(
        store.continueWithExistingLogin(),
      ).rejects.toThrow()
      await vi.waitFor(() => expect(fake.privy.user.get).toHaveBeenCalled())
      await store.useDifferentAccount()
      answer({ user: userWithWallet })
      await refused

      expect(store.status).toBe('anonymous')
      expect(store.user).toBeNull()
    })

    it('logs out when the user picks a different account', async () => {
      holdLogin(userWithWallet)
      const store = useAuthStore()

      await store.useDifferentAccount()

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(store.status).toBe('anonymous')
    })
  })

  describe('deleting a saved Privy address', () => {
    it('ends the login that address belongs to', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().endLoginFor(ADDRESS)

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    })

    it('matches the address whatever its letter case', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().endLoginFor(
        ADDRESS.toUpperCase().replace('0X', '0x'),
      )

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    })

    it('keeps a login that belongs to another address', async () => {
      holdLogin(userWithWallet)

      await useAuthStore().endLoginFor(
        '0x2222222222222222222222222222222222222222',
      )

      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it("ends the login when the address is its Bitcoin wallet's", async () => {
      holdLogin(userWithBoth)

      await useAuthStore().endLoginFor(BITCOIN_ADDRESS)

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    })

    it('ends the login of a user who has only a Bitcoin wallet', async () => {
      holdLogin(userWithBitcoin)

      await useAuthStore().endLoginFor(BITCOIN_ADDRESS)

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    })

    it("keeps a login when the address is another account's Bitcoin wallet", async () => {
      holdLogin(userWithBoth)

      await useAuthStore().endLoginFor(
        'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
      )

      expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    })

    it('does not load Privy when the tab holds no login', async () => {
      await useAuthStore().endLoginFor(ADDRESS)

      expect(fake.privyReady).not.toHaveBeenCalled()
    })

    it('leaves the wallet watch-only when the deleted address was connected', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.provisionWallet()
      holdLogin(userWithWallet)
      fake.walletStore.wallet = fake.walletStore.setWallet.mock.calls[0][0]

      await store.endLoginFor(ADDRESS)

      expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
      expect(fake.walletStore.setWatchOnlyIfExist).toHaveBeenCalledTimes(1)
      expect(store.status).toBe('anonymous')
    })
  })

  describe("what the updates list holds for the login's address", () => {
    const onTheList = () =>
      fake.isSubscribedToEmailUpdates.mockResolvedValue(true)

    it('is asked of the email service when an email-code login completes', async () => {
      await loggedInStore(userWithWallet)

      expect(fake.isSubscribedToEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
    })

    it('has the switch on for an address that is on the list', async () => {
      onTheList()

      const store = await loggedInStore(userWithWallet)
      await settled()

      expect(store.emailOptIn).toBe(true)
    })

    it('has the switch off for an address that is not', async () => {
      const store = await loggedInStore(userWithWallet)
      await settled()

      expect(store.emailOptIn).toBe(false)
    })

    it('is asked when a Google login completes', async () => {
      onTheList()
      fake.privy.auth.oauth.loginWithCode.mockResolvedValue({
        user: userWithWallet,
        is_new_user: false,
      })
      const store = useAuthStore()
      leftForGoogle('state-1')

      await store.completeOAuth('code-1', 'state-1')
      await settled()

      expect(fake.isSubscribedToEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
      expect(store.emailOptIn).toBe(true)
    })

    // After a reload the switch used to start at off whatever the list held.
    it('is asked when the user continues with a login still valid in the tab', async () => {
      onTheList()
      holdLogin(userWithWallet)
      const store = useAuthStore()

      await store.continueWithExistingLogin()
      await settled()

      expect(fake.isSubscribedToEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
      expect(store.emailOptIn).toBe(true)
    })

    it('is asked once for a login, not again when its wallet connects', async () => {
      const store = await loggedInStore(userWithWallet)

      await store.provisionWallet()

      expect(fake.isSubscribedToEmailUpdates).toHaveBeenCalledOnce()
    })

    it('is not asked for an account that has no email address', async () => {
      const store = await loggedInStore(userWith([walletAccount]))
      await settled()

      expect(fake.isSubscribedToEmailUpdates).not.toHaveBeenCalled()
      expect(store.emailOptIn).toBeNull()
    })

    it('does not hold the login up: the switch is off until the answer is in', async () => {
      const status = pendingStatus()
      fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)

      const store = await loggedInStore(userWithWallet)

      expect(store.status).toBe('authenticated')
      expect(store.emailOptIn).toBeNull()
      status.answer(true)
      await settled()
      expect(store.emailOptIn).toBe(true)
    })

    it('leaves the switch off and reports it when the service cannot say, without failing the login', async () => {
      const DOWN = new Error('Response status: 503')
      fake.isSubscribedToEmailUpdates.mockRejectedValue(DOWN)

      const store = await loggedInStore(userWithWallet)
      await settled()

      expect(store.status).toBe('authenticated')
      expect(store.error).toBeNull()
      expect(store.emailOptIn).toBeNull()
      expect(fake.captureException).toHaveBeenCalledExactlyOnceWith(DOWN)
    })

    it('is what the switch goes back to when a change is refused', async () => {
      onTheList()
      const store = await loggedInStore(userWithWallet)
      await settled()
      fake.unsubscribeFromEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(false)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(true)
    })

    describe('answered late', () => {
      // The choice is newer than what the service knew when it was asked.
      it('does not undo a choice made in the meantime', async () => {
        const status = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
        const store = await loggedInStore(userWithWallet)
        await store.setEmailNotifications(true)

        status.answer(false)
        await settled()

        expect(store.emailOptIn).toBe(true)
      })

      it('is not what the switch goes back to after such a choice', async () => {
        const status = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
        const store = await loggedInStore(userWithWallet)
        await store.setEmailNotifications(true)
        status.answer(false)
        await settled()
        fake.unsubscribeFromEmailUpdates.mockRejectedValue(REFUSED)

        await expect(store.setEmailNotifications(false)).rejects.toBe(REFUSED)

        expect(store.emailOptIn).toBe(true)
      })

      it('does not undo a choice that is still being saved', async () => {
        const status = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
        const save = pendingRequest()
        fake.subscribeToEmailUpdates.mockReturnValue(save.promise)
        const store = await loggedInStore(userWithWallet)
        const on = store.setEmailNotifications(true)

        status.answer(false)
        await settled()
        save.accept()
        await on

        expect(store.emailOptIn).toBe(true)
      })

      it('is not shown once the login has ended', async () => {
        const status = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
        const store = await loggedInStore(userWithWallet)
        await store.useDifferentAccount()

        status.answer(true)
        await settled()

        expect(store.emailOptIn).toBeNull()
      })

      it("is not taken as the next login's", async () => {
        const earlier = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValueOnce(earlier.promise)
        const store = await loggedInStore(userWithWallet)
        await store.useDifferentAccount()
        await loggedInStore(userWithWallet)
        await settled()

        earlier.answer(true)
        await settled()

        expect(store.emailOptIn).toBe(false)
      })
    })
  })

  describe('setEmailNotifications (the Settings switch)', () => {
    it("puts the login's address on the updates list when turned on", async () => {
      const store = await loggedInStore(userWithWallet)

      await store.setEmailNotifications(true)

      expect(fake.subscribeToEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
      expect(fake.unsubscribeFromEmailUpdates).not.toHaveBeenCalled()
      expect(store.emailOptIn).toBe(true)
    })

    it('takes the address off the list when turned off', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.setEmailNotifications(true)

      await store.setEmailNotifications(false)

      expect(fake.unsubscribeFromEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
      expect(fake.subscribeToEmailUpdates).toHaveBeenCalledOnce()
      expect(store.emailOptIn).toBe(false)
    })

    it('shows the change at once, without waiting for the service', async () => {
      const request = pendingRequest()
      fake.subscribeToEmailUpdates.mockReturnValue(request.promise)
      const store = await loggedInStore(userWithWallet)

      const saved = store.setEmailNotifications(true)

      expect(store.emailOptIn).toBe(true)
      request.accept()
      await saved
    })

    it('puts the switch back, reports the failure and passes it on when a change is refused', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.setEmailNotifications(true)
      fake.unsubscribeFromEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(false)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(true)
      expect(fake.captureException).toHaveBeenCalledExactlyOnceWith(REFUSED)
    })

    it('is off again when the first change of a login is refused', async () => {
      const store = await loggedInStore(userWithWallet)
      fake.subscribeToEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(true)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(false)
    })

    // Two requests on their way at once could reach the service in either
    // order, and leave the list saying the opposite of the switch.
    it('sends changes one after another, in the order they were made', async () => {
      const first = pendingRequest()
      fake.subscribeToEmailUpdates.mockReturnValue(first.promise)
      const store = await loggedInStore(userWithWallet)

      const on = store.setEmailNotifications(true)
      const off = store.setEmailNotifications(false)
      await settled()
      expect(fake.subscribeToEmailUpdates).toHaveBeenCalledOnce()
      expect(fake.unsubscribeFromEmailUpdates).not.toHaveBeenCalled()

      first.accept()
      await Promise.all([on, off])

      expect(fake.unsubscribeFromEmailUpdates).toHaveBeenCalledOnce()
      expect(store.emailOptIn).toBe(false)
    })

    it('keeps a later choice when the one before it is refused', async () => {
      const first = pendingRequest()
      fake.subscribeToEmailUpdates.mockReturnValue(first.promise)
      const store = await loggedInStore(userWithWallet)

      const on = store.setEmailNotifications(true)
      const off = store.setEmailNotifications(false)
      first.refuse(REFUSED)

      await expect(on).rejects.toBe(REFUSED)
      await off
      expect(fake.unsubscribeFromEmailUpdates).toHaveBeenCalledOnce()
      expect(store.emailOptIn).toBe(false)
    })

    it('forgets it when the login ends', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.setEmailNotifications(true)

      await store.useDifferentAccount()

      expect(store.emailOptIn).toBeNull()
    })

    it('does not bring a refused choice back into a login that has ended', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.setEmailNotifications(true)
      const request = pendingRequest()
      fake.unsubscribeFromEmailUpdates.mockReturnValue(request.promise)
      const off = store.setEmailNotifications(false)
      await store.useDifferentAccount()

      request.refuse(REFUSED)

      await expect(off).rejects.toBe(REFUSED)
      expect(store.emailOptIn).toBeNull()
    })

    // The next login may be another account's: it starts from what the
    // service says of its own address, here that it is not on the list.
    it('starts from what the service says again for the next login', async () => {
      const store = await loggedInStore(userWithWallet)
      await store.setEmailNotifications(true)
      await store.useDifferentAccount()
      await loggedInStore(userWithWallet)
      fake.unsubscribeFromEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(false)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(false)
    })

    it("does not take a choice saved for an earlier login as the next login's", async () => {
      const request = pendingRequest()
      fake.subscribeToEmailUpdates.mockReturnValue(request.promise)
      const store = await loggedInStore(userWithWallet)
      const on = store.setEmailNotifications(true)
      await store.useDifferentAccount()
      await loggedInStore(userWithWallet)
      request.accept()
      await on
      fake.unsubscribeFromEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(false)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(false)
    })

    it('cannot be changed for an account that has no email address', async () => {
      const store = await loggedInStore(userWith([walletAccount]))

      await expect(store.setEmailNotifications(true)).rejects.toThrow(
        'no email address',
      )

      expect(fake.subscribeToEmailUpdates).not.toHaveBeenCalled()
      expect(store.emailOptIn).toBeNull()
    })
  })

  describe('setOptIn (the "Get updates" question at account creation)', () => {
    it('records the answer and reports it to analytics', async () => {
      const store = await loggedInStore(newUser, true)

      store.setOptIn(true)

      expect(store.emailOptIn).toBe(true)
      expect(fake.trackOnboardingEvent).toHaveBeenCalledWith(
        'Onboarding_Opt_In',
        { value: true },
      )
    })

    it('"Get updates" puts the account\'s address on the updates list', async () => {
      const store = await loggedInStore(newUser, true)

      store.setOptIn(true)
      await settled()

      expect(fake.subscribeToEmailUpdates).toHaveBeenCalledExactlyOnceWith(
        'ada@example.com',
      )
    })

    // "No updates for this account" is not "take me off the list": the
    // address may be on it from the website's own form.
    it('"Create account only" is recorded and sends nothing', async () => {
      const store = await loggedInStore(newUser, true)

      store.setOptIn(false)
      await settled()

      expect(store.emailOptIn).toBe(false)
      expect(fake.trackOnboardingEvent).toHaveBeenCalledWith(
        'Onboarding_Opt_In',
        { value: false },
      )
      expect(fake.subscribeToEmailUpdates).not.toHaveBeenCalled()
      expect(fake.unsubscribeFromEmailUpdates).not.toHaveBeenCalled()
    })

    // Creating the account goes on whatever the mailing list answers.
    it('keeps a refused subscription from the caller: it is reported, and the switch shows off', async () => {
      fake.subscribeToEmailUpdates.mockRejectedValue(REFUSED)
      const store = await loggedInStore(newUser, true)

      expect(() => store.setOptIn(true)).not.toThrow()
      await settled()

      expect(store.emailOptIn).not.toBe(true)
      expect(fake.captureException).toHaveBeenCalledExactlyOnceWith(REFUSED)
    })

    it('is what the switch goes back to when a later change is refused', async () => {
      const store = await loggedInStore(newUser, true)
      store.setOptIn(false)
      fake.subscribeToEmailUpdates.mockRejectedValue(REFUSED)

      await expect(store.setEmailNotifications(true)).rejects.toBe(REFUSED)

      expect(store.emailOptIn).toBe(false)
    })

    describe('for an address that is already on the list (the website form)', () => {
      beforeEach(() => {
        fake.isSubscribedToEmailUpdates.mockResolvedValue(true)
      })

      // It sends nothing, so the address still gets the updates: the switch
      // says so, and is where the user can turn them off.
      it('"Create account only" leaves the switch on', async () => {
        const store = await loggedInStore(newUser, true)
        await settled()

        store.setOptIn(false)
        await settled()

        expect(store.emailOptIn).toBe(true)
        expect(fake.unsubscribeFromEmailUpdates).not.toHaveBeenCalled()
      })

      it('"Create account only" answered before the service has: the switch is on once it does', async () => {
        const status = pendingStatus()
        fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
        const store = await loggedInStore(newUser, true)

        store.setOptIn(false)
        status.answer(true)
        await settled()

        expect(store.emailOptIn).toBe(true)
      })
    })

    it('"Get updates" answered before the service has: the switch stays on', async () => {
      const status = pendingStatus()
      fake.isSubscribedToEmailUpdates.mockReturnValue(status.promise)
      const store = await loggedInStore(newUser, true)

      store.setOptIn(true)
      await settled()
      status.answer(false)
      await settled()

      expect(store.emailOptIn).toBe(true)
    })
  })
})
