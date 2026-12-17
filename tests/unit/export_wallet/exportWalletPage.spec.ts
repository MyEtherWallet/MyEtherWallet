import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

// What Privy's React SDK tells the page, set by each test. As in the SDK, the
// functions it hands out are new on every render.
const privy = vi.hoisted(() => ({
  ready: true,
  authenticated: false,
  /** The account that is logged in, as the SDK describes it. */
  user: null as unknown,
  error: null as Error | null,
  login: vi.fn(),
  logout: vi.fn(),
  exportWallet: vi.fn(),
  /** The SDK's other export, for wallets that are not Ethereum ones. */
  exportBitcoin: vi.fn(),
  /** What the page asked to hear about the login modal. */
  onLoginError: undefined as ((code: string) => void) | undefined,
}))
vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({
    ready: privy.ready,
    authenticated: privy.authenticated,
    user: privy.user,
    error: privy.error,
    logout: () => privy.logout(),
  }),
  useLogin: (callbacks?: { onError?: (code: string) => void }) => {
    privy.onLoginError = callbacks?.onError
    return { login: (options: unknown) => privy.login(options) }
  },
  useExportWallet: () => ({ exportWallet: () => privy.exportWallet() }),
}))
vi.mock('@privy-io/react-auth/extended-chains', () => ({
  useExportWallet: () => ({
    exportWallet: (options: unknown) => privy.exportBitcoin(options),
  }),
}))

import {
  ExportWalletPage,
  LOGIN_STARTED_KEY,
} from '../../../export_wallet/ExportWalletPage'

;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLElement
let root: Root
/** Render, or render again after the SDK's answers changed. */
const render = () =>
  act(async () => root.render(createElement(ExportWalletPage)))
/** Load the page afresh, as a reload or a return from Google does. */
const load = async () => {
  if (root) act(() => root.unmount())
  root = createRoot(host)
  await render()
}
const button = (label: string) =>
  [...host.querySelectorAll('button')].find(b => b.textContent === label)
const press = (label: string) => act(async () => button(label)!.click())
const setUrl = (search: string) =>
  window.history.replaceState({}, '', `/wallet-export.html${search}`)
const ETHEREUM = '0x52908400098527886E0F7030069857D2E4169EE7'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const OTHER_ETHEREUM = '0x8617E340B3D01FA5F11F306F4090FD50E238070D'
/** A Privy account with these wallets of its own, as the SDK describes it. */
const accountWith = (...addresses: string[]) => ({
  linkedAccounts: [
    { type: 'email', address: 'ada@example.com' },
    ...addresses.map(address => ({
      type: 'wallet',
      walletClientType: 'privy',
      address,
    })),
  ],
})
const GOOGLE_RETURN =
  '?privy_oauth_state=s1&privy_oauth_code=c1&privy_oauth_provider=google'
const NOT_READY = new Error('Wallet not ready for export')
/** How the SDK reports that the login window was closed with no login made. */
const LOGIN_WINDOW_CLOSED = 'exited_auth_flow'
/** How it reports a wrong email code; its login window stays open. */
const WRONG_CODE = 'invalid_credentials'

beforeEach(async () => {
  sessionStorage.clear()
  localStorage.clear()
  setUrl('')
  privy.ready = true
  privy.authenticated = false
  privy.user = null
  privy.error = null
  privy.onLoginError = undefined
  privy.logout.mockImplementation(async () => {
    privy.authenticated = false
  })
  privy.exportWallet.mockReset().mockResolvedValue(undefined)
  privy.exportBitcoin.mockReset().mockResolvedValue(undefined)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('the wallet export page', () => {
  it('waits for Privy before it offers anything', async () => {
    privy.ready = false

    await render()

    expect(host.querySelectorAll('button')).toHaveLength(0)
  })

  it('says what the phrase gives access to before anyone logs in', async () => {
    // The page can be opened by its address, past the warning in Settings.
    await render()

    expect(host.textContent).toContain('can take your funds')
    expect(host.textContent).toContain('copy')
    expect(host.textContent).not.toMatch(/\bsee\b|\bshows?\b/)
  })

  it('asks the visitor to log in, with email or Google and no way to sign up', async () => {
    await render()

    await press('Log in')

    expect(privy.login).toHaveBeenCalledWith({
      loginMethods: ['email', 'google'],
      disableSignup: true,
    })
    expect(privy.exportWallet).not.toHaveBeenCalled()
  })

  describe('after a login made on this page', () => {
    it("opens Privy's export screen once the email login completes", async () => {
      await render()
      await press('Log in')
      privy.authenticated = true

      await render()

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
    })

    // A wrong code is an error to the SDK, and its window stays open for
    // another try: the login that follows is still the one made here.
    it('opens it for the login that follows a wrong email code', async () => {
      await render()
      await press('Log in')
      await act(async () => privy.onLoginError?.(WRONG_CODE))
      privy.authenticated = true

      await render()

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
    })

    it('still knows the return from Google after a wrong email code in the same window', async () => {
      await render()
      await press('Log in')

      await act(async () => privy.onLoginError?.(WRONG_CODE))

      expect(sessionStorage.getItem(LOGIN_STARTED_KEY)).not.toBeNull()
    })

    it("opens it on the return from Google's login", async () => {
      // Log in was pressed here, then the browser left for Google and came back.
      sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true

      await load()

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
    })

    it('logs out once the visitor leaves the export screen, and says so', async () => {
      await render()
      await press('Log in')
      privy.authenticated = true

      await render()

      expect(privy.logout).toHaveBeenCalledTimes(1)
      expect(host.textContent).toContain("You're logged out of this page")
      expect(host.querySelector('a')?.getAttribute('href')).toBe('/')
    })

    it("drops the login from this browser itself when Privy's logout fails, before it says so", async () => {
      const SDK_KEYS = ['privy:token', 'privy:refresh_token']
      await render()
      await press('Log in')
      SDK_KEYS.forEach(key => localStorage.setItem(key, '"secret"'))
      privy.authenticated = true
      privy.logout.mockRejectedValue(new Error('logout failed'))

      await render()

      // The phrase may be on the clipboard: the visitor still gets the page
      // that says so, and no login is left behind it.
      expect(host.textContent).toContain("You're logged out of this page")
      SDK_KEYS.forEach(key => expect(localStorage.getItem(key)).toBeNull())
    })

    describe('once the export screen is left', () => {
      // Privy hands the phrase over through its Copy buttons and nowhere
      // else: it is on the clipboard when the user comes back to this page.
      const writeText = vi.fn()
      beforeEach(() => {
        writeText.mockReset().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText },
        })
      })
      const reachDone = async () => {
        await render()
        await press('Log in')
        privy.authenticated = true
        await render()
      }

      it('says the phrase is still on the clipboard', async () => {
        await reachDone()

        expect(host.textContent).toContain('still on your clipboard')
      })

      it('clears the clipboard when asked, and says so', async () => {
        await reachDone()

        await press('Clear clipboard')

        expect(writeText).toHaveBeenCalledWith('')
        expect(host.textContent).toContain('Clipboard cleared')
      })

      it('says how to clear it by hand when the browser will not', async () => {
        writeText.mockRejectedValue(new Error('NotAllowedError'))
        await reachDone()

        await press('Clear clipboard')

        expect(host.querySelector('[role="alert"]')?.textContent).toContain(
          'copy something else',
        )
      })
    })

    it('opens the export screen once, however often the page renders', async () => {
      let leave: () => void = () => undefined
      privy.exportWallet.mockReturnValue(
        new Promise<void>(resolve => (leave = resolve)),
      )
      await render()
      await press('Log in')
      privy.authenticated = true

      await render()
      await render()
      await render()

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
      expect(privy.logout).not.toHaveBeenCalled()
      await act(async () => leave())
    })

    it("waits for Privy's wallet to be ready instead of giving up", async () => {
      vi.useFakeTimers()
      // On the return from Google the login is there before the wallet is.
      privy.exportWallet
        .mockRejectedValueOnce(NOT_READY)
        .mockRejectedValueOnce(NOT_READY)
        .mockResolvedValue(undefined)
      sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true

      await load()
      expect(privy.logout).not.toHaveBeenCalled()
      await act(async () => vi.advanceTimersByTimeAsync(2000))

      expect(privy.exportWallet).toHaveBeenCalledTimes(3)
      expect(host.textContent).toContain("You're logged out of this page")
    })

    it('gives up, logs out and says so when the wallet never becomes ready', async () => {
      vi.useFakeTimers()
      privy.exportWallet.mockRejectedValue(NOT_READY)
      sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true

      await load()
      await act(async () => vi.advanceTimersByTimeAsync(20_000))

      expect(host.querySelector('[role="alert"]')).not.toBeNull()
      expect(privy.logout).toHaveBeenCalledTimes(1)
    })

    it('says so, logs out and offers a fresh start when the phrase cannot be shown', async () => {
      privy.exportWallet.mockRejectedValue(
        new Error('User must have an embedded wallet.'),
      )
      await render()
      await press('Log in')
      privy.authenticated = true

      await render()

      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        "We couldn't get your Recovery Phrase",
      )
      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
      expect(privy.logout).toHaveBeenCalledTimes(1)
      // Starting again is a clean load of the page, with nothing carried over.
      const again = [...host.querySelectorAll('a')].find(
        a => a.textContent === 'Try again',
      )
      expect(again?.getAttribute('href')).toBe('/wallet-export.html')
    })
  })

  // Settings opens the page for the wallet that is connected there. Whoever
  // logs in here could be logged in to another account of theirs, and would
  // then save a phrase that is not the one of the wallet they are using.
  describe('opened for a wallet', () => {
    const openedFor = (address: string) => setUrl(`#for=${address}`)
    const logInAs = async (account: unknown) => {
      await press('Log in')
      privy.authenticated = true
      privy.user = account
      await render()
    }
    const alert = () => host.querySelector('[role="alert"]')?.textContent

    it.each([
      ['its Ethereum wallet', ETHEREUM],
      ['its wallet, written in other capitals', ETHEREUM.toLowerCase()],
    ])(
      "opens Privy's export screen for a login to the account of %s",
      async (_wallet, address) => {
        openedFor(address)
        await load()

        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(privy.exportWallet).toHaveBeenCalledTimes(1)
        expect(privy.exportBitcoin).not.toHaveBeenCalled()
      },
    )

    it('shows nothing for a login to another account, ends it and says why', async () => {
      openedFor(ETHEREUM)
      await load()

      await logInAs(accountWith(OTHER_ETHEREUM))

      expect(privy.exportWallet).not.toHaveBeenCalled()
      expect(privy.logout).toHaveBeenCalledTimes(1)
      expect(alert()).toContain('different account')
      // Which wallet is meant, without the whole address.
      expect(alert()).toContain('0x5290…9EE7')
    })

    it('shows nothing for an account that only has that address linked from elsewhere', async () => {
      openedFor(ETHEREUM)
      await load()

      await logInAs({
        linkedAccounts: [
          { type: 'wallet', walletClientType: 'metamask', address: ETHEREUM },
        ],
      })

      expect(privy.exportWallet).not.toHaveBeenCalled()
    })

    it('shows nothing when Privy does not say whose login it is', async () => {
      openedFor(ETHEREUM)
      await load()

      await logInAs(null)

      expect(privy.exportWallet).not.toHaveBeenCalled()
      expect(privy.logout).toHaveBeenCalledTimes(1)
    })

    it('lets the visitor log in again, and shows the phrase for the right account', async () => {
      openedFor(ETHEREUM)
      await load()
      await logInAs(accountWith(OTHER_ETHEREUM))
      await render()

      await logInAs(accountWith(ETHEREUM))

      expect(privy.login).toHaveBeenCalledTimes(2)
      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
      expect(host.querySelector('[role="alert"]')).toBeNull()
    })

    // Privy sends the browser back to the address the login left from. With
    // the wallet still in it, that would be an address Privy does not know.
    it('takes the wallet out of the address before anyone logs in', async () => {
      openedFor(ETHEREUM)

      await load()

      expect(window.location.hash).toBe('')
      expect(window.location.pathname).toBe('/wallet-export.html')
    })

    it('still knows the wallet on the return from Google', async () => {
      openedFor(ETHEREUM)
      await load()
      await press('Log in')
      // The browser left for Google and is back, logged in to another account.
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true
      privy.user = accountWith(OTHER_ETHEREUM)

      await load()

      expect(privy.exportWallet).not.toHaveBeenCalled()
      expect(alert()).toContain('different account')
    })

    it('keeps the reply from Google in the address when it takes the wallet out', async () => {
      setUrl(`${GOOGLE_RETURN}#for=${ETHEREUM}`)

      await load()

      expect(window.location.search).toBe(GOOGLE_RETURN)
      expect(window.location.hash).toBe('')
    })

    it('goes to the error screen, with the login out of this browser, when the other account cannot be logged out', async () => {
      localStorage.setItem('privy:token', '"left behind"')
      privy.logout.mockRejectedValue(new Error('offline'))
      openedFor(ETHEREUM)
      await load()

      await logInAs(accountWith(OTHER_ETHEREUM))

      expect(privy.exportWallet).not.toHaveBeenCalled()
      expect(localStorage.getItem('privy:token')).toBeNull()
      expect(alert()).toContain("We couldn't get your Recovery Phrase")
    })

    // The other rule still holds: a login is used only if it was just made
    // here. One that turns up after a refusal was made somewhere else.
    it('ends a login that turns up after a refusal without Log in being pressed, even to the right account', async () => {
      openedFor(ETHEREUM)
      await load()
      await logInAs(accountWith(OTHER_ETHEREUM))
      await render()

      privy.authenticated = true
      privy.user = accountWith(ETHEREUM)
      await render()

      expect(privy.exportWallet).not.toHaveBeenCalled()
      expect(privy.logout).toHaveBeenCalledTimes(2)
    })

    it('still checks the login when the tab cannot keep the wallet', async () => {
      const blocked = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(() => {
          throw new DOMException('blocked', 'SecurityError')
        })
      openedFor(ETHEREUM)
      await load()

      await logInAs(accountWith(OTHER_ETHEREUM))
      blocked.mockRestore()

      expect(privy.exportWallet).not.toHaveBeenCalled()
    })

    it('checks nothing when what the address names is no wallet', async () => {
      setUrl('#for=<script>')
      await load()

      await logInAs(accountWith(OTHER_ETHEREUM))

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
    })
  })

  // The page says which network's wallet it was opened for, on every screen:
  // an account has an Ethereum wallet and a Bitcoin wallet. Opened for the
  // Ethereum one it gives the recovery phrase, which restores both; opened
  // for the Bitcoin one, that wallet's private key.
  describe('the network it exports', () => {
    const openedFor = (address: string) => setUrl(`#for=${address}`)
    const network = () =>
      host.querySelector('[data-testid="export-network"]')?.textContent
    const heading = () => host.querySelector('h1')?.textContent
    const logInAs = async (account: unknown) => {
      await press('Log in')
      privy.authenticated = true
      privy.user = account
      await render()
    }
    /** An export screen that stays open until the test leaves it. */
    const keepOpen = (exportScreen: typeof privy.exportWallet) => {
      let leave: () => void = () => undefined
      exportScreen.mockReturnValue(
        new Promise<void>(resolve => (leave = resolve)),
      )
      return () => act(async () => leave())
    }

    describe('opened for an Ethereum wallet', () => {
      beforeEach(async () => {
        openedFor(ETHEREUM)
        await load()
      })

      it('names Ethereum and the wallet before anyone logs in', () => {
        expect(network()).toContain('Ethereum')
        expect(network()).toContain('0x5290…9EE7')
        expect(heading()).toBe('Recovery Phrase')
      })

      // Both wallets come from one seed.
      it('says the phrase restores the Bitcoin wallet too', () => {
        expect(host.textContent).toContain(
          'restores both your Ethereum wallet and your Bitcoin wallet',
        )
      })

      it("still names it while Privy's export screen is open", async () => {
        const leave = keepOpen(privy.exportWallet)

        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(network()).toContain('Ethereum')
        await leave()
      })

      it('still names it once the visitor is logged out', async () => {
        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(heading()).toBe("You're logged out of this page")
        expect(network()).toContain('Ethereum')
      })

      it('still names it when the login was to another account', async () => {
        await logInAs(accountWith(OTHER_ETHEREUM))

        expect(network()).toContain('Ethereum')
      })
    })

    it('names Ethereum, and no wallet, when it was opened for none', async () => {
      await render()

      expect(network()).toContain('Ethereum')
      expect(network()).not.toContain('…')
    })

    describe('opened for a Bitcoin wallet', () => {
      beforeEach(async () => {
        openedFor(BITCOIN)
        await load()
      })

      it('names Bitcoin and the wallet before anyone logs in', () => {
        expect(network()).toContain('Bitcoin')
        expect(network()).not.toContain('Ethereum')
        expect(network()).toContain('bc1qw5…f3t4')
      })

      // What comes out here is the wallet's private key, in WIF. The
      // recovery phrase restores this wallet as well, and the page must not
      // say otherwise.
      it('says a private key in WIF is what comes out, not the phrase', () => {
        expect(heading()).toBe('Bitcoin Private Key')
        expect(host.textContent).toContain('WIF')
        expect(host.textContent).toContain('can take your Bitcoin')
      })

      it('says the phrase restores this wallet too', () => {
        expect(host.textContent).toContain(
          'your Recovery Phrase restores it too',
        )
        expect(host.textContent).not.toContain('not part of')
      })

      it("opens Privy's export screen for that wallet, and not the one for the phrase", async () => {
        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(privy.exportBitcoin.mock.calls).toEqual([[{ address: BITCOIN }]])
        expect(privy.exportWallet).not.toHaveBeenCalled()
      })

      it('names Bitcoin and WIF while the export screen is open', async () => {
        const leave = keepOpen(privy.exportBitcoin)

        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(network()).toContain('Bitcoin')
        expect(host.textContent).toContain('WIF')
        expect(host.textContent).not.toContain('Recovery Phrase')
        await leave()
      })

      it('says the private key may be on the clipboard once the visitor is logged out', async () => {
        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(privy.logout).toHaveBeenCalledTimes(1)
        expect(network()).toContain('Bitcoin')
        expect(host.textContent).toContain('Bitcoin private key')
        expect(host.textContent).toContain('still on your clipboard')
        expect(host.textContent).not.toContain('Recovery Phrase')
      })

      it("waits for Privy's wallet to be ready, as it does for the phrase", async () => {
        vi.useFakeTimers()
        privy.exportBitcoin
          .mockRejectedValueOnce(NOT_READY)
          .mockResolvedValue(undefined)

        await logInAs(accountWith(ETHEREUM, BITCOIN))
        await act(async () => vi.advanceTimersByTimeAsync(1000))

        expect(privy.exportBitcoin).toHaveBeenCalledTimes(2)
        expect(host.textContent).toContain("You're logged out of this page")
      })

      it('says the private key could not be had when Privy will not show it', async () => {
        privy.exportBitcoin.mockRejectedValue(
          new Error(
            'Export via extended-chains is only supported for unified stack wallets',
          ),
        )

        await logInAs(accountWith(ETHEREUM, BITCOIN))

        expect(host.querySelector('[role="alert"]')?.textContent).toContain(
          "We couldn't get your Bitcoin private key",
        )
        expect(network()).toContain('Bitcoin')
        expect(privy.logout).toHaveBeenCalledTimes(1)
      })

      it('shows nothing to a login to an account without that wallet, and says which wallet', async () => {
        await logInAs(accountWith(ETHEREUM))

        expect(privy.exportBitcoin).not.toHaveBeenCalled()
        expect(privy.exportWallet).not.toHaveBeenCalled()
        const refusal = host.querySelector('[role="alert"]')?.textContent
        expect(refusal).toContain('Bitcoin wallet bc1qw5…f3t4')
        expect(refusal).toContain('private key')
        expect(refusal).not.toContain('Recovery Phrase')
      })
    })

    // Privy looks the wallet up by its address: it gets the address the way
    // Privy itself writes it, whatever the link to the page looked like.
    it('asks Privy for the Bitcoin wallet by the address Privy has for it', async () => {
      openedFor(BITCOIN.toUpperCase())
      await load()

      await logInAs(accountWith(ETHEREUM, BITCOIN))

      expect(privy.exportBitcoin.mock.calls).toEqual([[{ address: BITCOIN }]])
    })
  })

  describe('a login it did not just see made', () => {
    /** The SDK reports a login; nothing shows this visitor made it. */
    const expectEndedWithoutExport = () => {
      expect(privy.logout).toHaveBeenCalled()
      expect(privy.exportWallet).not.toHaveBeenCalled()
    }

    it('is ended when it was left behind by an earlier visit', async () => {
      privy.authenticated = true

      await load()
      await render()

      expectEndedWithoutExport()
      expect(button('Log in')).toBeDefined()
    })

    it('is ended after a reload, even though this tab once started a login', async () => {
      // A crash or a restored tab brings the tab's storage back with the page.
      sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
      privy.authenticated = true

      await load()

      expectEndedWithoutExport()
      expect(sessionStorage.getItem(LOGIN_STARTED_KEY)).toBeNull()
    })

    it('is ended when only the address claims a return from Google', async () => {
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true

      await load()

      expectEndedWithoutExport()
    })

    it('is ended when the visitor closed the login window and a login appears later', async () => {
      await render()
      await press('Log in')
      await act(async () => privy.onLoginError?.(LOGIN_WINDOW_CLOSED))
      // Another tab logged in meanwhile.
      privy.authenticated = true

      await render()

      expectEndedWithoutExport()
      expect(sessionStorage.getItem(LOGIN_STARTED_KEY)).toBeNull()
    })

    it('is ended when the window was closed after a wrong code and a login appears later', async () => {
      await render()
      await press('Log in')
      await act(async () => privy.onLoginError?.(WRONG_CODE))
      await act(async () => privy.onLoginError?.(LOGIN_WINDOW_CLOSED))
      privy.authenticated = true

      await render()

      expectEndedWithoutExport()
    })

    it('is not used for a second export once it has shown one', async () => {
      let leave: () => void = () => undefined
      privy.exportWallet.mockReturnValue(
        new Promise<void>(resolve => (leave = resolve)),
      )
      sessionStorage.setItem(LOGIN_STARTED_KEY, '1')
      setUrl(GOOGLE_RETURN)
      privy.authenticated = true
      await load()
      expect(privy.exportWallet).toHaveBeenCalledTimes(1)

      // The tab is restored while the export screen was open.
      await load()

      expect(privy.exportWallet).toHaveBeenCalledTimes(1)
      expect(privy.logout).toHaveBeenCalled()
      await act(async () => leave())
    })
  })

  describe('when Privy does not answer', () => {
    it('says so when Privy reports that it could not start', async () => {
      privy.ready = false
      privy.error = new Error('Failed to fetch')

      await render()

      expect(host.querySelector('[role="alert"]')).not.toBeNull()
    })

    it('does not wait forever for Privy to be ready', async () => {
      vi.useFakeTimers()
      privy.ready = false

      await render()
      expect(host.querySelector('[role="alert"]')).toBeNull()
      await act(async () => vi.advanceTimersByTimeAsync(20_000))

      expect(host.querySelector('[role="alert"]')).not.toBeNull()
    })
  })

  describe('when the tab is closed', () => {
    const SDK_KEYS = ['privy:token', 'privy:refresh_token']

    it('forgets the login at once while the export screen is open', async () => {
      privy.exportWallet.mockReturnValue(new Promise<void>(() => undefined))
      await render()
      await press('Log in')
      // The SDK's login, where it keeps it.
      SDK_KEYS.forEach(key => localStorage.setItem(key, '"secret"'))
      privy.authenticated = true
      await render()

      // The SDK's logout tells Privy which login to end: it has to read the
      // refresh token before that is removed.
      let tokenAtLogout: string | null = 'not called'
      privy.logout.mockImplementation(async () => {
        tokenAtLogout = localStorage.getItem('privy:refresh_token')
      })

      window.dispatchEvent(new Event('pagehide'))

      // Nothing asynchronous finishes on the way out: the tokens must be gone
      // by the time the handler returns.
      SDK_KEYS.forEach(key => expect(localStorage.getItem(key)).toBeNull())
      expect(privy.logout).toHaveBeenCalledTimes(1)
      expect(tokenAtLogout).toBe('"secret"')
    })

    it('keeps the login mark when the page is left for the Google login itself', async () => {
      await render()
      await press('Log in')

      // The browser leaves for Google: nothing is being exported yet.
      window.dispatchEvent(new Event('pagehide'))

      expect(privy.logout).not.toHaveBeenCalled()
      expect(sessionStorage.getItem(LOGIN_STARTED_KEY)).toBe('1')
    })
  })
})
