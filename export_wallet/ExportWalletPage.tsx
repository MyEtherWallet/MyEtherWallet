import { useEffect, useRef, useState } from 'react'
import { useExportWallet, useLogin, usePrivy } from '@privy-io/react-auth'
import { useExportWallet as useExportKeyOnlyWallet } from '@privy-io/react-auth/extended-chains'
import configs from '@/configs'
import { exportNetworkOf } from '@/utils/walletExportLink'
import { exportPageMessages } from './messages'
import { ownWallet, shortAddress, takeOpenedFor } from './openedFor'
import { forgetSdkSession } from './sdkSession'

/**
 * The page a Privy user gets a secret of their account from: its recovery
 * phrase, or the private key of its Bitcoin wallet. Both wallets come from
 * one seed, so the phrase restores the Bitcoin wallet too. Privy hands the
 * phrase out through the Ethereum wallet, and gives the Bitcoin wallet out
 * as a private key (in WIF) and nothing else. Which of the two it is follows
 * from the wallet the page was opened for, and the page says so on every
 * screen.
 *
 * Privy lets a wallet be exported only through its React SDK: Privy hands
 * the phrase over in its own modal on its own origin, through Copy buttons
 * and nowhere else, and this app never sees it. The app itself runs on
 * Privy's core SDK, whose login this SDK cannot read, so the user logs in
 * again here. This page does nothing else: log in, Privy's export screen,
 * log out, and a reminder that the phrase is now on the clipboard.
 *
 * A login is never reused. The React SDK keeps its login in localStorage,
 * which every tab shares and which outlives the tab. So the page shows the
 * export screen only for a login it has just seen made, once, and ends any
 * other login it finds before anything is shown.
 *
 * This folder is React, apart from the Vue app in `src/`: it has its own
 * tsconfig (React's JSX settings) and its own lint rules for hooks.
 */

/**
 * Set in this tab's sessionStorage when the user starts a login here. Its one
 * job is to survive the trip to Google and back; it is taken off again the
 * moment the page loads, whatever the page then decides.
 */
export const LOGIN_STARTED_KEY = 'mew-export-login'

/** How long the SDK may take to say whether there is a login. */
const SDK_READY_TIMEOUT_MS = 20_000
/**
 * How long Privy's wallet may take to become ready after a login. On the
 * return from Google the login is known before the wallet is.
 */
const WALLET_READY_TIMEOUT_MS = 15_000
const WALLET_READY_RETRY_MS = 500
/** How the SDK words "the wallet is not ready yet", which is not a failure. */
const WALLET_NOT_READY = 'Wallet not ready for export'
/**
 * The error code the SDK reports when its login window is closed with no
 * login made (`PrivyErrorCode.USER_EXITED_AUTH_FLOW`).
 */
const LOGIN_WINDOW_CLOSED = 'exited_auth_flow'

const markLoginStarted = (): void => {
  try {
    sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
  } catch {
    // Without the mark a Google login is ended on return: fails closed.
  }
}
const clearLoginMark = (): void => {
  try {
    sessionStorage.removeItem(LOGIN_STARTED_KEY)
  } catch {
    // Nothing to clear.
  }
}
/**
 * Whether this load is the return from a Google login started on this page:
 * the tab carries the mark and the address carries Privy's reply. Neither
 * alone will do. Reading the mark removes it, so a later load of this tab (a
 * reload, a restored tab) starts with nothing.
 */
const takeReturnFromLogin = (): boolean => {
  let marked = false
  try {
    marked = sessionStorage.getItem(LOGIN_STARTED_KEY) !== null
  } catch {
    marked = false
  }
  clearLoginMark()
  const reply = new URLSearchParams(window.location.search)
  return (
    marked && reply.has('privy_oauth_state') && reply.has('privy_oauth_code')
  )
}

const wait = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms))

type Step =
  | 'starting'
  | 'login'
  | 'showing'
  | 'done'
  | 'error'
  /** The login is to another account than the wallet's: see `openedFor`. */
  | 'wrong_account'

const BUTTON =
  'flex h-12 w-full cursor-pointer items-center justify-center rounded-full bg-background-brand px-6 text-s-16 font-semibold text-white transition-colors hover:bg-background-brand-hover'

export const ExportWalletPage = () => {
  const { ready, authenticated, user, error, logout } = usePrivy()
  const { exportWallet } = useExportWallet()
  // The SDK's export for wallets that are not Ethereum ones: the private key.
  const { exportWallet: exportKey } = useExportKeyOnlyWallet()
  const [step, setStep] = useState<Step>('starting')
  /** Whether the user has had this page clear the clipboard, and how it went. */
  const [clipboard, setClipboard] = useState<'full' | 'cleared' | 'failed'>(
    'full',
  )
  /**
   * A login was just made on this page and has not shown an export yet. Set
   * by the Log in button, or by the return from Google; taken away when the
   * login window is closed without a login and when the export screen opens.
   */
  const freshLogin = useRef<boolean | null>(null)
  if (freshLogin.current === null) freshLogin.current = takeReturnFromLogin()
  /**
   * The wallet Settings opened this page for, or null when the page was
   * opened by its address alone. Read once: reading takes it out of the
   * address.
   */
  const openedFor = useRef<string | null | undefined>(undefined)
  if (openedFor.current === undefined) openedFor.current = takeOpenedFor()
  const network = exportNetworkOf(openedFor.current)
  /** Privy's export screen is open, or about to be, for the current login. */
  const showing = useRef(false)
  // The SDK hands out new functions on every render, and `exportWallet` only
  // works once it has been rebuilt around a ready wallet: always call the
  // latest ones.
  const sdk = useRef({ logout, exportWallet, exportKey, user })
  sdk.current = { logout, exportWallet, exportKey, user }
  const t = exportPageMessages(network)

  const { login } = useLogin({
    // The SDK reports every failed attempt here, and after most of them its
    // window stays open for another: a wrong email code, then the right one,
    // is a login made on this page. Only the window closing with no login
    // made ends what the Log in button started.
    onError: code => {
      if (String(code) !== LOGIN_WINDOW_CLOSED) return
      freshLogin.current = false
      clearLoginMark()
    },
  })

  useEffect(() => {
    if (error) {
      setStep(current => (current === 'starting' ? 'error' : current))
      return
    }
    if (!ready) return
    if (!authenticated) {
      setStep(current => (current === 'starting' ? 'login' : current))
      return
    }
    if (showing.current) return
    if (!freshLogin.current) {
      // A login this page did not just see made: left behind by an earlier
      // visit, or made in another tab. End it. Whoever is here logs in
      // themselves before a phrase is shown.
      void sdk.current.logout().catch(() => setStep('error'))
      return
    }
    // The wallet the page was opened for, by the address Privy has for it,
    // when the login is to the account it belongs to.
    const wallet =
      openedFor.current && ownWallet(sdk.current.user, openedFor.current)
    if (openedFor.current && !wallet) {
      // A login made here, to another account than the one whose wallet the
      // page was opened for. Its phrase is not the one asked for: end the
      // login and say so. The visitor can log in again, to the right one.
      freshLogin.current = false
      setStep('wrong_account')
      void sdk.current.logout().catch(() => {
        forgetSdkSession()
        setStep('error')
      })
      return
    }

    // Privy's export screen for the wallet of the page's network. It finds
    // the Bitcoin wallet by its address; the page is on Bitcoin only for a
    // wallet it was opened for, which the login was just checked against.
    const openExportScreen = (): Promise<void> =>
      network === 'bitcoin'
        ? sdk.current.exportKey({ address: wallet || '' })
        : sdk.current.exportWallet()

    /** Open Privy's export screen, waiting for its wallet if need be. */
    const showExport = async (): Promise<boolean> => {
      const deadline = Date.now() + WALLET_READY_TIMEOUT_MS
      for (;;) {
        try {
          // Resolves once the user leaves the export screen.
          await openExportScreen()
          return true
        } catch (e) {
          const notReadyYet =
            e instanceof Error && e.message === WALLET_NOT_READY
          if (!notReadyYet || Date.now() >= deadline) return false
          await wait(WALLET_READY_RETRY_MS)
        }
      }
    }

    // One login shows one export.
    freshLogin.current = false
    showing.current = true
    setStep('showing')
    void (async () => {
      const shown = await showExport()
      // The next screen says the visitor is logged out. If the SDK's logout
      // fails, the login is taken out of this browser here, while a tab that
      // closes meanwhile is still covered by the handler below.
      await sdk.current.logout().catch(() => forgetSdkSession())
      showing.current = false
      setStep(shown ? 'done' : 'error')
    })()
    // The SDK's functions are reached through `sdk`, a ref, so the effect
    // follows what the SDK reports and nothing else: the network is that of
    // the wallet the page was opened for, which is read once.
  }, [ready, authenticated, error, network])

  // The SDK that never answers (offline, Privy unreachable) must not leave
  // the user in front of "One moment…" for good.
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(
      () => setStep(current => (current === 'starting' ? 'error' : current)),
      SDK_READY_TIMEOUT_MS,
    )
    return () => clearTimeout(timer)
  }, [ready])

  // A tab closed with the export screen open would leave the login behind.
  // Only then: the page is also left on the way to Google, mid-login.
  useEffect(() => {
    const onLeave = (): void => {
      if (!showing.current) return
      // The SDK's logout cannot finish in a closing tab, so the tokens are
      // dropped here. Logout goes first: it reads the token it tells Privy to
      // end before it does anything else.
      void sdk.current.logout().catch(() => undefined)
      forgetSdkSession()
    }
    window.addEventListener('pagehide', onLeave)
    return () => window.removeEventListener('pagehide', onLeave)
  }, [])

  // Privy's export screen copies the phrase; it is still on the clipboard
  // when the user is back here. Only a click may overwrite the clipboard.
  const clearClipboard = (): void => {
    navigator.clipboard.writeText('').then(
      () => setClipboard('cleared'),
      () => setClipboard('failed'),
    )
  }

  const startLogin = (): void => {
    freshLogin.current = true
    markLoginStarted()
    // An existing account only: nobody signs up on the way to a phrase.
    login({ loginMethods: ['email', 'google'], disableSignup: true })
  }

  // Which network's wallet this is about, and which wallet when the page
  // was told: under the heading of every screen.
  const heading = (text: string) => (
    <>
      <h1 className="text-heading-base">{text}</h1>
      <p
        data-testid="export-network"
        className="text-text-sm font-semibold text-text-default"
      >
        {t.network}
        {openedFor.current && ` · ${shortAddress(openedFor.current)}`}
      </p>
    </>
  )
  const title = heading(t.title)

  const body = () => {
    if (step === 'done') {
      return (
        <>
          {heading(t.done_title)}
          <p className="text-text-base text-text-subtle">
            {clipboard === 'cleared' ? t.clipboard_cleared : t.done_body}
          </p>
          {clipboard === 'failed' && (
            <p role="alert" className="text-text-base">
              {t.clipboard_failed}
            </p>
          )}
          {clipboard !== 'cleared' && (
            <button type="button" className={BUTTON} onClick={clearClipboard}>
              {t.clear_clipboard}
            </button>
          )}
          <a
            href={import.meta.env.BASE_URL}
            className="font-semibold text-text-brand underline"
          >
            {t.return}
          </a>
        </>
      )
    }
    if (step === 'error') {
      return (
        <>
          {title}
          <p role="alert" className="text-text-base">
            {t.error}
          </p>
          {/* A clean load of the page: nothing of this attempt is carried over. */}
          <a href={configs.WALLET_EXPORT_PAGE} className={BUTTON}>
            {t.try_again}
          </a>
        </>
      )
    }
    if (step === 'wrong_account') {
      return (
        <>
          {title}
          <p role="alert" className="text-text-base">
            {t.wrong_account.replace(
              '{address}',
              shortAddress(openedFor.current ?? ''),
            )}
          </p>
          <button type="button" className={BUTTON} onClick={startLogin}>
            {t.log_in}
          </button>
        </>
      )
    }
    if (step === 'login') {
      return (
        <>
          {title}
          <p className="text-text-base text-text-subtle">{t.intro}</p>
          <button type="button" className={BUTTON} onClick={startLogin}>
            {t.log_in}
          </button>
        </>
      )
    }
    return (
      <>
        {title}
        <p className="text-text-base text-text-subtle">
          {step === 'showing' ? t.showing : t.starting}
        </p>
      </>
    )
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4 text-text-default">
      <section className="flex w-full max-w-[480px] flex-col items-center gap-4 rounded-20 bg-background-default p-6 text-center">
        {body()}
      </section>
    </main>
  )
}
