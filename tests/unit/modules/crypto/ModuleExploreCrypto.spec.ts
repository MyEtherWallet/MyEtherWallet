import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { ref, type Ref } from 'vue'
import { createI18n } from 'vue-i18n'

// The ?category= deep-link picks the filter on mount.
const routeQuery: Record<string, string> = {}
vi.mock('vue-router', async () => ({
  RouterLink: (await import('@vue/test-utils')).RouterLinkStub,
  useRoute: () => ({ query: routeQuery }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

// jsdom has no layout: the table wrapper sizes itself from this width.
const cardWidth = ref(1300)
vi.mock('@vueuse/core', async importOriginal => ({
  ...(await importOriginal<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width: cardWidth, height: ref(0) }),
}))

const trackSort = vi.fn()
const trackClickToken = vi.fn()
const trackSearch = vi.fn()
vi.mock('@/analytics', async () => ({
  ...(await vi.importActual('@/analytics/events')),
  analytics: new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'trackCryptoMarketClickSortEvent'
          ? trackSort
          : key === 'trackCryptoMarketClickTokenEvent'
            ? trackClickToken
            : key === 'trackCryptoMarketSearchEvent'
              ? trackSearch
              : () => {},
    },
  ),
}))

// Each useMEWFetch call (gainers, then table) records its URL ref; execute()
// answers with ITEMS through the registered onFetchResponse callback.
const ITEMS = [
  {
    coinId: 'ethereum',
    name: 'Ethereum',
    symbol: 'eth',
    logoUrl: null,
    price: 3000,
    marketCap: 1e11,
    totalVolume: 1e9,
    priceChangePercentage24h: null,
    sparklineIn7d: [1, 2, 3, 4, 5, 6, 7],
    chains: [],
    nativeChains: [],
    ondo: null,
  },
]
const fetches: { url: Ref<string>; execute: ReturnType<typeof vi.fn> }[] = []
// Off: execute() never answers, so the table stays loading.
let respond = true
vi.mock('@/composables/useFetchMewApi', () => ({
  useFetchMewApi: () => ({
    useMEWFetch: (url: Ref<string>) => {
      const data = ref<unknown>(null)
      let onResponse = () => {}
      const execute = vi.fn(() => {
        if (!respond) return
        data.value = { items: ITEMS, total: 1, pages: 1 }
        onResponse()
      })
      fetches.push({ url, execute })
      const api = {
        data,
        execute,
        onFetchResponse: (cb: () => void) => (onResponse = cb),
      }
      return { get: () => ({ json: () => api }) }
    },
  }),
}))
vi.mock('@/composables/useFetchWatchlist', () => ({
  useFetchWatchlist: () => ({
    tokensWatchlistData: ref(null),
    stocksWatchlistData: ref(null),
    fetchAllWatchlist: vi.fn(),
    onTokensWatchlistResponse: vi.fn(),
    onStocksWatchlistResponse: vi.fn(),
  }),
}))
// The real wallet / chains / purchase / input stores pull the Ledger stack.
vi.mock('@/stores/walletStore', () => ({ MAIN_TOKEN_CONTRACT: '0xeeee' }))
vi.mock('@/stores/purchaseStore', () => ({
  usePurchaseStore: () => ({ isBuyableOnCompatibleChain: () => false }),
}))
vi.mock('@/stores/inputStore', () => ({
  useInputStore: () => ({ storeSwapValues: vi.fn() }),
}))
vi.mock('@/stores/chainsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useChainsStore: defineStore('chains', () => ({
      isLoaded: ref(false),
      selectedChain: ref(null),
      currentChainhasSwapSupport: ref(false),
    })),
  }
})
vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({ formatFiat: (n: number) => ({ display: `$${n}` }) }),
}))
vi.mock('@/components/AppTokenLogo.vue', () => ({
  default: { template: '<span />' },
}))
vi.mock('@/components/select_chain/SelectChainDialog.vue', () => ({
  default: { template: '<div />' },
}))

import ModuleExploreCrypto from '@/modules/crypto/ModuleExploreCrypto.vue'
import AppTableRow from '@/components/table/AppTableRow.vue'
import AppTableCell from '@/components/table/AppTableCell.vue'
import { useChainsStore } from '@/stores/chainsStore'
import {
  CryptoMarketEvent,
  CryptoMarketLocation,
  SEARCH_VALUE_ADDRESS,
} from '@/analytics/events'
import { TOKEN_INFO_ROUTE_NAMES } from '@/router/routeNames'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: { crypto: { price: 'Price' } } },
})

const mountModule = async () => {
  const wrapper = mount(ModuleExploreCrypto, {
    global: {
      plugins: [i18n],
      directives: { ripple: {} },
      // AppSelect resolves the global router-link.
      stubs: { RouterLink: RouterLinkStub, teleport: true },
    },
  })
  await flushPromises()
  return wrapper
}
const tableUrl = () => new URL(fetches[1].url.value)
const header = (w: Awaited<ReturnType<typeof mountModule>>, label: string) =>
  w.findAll('[role="columnheader"] button').find(b => b.text() === label)!

describe('ModuleExploreCrypto table (MEW-2469)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    fetches.length = 0
    trackSort.mockClear()
    trackClickToken.mockClear()
    cardWidth.value = 1300
    respond = true
  })

  it('titles the page with an h1', async () => {
    const w = await mountModule()
    expect(w.get('h1').text()).toBe('crypto.explore_tokens')
  })

  it('links the row to the token page and tracks the click', async () => {
    const w = await mountModule()
    const link = w.getComponent(RouterLinkStub)
    expect(link.props('to')).toEqual({
      name: TOKEN_INFO_ROUTE_NAMES.crypto,
      params: { tokenId: 'ethereum' },
    })
    await link.trigger('click')
    expect(trackClickToken).toHaveBeenCalledWith(
      CryptoMarketEvent.CLICK_TOKEN,
      {
        location: CryptoMarketLocation.TOKEN_ROW,
        tokenName: 'Ethereum',
        tokenSymbol: 'eth',
      },
    )
  })

  it('shows "-" next to the sparkline when the 24h change is unknown', async () => {
    const w = await mountModule()
    const cell = w
      .findAll('[role="rowgroup"] [role="cell"]')
      .find(c => c.find('[data-test="table-cell-sparkline"]').exists())!
    expect(cell.text()).toBe('-')
  })

  it('shows a page of skeleton rows while loading', async () => {
    respond = false
    const w = await mountModule()
    expect(w.get('[role="table"]').attributes('aria-busy')).toBe('true')
    expect(w.findAllComponents(AppTableRow)).toHaveLength(10)

    respond = true
    fetches[1].execute()
    await flushPromises()
    expect(w.findAllComponents(AppTableRow)).toHaveLength(1)
  })

  it('drives the API sort from the header and returns to market cap', async () => {
    const w = await mountModule()
    expect(tableUrl().searchParams.get('sort')).toBe('MARKET_CAP_DESC')

    await header(w, 'Price').trigger('click')
    expect(tableUrl().searchParams.get('sort')).toBe('PRICE_DESC')
    await header(w, 'Price').trigger('click')
    expect(tableUrl().searchParams.get('sort')).toBe('PRICE_ASC')

    // Third click returns to the default sort, still reported as Price.
    await header(w, 'Price').trigger('click')
    expect(tableUrl().searchParams.get('sort')).toBe('MARKET_CAP_DESC')
    expect(trackSort).toHaveBeenCalledTimes(3)
    expect(trackSort).toHaveBeenLastCalledWith(CryptoMarketEvent.CLICK_SORT, {
      sortOption: 'price',
    })
  })

  it('puts the S menu actions in buttons so the keyboard reaches them', async () => {
    cardWidth.value = 400
    // An Ondo token gets the Trade item.
    const item = ITEMS[0] as { ondo: unknown }
    item.ondo = { primaryMarket: { symbol: 'ETHon' }, underlyingMarket: null }
    try {
      const w = await mountModule()
      const items = w.findAll('[role="cell"] li')
      expect(items.length).toBeGreaterThan(0)
      for (const li of items)
        expect(li.find('button[type="button"]').exists()).toBe(true)
    } finally {
      item.ondo = null
    }
  })

  it('shows the S menu only on a row with an action', async () => {
    cardWidth.value = 400
    const menu = async () =>
      (await mountModule())
        .find('[role="row"] [aria-label="common.action_menu"]')
        .exists()
    // Not buyable, not Ondo, no bridge, no swap support on this chain.
    expect(await menu()).toBe(false)
    const item = ITEMS[0] as { ondo: unknown }
    item.ondo = { primaryMarket: { symbol: 'ETHon' }, underlyingMarket: null }
    try {
      expect(await menu()).toBe(true)
    } finally {
      item.ondo = null
    }
  })

  it('turns the header sort off in Top Gainers, which the API ranks by 24h change', async () => {
    routeQuery.category = 'topGainers'
    try {
      const w = await mountModule()
      expect(w.findAll('[role="columnheader"] button')).toHaveLength(0)
    } finally {
      delete routeQuery.category
    }
  })

  it('shows the unknown-change dash for a 24h change that is not a number', async () => {
    // formatStock turns a malformed percentage into NaN, not null.
    const item = ITEMS[0] as { priceChangePercentage24h: unknown }
    item.priceChangePercentage24h = Number.NaN
    try {
      const w = await mountModule()
      const change = w
        .findAllComponents(AppTableCell)
        .find(c => c.props('column') === 'CHANGE')!
      expect(change.props('value')).toBe('-')
    } finally {
      item.priceChangePercentage24h = null
    }
  })

  it.each([
    ['ETHEREUM', true],
    ['POLYGON', false],
  ])(
    'shows Swap only when the token has an address on the swap chain (listed on %s → %s)',
    async (chainName, shown) => {
      const chains = useChainsStore()
      chains.selectedChain = { name: 'ETHEREUM' } as never
      chains.currentChainhasSwapSupport = true
      const item = ITEMS[0] as { chains: unknown[] }
      item.chains = [{ chainName, address: '0xabc', decimals: 18 }]
      try {
        const w = await mountModule()
        const swap = w
          .findAll('[role="rowgroup"] button')
          .filter(b => b.text() === 'common.swap')
        expect(swap.length > 0).toBe(shown)
      } finally {
        item.chains = []
      }
    },
  )
})

describe('ModuleExploreCrypto search by address (MEW-2769)', () => {
  const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    fetches.length = 0
    trackSearch.mockClear()
    cardWidth.value = 1300
    respond = true
  })
  afterEach(() => {
    vi.useRealTimers()
    delete routeQuery.category
  })

  const search = async (value: string) => {
    const w = await mountModule()
    fetches.forEach(f => f.execute.mockClear())
    await w.get('input').setValue(value)
    await vi.advanceTimersByTimeAsync(600)
    return w
  }

  it('sends a pasted address without the surrounding whitespace', async () => {
    await search(`  ${USDC} `)
    expect(tableUrl().searchParams.get('search')).toBe(USDC)
    expect(fetches[1].execute).toHaveBeenCalledTimes(1)
  })

  it('cleans the query in Top Gainers too', async () => {
    routeQuery.category = 'topGainers'
    await search(` ${USDC} `)
    const { searchParams } = new URL(fetches[0].url.value)
    expect(searchParams.get('search')).toBe(USDC)
  })

  it('encodes characters that would break the query string', async () => {
    await search('a&category=b#c')
    expect(tableUrl().searchParams.get('search')).toBe('a&category=b#c')
    expect(tableUrl().searchParams.get('category')).toBeNull()
  })

  it('does not refetch when only whitespace is typed', async () => {
    await search('   ')
    expect(fetches[1].execute).not.toHaveBeenCalled()
    expect(trackSearch).not.toHaveBeenCalled()
  })

  it.each([
    [USDC, SEARCH_VALUE_ADDRESS],
    ['usdc', 'usdc'],
  ])('tracks a search for %s as %s', async (value, searchValue) => {
    await search(value)
    expect(trackSearch).toHaveBeenCalledExactlyOnceWith(
      CryptoMarketEvent.SEARCH_TOKEN,
      { searchValue },
    )
  })

  it('tells the user the search takes an address', async () => {
    const w = await mountModule()
    expect(w.get('input').attributes('placeholder')).toBe(
      'common.search_by_name_or_address',
    )
  })
})
