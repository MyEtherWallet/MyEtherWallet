import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'

const ADDRESS = '0x717ba71d4ea77d1b7c49a913c28c0bd538eecd41'

// walletStore pulls in the Ledger SDK, which breaks test load under jsdom.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({
    walletAddress: ref<string | null>(ADDRESS),
  })),
}))

// Same Ledger chain via AppAvatar's network type; unused here.
vi.mock('@/stores/chainsStore', () => ({ useChainsStore: () => ({}) }))

// Stocks are told apart by token address on the order's chain.
vi.mock('@/stores/stocksStore', () => ({
  useStocksStore: () => ({
    isStock: (address: string, chain: string) =>
      chain === 'ETHEREUM' && ['0xaapl', '0xamzn'].includes(address),
  }),
}))

vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({
    formatFiat: (v: string) => ({ display: `$${Number(v).toFixed(2)}` }),
  }),
}))

import PortfolioActivity from '@/modules/portfolio/PortfolioActivity.vue'
import {
  useTradeOrdersStore,
  type SavedTradeOrder,
  type SwapNotification,
  type BridgeNotification,
  type TransactionNotification,
} from '@/stores/tradeOrdersStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        activity: {
          title: 'Activity',
          description: 'Latest movements in your account',
          empty: 'No activity yet.',
          bought: 'Bought {token}',
          sold: 'Sold {token}',
          swapped: 'Swapped {token}',
          bridged: 'Bridged {token}',
          sent: 'Sent {token}',
          with: 'with {token}',
          for: 'for {token}',
          to: 'to {chain}',
        },
      },
    },
  },
})

// Local noon, so "yesterday" and "Oct 28" don't depend on the runner's zone.
const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime()
const secondsAgo = (s: number) => Math.floor(NOW / 1000) - s
const rtf = new Intl.RelativeTimeFormat('en', {
  numeric: 'auto',
  style: 'short',
})

const order = (over: Partial<SavedTradeOrder>): SavedTradeOrder => ({
  hash: '0xorder',
  status: 'filled',
  fromAmount: '0.001',
  fromSymbol: 'ETH',
  fromDecimals: 18,
  fromTokenAddress: '0xeee',
  expectedToAmount: '0.02',
  toSymbol: 'AAPLon',
  toDecimals: 18,
  toTokenAddress: '0xaapl',
  createdAt: secondsAgo(120),
  duration: 180,
  fills: [],
  usdValue: '4.75',
  chainId: 1,
  chainName: 'ETHEREUM',
  fromAddress: ADDRESS,
  ...over,
})

const pairBase = {
  status: 'confirmed' as const,
  fromAddress: ADDRESS,
  toAddress: ADDRESS,
  fromAmount: '1',
  fromSymbol: 'ETH',
  fromTokenIcon: 'eth.png',
  fromUsdValue: '3000',
  fromTokenAddress: '0xeee',
  toAmount: '3000',
  toSymbol: 'USDC',
  toTokenIcon: 'usdc.png',
  toTokenAddress: '0xusdc',
  fromChainId: '1',
  fromChainName: 'Ethereum',
  fromChainSymbol: 'ETH',
  blockExplorerUrl: '',
}

const swap = (over: Partial<SwapNotification>): SwapNotification => ({
  ...pairBase,
  type: 'swap',
  hash: '0xswap',
  createdAt: secondsAgo(3 * 3600),
  ...over,
})

const bridge = (over: Partial<BridgeNotification>): BridgeNotification => ({
  ...pairBase,
  type: 'bridge',
  hash: '0xbridge',
  toChainId: '42161',
  toChainName: 'Arbitrum',
  toChainSymbol: 'ETH',
  toSymbol: 'ETH',
  createdAt: secondsAgo(24 * 3600),
  ...over,
})

const send = (
  over: Partial<TransactionNotification>,
): TransactionNotification => ({
  type: 'transaction',
  hash: '0xsend',
  status: 'confirmed',
  fromAddress: ADDRESS,
  toAddress: '0xbob',
  amount: '0.5',
  symbol: 'ETH',
  usdValue: '1500',
  chainId: '1',
  chainName: 'Ethereum',
  chainSymbol: 'ETH',
  blockExplorerUrl: '',
  blockExplorerAddrUrl: '',
  createdAt: new Date(2026, 9, 28, 9).getTime() / 1000,
  ...over,
})

const mountIt = () => mount(PortfolioActivity, { global: { plugins: [i18n] } })

// Line and amount, joined with " | " to keep the boundary visible.
const rowTexts = (w: ReturnType<typeof mountIt>) =>
  w.findAll('[data-testid="activity-row"]').map(r =>
    r
      .findAll('p, span.shrink-0')
      .map(e => e.text())
      .join(' | '),
  )

describe('PortfolioActivity', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('maps each notification type to its line, newest first', () => {
    const store = useTradeOrdersStore()
    store.addOrder(order({}))
    store.addSwap(swap({}))
    store.addBridge(bridge({}))
    store.addTransaction(send({}))

    expect(rowTexts(mountIt())).toEqual([
      `Bought AAPLon with ETH · ${rtf.format(-2, 'minute')} | $4.75`,
      `Swapped ETH for USDC · ${rtf.format(-3, 'hour')} | $3000.00`,
      'Bridged ETH to Arbitrum · Yesterday | $3000.00',
      'Sent ETH · Oct 28 | $1500.00',
    ])
  })

  it('reads a stock on the from side as a sale', () => {
    useTradeOrdersStore().addOrder(
      order({
        fromSymbol: 'AMZNon',
        fromTokenAddress: '0xamzn',
        toSymbol: 'USDC',
        toTokenAddress: '0xusdc',
        usdValue: '3.10',
      }),
    )
    expect(rowTexts(mountIt())).toEqual([
      `Sold AMZNon for USDC · ${rtf.format(-2, 'minute')} | $3.10`,
    ])
  })

  it('shows a stock avatar for the stock and a crypto one for the coin', () => {
    useTradeOrdersStore().addOrder(order({}))
    const avatars = mountIt().findAllComponents({ name: 'AppAvatar' })
    expect(avatars.map(a => [a.props('type'), a.props('symbol')])).toEqual([
      ['cryptoAsset', 'ETH'],
      ['stocks', 'AAPLon'],
    ])
  })

  it('keeps at most 4 rows', () => {
    const store = useTradeOrdersStore()
    for (let i = 0; i < 6; i++)
      store.addSwap(swap({ hash: `0x${i}`, createdAt: secondsAgo(600 + i) }))
    expect(rowTexts(mountIt())).toHaveLength(4)
  })

  it('skips failed and never-executed items', () => {
    const store = useTradeOrdersStore()
    store.addSwap(swap({ status: 'failed' }))
    store.addTransaction(send({ status: 'failed' }))
    for (const status of ['cancelled', 'expired', 'unsubmitted', 'recovered'])
      store.addOrder(order({ hash: `0x${status}`, status }))
    store.addBridge(bridge({}))

    expect(rowTexts(mountIt())).toEqual([
      'Bridged ETH to Arbitrum · Yesterday | $3000.00',
    ])
  })

  it('omits the amount when the notification has no usd value', () => {
    useTradeOrdersStore().addTransaction(send({ usdValue: undefined }))
    expect(rowTexts(mountIt())).toEqual(['Sent ETH · Oct 28'])
  })

  it('shows the empty state when there is no activity', () => {
    const w = mountIt()
    expect(w.find('[data-testid="activity-empty"]').exists()).toBe(true)
    expect(rowTexts(w)).toHaveLength(0)
  })
})
