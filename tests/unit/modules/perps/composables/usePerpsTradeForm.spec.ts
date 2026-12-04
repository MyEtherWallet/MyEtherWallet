import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, reactive, unref, nextTick, effectScope } from 'vue'
import type { Ref } from 'vue'
import type { Contract, PerpsBalance, Position, TradingPair } from '@/modules/perps/sdk/types'

// ── Mocks ────────────────────────────────────────────────────
// usePerpsTradeForm pulls in the whole perps stack (auth, markets,
// positions, mark prices, toasts, analytics, router, wallet-menu store).
// For the limit-price validation (MEW-1915) we only drive `orderType` and
// `limitPrice`, so every dependency is stubbed just enough to instantiate.

// `usePerpsTradeForm` calls `useI18n()` synchronously in setup context. Mock
// it so tests assert on the i18n *keys* + params passed to `t`, not on
// hardcoded English sentences (those now live in `perps/en.json`). The mock
// echoes `key` when there are no params, or `key::<json params>` when there
// are, consistent with `usePerpsToasts.spec.ts`.
function mockT(key: string, params?: Record<string, unknown>): string {
  return params ? `${key}::${JSON.stringify(params)}` : key
}

// A shared `t` spy backed by a reactive `localeTick` ref that stands in for
// vue-i18n's reactive locale: reading it inside `t` means any `computed` that
// calls `t()` tracks it and re-evaluates on a locale switch — exactly how the
// real vue-i18n `t` behaves. This is what lets MEW-2112 assert the long/short
// toggle re-translates. The ref is created inside the (hoisted) factory, which
// runs at require time when the top-level `ref` import is already initialized
// (same trick as the usePerpsMarkets mock below).
const i18nMock = vi.hoisted(
  () =>
    ({ localeTick: null, tSpy: null }) as {
      localeTick: { value: number }
      tSpy: ReturnType<typeof vi.fn>
    },
)
vi.mock('vue-i18n', () => {
  i18nMock.localeTick = ref(0)
  i18nMock.tSpy = vi.fn((key: string, params?: Record<string, unknown>) => {
    void i18nMock.localeTick.value
    return mockT(key, params)
  })
  return {
    useI18n: () => ({ t: i18nMock.tSpy }),
    // `perps/sentry.ts` -> `utils/walletUtils.ts` -> `i18n/index.ts` builds the
    // app instance at import time; stub it so the suite can load.
    createI18n: () => ({ global: { t: i18nMock.tSpy, locale: ref('en') } }),
  }
})

// Shared so the sign-in tests (MEW-2470) can set the current route and assert
// on navigation.
const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  route: { matched: [] as { name: string }[] },
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerMock.push }),
  useRoute: () => routerMock.route,
}))

const walletMenuState = reactive<Record<string, unknown>>({
  selectedTradeOrderSide: 'buy',
  selectedTradeManageMode: null,
  selectedTradeTokenSymbol: 'AAPL-USD',
})
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () =>
    ({
      get selectedTradeOrderSide() {
        return walletMenuState.selectedTradeOrderSide
      },
      setSelectedTradeOrderSide: (v: unknown) => {
        walletMenuState.selectedTradeOrderSide = v
      },
      get selectedTradeManageMode() {
        return walletMenuState.selectedTradeManageMode
      },
      setSelectedTradeManageMode: (v: unknown) => {
        walletMenuState.selectedTradeManageMode = v
      },
      get selectedTradeTokenSymbol() {
        return walletMenuState.selectedTradeTokenSymbol
      },
      setSelectedTradeTokenSymbol: (v: unknown) => {
        walletMenuState.selectedTradeTokenSymbol = v
      },
    }) as unknown,
}))

vi.mock('@/analytics', () => ({
  analytics: new Proxy({}, { get: () => vi.fn() }),
  PerpsTradeOrderEvent: {},
  PerpsTpSlEvent: {},
  PerpsChangeLeverageEvent: {},
  PerpsClosePositionEvent: {},
}))

// The fetchers the trade form fires on its own are stable spies so tests can
// assert which market they hit; every other client method stays a fresh stub.
const perpsClientMock = vi.hoisted(() => ({
  getLeverage: vi.fn(),
  getMaxOrderSize: vi.fn(),
}))
vi.mock('@/modules/perps/configs', () => ({
  perpsClient: new Proxy(perpsClientMock as Record<string | symbol, unknown>, {
    get: (target, key) => target[key] ?? vi.fn(),
  }),
  BUILDER_CODE: 'BC',
}))

const mockPerpsState = vi.hoisted(
  () =>
    ({
      balance: { value: null } as Ref<PerpsBalance | null>,
      positions: { value: [] } as unknown as Ref<Position[]>,
      markets: { value: [] } as unknown as Ref<TradingPair[]>,
    }) as const,
)

const loginMock = vi.hoisted(() => vi.fn())
const mockAuthState = vi.hoisted(() => ({
  isWalletConnected: { value: true } as Ref<boolean>,
  // Real ref (created in the factory, like the contracts one below) so the
  // form's token watcher fires when a test signs in.
  token: null as unknown as Ref<string | null>,
}))
vi.mock('@/modules/perps/composables/usePerpsAuth', () => {
  mockAuthState.token = ref<string | null>(null)
  return {
    usePerpsAuth: () => ({
      token: mockAuthState.token,
      login: loginMock,
      triggerRefresh: vi.fn(),
      isWalletConnected: mockAuthState.isWalletConnected,
    }),
    usePerpsBalance: () => ({ balance: mockPerpsState.balance }),
  }
})

// A settable contracts ref so tests can drive the market list (MEW-2025).
// The holder is hoisted (plain object, no vue); the real ref is created inside
// the mock factory — which runs at require time, when the top-level `ref`
// import is already initialized — so `filteredMarketList` recomputes on change.
const mockContracts = vi.hoisted(
  () => ({ contracts: null as unknown as Ref<Contract[]> }),
)
vi.mock('@/modules/perps/composables/usePerpsMarkets', () => {
  mockContracts.contracts = ref<Contract[]>([])
  return {
    usePerpsMarkets: () => ({
      markets: mockPerpsState.markets,
      isLoading: ref(false),
    }),
    usePerpsContracts: () => ({ contracts: mockContracts.contracts }),
  }
})

vi.mock('@/modules/perps/composables/usePerpsPositions', () => {
  return {
    usePerpsPositions: () => ({
      positions: mockPerpsState.positions,
      hasLoaded: ref(true),
      closePosition: vi.fn(),
    }),
  }
})

vi.mock('@/modules/perps/composables/usePerpsMarkPrices', () => ({
  usePerpsMarkPrices: () => ({ markPriceData: ref({}) }),
}))

vi.mock('@/modules/perps/composables/usePerpsToasts', () => ({
  usePerpsToasts: () => new Proxy({}, { get: () => vi.fn() }),
}))

import {
  usePerpsTradeForm,
  triggerOrderPriceErrorKey,
} from '@/modules/perps/composables/usePerpsTradeForm'
import { PerpsEventSource } from '@/analytics/events'
import { ROUTES_MAIN, PERP_INFO_ROUTE_NAME } from '@/router/routeNames'

describe('usePerpsTradeForm — target price required (MEW-1915)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'AAPL-USD'
    mockPerpsState.balance.value = null
    mockPerpsState.positions.value = []
    mockPerpsState.markets.value = []
  })

  it('flags an empty limit price as an error on the limit tab', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'limit'
    form.limitPrice.value = ''
    expect(form.limitPriceHasError.value).toBe(true)
  })

  it('flags a zero limit price as an error on the limit tab', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'limit'
    form.limitPrice.value = '0'
    expect(form.limitPriceHasError.value).toBe(true)
  })

  it('does not flag an empty price on the market tab', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'market'
    form.limitPrice.value = ''
    expect(form.limitPriceHasError.value).toBe(false)
  })

  it('resolves the enter-target-price key in the submit button when limit price is empty', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'limit'
    form.limitPrice.value = ''
    expect(form.submitButtonLabel.value).toBe('perps.trade.enter-target-price')
  })

  it('resolves the enter-target-price key in the submit button when limit price is zero', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'limit'
    form.limitPrice.value = '0'
    expect(form.submitButtonLabel.value).toBe('perps.trade.enter-target-price')
  })

  it('does not resolve the enter-target-price key on the market tab', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'market'
    form.limitPrice.value = ''
    expect(form.submitButtonLabel.value).not.toBe(
      'perps.trade.enter-target-price',
    )
  })

  it('disables submit when limit price is empty', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'limit'
    form.limitPrice.value = ''
    expect(form.submitDisabled.value).toBe(true)
  })
})

describe('usePerpsTradeForm — i18n label keys (MEW-2012)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'AAPL-USD'
  })

  it('resolves the enter-amount key until a margin amount is typed', () => {
    const form = usePerpsTradeForm()
    form.orderType.value = 'market'
    expect(form.submitButtonLabel.value).toBe('common.enter_amount')
    form.setOrderSide('sell')
    expect(form.submitButtonLabel.value).toBe('common.enter_amount')
  })

  it('resolves the close-position key + direction/symbol params for closeButtonLabel', () => {
    const form = usePerpsTradeForm()
    expect(form.closeButtonLabel.value).toBe(
      mockT('perps.trade.close-position', {
        symbol: 'AAPL',
        direction: mockT('perps.trade.short'),
      }),
    )
  })

  it('resolves the closing key on closeButtonLabel while a close is in flight', () => {
    const form = usePerpsTradeForm()
    form.isClosing.value = true
    expect(form.closeButtonLabel.value).toBe('perps.trade.closing')
  })

  it('builds orderSideButtons labels from the long/short i18n keys', () => {
    const form = usePerpsTradeForm()
    expect(unref(form.orderSideButtons)).toEqual([
      { label: 'perps.trade.long', value: 'buy' },
      { label: 'perps.trade.short', value: 'sell' },
    ])
  })

  it('re-translates the long/short toggle when the locale changes (MEW-2112)', () => {
    const form = usePerpsTradeForm()
    const labels = () => unref(form.orderSideButtons).map(b => b.label)
    const longCalls = () =>
      i18nMock.tSpy.mock.calls.filter(c => c[0] === 'perps.trade.long').length

    expect(labels()).toEqual(['perps.trade.long', 'perps.trade.short'])
    const before = longCalls()

    // vue-i18n flips its reactive locale on a language switch.
    i18nMock.localeTick.value++
    labels() // consumer (the v-for) re-reads on re-render

    // A `computed` re-invokes `t()` after the locale changes; the old plain
    // array froze its labels at setup and never re-called `t` — that was the bug.
    expect(longCalls()).toBeGreaterThan(before)
  })

  it('builds marketFilterTabs labels from i18n keys while keeping values stable', () => {
    const form = usePerpsTradeForm()
    expect(form.marketFilterTabs).toEqual([
      { value: 'all', label: 'perps.select-market.filter-tab-all' },
      { value: 'Equities', label: 'perps.select-market.filter-tab-equities' },
      {
        value: 'Commodities',
        label: 'perps.select-market.filter-tab-commodities',
      },
      { value: 'Indices', label: 'perps.select-market.filter-tab-indices' },
    ])
  })

  it('builds marketSortOptions labels from i18n keys while keeping values stable', () => {
    const form = usePerpsTradeForm()
    expect(form.marketSortOptions).toEqual([
      {
        value: 'name',
        label: 'perps.select-market.sort-name',
        numeric: false,
      },
      {
        value: 'volume',
        label: 'perps.select-market.sort-volume',
        numeric: true,
      },
      {
        value: 'price',
        label: 'perps.select-market.sort-price',
        numeric: true,
      },
      {
        value: 'priceChange',
        label: 'perps.select-market.sort-price-change',
        numeric: true,
      },
    ])
  })
})

describe('usePerpsTradeForm — hide disabled tokens (MEW-2025)', () => {
  const makeContract = (market: string, disabled: boolean) =>
    ({
      market,
      baseCurrency: market.split('-')[0],
      quoteCurrency: 'USD',
      disabled,
      usdVolume: '0',
      priceChangePercent: '0',
      bid: '1',
      ask: '1',
      indexPrice: '1',
      tags: [],
    }) as unknown as Contract

  beforeEach(() => {
    vi.clearAllMocks()
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'AAA-USD'
  })

  afterEach(() => {
    mockContracts.contracts.value = []
  })

  it('excludes contracts flagged disabled from the market selector list', () => {
    mockContracts.contracts.value = [
      makeContract('AAA-USD', false),
      makeContract('BBB-USD', true),
      makeContract('CCC-USD', false),
    ]
    const form = usePerpsTradeForm()
    const markets = form.filteredMarketList.value.map(c => c.market)
    expect(markets).toContain('AAA-USD')
    expect(markets).toContain('CCC-USD')
    expect(markets).not.toContain('BBB-USD')
  })

  it('keeps every contract when none are disabled', () => {
    mockContracts.contracts.value = [
      makeContract('AAA-USD', false),
      makeContract('BBB-USD', false),
    ]
    const form = usePerpsTradeForm()
    expect(form.filteredMarketList.value).toHaveLength(2)
  })
})

describe('usePerpsTradeForm — panel price change and % presets (MEW-2661)', () => {
  const contract = (priceChangePercent?: string) =>
    ({
      market: 'AAA-USD',
      baseCurrency: 'AAA',
      quoteCurrency: 'USD',
      disabled: false,
      usdVolume: '0',
      priceChangePercent,
      bid: '10',
      ask: '10',
      tags: [],
    }) as unknown as Contract

  beforeEach(() => {
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'AAA-USD'
  })

  afterEach(() => {
    mockContracts.contracts.value = []
    mockPerpsState.balance.value = null
  })

  it('reads the 24h change from the contract', () => {
    mockContracts.contracts.value = [contract('-1.57')]
    expect(usePerpsTradeForm().priceChange.value).toBe(-1.57)
  })

  it('has no change when the contract does not report one', () => {
    mockContracts.contracts.value = [contract(undefined)]
    expect(usePerpsTradeForm().priceChange.value).toBeNull()
  })

  it('fills a % of the available margin when there is no max order size yet', () => {
    mockContracts.contracts.value = [contract('0')]
    mockPerpsState.balance.value = { availableMargin: '200' } as PerpsBalance
    const form = usePerpsTradeForm()
    form.setPercentage(25)
    expect(form.inputAmount.value).toBe('50.00')
    expect(form.sliderValue.value).toBe(25)
  })

  it('never fills more than the available margin', () => {
    mockContracts.contracts.value = [contract('0')]
    mockPerpsState.balance.value = {
      availableMargin: '45.717758',
    } as PerpsBalance
    const form = usePerpsTradeForm()
    form.setPercentage(100)
    expect(form.inputAmount.value).toBe('45.71')
  })

  it('floors without binary float drift (0.29 stays 0.29)', () => {
    mockContracts.contracts.value = [contract('0')]
    mockPerpsState.balance.value = { availableMargin: '0.29' } as PerpsBalance
    const form = usePerpsTradeForm()
    form.setPercentage(100)
    expect(form.inputAmount.value).toBe('0.29')
  })

  it('blocks a market order when the market has no quote', () => {
    mockContracts.contracts.value = [
      { ...contract('0'), bid: undefined, ask: undefined } as Contract,
    ]
    mockPerpsState.balance.value = { availableMargin: '200' } as PerpsBalance
    const form = usePerpsTradeForm()
    form.inputAmount.value = '50'
    expect(form.orderSize.value).toBe('0')
    expect(form.submitDisabled.value).toBe(true)
  })
})

describe('usePerpsTradeForm — ignores a prefill with no perps market', () => {
  const makeContract = (market: string) =>
    ({
      market,
      baseCurrency: market.split('-')[0],
      quoteCurrency: 'USD',
      disabled: false,
      usdVolume: '0',
      priceChangePercent: '0',
      bid: '1',
      ask: '1',
      indexPrice: '1',
      tags: [],
    }) as unknown as Contract

  beforeEach(() => {
    vi.clearAllMocks()
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
  })

  afterEach(() => {
    mockContracts.contracts.value = []
  })

  it('falls back to the first contract when Trade left a symbol perps does not list', () => {
    walletMenuState.selectedTradeTokenSymbol = 'NOTLISTED'
    mockContracts.contracts.value = [
      makeContract('BTC-USD'),
      makeContract('ETH-USD'),
    ]
    const form = usePerpsTradeForm()
    expect(form.displaySymbol.value).toBe('BTC')
    // The Trade panel's pick is preserved for when the user switches back.
    expect(walletMenuState.selectedTradeTokenSymbol).toBe('NOTLISTED')
  })

  it('keeps the prefill when a contract exists for it', () => {
    walletMenuState.selectedTradeTokenSymbol = 'ETH'
    mockContracts.contracts.value = [
      makeContract('BTC-USD'),
      makeContract('ETH-USD'),
    ]
    const form = usePerpsTradeForm()
    expect(form.displaySymbol.value).toBe('ETH')
  })

  it('matches a full market name and ignores case', () => {
    walletMenuState.selectedTradeTokenSymbol = 'eth-usd'
    mockContracts.contracts.value = [
      makeContract('BTC-USD'),
      makeContract('ETH-USD'),
    ]
    const form = usePerpsTradeForm()
    expect(form.displaySymbol.value).toBe('eth')
  })

  it('keeps the prefill until contracts have loaded, then re-evaluates', () => {
    walletMenuState.selectedTradeTokenSymbol = 'NOTLISTED'
    mockContracts.contracts.value = []
    const form = usePerpsTradeForm()
    expect(form.displaySymbol.value).toBe('NOTLISTED')
    mockContracts.contracts.value = [makeContract('BTC-USD')]
    expect(form.displaySymbol.value).toBe('BTC')
  })
})

describe('usePerpsTradeForm — sign in from the side panel (MEW-2470)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routerMock.route.matched = []
    mockAuthState.isWalletConnected.value = true
  })

  it('navigates to the perps page and starts the login when outside perps', () => {
    routerMock.route.matched = [{ name: ROUTES_MAIN.HOME.NAME }]
    const form = usePerpsTradeForm()
    form.signIn(PerpsEventSource.TRADE)
    expect(routerMock.push).toHaveBeenCalledWith({
      name: ROUTES_MAIN.PERPS.NAME,
    })
    expect(loginMock).toHaveBeenCalledWith(PerpsEventSource.TRADE)
  })

  it('stays on the market drawer (a perps child route) and only logs in', () => {
    routerMock.route.matched = [
      { name: ROUTES_MAIN.PERPS.NAME },
      { name: PERP_INFO_ROUTE_NAME },
    ]
    const form = usePerpsTradeForm()
    form.signIn(PerpsEventSource.TRADE)
    expect(routerMock.push).not.toHaveBeenCalled()
    expect(loginMock).toHaveBeenCalledWith(PerpsEventSource.TRADE)
  })

  it('leaves the page alone when no wallet is connected', () => {
    mockAuthState.isWalletConnected.value = false
    routerMock.route.matched = [{ name: ROUTES_MAIN.HOME.NAME }]
    const form = usePerpsTradeForm()
    form.signIn(PerpsEventSource.TRADE)
    expect(routerMock.push).not.toHaveBeenCalled()
    expect(loginMock).toHaveBeenCalledWith(PerpsEventSource.TRADE)
  })
})

describe('usePerpsTradeForm — cross-margin liquidation estimate', () => {
  beforeEach(() => {
    walletMenuState.selectedTradeOrderSide = 'sell'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'MSFT-USD'
    mockPerpsState.balance.value = {
      walletBalance: '110.621987',
      realizedPnl: '-0.006',
      unrealizedPnl: '0.864695',
      marginBalance: '111.486682',
      usedMargin: '65.768924',
      availableMargin: '45.717758',
      withdrawableMargin: '45.717758',
      maintenanceMarginRequirement: '32.401618',
      totalMaintenanceMargin: '32.401618',
      marginRatio: '0.2907',
      leverage: '10.5',
      underLiquidation: false,
      totalFundingPayments: '-0.012631',
      totalTradingFees: '0.32247',
      totalPnL: '0.523594',
      netInvested: '110.640618',
    }
    mockPerpsState.positions.value = []
    mockPerpsState.markets.value = [
      {
        market: 'MSFT-USD.P',
        pair: { base: 'MSFT', quote: 'USD' },
        defaultLeverage: '10',
        marginInfo: [
          {
            positionBracketUsd: '1000000',
            maintenanceMarginRate: '0.05',
            maintenanceAmount: '0',
            maxLeverage: '10',
          },
        ],
      } as TradingPair,
    ]
    mockContracts.contracts.value = [
      {
        market: 'MSFT-USD.P',
        baseCurrency: 'MSFT',
        quoteCurrency: 'USD',
        disabled: false,
        bid: '396.2',
        ask: '396.2',
      } as Contract,
    ]
  })

  afterEach(() => {
    mockContracts.contracts.value = []
  })

  it('uses the balance snapshot total when positions have not refreshed yet', () => {
    const form = usePerpsTradeForm()
    form.setOrderSide('sell')
    form.inputAmount.value = '2'

    expect(form.currentPrice.value).toBe(396.2)
    expect(form.positionSizeUsd.value).toBe(20)
    expect(form.estimatedLiquidation.value).toBeCloseTo(1869.4, 2)
  })

  it('resolves the review key for the selected side once a margin is typed', () => {
    const form = usePerpsTradeForm()
    form.setOrderSide('sell')
    form.inputAmount.value = '2'
    expect(form.submitButtonLabel.value).toBe('perps.trade.review-short')
    form.setOrderSide('buy')
    expect(form.submitButtonLabel.value).toBe('perps.trade.review-long')
  })
})

// MEW-2075: the Ondo backend rejects an order whose SL/TP trigger price is on
// the wrong side of the order price with a raw English sentence. Map that
// family to a localized i18n key by leg (stop-loss / take-profit) and side
// (buy / sell); unrelated messages fall through to null (raw message kept).
describe('triggerOrderPriceErrorKey (MEW-2075)', () => {
  it.each([
    [
      'stop loss trigger price must be less than order price for buy orders',
      'perps.errors.sl-trigger-order-buy',
    ],
    [
      'stop loss trigger price must be greater than order price for sell orders',
      'perps.errors.sl-trigger-order-sell',
    ],
    [
      'take profit trigger price must be greater than order price for buy orders',
      'perps.errors.tp-trigger-order-buy',
    ],
    [
      'take profit trigger price must be less than order price for sell orders',
      'perps.errors.tp-trigger-order-sell',
    ],
  ])('maps %s → %s', (msg, key) => {
    expect(triggerOrderPriceErrorKey(msg)).toBe(key)
  })

  it('is case-insensitive and tolerant of "stop-loss" hyphenation', () => {
    expect(
      triggerOrderPriceErrorKey(
        'Stop-Loss Trigger Price must be LESS than Order Price for BUY orders',
      ),
    ).toBe('perps.errors.sl-trigger-order-buy')
  })

  it('returns null for unrelated backend errors', () => {
    expect(triggerOrderPriceErrorKey('invalid nonce')).toBeNull()
    expect(
      triggerOrderPriceErrorKey('insufficient margin available'),
    ).toBeNull()
    expect(triggerOrderPriceErrorKey('')).toBeNull()
  })
})

// MEW-2684 review: a position whose direction is missing or 'neutral' now
// renders in the positions table, so its Close action must not fall back to a
// buy order. Close stays disabled and the handler never submits.
describe('usePerpsTradeForm — close with an unknown direction (MEW-2684)', () => {
  const position = (direction?: string) =>
    ({
      market: 'AAPL-USD',
      netQuantity: '1',
      ...(direction ? { direction } : {}),
    }) as unknown as Position

  beforeEach(() => {
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'AAPL-USD'
    mockPerpsState.markets.value = []
  })

  afterEach(() => {
    mockPerpsState.positions.value = []
  })

  it.each([undefined, 'neutral'])(
    'disables Close and does not submit when direction is %s',
    async direction => {
      mockPerpsState.positions.value = [position(direction)]
      const form = usePerpsTradeForm()
      form.closeSliderValue.value = 100

      expect(form.closeDisabled.value).toBe(true)
      // Confirm from an already-open modal: no order, and the modal stays open
      // with an error instead of closing as if the close succeeded.
      form.showCloseConfirmModal.value = true
      await form.confirmAndClosePosition()
      expect(form.isClosing.value).toBe(false)
      expect(form.closeError.value).toBe('perps.errors.close-position-failed')
      expect(form.showCloseConfirmModal.value).toBe(true)
    },
  )

  it('keeps Close enabled for a known direction', () => {
    mockPerpsState.positions.value = [position('long')]
    const form = usePerpsTradeForm()
    form.closeSliderValue.value = 100

    expect(form.closeDisabled.value).toBe(false)
  })
})

// APP-MEW-WEB-1JS: the Trade panel can leave a tokenized-stock symbol (e.g.
// `BITAon`) in `selectedTradeTokenSymbol`. While the contracts snapshot is
// still loading, `activeMarket` keeps that symbol and `fullMarketName` falls
// back to it, so signing in (or markets landing) before the contracts asked the
// API for a market that doesn't exist and max_order_size 400'd.
describe('usePerpsTradeForm — no fetch for an unlisted market (APP-MEW-WEB-1JS)', () => {
  const scope = effectScope()

  beforeEach(() => {
    walletMenuState.selectedTradeOrderSide = 'buy'
    walletMenuState.selectedTradeManageMode = null
    walletMenuState.selectedTradeTokenSymbol = 'BITAon'
    mockPerpsState.positions.value = []
    mockPerpsState.markets.value = [
      {
        market: 'AAVE-USD.P',
        pair: { base: 'AAVE', quote: 'USD' },
        defaultLeverage: '10',
      } as TradingPair,
    ]
    mockContracts.contracts.value = []
    perpsClientMock.getLeverage.mockResolvedValue({ success: false })
    perpsClientMock.getMaxOrderSize.mockResolvedValue({ success: false })
  })

  afterEach(() => {
    scope.stop()
    mockAuthState.token.value = null
    mockContracts.contracts.value = []
    mockPerpsState.markets.value = []
  })

  it('waits for a listed market before fetching leverage and max order size', async () => {
    scope.run(() => usePerpsTradeForm())
    mockAuthState.token.value = 'jwt'
    await nextTick()

    expect(perpsClientMock.getMaxOrderSize).not.toHaveBeenCalledWith('BITAon')
    expect(perpsClientMock.getLeverage).not.toHaveBeenCalledWith('BITAon')

    // Contracts land without a BITA market, so the form falls back to the
    // first one and fetches for it.
    mockContracts.contracts.value = [
      {
        market: 'AAVE-USD.P',
        baseCurrency: 'AAVE',
        quoteCurrency: 'USD',
        disabled: false,
      } as Contract,
    ]
    await nextTick()

    expect(perpsClientMock.getMaxOrderSize).toHaveBeenCalledWith('AAVE-USD.P')
    expect(perpsClientMock.getLeverage).toHaveBeenCalledWith('AAVE-USD.P')
    expect(perpsClientMock.getMaxOrderSize).not.toHaveBeenCalledWith('BITAon')
  })
})
