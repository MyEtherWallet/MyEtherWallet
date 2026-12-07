import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import configs from '@/configs'

// The real module loads Amplitude and the hw-wallet chain, neither of which
// resolves in jsdom.
vi.mock('@/analytics', () => ({
  analytics: { setUserProperties: vi.fn(), trackRewardsEvent: vi.fn() },
  RewardsEvent: { REWARD_EARNED: 'reward_earned' },
}))

// Minimal real setup stores so `storeToRefs` still works, without the wallet
// provider chain behind the real ones.
vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useWalletStore: defineStore('wallet', () => ({ walletAddress: ref('') })),
  }
})
vi.mock('@/stores/chainsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useChainsStore: defineStore('chains', () => ({
      isBitcoinChain: ref(false),
    })),
  }
})

// The saved trade orders a claim is recorded on.
const tradeOrders = vi.hoisted(() => ({
  updateOrder: vi.fn(),
  getOrdersByAddress: vi.fn((): unknown[] => []),
}))
vi.mock('@/stores/tradeOrdersStore', () => ({
  useTradeOrdersStore: () => tradeOrders,
}))

const { useRewardsStore } = await import('@/stores/rewardsStore')
const { useWalletStore } = await import('@/stores/walletStore')

const ADDRESS = '0x1111111111111111111111111111111111111111'
const ORDER_HASH = '0xorder'
const BASE = configs.MEW_REWARDS_API_URL
const FALLBACK_MIN = String(configs.MEW_REWARDS_FALLBACK_RULES.MIN_SPEND_USD)

const holdAndTradeRule = {
  type: 'HOLD_AND_TRADE',
  startedAt: '2026-01-01T00:00:00Z',
  minTradeAmountUsd: 499.5,
  minMaintainedBalanceUsd: 100,
  minMaintainedBalanceDurationMs: 14 * 24 * 60 * 60 * 1000,
  rewardAsset: 'USDC',
  rewardAmountMain: '5',
}
const rules = (active: unknown = holdAndTradeRule) => ({
  prev: null,
  active,
  next: null,
})

const pool = (over: Record<string, unknown> = {}) => ({
  type: 'HOLD_AND_TRADE',
  total: 100,
  granted: 10,
  remaining: 90,
  ...over,
})

/** Answers every Rewards API route; the rules and pool bodies are the caller's. */
const rewardsApi = ({
  rulesBody = rules(),
  poolBody = pool(),
}: { rulesBody?: unknown; poolBody?: unknown } = {}) =>
  vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    // The only POST is a claim for an order.
    const body =
      init?.method === 'POST'
        ? { message: 'Claim created' }
        : url.endsWith('/rewards/rules')
          ? rulesBody
          : url.endsWith('/rewards/pool')
            ? poolBody
            : url.endsWith('/eligibility')
              ? { eligible: true, reasons: [] }
              : { items: [], next: null }
    return { ok: true, status: 200, json: async () => body }
  })

const requested = (fetchMock: ReturnType<typeof rewardsApi>) =>
  fetchMock.mock.calls.map(([input]) => String(input))

const connect = () => {
  useWalletStore().walletAddress = ADDRESS
}

/** A trade order that filled just now, over the minimum, never claimed. */
const filledOrder = () =>
  ({
    hash: ORDER_HASH,
    fromAddress: ADDRESS,
    chainId: 1,
    usdValue: '600',
    status: 'filled',
    createdAt: Math.floor(Date.now() / 1000),
  }) as never

beforeEach(() => {
  setActivePinia(createPinia())
  tradeOrders.updateOrder.mockReset()
  tradeOrders.getOrdersByAddress.mockReset().mockReturnValue([])
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  // The switch lives on the shared config object: leave it as shipped.
  configs.MEW_REWARDS_API_ENABLED = true
})

describe('rewardsStore — Rewards API switched on', () => {
  beforeEach(() => {
    configs.MEW_REWARDS_API_ENABLED = true
  })

  it('loads the rules, the pool, the eligibility and the rewards of the wallet', async () => {
    // Fake timers: a pool with rewards left starts the pool poll.
    vi.useFakeTimers()
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const store = useRewardsStore()
    await store.fetchAll()

    expect(requested(fetchMock).sort()).toEqual(
      [
        `${BASE}/v1/addresses/${ADDRESS}/eligibility`,
        `${BASE}/v1/addresses/${ADDRESS}/rewards?limit=10`,
        `${BASE}/v1/rewards/pool`,
        `${BASE}/v1/rewards/rules`,
      ].sort(),
    )
    expect(store.hadInitialLoad).toBe(true)
  })

  it('reloads the eligibility and the rewards when the wallet changes', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    useRewardsStore()

    connect()
    await nextTick()

    expect(requested(fetchMock).sort()).toEqual(
      [
        `${BASE}/v1/addresses/${ADDRESS}/eligibility`,
        `${BASE}/v1/addresses/${ADDRESS}/rewards?limit=10`,
      ].sort(),
    )
  })

  it('shows the trade minimum the active rule serves, rounded up', async () => {
    vi.stubGlobal('fetch', rewardsApi())

    const store = useRewardsStore()
    await store.fetchRules()

    expect(store.minSpendTrade).toBe('500')
    expect(store.ruleMinSpendUsd).toBe(499.5)
  })

  // The fallback is for copy only: the value the gates read stays unknown.
  it('shows the config fallback until the rules have answered', () => {
    vi.stubGlobal('fetch', rewardsApi())

    const store = useRewardsStore()

    expect(store.minSpendTrade).toBe(FALLBACK_MIN)
    expect(store.ruleMinSpendUsd).toBeNull()
  })

  it('does not call the program paused before the backend has answered', () => {
    vi.stubGlobal('fetch', rewardsApi())

    expect(useRewardsStore().isRewardsPaused).toBe(false)
  })

  it('calls the program paused when the pool is deactivated', async () => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({ poolBody: pool({ type: 'DEACTIVATED' }) }),
    )

    const store = useRewardsStore()
    await store.fetchPool()

    expect(store.isRewardsPaused).toBe(true)
  })

  it('calls the program paused when the active rule is deactivated', async () => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({ rulesBody: rules({ type: 'DEACTIVATED' }) }),
    )

    const store = useRewardsStore()
    await store.fetchRules()

    expect(store.isRewardsPaused).toBe(true)
  })

  it('posts the claim for a filled order and records it as requested', async () => {
    // Fake timers: a requested claim is followed by a status poll.
    vi.useFakeTimers()
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const result = await useRewardsStore().claimTradeReward(filledOrder())

    expect(result).toEqual({ ok: true })
    const claim = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'POST',
    )
    expect(String(claim?.[0])).toBe(
      `${BASE}/v1/rewards/networks/ETH/orders/${ORDER_HASH}`,
    )
    expect(tradeOrders.updateOrder).toHaveBeenCalledWith(ADDRESS, ORDER_HASH, {
      tradeRewardClaim: expect.objectContaining({ status: 'requested' }),
    })
  })
})

describe('rewardsStore — Rewards API switched off', () => {
  beforeEach(() => {
    configs.MEW_REWARDS_API_ENABLED = false
  })

  it('makes no request on the first load, and still finishes it', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const store = useRewardsStore()
    await store.fetchAll()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.hadInitialLoad).toBe(true)
    expect(store.isLoading).toBe(false)
  })

  it.each([
    'fetchRules',
    'fetchPool',
    'fetchEligibility',
    'fetchUserRewards',
  ] as const)('makes no request from %s', async action => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    await useRewardsStore()[action]()

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes no request when the wallet changes', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    useRewardsStore()

    connect()
    await nextTick()

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes no request after a trade, and promises no reward for it', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const store = useRewardsStore()
    const canEarn = await store.checkAvailabilityAfterTransaction()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(canEarn).toBe(false)
    expect(store.earnedPotentialReward).toBe(false)
  })

  // No verdict is saved on the order, so the claim is still open to it once
  // the switch is back on.
  it('posts no claim for a filled order, and leaves the order claimable', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const result = await useRewardsStore().claimTradeReward(filledOrder())

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      ok: false,
      reason: 'REWARDS_DEACTIVATED',
      retryable: true,
    })
    expect(tradeOrders.updateOrder).not.toHaveBeenCalled()
  })

  it('does not go back for filled orders that were never claimed', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    tradeOrders.getOrdersByAddress.mockReturnValue([filledOrder()])
    connect()

    await useRewardsStore().claimUnclaimedFilledOrders(ADDRESS)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(tradeOrders.updateOrder).not.toHaveBeenCalled()
  })

  it('looks up no reward for an order', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)

    expect(await useRewardsStore().fetchRewardByOrder(ORDER_HASH)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('polls nothing afterwards', async () => {
    vi.useFakeTimers()
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    await useRewardsStore().fetchAll()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Without this the trade card would read "No rewards left", which tells the
  // user the campaign ran out when the program is in fact switched off.
  it('presents the program as paused', () => {
    vi.stubGlobal('fetch', rewardsApi())

    expect(useRewardsStore().isRewardsPaused).toBe(true)
  })

  it('claims no reward is available to any wallet', () => {
    vi.stubGlobal('fetch', rewardsApi())
    connect()

    const store = useRewardsStore()

    expect(store.canClaimReward).toBe(false)
    expect(store.canClaimTradeReward).toBe(false)
    expect(store.isBanned).toBe(false)
  })

  // The trade card's copy quotes this figure ("trades over $…").
  it('keeps a trade minimum to show', () => {
    vi.stubGlobal('fetch', rewardsApi())

    expect(useRewardsStore().minSpendTrade).toBe(FALLBACK_MIN)
  })
})
