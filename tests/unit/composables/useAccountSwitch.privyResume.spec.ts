// Viewing another saved address while a Privy wallet is connected, and coming
// back to it: through the real account switch and the real auth, wallet and
// saved-address stores. Only Privy itself and the network are stood in for.
// The wallet a login connected stays that login's signing wallet while the
// login lasts; viewing another address does not turn it watch-only.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const fake = vi.hoisted(() => ({
  privy: {
    getAccessToken: vi.fn(),
    user: { get: vi.fn() },
    auth: {
      logout: vi.fn(),
      email: { sendCode: vi.fn(), loginWithCode: vi.fn() },
      oauth: { generateURL: vi.fn(), loginWithCode: vi.fn() },
    },
    embeddedWallet: { create: vi.fn(), getEthereumProvider: vi.fn() },
    mfa: { clearMfa: vi.fn() },
  },
}))
vi.mock('@/providers/privy/client', () => ({
  privy: fake.privy,
  privyReady: async () => undefined,
}))
vi.mock('@/providers/privy/walletIframe', () => ({
  mountWalletIframe: () => {},
  teardownWalletIframe: () => {},
}))
vi.mock('@/providers/privy/passkey', () => ({
  linkPasskey: vi.fn(),
  enrollPasskeys: vi.fn(),
  unlinkPasskey: vi.fn(),
  PasskeyCancelledError: class extends Error {},
}))
vi.mock('@/providers/privy/mfaChallenge', () => ({
  answerWalletChecks: () => {},
}))
vi.mock('@/modules/trade/composables', () => ({
  useMarketStatus: () => ({ isTradingRestrictedInRegion: { value: false } }),
}))
// The address screening is a network call in the app, and answers like one:
// later. A wallet being connected is still on its way while it does.
const screening = vi.hoisted(() => ({ refused: new Set<string>() }))
vi.mock('@/modules/trade/providers/ondoHelpers', () => ({
  checkAddressRestriction: (address: string) =>
    new Promise(resolve =>
      setTimeout(() => resolve(screening.refused.has(address)), 30),
    ),
}))
vi.mock('@/analytics', () => ({
  analytics: new Proxy({}, { get: () => () => {} }),
  WalletStatus: {},
  BalanceBracket: {},
}))
vi.mock('@/analytics/events', () => ({
  AccountSecurityEvent: {},
  OnboardingEvent: {},
}))
vi.mock('@/modules/access/common/walletConfigs', () => ({
  WalletConfigType: { SOFTWARE: 'software', EXTENSION: 'extension' },
  walletConfigs: {},
}))
vi.mock('@sentry/vue', () => ({
  default: { captureException: () => {}, setTag: () => {} },
  captureException: () => {},
  setTag: () => {},
}))
vi.mock('@/stores/stocksStore', () => ({
  useStocksStore: () => ({ stocksBalances: [], allStocks: [] }),
}))
vi.mock('@/stores/chainsStore', async () => {
  const { defineStore } = await import('pinia')
  const { computed, ref } = await import('vue')
  const chains = [
    { name: 'ETHEREUM', nameLong: 'Ethereum', type: 'EVM', chainID: '1' },
    { name: 'POLYGON', nameLong: 'Polygon', type: 'EVM', chainID: '137' },
    { name: 'BITCOIN', nameLong: 'Bitcoin', type: 'BITCOIN', chainID: 'btc' },
  ]
  return {
    useChainsStore: defineStore('chainsStoreForPrivyResume', () => {
      const selectedChain = ref(chains[0])
      return {
        selectedChain,
        chains: ref(chains),
        isEvmChain: computed(() => selectedChain.value.type === 'EVM'),
        isBitcoinChain: computed(() => selectedChain.value.type === 'BITCOIN'),
      }
    }),
  }
})
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: () => {}, showToast: () => {} }),
}))
vi.mock('@/mew_api/fetchWithRetry', () => ({
  fetchWithRetry: async () => ({ result: [] }),
}))
// A login asks MEW's email service about its address: no request leaves here.
vi.mock('@/utils/emailUpdates', () => ({
  subscribeToEmailUpdates: async () => {},
  unsubscribeFromEmailUpdates: async () => {},
  isSubscribedToEmailUpdates: async () => false,
}))

import { useAccountSwitch } from '@/composables/useAccountSwitch'
import WatchOnlyWallet from '@/providers/common/watchOnlyWallet'
import PrivyWallet from '@/providers/ethereum/privyWallet'
import { useAuthStore } from '@/stores/authStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useGlobalStore } from '@/stores/globalStore'
import { useWalletStore } from '@/stores/walletStore'
import { useWatchOnlyStore } from '@/stores/watchOnlyStore'

const ADDRESS = '0x1111111111111111111111111111111111111111'
const OTHER = '0x2222222222222222222222222222222222222222'
const EXTENSION = '0x3333333333333333333333333333333333333333'
// A published example address (BIP-173).
const BITCOIN_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const ETHEREUM = {
  name: 'ETHEREUM',
  nameLong: 'Ethereum',
  type: 'EVM',
  chainID: '1',
}
const BITCOIN = {
  name: 'BITCOIN',
  nameLong: 'Bitcoin',
  type: 'BITCOIN',
  chainID: 'btc',
}
const user = {
  id: 'did:privy:1',
  created_at: 1,
  mfa_methods: [],
  linked_accounts: [
    { type: 'email', address: 'ada@example.com' },
    {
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
    },
  ],
}
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

type Chains = {
  selectedChain: typeof ETHEREUM
  chains: (typeof ETHEREUM)[]
}
type Saved = { address: string; kind: 'signing' | 'watchOnly' }
type SavedStore = ReturnType<typeof useWatchOnlyStore>
const rowOf = (saved: SavedStore, address: string): Saved => {
  const account = (saved.allAccounts as Saved[]).find(
    entry => entry.address.toLowerCase() === address.toLowerCase(),
  )
  expect(account).toBeDefined()
  return account as Saved
}
/** Pick a row of the address list, as a click on it does. */
const pick = async (saved: SavedStore, address: string) => {
  await useAccountSwitch().switchTo(rowOf(saved, address) as never)
  // Whatever else was asked of the wallet store has answered by now.
  await wait(200)
}

/** The stores of one page load. */
const openPage = () => {
  setActivePinia(createPinia())
  // In the app the selected network is worked out from the global store's
  // choice; here the chains store is a stand-in, so the choice is passed on.
  const chains = useChainsStore() as unknown as Chains
  ;(
    useGlobalStore() as unknown as {
      setSelectedNetwork: (name: string) => void
    }
  ).setSelectedNetwork = name => {
    chains.selectedChain = chains.chains.find(chain => chain.name === name)!
  }
  return {
    auth: useAuthStore(),
    wallets: useWalletStore(),
    saved: useWatchOnlyStore(),
    chains,
  }
}

/**
 * Log in with Privy and connect its wallet, as the login flow does, with one
 * more Ethereum address and a Bitcoin address saved beside it.
 */
const connectPrivyWallet = async () => {
  // The tab holds the login's token once the login is made, not before.
  fake.privy.auth.email.loginWithCode.mockImplementation(async () => {
    sessionStorage.setItem('privy:token', '"tok"')
    fake.privy.getAccessToken.mockResolvedValue('tok')
    fake.privy.user.get.mockResolvedValue({ user })
    return { user, is_new_user: false }
  })
  fake.privy.embeddedWallet.getEthereumProvider.mockResolvedValue({
    request: async () => null,
  })
  fake.privy.auth.logout.mockImplementation(async () => {
    fake.privy.getAccessToken.mockResolvedValue(null)
  })

  const page = openPage()
  await page.auth.loginWithEmailCode('ada@example.com', '123456')
  await page.auth.provisionWallet({
    type: 'EVM',
    name: 'ETHEREUM',
    chainID: '1',
  })
  await vi.waitFor(() => expect(page.wallets.walletAddress).toBe(ADDRESS))
  expect(page.wallets.wallet).toBeInstanceOf(PrivyWallet)
  page.saved.tryAddAddress(
    OTHER,
    ETHEREUM as never,
    'WATCH_ONLY',
    'EVM' as never,
    'Other',
  )
  page.saved.tryAddAddress(
    BITCOIN_ADDRESS,
    BITCOIN as never,
    'WATCH_ONLY',
    'BITCOIN' as never,
    'Other',
  )
  return page
}

describe('viewing another address while a Privy wallet is connected', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('leaves the Privy address a connected one in the list, and the login alone', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()

    await pick(saved, OTHER)

    expect(wallets.walletAddress).toBe(OTHER)
    expect(wallets.isWatchOnly).toBe(true)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
    expect(rowOf(saved, OTHER).kind).toBe('watchOnly')
    expect(auth.status).toBe('authenticated')
    expect(fake.privy.auth.logout).not.toHaveBeenCalled()
  })

  it('gives the signing wallet back when the Privy address is picked again, with nothing asked of Privy', async () => {
    const { wallets, saved } = await connectPrivyWallet()
    const connected = wallets.wallet
    await pick(saved, OTHER)
    const asked = {
      user: fake.privy.user.get.mock.calls.length,
      token: fake.privy.getAccessToken.mock.calls.length,
      provider: fake.privy.embeddedWallet.getEthereumProvider.mock.calls.length,
    }

    await pick(saved, ADDRESS)

    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.isWatchOnly).toBe(false)
    expect(wallets.wallet).toBe(connected)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
    expect({
      user: fake.privy.user.get.mock.calls.length,
      token: fake.privy.getAccessToken.mock.calls.length,
      provider: fake.privy.embeddedWallet.getEthereumProvider.mock.calls.length,
    }).toEqual(asked)
  })

  it('gives it back on the network the user is on by then', async () => {
    const { wallets, saved, chains } = await connectPrivyWallet()
    await pick(saved, OTHER)
    chains.selectedChain = chains.chains.find(
      chain => chain.name === 'POLYGON',
    )!
    await wait(50)

    await pick(saved, ADDRESS)

    expect(wallets.isWatchOnly).toBe(false)
    expect((wallets.wallet as unknown as { chainId: string }).chainId).toBe(
      '137',
    )
  })

  it('gives it back from an address on another type of network', async () => {
    const { wallets, saved, chains } = await connectPrivyWallet()
    await pick(saved, BITCOIN_ADDRESS)
    expect(wallets.walletAddress).toBe(BITCOIN_ADDRESS)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')

    await pick(saved, ADDRESS)

    expect(chains.selectedChain.type).toBe('EVM')
    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(PrivyWallet)
    expect(wallets.isWatchOnly).toBe(false)
  })

  it('does not hand the wallet out on a network the Privy wallet is not offered on', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)

    const resumed = await auth.resumeWallet(ADDRESS, {
      type: 'BITCOIN',
      name: 'LITECOIN',
    })
    await wait(200)

    expect(resumed).toBe(false)
    expect(wallets.walletAddress).toBe(OTHER)
    expect(wallets.isWatchOnly).toBe(true)
  })

  it('leaves the address watch-only when the login ends while its wallet is on the way back', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)

    const comingBack = useAccountSwitch().switchTo(
      rowOf(saved, ADDRESS) as never,
    )
    // The wallet store is still screening the address.
    await wait(5)
    await auth.endLoginFor(ADDRESS)
    await comingBack
    await wait(200)

    expect(auth.status).toBe('anonymous')
    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
    expect(wallets.isWatchOnly).toBe(true)
  })

  it('never leaves a signing wallet in use for a login that ended while it was being taken', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)

    const resuming = auth.resumeWallet(ADDRESS, ETHEREUM)
    // The wallet store is still screening the address.
    await wait(5)
    await auth.endLoginFor(ADDRESS)

    expect(await resuming).toBe(false)
    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
    expect(wallets.isWatchOnly).toBe(true)
  })

  it('is watch-only like any other address once it has been disconnected', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    wallets.disconnectWallet()
    await vi.waitFor(() => expect(auth.status).toBe('anonymous'))
    await wait(200)
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')

    await pick(saved, OTHER)
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
    await pick(saved, ADDRESS)

    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
    expect(wallets.isWatchOnly).toBe(true)
  })

  it('ends the login from the list while another address is viewed, and leaves that address in view', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)

    await auth.endLoginFor(ADDRESS)
    await wait(200)

    expect(fake.privy.auth.logout).toHaveBeenCalledTimes(1)
    expect(auth.status).toBe('anonymous')
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
    expect(wallets.walletAddress).toBe(OTHER)
    await pick(saved, ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
  })

  it('ends the login from the list even when Privy no longer answers for it', async () => {
    const { auth, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)
    // The login ran out while the other address was viewed.
    fake.privy.getAccessToken.mockResolvedValue(null)

    await auth.endLoginFor(ADDRESS)

    expect(auth.status).toBe('anonymous')
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
  })

  it('comes back watch-only after a reload, the login still in the tab', async () => {
    await connectPrivyWallet()
    const asked = fake.privy.getAccessToken.mock.calls.length

    // A reload: the page starts again, the tab keeps what it stored.
    const { wallets, saved } = openPage()
    await wallets.setWatchOnlyIfExist()
    await wait(200)
    expect(sessionStorage.getItem('privy:token')).not.toBeNull()
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')

    await pick(saved, OTHER)
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
    await pick(saved, ADDRESS)

    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
    expect(wallets.isWatchOnly).toBe(true)
    expect(fake.privy.getAccessToken.mock.calls.length).toBe(asked)
  })
})

/** A signing wallet that is not Privy's, as a browser extension's is. */
const extensionWallet = () =>
  ({
    getAddress: async () => EXTENSION,
    getWalletType: () => 'WAGMI',
    getProvider: () => '',
    getBalance: async () => ({ result: [] }),
    disconnect: async () => true,
    updateChainId: () => {},
  }) as never
/** Connect it, as the connect dialog does once the extension has answered. */
const connectExtension = async (wallets: ReturnType<typeof useWalletStore>) => {
  await wallets.setWallet(extensionWallet(), 'Enkrypt', 'extension' as never)
  await wait(200)
}

// One wallet signs at a time. Another signing wallet taking over lets go of
// the Privy wallet the way a reload does: its address is watch-only, and the
// login stays in the tab to be continued with.
describe('connecting another signing wallet while a Privy wallet is connected', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    screening.refused.clear()
  })

  it('leaves the new wallet the only connected one in the list', async () => {
    const { wallets, saved } = await connectPrivyWallet()

    await connectExtension(wallets)

    expect(wallets.walletAddress).toBe(EXTENSION)
    expect(wallets.isWatchOnly).toBe(false)
    expect(rowOf(saved, EXTENSION).kind).toBe('signing')
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
  })

  it('does the same when the Privy address was not the one in view', async () => {
    const { wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')

    await connectExtension(wallets)

    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
  })

  it('does not log out of Privy', async () => {
    const { auth, wallets } = await connectPrivyWallet()

    await connectExtension(wallets)

    expect(fake.privy.auth.logout).not.toHaveBeenCalled()
    expect(auth.status).toBe('authenticated')
    expect(sessionStorage.getItem('privy:token')).not.toBeNull()
  })

  it('only views the Privy address when it is picked after that', async () => {
    const { wallets, saved } = await connectPrivyWallet()
    await connectExtension(wallets)

    await pick(saved, ADDRESS)

    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(WatchOnlyWallet)
    expect(wallets.isWatchOnly).toBe(true)
    expect(rowOf(saved, ADDRESS).kind).toBe('watchOnly')
  })

  it('offers the login again, and continuing with it connects the Privy wallet in place of the other', async () => {
    const { auth, wallets, saved } = await connectPrivyWallet()
    await connectExtension(wallets)

    expect(await auth.findExistingLogin()).toEqual({ email: 'ada@example.com' })
    await auth.continueWithExistingLogin()
    await auth.provisionWallet({ type: 'EVM', name: 'ETHEREUM', chainID: '1' })
    await wait(200)

    expect(wallets.walletAddress).toBe(ADDRESS)
    expect(wallets.wallet).toBeInstanceOf(PrivyWallet)
    expect(wallets.isWatchOnly).toBe(false)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
    expect(rowOf(saved, EXTENSION).kind).toBe('watchOnly')
  })

  it('keeps the Privy wallet when the wallet that connects is another of a Privy login', async () => {
    const { wallets, saved } = await connectPrivyWallet()
    const second = '0x4444444444444444444444444444444444444444'

    await wallets.setWallet(
      new PrivyWallet({
        provider: { request: async () => null },
        address: second,
        chainId: '1',
        logout: async () => undefined,
        loginLost: async () => false,
      } as never),
      'Privy',
      'software' as never,
    )
    await wait(200)

    expect(wallets.walletAddress).toBe(second)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
  })

  it('keeps the Privy wallet when the other wallet is refused', async () => {
    const { wallets, saved } = await connectPrivyWallet()
    await pick(saved, OTHER)
    screening.refused.add(EXTENSION)

    await connectExtension(wallets)

    expect(wallets.walletAddress).toBe(OTHER)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
  })

  it('keeps the Privy wallet when the other wallet never becomes the one in use', async () => {
    const { wallets, saved } = await connectPrivyWallet()

    const connecting = wallets.setWallet(
      extensionWallet(),
      'Enkrypt',
      'extension' as never,
    )
    // The wallet store is still screening the address: another address is
    // picked, and that request is the one that counts.
    await wait(5)
    await pick(saved, OTHER)
    await connecting

    expect(wallets.walletAddress).toBe(OTHER)
    expect(rowOf(saved, ADDRESS).kind).toBe('signing')
  })
})
