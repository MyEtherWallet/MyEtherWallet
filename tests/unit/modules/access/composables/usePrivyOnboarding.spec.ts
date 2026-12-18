import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive, ref, watch } from 'vue'

const fake = vi.hoisted(() => ({
  auth: undefined as unknown as Record<string, unknown>,
  access: undefined as unknown as Record<string, unknown>,
  setSelectedNetwork: vi.fn(),
  addToastMessage: vi.fn(),
  track: vi.fn(),
  navigateTo: vi.fn(),
}))

vi.mock('@/stores/authStore', () => ({ useAuthStore: () => fake.auth }))
vi.mock('@/stores/accessStore', () => ({ useAccessStore: () => fake.access }))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: () => ({ setSelectedNetwork: fake.setSelectedNetwork }),
}))
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: fake.addToastMessage }),
}))
vi.mock('@/analytics', () => ({
  analytics: { trackOnboardingEvent: fake.track },
}))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
vi.mock('@/utils/navigateTo', () => ({ navigateTo: fake.navigateTo }))

import { usePrivyOnboarding } from '@/modules/access/composables/usePrivyOnboarding'
import {
  CONNECTED_HOLD_MS,
  EXISTING_LOGIN_CHECK_MS,
  GOOGLE_VERIFY_TIMEOUT_MS,
  RESEND_COOLDOWN_SECONDS,
  RETURN_TO_KEY,
  WALLET_SETUP_MIN_MS,
} from '@/modules/access/common/privyOnboarding'

const coded = (code: string) => Object.assign(new Error(code), { code })
/** A request the test settles by hand. */
const deferred = <T = undefined>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const mocked = (name: string) => fake.auth[name] as ReturnType<typeof vi.fn>
const events = () => fake.track.mock.calls.map(call => call[0])
/** Privy refuses a step: the auth store keeps the error's code and rethrows. */
const refuses = (name: string, code: string) =>
  mocked(name).mockImplementation(async () => {
    fake.auth.error = code
    throw coded(code)
  })

/** A login that succeeds, for a user who does or does not have a wallet. */
const loginSucceeds = (action: string, hasWallet: boolean) => {
  ;(fake.auth[action] as ReturnType<typeof vi.fn>).mockImplementation(
    async () => {
      fake.auth.status = 'authenticated'
      fake.auth.hasWallet = hasWallet
      fake.auth.isNew = false
    },
  )
}

describe('usePrivyOnboarding', () => {
  let flow: ReturnType<typeof usePrivyOnboarding>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    sessionStorage.clear()
    fake.auth = reactive({
      status: 'anonymous',
      hasWallet: false,
      isNew: false,
      error: null,
      mayHoldLogin: vi.fn(() => true),
      findExistingLogin: vi.fn(async () => null),
      continueWithExistingLogin: vi.fn(async () => undefined),
      useDifferentAccount: vi.fn(async () => undefined),
      startGoogleLogin: vi.fn(async () => 'https://accounts.google.com/x'),
      completeOAuth: vi.fn(async () => undefined),
      sendEmailCode: vi.fn(async () => undefined),
      loginWithEmailCode: vi.fn(async () => undefined),
      loginWithPasskey: vi.fn(async () => 'cancelled'),
      provisionWallet: vi.fn(async () => undefined),
      setOptIn: vi.fn(),
    })
    fake.access = reactive({
      selectedChain: { name: 'POLYGON', type: 'EVM', chainID: '137' },
      closeAccessDialog: vi.fn(),
    })
    flow = usePrivyOnboarding()
    flow.reset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('entering the sign-in view', () => {
    it('shows the entry screen when the tab holds no login', async () => {
      await flow.enter()

      expect(flow.state.value).toBe('entry')
      expect(events()).toContain('Privy_Onboarding_Entry_Viewed')
    })

    it('has nowhere to go back to from the entry screen: it is the first one', async () => {
      await flow.enter()

      expect(flow.backTarget.value).toBeNull()
    })

    it('goes back from the code screen to the entry screen', async () => {
      await flow.chooseEmail('ada@example.com')

      expect(flow.backTarget.value).toBe('entry')
    })

    it('asks whether to continue when a login is still valid in the tab', async () => {
      ;(
        fake.auth.findExistingLogin as ReturnType<typeof vi.fn>
      ).mockResolvedValue({ email: 'ada@example.com' })

      await flow.enter()

      expect(flow.state.value).toBe('existing_login')
      expect(flow.existingEmail.value).toBe('ada@example.com')
    })

    // The entry screen is not shown and then replaced by "Continue as": the
    // answer is waited for behind a screen of its own.
    describe('while a login the tab may hold is looked up', () => {
      it('shows neither the entry screen nor the prompt, then the prompt', async () => {
        const lookup = deferred<{ email: string } | null>()
        mocked('findExistingLogin').mockReturnValue(lookup.promise)

        const entering = flow.enter()

        expect(flow.state.value).toBe('checking')
        lookup.resolve({ email: 'ada@example.com' })
        await entering
        expect(flow.state.value).toBe('existing_login')
        expect(flow.existingEmail.value).toBe('ada@example.com')
      })

      it('shows the entry screen once the tab turns out to hold no login', async () => {
        const lookup = deferred<{ email: string } | null>()
        mocked('findExistingLogin').mockReturnValue(lookup.promise)

        const entering = flow.enter()
        lookup.resolve(null)
        await entering

        expect(flow.state.value).toBe('entry')
      })

      it('shows the entry screen when the login cannot be looked up', async () => {
        mocked('findExistingLogin').mockRejectedValue(new Error('offline'))

        await flow.enter()

        expect(flow.state.value).toBe('entry')
      })

      it('shows the entry screen at once, with nothing looked up, when the tab holds no login', () => {
        mocked('mayHoldLogin').mockReturnValue(false)

        void flow.enter()

        expect(flow.state.value).toBe('entry')
        expect(fake.auth.findExistingLogin).not.toHaveBeenCalled()
      })

      it('stops waiting after a while and shows the entry screen, for good', async () => {
        const lookup = deferred<{ email: string } | null>()
        mocked('findExistingLogin').mockReturnValue(lookup.promise)

        const entering = flow.enter()
        await vi.advanceTimersByTimeAsync(EXISTING_LOGIN_CHECK_MS - 1)
        expect(flow.state.value).toBe('checking')
        await vi.advanceTimersByTimeAsync(1)
        await entering
        expect(flow.state.value).toBe('entry')

        // The answer comes after all: the screen does not change under the user.
        lookup.resolve({ email: 'ada@example.com' })
        await vi.advanceTimersByTimeAsync(0)
        expect(flow.state.value).toBe('entry')
      })

      it('is not an abandoned login when the modal is closed meanwhile, and a late answer changes nothing', async () => {
        const lookup = deferred<{ email: string } | null>()
        mocked('findExistingLogin').mockReturnValue(lookup.promise)
        const entering = flow.enter()

        await flow.cancel()
        lookup.resolve({ email: 'ada@example.com' })
        await entering

        expect(flow.state.value).toBe('entry')
        expect(events()).not.toContain('Privy_Onboarding_Abandoned')
        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('starts over when the view is opened again meanwhile', async () => {
        const first = deferred<{ email: string } | null>()
        mocked('findExistingLogin').mockReturnValueOnce(first.promise)
        const entering = flow.enter()

        mocked('findExistingLogin').mockResolvedValue({
          email: 'ada@example.com',
        })
        await flow.enter()
        first.resolve(null)
        await entering

        expect(flow.state.value).toBe('existing_login')
      })

      it('goes by the answer asked for last when the view was opened twice', async () => {
        const first = deferred<{ email: string } | null>()
        const second = deferred<{ email: string } | null>()
        mocked('findExistingLogin')
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise)
        const entered = flow.enter()
        const enteredAgain = flow.enter()

        first.resolve({ email: 'old@example.com' })
        await entered
        expect(flow.state.value).toBe('checking')

        second.resolve(null)
        await enteredAgain
        expect(flow.state.value).toBe('entry')
      })

      it('has nowhere to go back to', () => {
        mocked('findExistingLogin').mockReturnValue(deferred().promise)

        void flow.enter()

        expect(flow.backTarget.value).toBeNull()
      })
    })

    // Reached from the wallet chooser's "Don't have a wallet? Sign Up": the
    // user has been past "Continue as" already and asked to sign up.
    describe('opened to create a wallet', () => {
      beforeEach(() => {
        ;(
          fake.auth.findExistingLogin as ReturnType<typeof vi.fn>
        ).mockResolvedValue({ email: 'ada@example.com' })
      })

      it('does not ask whether to continue with a login still valid in the tab', async () => {
        await flow.enter({ offerExistingLogin: false })

        expect(flow.state.value).toBe('entry')
        expect(flow.existingEmail.value).toBeUndefined()
      })

      it('does not look that login up', async () => {
        await flow.enter({ offerExistingLogin: false })

        expect(fake.auth.findExistingLogin).not.toHaveBeenCalled()
      })

      it('leaves that login alone until the user signs up', async () => {
        await flow.enter({ offerExistingLogin: false })

        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('still counts the screen as viewed', async () => {
        await flow.enter({ offerExistingLogin: false })

        expect(events()).toContain('Privy_Onboarding_Entry_Viewed')
      })

      it('asks again once the screen is opened the usual way', async () => {
        await flow.enter({ offerExistingLogin: false })

        await flow.enter()

        expect(flow.state.value).toBe('existing_login')
      })

      // Signing up there is a new login. The store ends the old one as the
      // new one is completed, not before (see authStore.spec).
      it('signs up by email with a new login, not the one still valid in the tab', async () => {
        await flow.enter({ offerExistingLogin: false })

        await flow.chooseEmail('grace@example.com')

        expect(fake.auth.sendEmailCode).toHaveBeenCalledWith(
          'grace@example.com',
        )
        expect(fake.auth.continueWithExistingLogin).not.toHaveBeenCalled()
      })

      it('signs up with Google with a new login, not the one still valid in the tab', async () => {
        await flow.enter({ offerExistingLogin: false })

        await flow.chooseGoogle('/')

        expect(fake.auth.startGoogleLogin).toHaveBeenCalledTimes(1)
        expect(fake.auth.continueWithExistingLogin).not.toHaveBeenCalled()
      })
    })

    it('continues with the existing login only when the user says so', async () => {
      loginSucceeds('continueWithExistingLogin', true)

      const pending = flow.continueAsExisting()
      await vi.runAllTimersAsync()
      await pending

      expect(fake.auth.continueWithExistingLogin).toHaveBeenCalledTimes(1)
      expect(fake.auth.provisionWallet).toHaveBeenCalledWith({
        name: 'POLYGON',
        type: 'EVM',
        chainID: '137',
      })
      expect(flow.state.value).toBe('done')
    })

    it.each([
      ['Litecoin', { name: 'LITECOIN', type: 'BITCOIN' }],
      ['Solana', { name: 'SOLANA', type: 'SOLANA' }],
    ])(
      'does not offer to continue on %s, a network with no Privy wallet',
      async (_network, chain) => {
        fake.access.selectedChain = chain
        mocked('findExistingLogin').mockResolvedValue({
          email: 'ada@example.com',
        })

        await flow.enter()

        expect(flow.state.value).toBe('entry')
      },
    )

    describe('on the Bitcoin network', () => {
      const BITCOIN = { name: 'BITCOIN', type: 'BITCOIN' }
      beforeEach(() => {
        fake.access.selectedChain = BITCOIN
      })

      it('asks whether to continue with a login still valid in the tab', async () => {
        mocked('findExistingLogin').mockResolvedValue({
          email: 'ada@example.com',
        })

        await flow.enter()

        expect(flow.state.value).toBe('existing_login')
      })

      it('connects the wallet on Bitcoin and leaves the app on that network', async () => {
        loginSucceeds('continueWithExistingLogin', true)

        const pending = flow.continueAsExisting()
        await vi.runAllTimersAsync()
        await pending

        expect(fake.auth.provisionWallet).toHaveBeenCalledWith(BITCOIN)
        expect(flow.state.value).toBe('done')
        expect(fake.setSelectedNetwork).toHaveBeenCalledWith('BITCOIN')
      })
    })

    it("connects on the app's own network when the dialog has picked none", async () => {
      fake.access.selectedChain = null
      loginSucceeds('continueWithExistingLogin', true)

      const pending = flow.continueAsExisting()
      await vi.runAllTimersAsync()
      await pending

      expect(fake.auth.provisionWallet).toHaveBeenCalledWith(undefined)
      expect(fake.setSelectedNetwork).not.toHaveBeenCalled()
    })

    it('does not put the prompt over a screen the user has already moved to', async () => {
      const lookup = deferred<{ email: string }>()
      mocked('findExistingLogin').mockReturnValue(lookup.promise)

      const entering = flow.enter()
      await flow.chooseEmail('ada@example.com')
      lookup.resolve({ email: 'old@example.com' })
      await entering

      expect(flow.state.value).toBe('email.code')
    })

    it('logs out and shows the entry screen for a different account', async () => {
      await flow.useDifferentAccount()

      expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
      expect(flow.state.value).toBe('entry')
    })
  })

  describe('logging out for a different account, when the logout is slow', () => {
    it('leaves alone a login the user has started since', async () => {
      mocked('findExistingLogin').mockResolvedValue({
        email: 'ada@example.com',
      })
      await flow.enter()
      const logout = deferred()
      mocked('useDifferentAccount').mockReturnValue(logout.promise)
      const leaving = flow.useDifferentAccount()

      // The modal is closed, and the user asks for an email code instead.
      await flow.cancel()
      await flow.chooseEmail('grace@example.com')
      expect(flow.state.value).toBe('email.code')

      logout.resolve(undefined)
      await leaving

      expect(flow.state.value).toBe('email.code')
      expect(flow.email.value).toBe('grace@example.com')
    })

    it('still shows the entry screen when nothing else was started', async () => {
      mocked('findExistingLogin').mockResolvedValue({
        email: 'ada@example.com',
      })
      await flow.enter()
      const logout = deferred()
      mocked('useDifferentAccount').mockReturnValue(logout.promise)
      const leaving = flow.useDifferentAccount()

      logout.resolve(undefined)
      await leaving

      expect(flow.state.value).toBe('entry')
    })
  })

  describe('Google', () => {
    it('remembers where to return and leaves for Google', async () => {
      await flow.chooseGoogle('/stocks?tab=all')

      expect(sessionStorage.getItem(RETURN_TO_KEY)).toBe('/stocks?tab=all')
      expect(fake.auth.startGoogleLogin).toHaveBeenCalledTimes(1)
      expect(fake.navigateTo).toHaveBeenCalledWith(
        'https://accounts.google.com/x',
      )
      expect(flow.state.value).toBe('google.verifying')
      expect(events()).toEqual(
        expect.arrayContaining([
          'Privy_Onboarding_Method_Selected',
          'Privy_Onboarding_Google_Started',
        ]),
      )
    })

    it('does not leave for Google once the modal was closed while the login was being prepared', async () => {
      const preparing = deferred<string>()
      mocked('startGoogleLogin').mockReturnValue(preparing.promise)

      const choosing = flow.chooseGoogle('/')
      await flow.cancel()
      preparing.resolve('https://accounts.google.com/x')
      await choosing

      expect(fake.navigateTo).not.toHaveBeenCalled()
      expect(flow.state.value).toBe('entry')
    })

    it('returns to the entry screen when the browser brings the page back from Google', async () => {
      await flow.chooseGoogle('/')
      expect(flow.state.value).toBe('google.verifying')

      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true }),
      )

      expect(flow.state.value).toBe('entry')
    })

    it('shows the Google error when the redirect cannot start', async () => {
      ;(
        fake.auth.startGoogleLogin as ReturnType<typeof vi.fn>
      ).mockRejectedValue(coded('disallowed_login_method'))

      await flow.chooseGoogle('/')

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('google')
    })

    it('skips wallet setup and the opt-in for a user who already has a wallet', async () => {
      loginSucceeds('completeOAuth', true)

      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(0)
      expect(flow.state.value).toBe('google.connected')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      await pending

      expect(fake.auth.completeOAuth).toHaveBeenCalledWith('code-1', 'state-1')
      expect(fake.auth.provisionWallet).toHaveBeenCalledWith({
        name: 'POLYGON',
        type: 'EVM',
        chainID: '137',
      })
      expect(flow.state.value).toBe('done')
      expect(fake.access.closeAccessDialog).toHaveBeenCalled()
      expect(fake.setSelectedNetwork).toHaveBeenCalledWith('POLYGON')
    })

    it('sets up a wallet for a user who has none, new or not, then asks the opt-in', async () => {
      loginSucceeds('completeOAuth', false)

      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      expect(flow.state.value).toBe('wallet.setup')
      await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
      await pending

      expect(fake.auth.provisionWallet).toHaveBeenCalledTimes(1)
      expect(flow.state.value).toBe('account.ready')
      expect(fake.access.closeAccessDialog).not.toHaveBeenCalled()
    })

    it('shows the Google error when the login cannot be completed', async () => {
      ;(fake.auth.completeOAuth as ReturnType<typeof vi.fn>).mockRejectedValue(
        coded('pkce_state_code_mismatch'),
      )

      await flow.resumeGoogle('code-1', 'bad')

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('google')
      expect(events()).toContain('Privy_Onboarding_Google_Failed')
    })

    it('shows the Google error when the callback carries no code', () => {
      flow.failGoogle('access_denied')

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('google')
    })

    it('calls it a timeout when Google verification takes too long', async () => {
      ;(fake.auth.completeOAuth as ReturnType<typeof vi.fn>).mockReturnValue(
        new Promise(() => undefined),
      )

      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(GOOGLE_VERIFY_TIMEOUT_MS)
      await pending

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('timeout')
    })
  })

  describe('email', () => {
    it('sends the code and shows the code screen', async () => {
      await flow.chooseEmail('ada@example.com')

      expect(fake.auth.sendEmailCode).toHaveBeenCalledWith('ada@example.com')
      expect(flow.state.value).toBe('email.code')
      expect(flow.email.value).toBe('ada@example.com')
      expect(flow.resendIn.value).toBe(RESEND_COOLDOWN_SECONDS)
    })

    it('stays on the entry screen with a field error when the code cannot be sent', async () => {
      ;(fake.auth.sendEmailCode as ReturnType<typeof vi.fn>).mockRejectedValue(
        coded('invalid_data'),
      )

      await flow.chooseEmail('nope@invalid')

      expect(flow.state.value).toBe('entry')
      expect(flow.emailError.value).toBe('access_wallet.social.error.send_code')
    })

    it('shows the incorrect-code state and counts the attempt', async () => {
      await flow.chooseEmail('ada@example.com')
      refuses('loginWithEmailCode', 'invalid_credentials')

      await flow.submitCode('000000')

      expect(flow.state.value).toBe('email.code.error')
      expect(fake.track).toHaveBeenCalledWith(
        'Privy_Onboarding_Email_Code_Failed',
        {
          attempt: 1,
          reason: 'invalid_credentials',
        },
      )
    })

    it('shows every wrong code, not only the first', async () => {
      await flow.chooseEmail('ada@example.com')
      mocked('loginWithEmailCode').mockRejectedValueOnce(
        coded('invalid_credentials'),
      )
      await flow.submitCode('000000')
      const second = deferred()
      mocked('loginWithEmailCode').mockReturnValue(second.promise)

      const submitting = flow.submitCode('111111')
      // Back to the plain code screen while the new code is checked, so the
      // error state is entered again and the screen reacts to it.
      expect(flow.state.value).toBe('email.code')
      second.reject(coded('invalid_credentials'))
      await submitting

      expect(flow.state.value).toBe('email.code.error')
      expect(fake.track).toHaveBeenCalledWith(
        'Privy_Onboarding_Email_Code_Failed',
        {
          attempt: 2,
          reason: 'unknown',
        },
      )
    })

    it('ignores a second submit while a code is being checked', async () => {
      await flow.chooseEmail('ada@example.com')
      const checking = deferred()
      mocked('loginWithEmailCode').mockReturnValue(checking.promise)

      const first = flow.submitCode('123456')
      await flow.submitCode('123456')
      checking.reject(coded('invalid_credentials'))
      await first

      expect(fake.auth.loginWithEmailCode).toHaveBeenCalledTimes(1)
    })

    it('ignores a second Continue while the code is being sent', async () => {
      const sending = deferred()
      mocked('sendEmailCode').mockReturnValue(sending.promise)

      const first = flow.chooseEmail('ada@example.com')
      expect(flow.busy.value).toBe(true)
      await flow.chooseEmail('ada@example.com')
      sending.resolve(undefined)
      await first

      expect(fake.auth.sendEmailCode).toHaveBeenCalledTimes(1)
      expect(flow.busy.value).toBe(false)
    })

    it('goes from a correct code to wallet setup to the opt-in for a new user', async () => {
      await flow.chooseEmail('ada@example.com')
      loginSucceeds('loginWithEmailCode', false)

      const pending = flow.submitCode('123456')
      await vi.advanceTimersByTimeAsync(0)
      expect(flow.state.value).toBe('email.code.success')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      expect(flow.state.value).toBe('wallet.setup')
      await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
      await pending

      expect(fake.auth.loginWithEmailCode).toHaveBeenCalledWith(
        'ada@example.com',
        '123456',
      )
      expect(flow.state.value).toBe('account.ready')
    })

    it('does not resend before the cooldown has passed', async () => {
      await flow.chooseEmail('ada@example.com')

      await flow.resendCode()

      expect(fake.auth.sendEmailCode).toHaveBeenCalledTimes(1)
    })

    it('resends once the cooldown has passed and restarts it', async () => {
      await flow.chooseEmail('ada@example.com')
      await vi.advanceTimersByTimeAsync(RESEND_COOLDOWN_SECONDS * 1000)
      expect(flow.resendIn.value).toBe(0)

      await flow.resendCode()

      expect(fake.auth.sendEmailCode).toHaveBeenCalledTimes(2)
      expect(flow.state.value).toBe('email.code')
      expect(flow.resendIn.value).toBe(RESEND_COOLDOWN_SECONDS)
      expect(events()).toContain('Privy_Onboarding_Email_Code_Resent')
    })

    it('returns to the entry screen with the back arrow', async () => {
      await flow.chooseEmail('ada@example.com')

      flow.back()

      expect(flow.state.value).toBe('entry')
    })
  })

  describe('a code that could not be checked or sent', () => {
    /** The code screen, with the resend cooldown over. */
    const onCodeScreen = async () => {
      await flow.chooseEmail('ada@example.com')
      await vi.advanceTimersByTimeAsync(RESEND_COOLDOWN_SECONDS * 1000)
    }

    it('calls a code Privy refuses an incorrect code', async () => {
      await onCodeScreen()
      refuses('loginWithEmailCode', 'invalid_credentials')

      await flow.submitCode('000000')

      expect(flow.codeError.value).toBe('access_wallet.social.code.incorrect')
    })

    it.each(['unknown', 'client_request_timeout', 'user_limit_reached'])(
      'does not call a %s failure an incorrect code',
      async code => {
        await onCodeScreen()
        refuses('loginWithEmailCode', code)

        await flow.submitCode('123456')

        expect(flow.state.value).toBe('email.code.error')
        expect(flow.codeError.value).toBe(
          'access_wallet.social.code.unverified',
        )
        expect(flow.codeLocked.value).toBe(false)
      },
    )

    it('asks for a new code when Privy takes no more attempts', async () => {
      await onCodeScreen()
      refuses('loginWithEmailCode', 'too_many_requests')

      await flow.submitCode('000000')

      expect(flow.codeError.value).toBe('access_wallet.social.code.too_many')
      expect(flow.codeLocked.value).toBe(true)
    })

    it('says so when a new code could not be sent', async () => {
      await onCodeScreen()
      refuses('sendEmailCode', 'unknown')

      await flow.resendCode()

      expect(flow.resendError.value).toBe(
        'access_wallet.social.code.resend_failed',
      )
    })

    it('says to wait when Privy sends no more codes for now', async () => {
      await onCodeScreen()
      refuses('sendEmailCode', 'too_many_requests')

      await flow.resendCode()

      expect(flow.resendError.value).toBe(
        'access_wallet.social.error.rate_limited',
      )
    })

    it('leaves the code screen as it was when a new code could not be sent', async () => {
      await onCodeScreen()
      refuses('loginWithEmailCode', 'too_many_requests')
      await flow.submitCode('000000')
      refuses('sendEmailCode', 'unknown')

      await flow.resendCode()

      // No new code went out: the old one stays locked, nothing counts down,
      // and resending can be tried again at once.
      expect(flow.state.value).toBe('email.code.error')
      expect(flow.codeLocked.value).toBe(true)
      expect(flow.resendIn.value).toBe(0)
      expect(events()).not.toContain('Privy_Onboarding_Email_Code_Resent')
    })

    it('drops the resend error once a new code went out', async () => {
      await onCodeScreen()
      refuses('sendEmailCode', 'unknown')
      await flow.resendCode()
      mocked('sendEmailCode').mockImplementation(async () => undefined)

      await flow.resendCode()

      expect(flow.resendError.value).toBeNull()
      expect(flow.resendIn.value).toBe(RESEND_COOLDOWN_SECONDS)
    })

    it('drops the resend error while a new code is being sent', async () => {
      await onCodeScreen()
      refuses('sendEmailCode', 'unknown')
      await flow.resendCode()
      const sending = deferred()
      mocked('sendEmailCode').mockReturnValue(sending.promise)

      const resending = flow.resendCode()

      expect(flow.resendError.value).toBeNull()
      sending.resolve(undefined)
      await resending
    })

    it('drops the resend error when a code is entered', async () => {
      await onCodeScreen()
      refuses('sendEmailCode', 'unknown')
      await flow.resendCode()
      refuses('loginWithEmailCode', 'invalid_credentials')

      await flow.submitCode('000000')

      expect(flow.resendError.value).toBeNull()
    })

    it('shows no error of a code request the user has left behind', async () => {
      await onCodeScreen()
      const sending = deferred()
      mocked('sendEmailCode').mockReturnValue(sending.promise)
      const resending = flow.resendCode()

      flow.back()
      fake.auth.error = 'unknown'
      sending.reject(coded('unknown'))
      await resending

      expect(flow.resendError.value).toBeNull()
    })

    it("starts the next code without the last one's errors", async () => {
      await onCodeScreen()
      refuses('loginWithEmailCode', 'unknown')
      await flow.submitCode('123456')
      refuses('sendEmailCode', 'unknown')
      await flow.resendCode()
      flow.back()
      mocked('sendEmailCode').mockImplementation(async () => undefined)

      await flow.chooseEmail('ada@example.com')

      expect(flow.codeError.value).toBeNull()
      expect(flow.resendError.value).toBeNull()
    })

    it('forgets both errors when the flow starts over', async () => {
      await onCodeScreen()
      refuses('loginWithEmailCode', 'unknown')
      await flow.submitCode('123456')
      refuses('sendEmailCode', 'unknown')
      await flow.resendCode()

      flow.reset()

      expect(flow.codeError.value).toBeNull()
      expect(flow.resendError.value).toBeNull()
    })
  })

  describe('passkey', () => {
    /** The passkey is proven and Privy logs its account in. */
    const passkeyLogsIn = (hasWallet = true) => {
      mocked('loginWithPasskey').mockImplementation(async () => {
        fake.auth.status = 'authenticated'
        fake.auth.hasWallet = hasWallet
        fake.auth.isNew = false
        return 'logged_in'
      })
    }
    /** The store's question to the flow: is this login still wanted? */
    const stillWanted = (): boolean =>
      (mocked('loginWithPasskey').mock.calls[0][0] as () => boolean)()

    it('shows the passkey screen while the browser asks for the passkey', async () => {
      mocked('loginWithPasskey').mockReturnValue(new Promise(() => undefined))

      void flow.choosePasskey()
      await vi.advanceTimersByTimeAsync(0)

      expect(flow.state.value).toBe('passkey.verifying')
      expect(flow.busy.value).toBe(true)
    })

    it('connects the wallet of the account the passkey logs in to, and finishes', async () => {
      passkeyLogsIn()

      const pending = flow.choosePasskey()
      await vi.advanceTimersByTimeAsync(0)
      expect(flow.state.value).toBe('passkey.connected')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      await pending

      expect(fake.auth.provisionWallet).toHaveBeenCalledTimes(1)
      expect(flow.state.value).toBe('done')
      expect(fake.access.closeAccessDialog).toHaveBeenCalledTimes(1)
    })

    it('counts the choice and the login as a passkey one', async () => {
      passkeyLogsIn()

      const pending = flow.choosePasskey()
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      await pending

      expect(fake.track).toHaveBeenCalledWith(
        'Privy_Onboarding_Method_Selected',
        {
          method: 'passkey',
        },
      )
      expect(fake.track).toHaveBeenCalledWith(
        'Privy_Onboarding_Login_Succeeded',
        {
          method: 'passkey',
          isNew: false,
        },
      )
    })

    it('goes back to the entry screen when the user dismisses the prompt', async () => {
      await flow.choosePasskey()

      expect(flow.state.value).toBe('entry')
      expect(flow.errorKind.value).toBeNull()
      expect(events()).not.toContain('Privy_Onboarding_Login_Succeeded')
      expect(events()).not.toContain('Privy_Onboarding_Passkey_Failed')
      expect(fake.auth.provisionWallet).not.toHaveBeenCalled()
    })

    it('ends no login when the user dismisses the prompt', async () => {
      await flow.choosePasskey()

      expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
    })

    it('shows the passkey error when Privy does not know the passkey', async () => {
      mocked('loginWithPasskey').mockImplementation(async () => {
        fake.auth.error = 'invalid_credentials'
        throw coded('invalid_credentials')
      })

      await flow.choosePasskey()

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('passkey')
      expect(fake.track).toHaveBeenCalledWith(
        'Privy_Onboarding_Passkey_Failed',
        {
          reason: 'invalid_credentials',
        },
      )
    })

    it('starts over from the entry screen on "Try again"', async () => {
      mocked('loginWithPasskey').mockRejectedValue(coded('invalid_credentials'))
      await flow.choosePasskey()

      await flow.retry()

      expect(flow.state.value).toBe('entry')
    })

    it('has no back arrow on its screens', async () => {
      mocked('loginWithPasskey').mockReturnValue(new Promise(() => undefined))

      void flow.choosePasskey()
      await vi.advanceTimersByTimeAsync(0)

      expect(flow.backTarget.value).toBeNull()
    })

    describe('when the modal is closed', () => {
      it('tells the store the passkey is no longer wanted while the prompt is up', async () => {
        const proving = deferred<'logged_in' | 'cancelled'>()
        mocked('loginWithPasskey').mockReturnValue(proving.promise)
        const pending = flow.choosePasskey()
        await vi.advanceTimersByTimeAsync(0)
        expect(stillWanted()).toBe(true)

        await flow.cancel()

        expect(stillWanted()).toBe(false)
        proving.resolve('cancelled')
        await pending
        expect(flow.state.value).toBe('entry')
        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('drops a login that was made all the same', async () => {
        const proving = deferred<'logged_in' | 'cancelled'>()
        mocked('loginWithPasskey').mockReturnValue(proving.promise)
        const pending = flow.choosePasskey()
        await vi.advanceTimersByTimeAsync(0)
        await flow.cancel()

        proving.resolve('logged_in')
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        expect(fake.auth.provisionWallet).not.toHaveBeenCalled()
        expect(flow.state.value).toBe('entry')
      })

      it('drops a passkey login whose wallet was never connected', async () => {
        passkeyLogsIn()
        const pending = flow.choosePasskey()
        await vi.advanceTimersByTimeAsync(0)
        expect(flow.state.value).toBe('passkey.connected')

        await flow.cancel()
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        expect(flow.state.value).toBe('entry')
      })

      it('says nothing of a failure that comes after', async () => {
        const proving = deferred<'logged_in' | 'cancelled'>()
        mocked('loginWithPasskey').mockReturnValue(proving.promise)
        const pending = flow.choosePasskey()
        await vi.advanceTimersByTimeAsync(0)
        await flow.cancel()

        proving.reject(coded('network_error'))
        await pending

        expect(flow.state.value).toBe('entry')
        expect(events()).not.toContain('Privy_Onboarding_Passkey_Failed')
      })
    })
  })

  describe('wallet setup and opt-in', () => {
    const reachWalletSetupFailure = async () => {
      loginSucceeds('completeOAuth', false)
      ;(
        fake.auth.provisionWallet as ReturnType<typeof vi.fn>
      ).mockRejectedValueOnce(coded('embedded_wallet_creation_error'))
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS)
      await pending
    }

    it('cannot be closed while the wallet is being set up', async () => {
      loginSucceeds('completeOAuth', false)
      ;(fake.auth.provisionWallet as ReturnType<typeof vi.fn>).mockReturnValue(
        new Promise(() => undefined),
      )

      void flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)

      expect(flow.state.value).toBe('wallet.setup')
      expect(flow.isPersistent.value).toBe(true)
    })

    it('shows the wallet error instead of the opt-in when setup fails', async () => {
      await reachWalletSetupFailure()

      expect(flow.state.value).toBe('error')
      expect(flow.errorKind.value).toBe('wallet')
    })

    it('retries only the wallet setup after a wallet error', async () => {
      await reachWalletSetupFailure()

      const pending = flow.retry()
      await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
      await pending

      expect(fake.auth.completeOAuth).toHaveBeenCalledTimes(1)
      expect(fake.auth.provisionWallet).toHaveBeenCalledTimes(2)
      expect(flow.state.value).toBe('account.ready')
    })

    it('finishes without the opt-in when a user who has a wallet retries a failed connect', async () => {
      loginSucceeds('completeOAuth', true)
      mocked('provisionWallet').mockRejectedValueOnce(
        coded('embedded_wallet_webview_not_loaded'),
      )
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      await pending
      expect(flow.errorKind.value).toBe('wallet')

      await flow.retry()

      expect(flow.state.value).toBe('done')
      expect(events()).not.toContain('Privy_Onboarding_Wallet_Provisioned')
    })

    it('finishes quietly when the modal is dismissed while the wallet is being set up', async () => {
      loginSucceeds('completeOAuth', false)
      const provisioning = deferred()
      mocked('provisionWallet').mockReturnValue(provisioning.promise)
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      expect(flow.state.value).toBe('wallet.setup')

      await flow.cancel()
      provisioning.resolve(undefined)
      await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
      await pending

      // The wallet is connected; the opt-in is not asked behind a closed modal.
      expect(flow.state.value).toBe('done')
      expect(fake.auth.setOptIn).not.toHaveBeenCalled()
      expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
    })

    it('drops the login when wallet setup fails after the modal was dismissed', async () => {
      loginSucceeds('completeOAuth', false)
      const provisioning = deferred()
      mocked('provisionWallet').mockReturnValue(provisioning.promise)
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)

      await flow.cancel()
      provisioning.reject(coded('embedded_wallet_creation_error'))
      await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
      await pending

      expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
      expect(flow.state.value).toBe('entry')
    })

    it('returns to the entry screen when retrying after a Google error', async () => {
      flow.failGoogle('access_denied')

      await flow.retry()

      expect(flow.state.value).toBe('entry')
    })

    it('records the opt-in choice and finishes', async () => {
      loginSucceeds('completeOAuth', false)
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS)
      await pending

      flow.chooseOptIn(true)

      expect(fake.auth.setOptIn).toHaveBeenCalledWith(true)
      expect(flow.state.value).toBe('done')
      expect(fake.access.closeAccessDialog).toHaveBeenCalled()
    })
  })

  describe('closing the modal', () => {
    it('counts closing the opt-in screen as "create account only"', async () => {
      loginSucceeds('completeOAuth', false)
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS)
      await pending

      await flow.cancel()

      expect(fake.auth.setOptIn).toHaveBeenCalledWith(false)
      expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
    })

    it('drops a login whose wallet was never connected, and nothing continues', async () => {
      loginSucceeds('completeOAuth', false)
      const pending = flow.resumeGoogle('code-1', 'state-1')
      await vi.advanceTimersByTimeAsync(0)
      expect(flow.state.value).toBe('google.connected')

      await flow.cancel()
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
      await pending

      expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
      expect(fake.auth.provisionWallet).not.toHaveBeenCalled()
      expect(flow.state.value).toBe('entry')
      expect(fake.track).toHaveBeenCalledWith('Privy_Onboarding_Abandoned', {
        state: 'google.connected',
        method: 'google',
      })
    })

    it('leaves a logged-out tab alone when the entry screen is closed', async () => {
      await flow.enter()

      await flow.cancel()

      expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
    })

    // "Continue as" and "Try again" connect the wallet from screens that
    // stay as they are meanwhile. Closing the modal then is closing it on a
    // login whose wallet is not connected yet, like on the screens above.
    describe('while a wallet is being connected', () => {
      /** The "Continue as" screen, for a user who has a wallet. */
      const offeredToContinue = async () => {
        mocked('findExistingLogin').mockResolvedValue({
          email: 'ada@example.com',
        })
        await flow.enter()
        expect(flow.state.value).toBe('existing_login')
        loginSucceeds('continueWithExistingLogin', true)
      }
      /** The wallet error screen, for a user who has a wallet. */
      const walletErrorShown = async () => {
        loginSucceeds('completeOAuth', true)
        mocked('provisionWallet').mockRejectedValueOnce(
          coded('embedded_wallet_webview_not_loaded'),
        )
        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending
        expect(flow.errorKind.value).toBe('wallet')
      }

      it('drops the login when closed during "Continue as", and nothing is connected behind it', async () => {
        await offeredToContinue()
        const connecting = deferred()
        mocked('provisionWallet').mockReturnValue(connecting.promise)
        const pending = flow.continueAsExisting()
        await vi.advanceTimersByTimeAsync(0)
        expect(fake.auth.provisionWallet).toHaveBeenCalledTimes(1)

        await flow.cancel()
        // The auth store stops a connection whose login has ended.
        connecting.reject(new Error('The Privy login ended'))
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        expect(flow.state.value).toBe('entry')
        expect(flow.errorKind.value).toBeNull()
        expect(fake.addToastMessage).not.toHaveBeenCalled()
      })

      it('drops the login when closed while Privy is still asked for it', async () => {
        await offeredToContinue()
        const asking = deferred()
        mocked('continueWithExistingLogin').mockReturnValue(asking.promise)
        const pending = flow.continueAsExisting()

        await flow.cancel()
        asking.resolve(undefined)
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        expect(fake.auth.provisionWallet).not.toHaveBeenCalled()
        expect(flow.state.value).toBe('entry')
      })

      it('drops the login when closed during "Try again" after a wallet error', async () => {
        await walletErrorShown()
        const connecting = deferred()
        mocked('provisionWallet').mockReturnValue(connecting.promise)
        const pending = flow.retry()
        await vi.advanceTimersByTimeAsync(0)
        expect(fake.auth.provisionWallet).toHaveBeenCalledTimes(2)

        await flow.cancel()
        connecting.reject(new Error('The Privy login ended'))
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        expect(flow.state.value).toBe('entry')
        expect(flow.errorKind.value).toBeNull()
      })

      it('still drops the login when an earlier "Continue as", closed since, ends meanwhile', async () => {
        await offeredToContinue()
        const earlier = deferred()
        mocked('continueWithExistingLogin').mockReturnValueOnce(earlier.promise)
        const closed = flow.continueAsExisting()
        await flow.cancel()
        // The modal is opened again, and "Continue as" chosen again.
        await offeredToContinue()
        const connecting = deferred()
        mocked('provisionWallet').mockReturnValue(connecting.promise)
        const pending = flow.continueAsExisting()
        await vi.advanceTimersByTimeAsync(0)
        earlier.resolve(undefined)
        await closed

        await flow.cancel()
        connecting.reject(new Error('The Privy login ended'))
        await pending

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(2)
      })

      it('keeps the login when "Continue as" is closed before the user chose it', async () => {
        await offeredToContinue()

        await flow.cancel()

        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('keeps the login when closed on the error of a "Continue as" that found none', async () => {
        await offeredToContinue()
        mocked('continueWithExistingLogin').mockRejectedValue(
          new Error('No Privy login to continue with'),
        )
        await flow.continueAsExisting()
        expect(flow.errorKind.value).toBe('generic')

        await flow.cancel()

        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('ends nothing when the modal is opened and closed again after the wallet was connected', async () => {
        await offeredToContinue()
        const pending = flow.continueAsExisting()
        await vi.runAllTimersAsync()
        await pending
        expect(flow.state.value).toBe('done')

        await flow.cancel()

        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      // Once the wallet is connected the flow closes the dialog itself, and
      // the dialog tells the flow that it closed the moment it does (see
      // ModuleAccessWallet). That is no login left without a wallet.
      describe('when the flow closes the dialog itself, the wallet connected', () => {
        let stopTelling: () => void = () => undefined
        beforeEach(() => {
          const dialogOpen = ref(true)
          ;(
            fake.access.closeAccessDialog as ReturnType<typeof vi.fn>
          ).mockImplementation(() => {
            dialogOpen.value = false
          })
          stopTelling = watch(dialogOpen, open => {
            if (!open) void flow.cancel()
          })
        })
        afterEach(() => stopTelling())

        it('keeps the login that "Continue as" connected', async () => {
          await offeredToContinue()

          await flow.continueAsExisting()
          await vi.runAllTimersAsync()

          expect(fake.access.closeAccessDialog).toHaveBeenCalledTimes(1)
          expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
          expect(events()).not.toContain('Privy_Onboarding_Abandoned')
        })

        it('keeps the login that "Try again" connected', async () => {
          await walletErrorShown()

          await flow.retry()
          await vi.runAllTimersAsync()

          expect(fake.access.closeAccessDialog).toHaveBeenCalledTimes(1)
          expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
        })

        it('still drops a login closed on while "Continue as" is connecting it', async () => {
          await offeredToContinue()
          const connecting = deferred()
          mocked('provisionWallet').mockReturnValue(connecting.promise)
          const pending = flow.continueAsExisting()
          await vi.advanceTimersByTimeAsync(0)

          ;(fake.access.closeAccessDialog as () => void)()
          await vi.advanceTimersByTimeAsync(0)
          connecting.reject(new Error('The Privy login ended'))
          await pending

          expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
        })
      })

      it('ends nothing when the modal is closed after "Try again" connected the wallet', async () => {
        await walletErrorShown()
        await flow.retry()
        expect(flow.state.value).toBe('done')

        await flow.cancel()

        expect(fake.auth.useDifferentAccount).not.toHaveBeenCalled()
      })

      it('does not log out twice when closed during "Use a different account"', async () => {
        await offeredToContinue()
        const logout = deferred()
        mocked('useDifferentAccount').mockReturnValue(logout.promise)
        const leaving = flow.useDifferentAccount()

        await flow.cancel()
        logout.resolve(undefined)
        await leaving

        expect(fake.auth.useDifferentAccount).toHaveBeenCalledTimes(1)
      })
    })
  })

  // A funnel can only show where users leave if every way out of a screen
  // says so: going on, a failure, Back, or the modal closing. A failure that
  // sent nothing would look like a user who walked away.
  describe('what analytics is told about where users leave', () => {
    /** The payloads sent with an event, in order. */
    const told = (event: string) =>
      fake.track.mock.calls
        .filter(call => call[0] === event)
        .map(call => call[1])
    const offeredToContinue = async () => {
      mocked('findExistingLogin').mockResolvedValue({
        email: 'ada@example.com',
      })
      await flow.enter()
    }

    it('is never told the email address or the code', async () => {
      await flow.chooseEmail('ada@example.com')
      refuses('loginWithEmailCode', 'invalid_credentials')
      await flow.submitCode('000000')
      loginSucceeds('loginWithEmailCode', false)
      const pending = flow.submitCode('123456')
      await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS)
      await pending
      flow.chooseOptIn(true)

      const sent = JSON.stringify(fake.track.mock.calls)
      expect(events()).toContain('Privy_Onboarding_Completed')
      expect(sent).not.toContain('ada')
      expect(sent).not.toContain('example.com')
      expect(sent).not.toContain('000000')
      expect(sent).not.toContain('123456')
    })

    describe('the "Continue as" prompt', () => {
      it('says the prompt was shown', async () => {
        await offeredToContinue()

        expect(told('Privy_Onboarding_Existing_Login_Viewed')).toHaveLength(1)
      })

      it('says nothing of a prompt when the entry screen is shown', async () => {
        await flow.enter()

        expect(told('Privy_Onboarding_Existing_Login_Viewed')).toHaveLength(0)
      })

      it('counts "Continue as" as a way to log in, and the login as that one', async () => {
        await offeredToContinue()
        loginSucceeds('continueWithExistingLogin', true)

        await flow.continueAsExisting()

        expect(told('Privy_Onboarding_Method_Selected')).toEqual([
          { method: 'existing' },
        ])
        expect(told('Privy_Onboarding_Login_Succeeded')).toEqual([
          { method: 'existing', isNew: false },
        ])
      })

      it('says why when the login could not be continued', async () => {
        await offeredToContinue()
        refuses('continueWithExistingLogin', 'missing_or_invalid_token')

        await flow.continueAsExisting()

        expect(told('Privy_Onboarding_Existing_Login_Failed')).toEqual([
          { reason: 'missing_or_invalid_token' },
        ])
      })

      it('says nothing of a failure that comes after the modal was closed', async () => {
        await offeredToContinue()
        const continuing = deferred()
        mocked('continueWithExistingLogin').mockReturnValue(continuing.promise)
        const pending = flow.continueAsExisting()

        await flow.cancel()
        continuing.reject(coded('missing_or_invalid_token'))
        await pending

        expect(told('Privy_Onboarding_Existing_Login_Failed')).toHaveLength(0)
      })

      it('says the user chose a different account', async () => {
        await offeredToContinue()

        await flow.useDifferentAccount()

        expect(
          told('Privy_Onboarding_Different_Account_Selected'),
        ).toHaveLength(1)
      })
    })

    describe('the email code', () => {
      it('says why when the code could not be sent', async () => {
        refuses('sendEmailCode', 'invalid_credentials')

        await flow.chooseEmail('ada@example.com')

        expect(told('Privy_Onboarding_Email_Code_Send_Failed')).toEqual([
          { reason: 'invalid_credentials' },
        ])
        expect(events()).not.toContain('Privy_Onboarding_Email_Code_Sent')
      })

      it('says nothing of a code that could not be sent once the modal was closed', async () => {
        const sending = deferred()
        mocked('sendEmailCode').mockReturnValue(sending.promise)
        const pending = flow.chooseEmail('ada@example.com')

        await flow.cancel()
        sending.reject(coded('invalid_credentials'))
        await pending

        expect(told('Privy_Onboarding_Email_Code_Send_Failed')).toHaveLength(0)
      })

      it('says why when a new code could not be sent', async () => {
        await flow.chooseEmail('ada@example.com')
        await vi.advanceTimersByTimeAsync(RESEND_COOLDOWN_SECONDS * 1000)
        refuses('sendEmailCode', 'too_many_requests')

        await flow.resendCode()

        expect(told('Privy_Onboarding_Email_Code_Resend_Failed')).toEqual([
          { reason: 'too_many_requests' },
        ])
        expect(events()).not.toContain('Privy_Onboarding_Email_Code_Resent')
      })

      it('says nothing of a new code that could not be sent once the modal was closed', async () => {
        await flow.chooseEmail('ada@example.com')
        await vi.advanceTimersByTimeAsync(RESEND_COOLDOWN_SECONDS * 1000)
        const sending = deferred()
        mocked('sendEmailCode').mockReturnValue(sending.promise)
        const pending = flow.resendCode()

        await flow.cancel()
        sending.reject(coded('too_many_requests'))
        await pending

        expect(told('Privy_Onboarding_Email_Code_Resend_Failed')).toHaveLength(
          0,
        )
      })

      it('says a code was entered, and which try it was', async () => {
        await flow.chooseEmail('ada@example.com')
        refuses('loginWithEmailCode', 'invalid_credentials')

        await flow.submitCode('000000')
        await flow.submitCode('111111')

        expect(told('Privy_Onboarding_Email_Code_Submitted')).toEqual([
          { attempt: 1 },
          { attempt: 2 },
        ])
      })

      it('says a code was entered before it is known whether it is right', async () => {
        await flow.chooseEmail('ada@example.com')
        mocked('loginWithEmailCode').mockReturnValue(deferred().promise)

        void flow.submitCode('000000')
        await vi.advanceTimersByTimeAsync(0)

        expect(told('Privy_Onboarding_Email_Code_Submitted')).toEqual([
          { attempt: 1 },
        ])
      })

      it('says the user went back from the code screen', async () => {
        await flow.chooseEmail('ada@example.com')

        flow.back()

        expect(told('Privy_Onboarding_Back_Selected')).toEqual([
          { state: 'email.code' },
        ])
      })

      it('says nothing of a Back that leads nowhere', async () => {
        await flow.enter()

        flow.back()

        expect(told('Privy_Onboarding_Back_Selected')).toHaveLength(0)
      })
    })

    describe('the wallet', () => {
      it('says why when the wallet of an account that has none could not be set up', async () => {
        loginSucceeds('completeOAuth', false)
        refuses('provisionWallet', 'embedded_wallet_creation_error')

        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(
          CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS,
        )
        await pending

        expect(told('Privy_Onboarding_Wallet_Failed')).toEqual([
          { reason: 'embedded_wallet_creation_error', method: 'google' },
        ])
      })

      it('says why when the wallet of an account that has one could not be connected', async () => {
        await flow.chooseEmail('ada@example.com')
        loginSucceeds('loginWithEmailCode', true)
        refuses('provisionWallet', 'embedded_wallet_webview_not_loaded')

        const pending = flow.submitCode('123456')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        expect(told('Privy_Onboarding_Wallet_Failed')).toEqual([
          { reason: 'embedded_wallet_webview_not_loaded', method: 'email' },
        ])
      })

      it('says so when the setup fails behind a dismissed modal, where no error is shown', async () => {
        loginSucceeds('completeOAuth', false)
        const provisioning = deferred()
        mocked('provisionWallet').mockReturnValue(provisioning.promise)
        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)

        await flow.cancel()
        provisioning.reject(coded('embedded_wallet_creation_error'))
        await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
        await pending

        expect(told('Privy_Onboarding_Wallet_Failed')).toEqual([
          { reason: 'unknown', method: 'google' },
        ])
      })

      it('says nothing of a wallet that fails after the user closed the modal on it', async () => {
        await offeredToContinue()
        loginSucceeds('continueWithExistingLogin', true)
        const connecting = deferred()
        mocked('provisionWallet').mockReturnValue(connecting.promise)
        const pending = flow.continueAsExisting()
        await vi.advanceTimersByTimeAsync(0)

        await flow.cancel()
        connecting.reject(new Error('The Privy login ended'))
        await pending

        expect(told('Privy_Onboarding_Wallet_Failed')).toHaveLength(0)
      })
    })

    describe('the error screen', () => {
      it('says which error was up when the modal is closed', async () => {
        flow.failGoogle('access_denied')

        await flow.cancel()

        expect(told('Privy_Onboarding_Abandoned')).toEqual([
          { state: 'error', method: 'google', error: 'google' },
        ])
      })

      it('says the login was a Google one when the modal is closed before leaving for Google', async () => {
        mocked('startGoogleLogin').mockReturnValue(deferred<string>().promise)
        void flow.chooseGoogle('/swap')
        await vi.advanceTimersByTimeAsync(0)

        await flow.cancel()

        expect(told('Privy_Onboarding_Abandoned')).toEqual([
          { state: 'google.verifying', method: 'google' },
        ])
      })

      it('names no error for a modal closed on another screen', async () => {
        await flow.chooseEmail('ada@example.com')

        await flow.cancel()

        expect(told('Privy_Onboarding_Abandoned')).toEqual([
          { state: 'email.code', method: 'email' },
        ])
      })

      it('says the user tried again, and after which error', async () => {
        loginSucceeds('completeOAuth', true)
        mocked('provisionWallet').mockRejectedValueOnce(
          coded('embedded_wallet_webview_not_loaded'),
        )
        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        await flow.retry()

        expect(told('Privy_Onboarding_Retry_Selected')).toEqual([
          { error: 'wallet' },
        ])
      })
    })

    describe('finishing', () => {
      it('says a user who has a wallet finished, and how they logged in', async () => {
        loginSucceeds('completeOAuth', true)

        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'google', isNew: false },
        ])
      })

      it('says a new user finished only once the opt-in is answered', async () => {
        await flow.chooseEmail('ada@example.com')
        mocked('loginWithEmailCode').mockImplementation(async () => {
          fake.auth.hasWallet = false
          fake.auth.isNew = true
        })
        const pending = flow.submitCode('123456')
        await vi.advanceTimersByTimeAsync(
          CONNECTED_HOLD_MS + WALLET_SETUP_MIN_MS,
        )
        await pending
        expect(flow.state.value).toBe('account.ready')
        expect(told('Privy_Onboarding_Completed')).toHaveLength(0)

        flow.chooseOptIn(false)

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'email', isNew: true },
        ])
      })

      it('says a passkey login finished', async () => {
        mocked('loginWithPasskey').mockImplementation(async () => {
          fake.auth.hasWallet = true
          return 'logged_in'
        })

        const pending = flow.choosePasskey()
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'passkey', isNew: false },
        ])
      })

      it('says a login continued with finished', async () => {
        await offeredToContinue()
        loginSucceeds('continueWithExistingLogin', true)

        await flow.continueAsExisting()

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'existing', isNew: false },
        ])
      })

      it('says a wallet set up behind a dismissed modal finished', async () => {
        loginSucceeds('completeOAuth', false)
        const provisioning = deferred()
        mocked('provisionWallet').mockReturnValue(provisioning.promise)
        const pending = flow.resumeGoogle('code-1', 'state-1')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)

        await flow.cancel()
        provisioning.resolve(undefined)
        await vi.advanceTimersByTimeAsync(WALLET_SETUP_MIN_MS)
        await pending

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'google', isNew: false },
        ])
      })

      it('says a wallet connected by "Try again" finished, with the login it began with', async () => {
        await flow.chooseEmail('ada@example.com')
        loginSucceeds('loginWithEmailCode', true)
        mocked('provisionWallet').mockRejectedValueOnce(
          coded('embedded_wallet_webview_not_loaded'),
        )
        const pending = flow.submitCode('123456')
        await vi.advanceTimersByTimeAsync(CONNECTED_HOLD_MS)
        await pending

        await flow.retry()

        expect(told('Privy_Onboarding_Completed')).toEqual([
          { method: 'email', isNew: false },
        ])
      })

      it("does not carry one flow's login into the next", async () => {
        await flow.chooseEmail('ada@example.com')
        await flow.cancel()
        fake.track.mockClear()

        flow.failGoogle('access_denied')
        await flow.cancel()

        expect(told('Privy_Onboarding_Abandoned')).toEqual([
          { state: 'error', method: 'google', error: 'google' },
        ])
      })
    })
  })
})
