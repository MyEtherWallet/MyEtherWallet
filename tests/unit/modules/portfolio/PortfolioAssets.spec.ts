import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'
import BigNumber from 'bignumber.js'
import type { TokenBalance } from '@/mew_api/types'
import { toHolding, type Holding } from '@/modules/portfolio/helpers/holdings'

// walletStore / chainsStore pull in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({
    isLoadingBalances: ref(false),
  })),
}))
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: defineStore('chains', () => ({
    currentChainhasSwapSupport: ref(true),
  })),
}))
vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({
    formatFiat: (v: BigNumber.Value) => ({
      display: `$${BigNumber(v).toFixed(2)}`,
    }),
    formatFiatChange: (v: BigNumber) =>
      `${v.isNegative() ? '−' : '+'}$${v.abs().toFixed(2)}`,
  }),
}))

const holdings = ref<Holding[]>([])
const hiddenCount = ref(0)
vi.mock('@/modules/portfolio/composables/usePortfolioHoldings', () => ({
  usePortfolioHoldings: () => ({
    holdings,
    hiddenCount,
    customAssetRows: ref([]),
  }),
}))
const swap = vi.fn()
const trade = vi.fn()
vi.mock('@/modules/portfolio/composables/useTokenActions', () => ({
  useTokenActions: () => ({
    onTokenLinkClick: vi.fn(),
    swap,
    trade,
  }),
}))

// Its address lookup reaches globalStore and, through it, the Ledger SDK.
vi.mock(
  '@/modules/portfolio/components/custom_assets/CustomAssets.vue',
  () => ({
    default: {
      name: 'CustomAssets',
      props: ['view', 'rows'],
      template: '<i />',
    },
  }),
)

import PortfolioAssets from '@/modules/portfolio/PortfolioAssets.vue'
import AppTableCell from '@/components/table/AppTableCell.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      common: {
        stocks: 'Stocks',
        crypto: 'Crypto',
        trade: 'Trade',
        swap: 'Swap',
      },
      portfolio: {
        assets: {
          all: 'All',
          hidden_tokens: '{count} hidden token | {count} hidden tokens',
          manage_custom_assets: 'Manage custom assets',
          empty_stocks: 'No stocks yet.',
          gain_loss: 'Gain / Loss',
        },
      },
    },
  },
})

const token = (over: Partial<TokenBalance>): TokenBalance => ({
  name: 'Token',
  symbol: 'TKN',
  contract: '0x0',
  balance: '1',
  balanceWei: '0x1',
  price: 1,
  ...over,
})

const STOCK = { primaryMarket: { symbol: 'AAPL' } } as TokenBalance['ondo']

const mountAssets = () =>
  mount(PortfolioAssets, {
    global: {
      plugins: [i18n],
      stubs: {
        RouterLink: { template: '<a><slot /></a>' },
      },
    },
  })

const symbols = (w: ReturnType<typeof mountAssets>) =>
  w
    .findAll('[role="rowgroup"] [role="row"] [data-testid="cg-title"]')
    .map(n => n.text())

describe('PortfolioAssets', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.innerWidth = 1440
    hiddenCount.value = 0
    holdings.value = [
      toHolding(token({ symbol: 'USDC', contract: '0x1', balance: '10' })),
      toHolding(
        token({ symbol: 'PNDA', contract: '0x2', price: undefined }),
        true,
      ),
      toHolding(
        token({ symbol: 'AAPLon', contract: '0x3', price: 200, ondo: STOCK }),
      ),
      toHolding(token({ symbol: 'ETH', contract: '0x4', price: 50 })),
    ]
  })

  it('sorts by balance, highest first, with unpriced tokens last', () => {
    expect(symbols(mountAssets())).toEqual(['AAPLon', 'ETH', 'USDC', 'PNDA'])
  })

  it('sorts names A→Z on the first click, then Z→A', async () => {
    const wrapper = mountAssets()
    const name = wrapper.get('[role="columnheader"] button')
    await name.trigger('click')
    expect(wrapper.get('[aria-sort="descending"]').text()).toBe(name.text())
    expect(symbols(wrapper)).toEqual(['AAPLon', 'ETH', 'PNDA', 'USDC'])
    await name.trigger('click')
    expect(symbols(wrapper)).toEqual(['USDC', 'PNDA', 'ETH', 'AAPLon'])
  })

  it('filters the Stocks and Crypto tabs', async () => {
    const wrapper = mountAssets()
    const tabs = wrapper.findAll('[data-test="tab-bar-item"]')
    await tabs[1].trigger('click')
    expect(symbols(wrapper)).toEqual(['AAPLon'])
    await tabs[2].trigger('click')
    expect(symbols(wrapper)).toEqual(['ETH', 'USDC', 'PNDA'])
  })

  it('offers Trade on stocks and Swap on crypto at L', async () => {
    const wrapper = mountAssets()
    const links = wrapper
      .findAll('button')
      .filter(b => ['Trade', 'Swap'].includes(b.text()))
    expect(links.map(b => b.text())).toEqual(['Trade', 'Swap', 'Swap', 'Swap'])
    await links[0].trigger('click')
    expect(trade).toHaveBeenCalledWith(holdings.value[2])
  })

  it('shows the hidden tokens line only when a custom token is hidden', async () => {
    const wrapper = mountAssets()
    expect(wrapper.find('[data-testid="assets-hidden-line"]').exists()).toBe(
      false,
    )
    hiddenCount.value = 2
    await nextTick()
    const line = wrapper.get('[data-testid="assets-hidden-line"]')
    expect(line.text()).toMatch(/^2 hidden tokens\s*·\s*Manage custom assets$/)
    await line.get('button').trigger('click')
    expect(wrapper.getComponent({ name: 'CustomAssets' }).props('view')).toBe(
      'list',
    )

    // Custom tokens are never stocks, so the Stocks tab leaves the line out.
    await wrapper.findAll('[data-test="tab-bar-item"]')[1].trigger('click')
    expect(wrapper.find('[data-testid="assets-hidden-line"]').exists()).toBe(
      false,
    )
  })

  it('shows the 24h gain or loss in fiat, coloured by direction', () => {
    holdings.value = [
      // $110 now after +10%: was $100, so +$10.
      toHolding(
        token({
          symbol: 'UP',
          contract: '0x1',
          price: 110,
          price_change_percentage_24h: 10,
        }),
      ),
      // $75 now after -25%: was $100, so -$25.
      toHolding(
        token({
          symbol: 'DOWN',
          contract: '0x2',
          price: 75,
          price_change_percentage_24h: -25,
        }),
      ),
      toHolding(token({ symbol: 'FLAT', contract: '0x3', price: 5 })),
      toHolding(
        token({
          symbol: 'PNDA',
          contract: '0x4',
          price: undefined,
          price_change_percentage_24h: 3,
        }),
        true,
      ),
    ]
    const wrapper = mountAssets()

    expect(wrapper.find('[role="columnheader"]:nth-child(3)').text()).toContain(
      'Gain / Loss',
    )
    const cells = wrapper
      .findAllComponents(AppTableCell)
      .filter(cell => cell.props('column') === 'gainLoss')
    expect(cells.map(cell => [cell.text(), cell.props('tone')])).toEqual([
      ['+$10.00', 'up'],
      ['−$25.00', 'down'],
      ['-', undefined],
      ['-', undefined],
    ])
  })

  it('says so when a tab has nothing', async () => {
    holdings.value = holdings.value.filter(h => !h.ondo)
    const wrapper = mountAssets()
    await wrapper.findAll('[data-test="tab-bar-item"]')[1].trigger('click')
    expect(wrapper.get('[data-testid="assets-empty"]').text()).toBe(
      'No stocks yet.',
    )
  })
})
