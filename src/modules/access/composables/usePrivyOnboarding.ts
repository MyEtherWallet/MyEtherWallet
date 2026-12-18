import { computed, ref } from 'vue'
import i18n from '@/i18n'
import { analytics } from '@/analytics'
import { OnboardingEvent, type OnboardingPayload } from '@/analytics/events'
import {
  CONNECTED_HOLD_MS,
  EXISTING_LOGIN_CHECK_MS,
  GOOGLE_VERIFY_TIMEOUT_MS,
  RESEND_COOLDOWN_SECONDS,
  RETURN_TO_KEY,
  WALLET_SETUP_MIN_MS,
  type OnboardingError,
  type OnboardingState,
} from '@/modules/access/common/privyOnboarding'
import { privyWalletOffered } from '@/providers/privy/accountOffer'
import { useAccessStore } from '@/stores/accessStore'
import { useAuthStore } from '@/stores/authStore'
import { useGlobalStore } from '@/stores/globalStore'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import { navigateTo } from '@/utils/navigateTo'

/**
 * State machine for the Google / email / passkey login screens (MEW-2289).
 * The state is shared: the connect modal reads it for its header, the screens
 * render from it, and the OAuth callback route drives it after the Google
 * redirect.
 *
 * `run` identifies the current pass through the flow. Anything that awaits
 * compares its token afterwards, so closing the modal stops what was pending.
 */
const state = ref<OnboardingState>('entry')
const email = ref('')
const existingEmail = ref<string | undefined>()
const errorKind = ref<OnboardingError | null>(null)
/** i18n key of the problem with the entry screen's email field, if any. */
const emailError = ref<string | null>(null)
/** Seconds until "Resend code" can be used again. */
const resendIn = ref(0)
/** Privy refused more attempts on this code: a new one must be requested. */
const codeLocked = ref(false)
const codeAttempts = ref(0)
/** i18n key of why the last code entered did not log the user in, if any. */
const codeError = ref<string | null>(null)
/** i18n key of why a new code could not be sent, if one could not. */
const resendError = ref<string | null>(null)
/** The user action still waiting on Privy, if any: one at a time. */
const inFlight = ref<symbol | null>(null)
/** The modal was dismissed during wallet setup: finish without the opt-in. */
let dismissedDuringSetup = false
/**
 * A login is being connected from a screen that stays as it is meanwhile:
 * "Continue as", or "Try again" after a wallet error. The state does not say
 * so, and closing the modal then is closing it on a login whose wallet is
 * not connected yet (see `cancel`).
 */
let connectingLogin = false
/**
 * How the user of this pass logs in. Analytics only: the events past the
 * choice carry it, so a funnel can be read for one way of logging in.
 */
let method: OnboardingPayload['method']
let run = 0
let resendTimer: ReturnType<typeof setInterval> | undefined

/** States a login has reached while its wallet is not connected yet. */
const LOGGED_IN_WITHOUT_WALLET: OnboardingState[] = [
  'google.connected',
  'email.code.success',
  'passkey.connected',
]
const IDLE_STATES: OnboardingState[] = [
  'entry',
  'checking',
  'existing_login',
  'done',
]
const CODE_ENTRY_STATES: OnboardingState[] = ['email.code', 'email.code.error']
const TOO_MANY_ATTEMPTS = /too_many|max_attempts|exceeded/
/** Privy's answer to a code that is wrong or has expired. */
const WRONG_CODE = 'invalid_credentials'

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

const track = (event: OnboardingEvent, payload?: OnboardingPayload): void => {
  void analytics.trackOnboardingEvent(event, payload)
}

const stopResendCooldown = (): void => {
  clearInterval(resendTimer)
  resendTimer = undefined
}

const startResendCooldown = (): void => {
  stopResendCooldown()
  resendIn.value = RESEND_COOLDOWN_SECONDS
  resendTimer = setInterval(() => {
    resendIn.value = Math.max(resendIn.value - 1, 0)
    if (resendIn.value === 0) stopResendCooldown()
  }, 1000)
}

/** Back to a fresh entry screen; anything still pending is abandoned. */
const reset = (): void => {
  run += 1
  inFlight.value = null
  dismissedDuringSetup = false
  connectingLogin = false
  method = undefined
  stopResendCooldown()
  state.value = 'entry'
  email.value = ''
  existingEmail.value = undefined
  errorKind.value = null
  emailError.value = null
  resendIn.value = 0
  codeLocked.value = false
  codeAttempts.value = 0
  codeError.value = null
  resendError.value = null
}

/**
 * The browser can bring this page back from Google out of its page cache,
 * frozen on "Verifying…" with nothing left to wait for.
 */
const resetWhenRestoredFromCache = (event: PageTransitionEvent): void => {
  if (event.persisted && state.value === 'google.verifying') reset()
}

/**
 * Run a user action unless another one is still waiting on Privy, so a second
 * click cannot send a second code or check a code twice.
 */
const exclusive = async (action: () => Promise<void>): Promise<void> => {
  if (inFlight.value) return
  const mine = Symbol('action')
  inFlight.value = mine
  try {
    await action()
  } finally {
    if (inFlight.value === mine) inFlight.value = null
  }
}

export const usePrivyOnboarding = () => {
  const auth = useAuthStore()
  const accessStore = useAccessStore()
  const globalStore = useGlobalStore()
  const toastStore = useToastStore()
  const { t } = i18n.global

  /**
   * The modal's network, when the embedded wallet can be connected on it: an
   * EVM network or Bitcoin.
   */
  const walletChain = () =>
    privyWalletOffered(accessStore.selectedChain)
      ? accessStore.selectedChain
      : null

  const fail = (kind: OnboardingError): void => {
    // Blocked storage reaches every Privy call; it has its own message.
    errorKind.value = auth.error === 'storage_error' ? 'storage' : kind
    state.value = 'error'
  }

  const connectWallet = (): Promise<void> =>
    auth.provisionWallet(walletChain() ?? undefined)

  /** The Privy error code of the step that just failed. */
  const failure = (): string => auth.error ?? 'unknown'

  const trackWalletFailed = (): void => {
    track(OnboardingEvent.WALLET_FAILED, { reason: failure(), method })
  }

  const finish = (): void => {
    track(OnboardingEvent.COMPLETED, { method, isNew: auth.isNew })
    // The wallet is connected, so the login is no longer one being connected.
    // This comes before the dialog is closed below: the dialog tells the flow
    // that it closed at once (`cancel`), and a login still marked would be
    // dropped there, leaving the wallet just connected watch-only.
    connectingLogin = false
    state.value = 'done'
    const chain = walletChain()
    if (chain) globalStore.setSelectedNetwork(chain.name)
    accessStore.closeAccessDialog()
    toastStore.addToastMessage({
      text: t('access_wallet.social.toast.logged_in'),
      type: ToastType.Success,
    })
  }

  /** A login that finished after its screen was left belongs to nothing. */
  const dropStaleLogin = (): void => {
    void auth.useDifferentAccount().catch(() => undefined)
  }

  const setUpWallet = async (token: number): Promise<void> => {
    state.value = 'wallet.setup'
    try {
      await Promise.all([wait(WALLET_SETUP_MIN_MS), connectWallet()])
    } catch {
      if (token !== run) return
      trackWalletFailed()
      if (dismissedDuringSetup) {
        // Nobody is looking at the modal any more: no error screen, no login.
        reset()
        dropStaleLogin()
        return
      }
      fail('wallet')
      return
    }
    if (token !== run) return
    track(OnboardingEvent.WALLET_PROVISIONED)
    if (dismissedDuringSetup) {
      // Connected, but the opt-in is not asked behind a closed modal.
      finish()
      return
    }
    state.value = 'account.ready'
  }

  /**
   * After a login: a user with a wallet is connected while the success screen
   * holds and then finishes; a user without one goes through wallet setup and
   * the opt-in. The new-user flag plays no part in this.
   */
  const afterLogin = async (
    token: number,
    hold: Promise<void>,
  ): Promise<void> => {
    if (!auth.hasWallet) {
      await hold
      if (token === run) await setUpWallet(token)
      return
    }
    try {
      await Promise.all([hold, connectWallet()])
    } catch {
      if (token !== run) return
      trackWalletFailed()
      fail('wallet')
      return
    }
    if (token === run) finish()
  }

  /**
   * The sign-in view opened: start fresh unless a flow is already under way.
   *
   * @param offerExistingLogin false when the view was opened to create a
   *   wallet, from the wallet chooser's "Don't have a wallet? Sign Up". The
   *   user is past "Continue as" by then and asked to sign up, so a login
   *   still valid in the tab is not offered again. It is left as it is: the
   *   next login ends it as it is completed (see the auth store).
   *
   * A tab that may hold a login shows neither screen until Privy has said
   * whether that login is still valid (`checking`): the entry screen is not
   * put up only to be replaced by "Continue as". A tab that holds none shows
   * the entry screen at once. The wait is short of forever: past
   * `EXISTING_LOGIN_CHECK_MS` the entry screen is shown and stays, whatever
   * Privy answers later.
   */
  const enter = async ({
    offerExistingLogin = true,
  }: { offerExistingLogin?: boolean } = {}): Promise<void> => {
    if (!IDLE_STATES.includes(state.value)) return
    reset()
    const token = run
    track(OnboardingEvent.ENTRY_VIEWED)
    if (!offerExistingLogin) return
    // Google and email are not offered on a network that has no embedded
    // wallet, so neither is continuing with a login made through them.
    if (!walletChain()) return
    if (!auth.mayHoldLogin()) return
    state.value = 'checking'
    const existing = await Promise.race([
      auth.findExistingLogin().catch(() => null),
      wait(EXISTING_LOGIN_CHECK_MS).then(() => null),
    ])
    // Only while this wait is what is on screen: the modal may have been
    // closed or opened again, or a reply from Google may have come in.
    if (token !== run || state.value !== 'checking') return
    if (!existing) {
      state.value = 'entry'
      return
    }
    existingEmail.value = existing.email
    state.value = 'existing_login'
    track(OnboardingEvent.EXISTING_LOGIN_VIEWED)
  }

  /** Reuse the login still valid in this tab: only ever on the user's click. */
  const continueAsExisting = (): Promise<void> =>
    exclusive(async () => {
      const token = run
      connectingLogin = true
      method = 'existing'
      track(OnboardingEvent.METHOD_SELECTED, { method })
      try {
        try {
          await auth.continueWithExistingLogin()
        } catch {
          if (token !== run) return
          track(OnboardingEvent.EXISTING_LOGIN_FAILED, { reason: failure() })
          fail('generic')
          return
        }
        if (token !== run) return
        track(OnboardingEvent.LOGIN_SUCCEEDED, { method, isNew: false })
        await afterLogin(token, Promise.resolve())
      } finally {
        // Only this pass's own mark: a later pass has set its own by now.
        if (token === run) connectingLogin = false
      }
    })

  const useDifferentAccount = (): Promise<void> =>
    exclusive(async () => {
      const token = run
      track(OnboardingEvent.DIFFERENT_ACCOUNT_SELECTED)
      await auth.useDifferentAccount().catch(() => undefined)
      // The modal was closed meanwhile and something else may be under way:
      // that is not this logout's to reset.
      if (token === run) reset()
    })

  /**
   * Leave for Google. `returnTo` is the in-app route to come back to; the
   * callback route validates it before using it.
   */
  const chooseGoogle = (returnTo: string): Promise<void> =>
    exclusive(async () => {
      const token = run
      method = 'google'
      track(OnboardingEvent.METHOD_SELECTED, { method })
      track(OnboardingEvent.GOOGLE_STARTED)
      state.value = 'google.verifying'
      let url: string
      try {
        sessionStorage.setItem(RETURN_TO_KEY, returnTo)
        url = await auth.startGoogleLogin()
      } catch {
        if (token !== run) return
        track(OnboardingEvent.GOOGLE_FAILED, {
          reason: auth.error ?? 'unknown',
        })
        fail('google')
        return
      }
      // The modal was closed while the login was being prepared: stay.
      if (token !== run) return
      window.addEventListener('pageshow', resetWhenRestoredFromCache, {
        once: true,
      })
      navigateTo(url)
    })

  /** The callback route has the code: finish the Google login. */
  const resumeGoogle = async (
    code: string,
    stateCode: string,
  ): Promise<void> => {
    run += 1
    const token = run
    // The page was left for Google and loaded again: the choice is told anew.
    method = 'google'
    inFlight.value = null
    errorKind.value = null
    state.value = 'google.verifying'
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), GOOGLE_VERIFY_TIMEOUT_MS)
    })
    const login = auth.completeOAuth(code, stateCode).then(() => 'ok' as const)
    try {
      const outcome = await Promise.race([login, timeout])
      if (outcome === 'timeout') {
        // Whatever the late answer is, this pass is over.
        login.then(dropStaleLogin, () => undefined)
        if (token !== run) return
        track(OnboardingEvent.GOOGLE_FAILED, { reason: 'timeout' })
        fail('timeout')
        return
      }
    } catch {
      if (token !== run) return
      track(OnboardingEvent.GOOGLE_FAILED, { reason: auth.error ?? 'unknown' })
      fail('google')
      return
    } finally {
      clearTimeout(timer)
    }
    if (token !== run) {
      dropStaleLogin()
      return
    }
    track(OnboardingEvent.GOOGLE_SUCCEEDED)
    track(OnboardingEvent.LOGIN_SUCCEEDED, {
      method: 'google',
      isNew: auth.isNew,
    })
    state.value = 'google.connected'
    await afterLogin(token, wait(CONNECTED_HOLD_MS))
  }

  /** The callback arrived without a code: consent denied, or the user went back. */
  const failGoogle = (reason: string): void => {
    run += 1
    method = 'google'
    track(OnboardingEvent.GOOGLE_FAILED, { reason })
    fail('google')
  }

  const chooseEmail = (address: string): Promise<void> =>
    exclusive(async () => {
      emailError.value = null
      method = 'email'
      track(OnboardingEvent.METHOD_SELECTED, { method })
      const token = run
      try {
        await auth.sendEmailCode(address)
      } catch {
        if (token !== run) return
        track(OnboardingEvent.EMAIL_CODE_SEND_FAILED, { reason: failure() })
        emailError.value = TOO_MANY_ATTEMPTS.test(auth.error ?? '')
          ? 'access_wallet.social.error.rate_limited'
          : 'access_wallet.social.error.send_code'
        return
      }
      if (token !== run) return
      email.value = address
      codeAttempts.value = 0
      codeLocked.value = false
      codeError.value = null
      resendError.value = null
      track(OnboardingEvent.EMAIL_CODE_SENT)
      state.value = 'email.code'
      startResendCooldown()
    })

  const submitCode = (code: string): Promise<void> =>
    exclusive(async () => {
      if (!CODE_ENTRY_STATES.includes(state.value)) return
      const token = run
      // Leave the error state while this code is checked, so a second wrong
      // code enters it again and the screen reacts to it like the first.
      state.value = 'email.code'
      resendError.value = null
      track(OnboardingEvent.EMAIL_CODE_SUBMITTED, {
        attempt: codeAttempts.value + 1,
      })
      try {
        await auth.loginWithEmailCode(email.value, code)
      } catch {
        if (token !== run) return
        codeAttempts.value += 1
        codeLocked.value = TOO_MANY_ATTEMPTS.test(auth.error ?? '')
        // Only Privy's refusal of the code itself is an incorrect code. A
        // request that never got an answer says nothing about the code.
        if (codeLocked.value) {
          codeError.value = 'access_wallet.social.code.too_many'
        } else if (auth.error === WRONG_CODE) {
          codeError.value = 'access_wallet.social.code.incorrect'
        } else {
          codeError.value = 'access_wallet.social.code.unverified'
        }
        track(OnboardingEvent.EMAIL_CODE_FAILED, {
          attempt: codeAttempts.value,
          reason: failure(),
        })
        state.value = 'email.code.error'
        return
      }
      if (token !== run) {
        dropStaleLogin()
        return
      }
      track(OnboardingEvent.LOGIN_SUCCEEDED, {
        method: 'email',
        isNew: auth.isNew,
      })
      state.value = 'email.code.success'
      await afterLogin(token, wait(CONNECTED_HOLD_MS))
    })

  const resendCode = (): Promise<void> =>
    exclusive(async () => {
      if (resendIn.value > 0 || !email.value) return
      const token = run
      resendError.value = null
      try {
        await auth.sendEmailCode(email.value)
      } catch {
        if (token !== run) return
        track(OnboardingEvent.EMAIL_CODE_RESEND_FAILED, { reason: failure() })
        // No new code went out, so the screen stays as it is and says so.
        resendError.value = TOO_MANY_ATTEMPTS.test(auth.error ?? '')
          ? 'access_wallet.social.error.rate_limited'
          : 'access_wallet.social.code.resend_failed'
        return
      }
      if (token !== run) return
      codeLocked.value = false
      track(OnboardingEvent.EMAIL_CODE_RESENT)
      state.value = 'email.code'
      startResendCooldown()
    })

  /**
   * Log in with a passkey. The browser asks for one, and Privy logs in the
   * account it was added to. A passkey Privy does not know is an error:
   * nothing here signs anyone up. Dismissing the browser's prompt leads back
   * to the entry screen, and no login is ended by it.
   */
  const choosePasskey = (): Promise<void> =>
    exclusive(async () => {
      const token = run
      method = 'passkey'
      track(OnboardingEvent.METHOD_SELECTED, { method })
      state.value = 'passkey.verifying'
      let outcome: 'logged_in' | 'cancelled'
      try {
        // A proof given after this screen was left is not to be used.
        outcome = await auth.loginWithPasskey(() => token === run)
      } catch {
        if (token !== run) return
        track(OnboardingEvent.PASSKEY_FAILED, {
          reason: auth.error ?? 'unknown',
        })
        fail('passkey')
        return
      }
      if (token !== run) {
        if (outcome === 'logged_in') dropStaleLogin()
        return
      }
      if (outcome === 'cancelled') {
        state.value = 'entry'
        return
      }
      track(OnboardingEvent.LOGIN_SUCCEEDED, {
        method: 'passkey',
        isNew: auth.isNew,
      })
      state.value = 'passkey.connected'
      await afterLogin(token, wait(CONNECTED_HOLD_MS))
    })

  const chooseOptIn = (value: boolean): void => {
    auth.setOptIn(value)
    finish()
  }

  /** The back arrow: from the code screens to the entry screen. */
  const back = (): void => {
    if (!CODE_ENTRY_STATES.includes(state.value)) return
    track(OnboardingEvent.BACK_SELECTED, { state: state.value })
    run += 1
    inFlight.value = null
    stopResendCooldown()
    state.value = 'entry'
  }

  /**
   * "Try again": a wallet error connects the wallet again (setting one up
   * only if the user still has none); anything else restarts the flow.
   */
  const retry = (): Promise<void> =>
    exclusive(async () => {
      if (errorKind.value) {
        track(OnboardingEvent.RETRY_SELECTED, { error: errorKind.value })
      }
      if (errorKind.value !== 'wallet') {
        reset()
        return
      }
      run += 1
      const token = run
      errorKind.value = null
      connectingLogin = true
      try {
        await afterLogin(token, Promise.resolve())
      } finally {
        if (token === run) connectingLogin = false
      }
    })

  /**
   * The modal closed, by its own buttons or by anything else (browser Back, a
   * link elsewhere). On the opt-in screen that means "create account only".
   * During wallet setup the setup is left to finish and then ends quietly. A
   * login whose wallet was never connected is dropped, so nothing carries on
   * in the background: the auth store stops a connection whose login has
   * ended. That goes for a wallet being connected by "Continue as" or "Try
   * again" as well.
   */
  const cancel = async (): Promise<void> => {
    const leaving = state.value
    if (leaving === 'wallet.setup') {
      dismissedDuringSetup = true
      return
    }
    if (leaving === 'account.ready') {
      chooseOptIn(false)
      return
    }
    const dropLogin =
      connectingLogin ||
      LOGGED_IN_WITHOUT_WALLET.includes(leaving) ||
      (leaving === 'error' && errorKind.value === 'wallet')
    if (!IDLE_STATES.includes(leaving)) {
      track(OnboardingEvent.ABANDONED, {
        state: leaving,
        method,
        // The error screen is one state for every error: say which it was.
        ...(errorKind.value ? { error: errorKind.value } : {}),
      })
    }
    reset()
    if (dropLogin) await auth.useDifferentAccount().catch(() => undefined)
  }

  /** A user action is waiting on Privy: its buttons should not act again. */
  const busy = computed(() => inFlight.value !== null)
  /** The modal's own close button is taken away while the wallet is set up. */
  const isPersistent = computed(() => state.value === 'wallet.setup')
  /**
   * Where the back arrow leads: the entry screen from the code screens,
   * nowhere otherwise. The entry screen is the dialog's first, so it has none.
   */
  const backTarget = computed<'entry' | null>(() =>
    CODE_ENTRY_STATES.includes(state.value) ? 'entry' : null,
  )

  return {
    state,
    email,
    existingEmail,
    errorKind,
    emailError,
    resendIn,
    codeLocked,
    codeError,
    resendError,
    busy,
    isPersistent,
    backTarget,
    enter,
    continueAsExisting,
    useDifferentAccount,
    chooseGoogle,
    resumeGoogle,
    failGoogle,
    chooseEmail,
    submitCode,
    resendCode,
    choosePasskey,
    chooseOptIn,
    back,
    retry,
    cancel,
    reset,
  }
}
