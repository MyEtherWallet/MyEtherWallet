import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'
import BigNumber from 'bignumber.js'
import type { TokenBalance } from '@/mew_api/types'
import { toHolding, type Holding } from '@/modules/portfolio/helpers/holdings'

// walletStore / chainsStore pull in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({
    isLoadingBalances: ref(false),
  })),
}))
vi.mock('@/stores/chainsStore', () => ({ useChainsStore: () => ({}) }))
vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({
    formatFiat: (v: BigNumber.Value) => ({
      display: `$${BigNumber(v).toFixed(2)}`,
    }),
    formatFiatChange: (v: BigNumber) => `$${v.toFixed(2)}`,
  }),
}))

const holdings = ref<Holding[]>([])
vi.mock('@/modules/portfolio/composables/usePortfolioHoldings', () => ({
  usePortfolioHoldings: () => ({ holdings }),
}))
vi.mock('@/modules/portfolio/composables/useTokenActions', () => ({
  useTokenActions: () => ({
    onTokenLinkClick: vi.fn(),
  }),
}))

import PortfolioBreakdown from '@/modules/portfolio/PortfolioBreakdown.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        breakdown: {
          assets: '{count} asset | {count} assets',
          category: { stables: 'Stablecoins', altcoins: 'Altcoins' },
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

const mountBreakdown = () =>
  mount(PortfolioBreakdown, {
    global: {
      plugins: [i18n],
      stubs: { RouterLink: { template: '<a><slot /></a>' } },
    },
  })

const titles = (
  rows: ReturnType<ReturnType<typeof mountBreakdown>['findAll']>,
) => rows.map(row => row.get('[data-testid="cg-title"]').text())

describe('PortfolioBreakdown', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.innerWidth = 1440
    holdings.value = [
      // BE category wins over the fallback bucket.
      toHolding({
        ...token({ symbol: 'NVDAon', contract: '0x1', price: 20 }),
        category: 'Technology',
      } as TokenBalance),
      toHolding(token({ symbol: 'USDC', contract: '0x2', price: 50 })),
      toHolding(token({ symbol: 'DAI', contract: '0x3', price: 10 })),
      toHolding(token({ symbol: 'PEPE', contract: '0x4', price: 20 })),
    ]
  })

  it('lists categories by share, each bar starting where the one above ended', () => {
    const wrapper = mountBreakdown()
    const rows = wrapper.findAll('[data-testid="breakdown-category"]')
    expect(titles(rows)).toEqual(['Stablecoins', 'Technology', 'Altcoins'])
    expect(
      rows.map(r =>
        r.get('[data-testid="allocation-segment"]').attributes('style'),
      ),
    ).toEqual([
      'left: 0%; width: 60%;',
      'left: 60%; width: 20%;',
      'left: 80%; width: 20%;',
    ])
    expect(rows[0].text()).toContain('2 assets')
  })

  it('re-sorts by a column title, the bars restacking in the new order', async () => {
    const wrapper = mountBreakdown()
    const category = wrapper.get('[role="columnheader"] button')
    await category.trigger('click')

    const rows = wrapper.findAll('[data-testid="breakdown-category"]')
    expect(titles(rows)).toEqual(['Altcoins', 'Stablecoins', 'Technology'])
    expect(
      rows.map(r =>
        r.get('[data-testid="allocation-segment"]').attributes('style'),
      ),
    ).toEqual([
      'left: 0%; width: 20%;',
      'left: 20%; width: 60%;',
      'left: 80%; width: 20%;',
    ])
  })

  it('expands a category into its assets, largest first', async () => {
    const wrapper = mountBreakdown()
    const stables = wrapper.get('[data-testid="breakdown-category"]')
    expect(stables.attributes('aria-expanded')).toBe('false')
    await stables.trigger('click')
    expect(stables.attributes('aria-expanded')).toBe('true')
    expect(titles(wrapper.findAll('[data-testid="breakdown-asset"]'))).toEqual([
      'USDC',
      'DAI',
    ])
    await stables.trigger('click')
    expect(wrapper.find('[data-testid="breakdown-asset"]').exists()).toBe(false)
  })

  it('renders nothing for an empty wallet', () => {
    holdings.value = []
    expect(
      mountBreakdown().find('[data-testid="portfolio-breakdown"]').exists(),
    ).toBe(false)
  })
})
