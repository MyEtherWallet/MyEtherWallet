import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, type Ref } from 'vue'

type Chain = { name: string; nameLong: string; type: string; chainID?: string }
const chains = vi.hoisted(() => ({ selected: null as unknown as Ref<Chain> }))

vi.mock('@/modules/trade/composables', () => ({
  useMarketStatus: () => ({ isTradingRestrictedInRegion: { value: false } }),
}))
vi.mock('@/modules/trade/providers/ondoHelpers', () => ({
  checkAddressRestriction: async () => false,
}))
vi.mock('@/analytics', () => ({
  analytics: new Proxy({}, { get: () => () => {} }),
  WalletStatus: {},
  BalanceBracket: {},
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
  const { ref, computed } = await import('vue')
  chains.selected = ref({
    name: 'BITCOIN',
    nameLong: 'Bitcoin',
    type: 'BITCOIN',
  })
  return {
    useChainsStore: () => ({
      selectedChain: chains.selected,
      isEvmChain: computed(() => chains.selected.value.type === 'EVM'),
      chains: [],
    }),
  }
})
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: () => {}, showToast: () => {} }),
}))
vi.mock('@/mew_api/fetchWithRetry', () => ({
  fetchWithRetry: async () => ({ result: [] }),
}))

import { useWalletStore } from '@/stores/walletStore'
import WatchOnlyWallet from '@/providers/common/watchOnlyWallet'
import { WalletType } from '@/providers/types'

const BITCOIN: Chain = { name: 'BITCOIN', nameLong: 'Bitcoin', type: 'BITCOIN' }
const ETHEREUM: Chain = {
  name: 'ETHEREUM',
  nameLong: 'Ethereum',
  type: 'EVM',
  chainID: '1',
}
const BTC_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const EVM_ADDRESS = '0x1111111111111111111111111111111111111111'

/** A signing wallet, as far as the wallet store looks at one. */
const signingWallet = (type: WalletType, address: string) => ({
  getWalletType: () => type,
  getAddress: async () => address,
  disconnect: vi.fn(async () => true),
  changeNetwork: vi.fn(async () => true),
  updateChainId: () => {},
})

const connect = async (
  on: Chain,
  wallet: ReturnType<typeof signingWallet>,
  address: string,
) => {
  chains.selected.value = on
  const store = useWalletStore()
  await store.setWallet(wallet as never, 'Wallet', 'software' as never)
  await vi.waitFor(() => expect(store.walletAddress).toBe(address))
  expect(store.isWatchOnly).toBe(false)
  return store
}
const switchTo = async (chain: Chain) => {
  chains.selected.value = chain
  await nextTick()
  await new Promise(resolve => setTimeout(resolve))
}

// Privy's Bitcoin wallet is a wallet of Bitcoin itself. The app treats
// Litecoin, Dogecoin and the Bitcoin test network as networks of the same
// type, so nothing else takes a signing wallet away on a switch to one.
describe('walletStore when the network leaves a Privy wallet behind', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it.each(['LITECOIN', 'DOGECOIN', 'BITCOIN_TEST'])(
    'turns a Privy Bitcoin wallet watch-only on a switch to %s',
    async name => {
      const wallet = signingWallet(WalletType.PRIVY, BTC_ADDRESS)
      const store = await connect(BITCOIN, wallet, BTC_ADDRESS)

      await switchTo({ name, nameLong: name, type: 'BITCOIN' })

      await vi.waitFor(() =>
        expect(store.wallet).toBeInstanceOf(WatchOnlyWallet),
      )
      expect(store.isWatchOnly).toBe(true)
      expect(store.isWalletUnlocked).toBe(false)
      expect(await store.wallet?.getAddress()).toBe(BTC_ADDRESS)
    },
  )

  it('cannot sign from the moment of the switch, before the watch-only wallet is in', async () => {
    const wallet = signingWallet(WalletType.PRIVY, BTC_ADDRESS)
    const store = await connect(BITCOIN, wallet, BTC_ADDRESS)

    chains.selected.value = {
      name: 'LITECOIN',
      nameLong: 'Litecoin',
      type: 'BITCOIN',
    }
    await nextTick()

    expect(store.isWalletUnlocked).toBe(false)
  })

  // As after a reload: the wallet is watch-only and the login is still in
  // the tab, so "Continue as" brings the wallet back on Bitcoin.
  it('leaves the Privy login as it is', async () => {
    const wallet = signingWallet(WalletType.PRIVY, BTC_ADDRESS)
    const store = await connect(BITCOIN, wallet, BTC_ADDRESS)

    await switchTo({ name: 'LITECOIN', nameLong: 'Litecoin', type: 'BITCOIN' })
    await vi.waitFor(() => expect(store.isWatchOnly).toBe(true))

    expect(wallet.disconnect).not.toHaveBeenCalled()
  })

  // Only a signing wallet is left behind. The address being watched is not
  // loaded a second time on the next such network.
  it('keeps the watch-only wallet it turned into on a further switch', async () => {
    const wallet = signingWallet(WalletType.PRIVY, BTC_ADDRESS)
    const store = await connect(BITCOIN, wallet, BTC_ADDRESS)
    await switchTo({ name: 'LITECOIN', nameLong: 'Litecoin', type: 'BITCOIN' })
    await vi.waitFor(() => expect(store.wallet).toBeInstanceOf(WatchOnlyWallet))
    const watching = store.wallet
    expect(watching?.getWalletType()).toBe(WalletType.PRIVY)

    await switchTo({ name: 'DOGECOIN', nameLong: 'Dogecoin', type: 'BITCOIN' })

    expect(store.wallet).toBe(watching)
  })

  it('leaves any other Bitcoin wallet connected on the same switch', async () => {
    const wallet = signingWallet(WalletType.MNEMONIC, BTC_ADDRESS)
    const store = await connect(BITCOIN, wallet, BTC_ADDRESS)

    await switchTo({ name: 'LITECOIN', nameLong: 'Litecoin', type: 'BITCOIN' })

    expect(store.isWatchOnly).toBe(false)
    expect(store.wallet?.getWalletType()).toBe(WalletType.MNEMONIC)
  })

  it('leaves a Privy wallet connected from one EVM network to another', async () => {
    const wallet = signingWallet(WalletType.PRIVY, EVM_ADDRESS)
    const store = await connect(ETHEREUM, wallet, EVM_ADDRESS)

    await switchTo({
      name: 'POLYGON',
      nameLong: 'Polygon',
      type: 'EVM',
      chainID: '137',
    })

    expect(store.isWatchOnly).toBe(false)
    expect(wallet.changeNetwork).toHaveBeenCalledWith(137)
  })
})
