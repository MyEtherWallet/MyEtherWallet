import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

// stocksStore is consumed via storeToRefs → mock as a real Pinia setup store.
vi.mock('@/stores/stocksStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref: r } = await import('vue')
  const stock = (symbol: string) => ({
    primaryMarket: { symbol, price: '10', priceChangePercentage24h: '1.5' },
    underlyingMarket: { name: `${symbol} Inc` },
    iconPngUrl: undefined,
    iconSvgUrl: undefined,
  })
  return {
    useStocksStore: defineStore('stocks', () => ({
      // 6 items -> Hero must slice to 5.
      trending: r(['AAPL', 'TSLA', 'NVDA', 'MSFT', 'AMZN', 'META'].map(stock)),
      isLoadingOverview: r(false),
    })),
  }
})

const cryptoTrending = ref([
  {
    coinId: 'btc',
    symbol: 'BTC',
    name: 'Bitcoin',
    price: 60000,
    priceChangePercentage24h: 2.1,
    logoUrl: null,
    ondo: null,
  },
  {
    coinId: 'eth',
    symbol: 'ETH',
    name: 'Ether',
    price: 3000,
    priceChangePercentage24h: -1.2,
    logoUrl: null,
    ondo: null,
  },
])
const fetchTrending = vi.fn()
vi.mock('@/modules/home/composables/useCryptoTrending', () => ({
  useCryptoTrending: () => ({
    trending: cryptoTrending,
    fetchTrending,
    isLoading: ref(false),
  }),
}))

// Both child components transitively import walletStore/DepositDialog (Ledger
// SDK), unavailable under jsdom. Replace their modules with inert stubs — this
// section's job is only the data mapping + layout wiring.
vi.mock('@/modules/home/components/HeroPortfolioCard.vue', () => ({
  default: { template: '<div data-test="portfolio-card" />' },
}))
vi.mock('@/modules/home/components/HeroTrendingCard.vue', () => ({
  default: {
    props: ['title', 'seeAllTo', 'items', 'isLoading'],
    template:
      '<div data-test="trending" :data-count="items.length">{{ title }}</div>',
  },
}))
vi.mock('@/modules/home/components/HeroBanner.vue', () => ({
  default: { template: '<div data-test="hero-banner" />' },
}))
// Whether the hold campaign shows at all is the store's call: switched on,
// season block in, season started.
const isCampaignVisible = ref(true)
vi.mock('@/stores/holdingsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useHoldingsStore: defineStore('holdingsStore', () => ({
      isCampaignVisible,
    })),
  }
})
// The campaign banner reads holdingsStore, which imports walletStore (Ledger
// SDK) — inert here, it has its own spec.
vi.mock('@/modules/rwa_rewards/RwaHomeBanner.vue', () => ({
  default: { template: '<div data-test="rwa-home-banner" />' },
}))
vi.mock('@/modules/home/components/HeroWatchlistBanner.vue', () => ({
  default: {
    emits: ['add'],
    template:
      '<button data-test="hero-watchlist-banner" @click="$emit(\'add\')" />',
  },
}))
vi.mock('@/modules/home/components/HomeWatchlistTable.vue', () => ({
  default: {
    props: ['rows'],
    template: '<div data-test="home-watchlist-table" />',
  },
}))

// useWatchlistRows pulls the perps SDK / currency store — mock it with
// controllable refs so the gate (table vs banner) can be exercised.
const watchlistRows = ref<unknown[]>([])
const isLoadingWatchlist = ref(false)
const refreshWatchlist = vi.fn()
vi.mock('@/modules/home/composables/useWatchlistRows', () => ({
  useWatchlistRows: () => ({
    rows: watchlistRows,
    isLoading: isLoadingWatchlist,
    refresh: refreshWatchlist,
  }),
}))
vi.mock('@/modules/home/components/AddToWatchlistDialog.vue', () => ({
  default: {
    props: ['isOpen'],
    template: '<div data-test="add-dialog" :data-open="isOpen" />',
  },
}))

// watchlistTableStore is consumed via storeToRefs → mock as a real Pinia setup
// store with module-level refs the tests can mutate.
const watchListedTokens = ref<string[]>([])
const watchListedStocks = ref<string[]>([])
const watchListedPerps = ref<string[]>([])
vi.mock('@/stores/watchlistTableStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useWatchlistStore: defineStore('useWatchlistStore', () => ({
      watchListedTokens,
      watchListedStocks,
      watchListedPerps,
    })),
  }
})

import HomeHero from '@/modules/home/sections/HomeHero.vue'

const mountHero = () => mount(HomeHero, { global: { plugins: [i18n] } })

describe('HomeHero (MEW-2094)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    fetchTrending.mockClear()
    refreshWatchlist.mockClear()
    watchListedTokens.value = []
    watchListedStocks.value = []
    watchListedPerps.value = []
    watchlistRows.value = []
    isLoadingWatchlist.value = false
    isCampaignVisible.value = true
  })

  it('shows the hold campaign banner while the campaign is visible', () => {
    expect(mountHero().find('[data-test="rwa-home-banner"]').exists()).toBe(
      true,
    )
  })

  // Not visible: the campaign is switched off, its season block has not
  // arrived, or the season has not started.
  it('leaves the hold campaign banner out while the campaign is not visible', () => {
    isCampaignVisible.value = false

    expect(mountHero().find('[data-test="rwa-home-banner"]').exists()).toBe(
      false,
    )
  })

  it('renders the portfolio card and two trending cards', () => {
    const w = mountHero()
    expect(w.find('[data-test="portfolio-card"]').exists()).toBe(true)
    expect(w.findAll('[data-test="trending"]').length).toBe(2)
  })

  it('hides the promo banner while the flag is off', () => {
    expect(mountHero().find('[data-test="hero-banner"]').exists()).toBe(false)
  })

  it('caps the stocks card at the top 5 trending items', () => {
    const stocksCard = mountHero().findAll('[data-test="trending"]')[0]
    expect(stocksCard.attributes('data-count')).toBe('5')
  })

  it('feeds the crypto card from useCryptoTrending', () => {
    const cryptoCard = mountHero().findAll('[data-test="trending"]')[1]
    expect(cryptoCard.attributes('data-count')).toBe('2')
  })

  it('fetches crypto trending on mount', () => {
    mountHero()
    expect(fetchTrending).toHaveBeenCalledTimes(1)
  })

  it('shows the build-your-watchlist banner while the watchlist is empty', () => {
    const w = mountHero()
    expect(w.find('[data-test="hero-watchlist-banner"]').exists()).toBe(true)
    expect(w.find('[data-test="home-watchlist-table"]').exists()).toBe(false)
  })

  it('replaces the banner with the table once rows resolve', () => {
    watchListedStocks.value = ['AAPL']
    watchlistRows.value = [{ key: 'stock-AAPL' }]
    const w = mountHero()
    expect(w.find('[data-test="home-watchlist-table"]').exists()).toBe(true)
    expect(w.find('[data-test="hero-watchlist-banner"]').exists()).toBe(false)
  })

  it('opens the add-to-watchlist modal when the banner emits add', async () => {
    const w = mountHero()
    expect(w.find('[data-test="add-dialog"]').exists()).toBe(false)
    await w.find('[data-test="hero-watchlist-banner"]').trigger('click')
    expect(w.find('[data-test="add-dialog"]').attributes('data-open')).toBe(
      'true',
    )
  })
})
