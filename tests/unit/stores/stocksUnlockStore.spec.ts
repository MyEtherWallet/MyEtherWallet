import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import BigNumber from 'bignumber.js'

const walletAddress = ref<string | null>('0xaaa')
const isWalletConnected = ref(true)
const isWatchOnly = ref(false)
const isLoadingBalances = ref(false)
const total = ref(BigNumber(0))
const stocks = ref(BigNumber(0))
// walletStore pulls in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({
    walletAddress,
    isWalletConnected,
    isWatchOnly,
    isLoadingBalances,
    totalFiatPortfolioValueBN: total,
    totalStockBalanceFiatBN: stocks,
  })),
}))
const isTradingRestrictedInRegion = ref(false)
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: defineStore('global', () => ({
    isTradingRestrictedInRegion,
  })),
}))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))
const refreshBalances = vi.fn()
vi.mock('@/composables/useRefreshBalances', () => ({
  useRefreshBalances: () => ({ refreshBalances }),
}))

import { useStocksUnlockStore } from '@/stores/stocksUnlockStore'
import { useToastStore } from '@/stores/toastStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

/** Balances settle: loading flips off with the new totals. */
const settle = async (crypto: number, stock = 0) => {
  isLoadingBalances.value = true
  await nextTick()
  total.value = BigNumber(crypto + stock)
  stocks.value = BigNumber(stock)
  isLoadingBalances.value = false
  await nextTick()
}

describe('stocksUnlockStore', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    vi.clearAllMocks()
    walletAddress.value = '0xaaa'
    isWalletConnected.value = true
    isWatchOnly.value = false
    isLoadingBalances.value = false
    isTradingRestrictedInRegion.value = false
    total.value = BigNumber(0)
    stocks.value = BigNumber(0)
  })

  afterEach(() => vi.useRealTimers())

  it('offers stocks while the wallet holds crypto but no stocks', async () => {
    total.value = BigNumber(187)
    const store = useStocksUnlockStore()
    expect(store.canStartTrading).toBe(true)
    expect(store.showBanner).toBe(true)
    expect(store.showReminder).toBe(true)

    stocks.value = BigNumber(10)
    await nextTick()
    expect(store.canStartTrading).toBe(false)
    expect(store.showBanner).toBe(false)
    expect(store.showReminder).toBe(false)
  })

  it('stays quiet for watch-only wallets and where trading is restricted', () => {
    total.value = BigNumber(187)
    isWatchOnly.value = true
    expect(useStocksUnlockStore().showBanner).toBe(false)
    isWatchOnly.value = false
    isTradingRestrictedInRegion.value = true
    expect(useStocksUnlockStore().showReminder).toBe(false)
  })

  it('dismisses the banner and the reminder independently, for good', async () => {
    total.value = BigNumber(187)
    const store = useStocksUnlockStore()
    store.dismissBanner()
    expect(store.showBanner).toBe(false)
    expect(store.showReminder).toBe(true)

    store.dismissReminder()
    await nextTick() // useStorage writes on the next tick
    setActivePinia(createPinia())
    const reloaded = useStocksUnlockStore()
    expect(reloaded.showBanner).toBe(false)
    expect(reloaded.showReminder).toBe(false)
  })

  it('ends the offer once the wallet has held stocks, even after selling them', async () => {
    total.value = BigNumber(187)
    stocks.value = BigNumber(10)
    const store = useStocksUnlockStore()
    await nextTick()

    stocks.value = BigNumber(0)
    await nextTick()
    expect(store.showBanner).toBe(false)
    expect(store.showReminder).toBe(false)
    // The balance card's Start trading still shows: there are no stocks.
    expect(store.canStartTrading).toBe(true)
  })

  it('toasts the first deposit into an empty wallet, and keeps the banner for the next visit', async () => {
    const store = useStocksUnlockStore()
    await settle(0)
    expect(useToastStore().messages).toHaveLength(0)

    await settle(187)
    const [toast] = useToastStore().messages
    expect(toast.text).toBe('portfolio.stocks_unlocked.title')
    expect(store.showBanner).toBe(false)
    expect(store.showReminder).toBe(true)

    toast.action!.onClick()
    expect(useWalletMenuStore().walletPanel).toBe('trade')

    setActivePinia(createPinia())
    expect(useStocksUnlockStore().showBanner).toBe(true)
  })

  it('does not toast on a wallet switch or a later deposit', async () => {
    useStocksUnlockStore()
    await settle(0)
    walletAddress.value = '0xbbb'
    await settle(50)
    await settle(80)
    expect(useToastStore().messages).toHaveLength(0)
  })

  it('polls balances while the connected wallet is empty', async () => {
    useStocksUnlockStore()
    await settle(0)
    vi.advanceTimersByTime(120_000)
    expect(refreshBalances).toHaveBeenCalledWith({ silent: true })

    await settle(187)
    refreshBalances.mockClear()
    vi.advanceTimersByTime(120_000)
    expect(refreshBalances).not.toHaveBeenCalled()
  })

  it('leaves watch-only wallets alone: they never get the toast', async () => {
    isWatchOnly.value = true
    useStocksUnlockStore()
    await settle(0)
    vi.advanceTimersByTime(120_000)
    expect(refreshBalances).not.toHaveBeenCalled()
  })
})
