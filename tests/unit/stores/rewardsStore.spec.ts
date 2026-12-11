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

// The saved trade orders a claim is recorded on. Behaves like the real store
// for the two calls the rewards store makes, so a claim saved by one step is
// what the next step reads. Like the real store, an update puts a new object
// in the order's place (a copy a caller already holds does not change), and
// the orders are reactive: what the rewards store works out from them is
// worked out again when one changes.
type SavedOrder = Record<string, unknown> & {
  hash: string
  fromAddress: string
  tradeRewardClaim?: { status: string; reason?: string }
}
const tradeOrders = await vi.hoisted(async () => {
  const { reactive } = await import('vue')
  const saved: SavedOrder[] = reactive([])
  const ownedBy = (address: string) => (order: SavedOrder) =>
    order.fromAddress.toLowerCase() === address.toLowerCase()
  return {
    saved,
    getOrdersByAddress: vi.fn((address: string) =>
      saved.filter(ownedBy(address)),
    ),
    updateOrder: vi.fn(
      (address: string, hash: string, updates: Partial<SavedOrder>) => {
        const index = saved.findIndex(
          o => ownedBy(address)(o) && o.hash === hash,
        )
        if (index >= 0) saved[index] = { ...saved[index], ...updates }
      },
    ),
  }
})
vi.mock('@/stores/tradeOrdersStore', () => ({
  useTradeOrdersStore: () => tradeOrders,
}))

const { useRewardsStore } = await import('@/stores/rewardsStore')
const { useWalletStore } = await import('@/stores/walletStore')
const { useToastStore } = await import('@/stores/toastStore')
const { default: i18n } = await import('@/i18n')
const { analytics } = await import('@/analytics')

const ADDRESS = '0x1111111111111111111111111111111111111111'
const OTHER_ADDRESS = '0x2222222222222222222222222222222222222222'
const ORDER_HASH = '0xorder'
const BASE = configs.MEW_REWARDS_API_URL
const FALLBACK_MIN = String(configs.MEW_REWARDS_FALLBACK_RULES.MIN_SPEND_USD)
const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60 * 1000

const holdAndTradeRule = (over: Record<string, unknown> = {}) => ({
  type: 'HOLD_AND_TRADE',
  startedAt: '2026-01-01T00:00:00Z',
  minTradeAmountUsd: 499.5,
  minMaintainedBalanceUsd: 100,
  minMaintainedBalanceDurationMs: 14 * DAY_MS,
  rewardAsset: 'USDC',
  rewardAmountMain: '5',
  ...over,
})
const rules = (active: unknown = holdAndTradeRule()) => ({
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

type Route = 'rules' | 'pool' | 'eligibility' | 'rewards' | 'order' | 'claim'
type Reply = { status?: number; body?: unknown }
type Handler = (url: string) => Reply | Promise<Reply>

const routeOf = (url: string, init?: RequestInit): Route => {
  // The only POST is a claim for an order.
  if (init?.method === 'POST') return 'claim'
  if (url.endsWith('/rewards/rules')) return 'rules'
  if (url.endsWith('/rewards/pool')) return 'pool'
  if (url.endsWith('/eligibility')) return 'eligibility'
  if (url.includes('/rewards/orders/')) return 'order'
  return 'rewards'
}

const DEFAULT_REPLIES: Record<Route, Handler> = {
  rules: () => ({ body: rules() }),
  pool: () => ({ body: pool() }),
  eligibility: () => ({ body: { eligible: true, reasons: [] } }),
  rewards: () => ({ body: { items: [], next: null } }),
  order: () => ({ status: 404, body: null }),
  claim: () => ({ body: { message: 'Claim created' } }),
}

/** Rejects when the request is aborted, as fetch does. */
const aborted = (signal?: AbortSignal | null) =>
  new Promise<never>((_, reject) =>
    signal?.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError')),
    ),
  )

/**
 * Answers every Rewards API route. A handler given here replaces the default
 * for its route; one that throws is a request that never got an answer. An
 * aborted request is rejected, unless the API is told to ignore aborts.
 */
const rewardsApi = (
  handlers: Partial<Record<Route, Handler>> = {},
  { ignoresAbort = false } = {},
) =>
  vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const handler =
      handlers[routeOf(url, init)] ?? DEFAULT_REPLIES[routeOf(url, init)]
    const reply = Promise.resolve(handler(url))
    const { status = 200, body } = await (ignoresAbort
      ? reply
      : Promise.race([reply, aborted(init?.signal)]))
    return { ok: status < 400, status, json: async () => body }
  })

const requested = (fetchMock: ReturnType<typeof rewardsApi>, route?: Route) =>
  fetchMock.mock.calls
    .filter(([input, init]) => !route || routeOf(String(input), init) === route)
    .map(([input]) => String(input))

/** An answer the test gives when it chooses to. */
const deferred = () => {
  let resolve!: (reply: Reply) => void
  const promise = new Promise<Reply>(r => (resolve = r))
  return { promise, resolve }
}

const select = async (address: string) => {
  useWalletStore().walletAddress = address
  await nextTick()
}
const connect = () => {
  useWalletStore().walletAddress = ADDRESS
}

/** A trade order that filled just now, over the minimum, never claimed. */
const filledOrder = (over: Partial<SavedOrder> = {}) =>
  ({
    hash: ORDER_HASH,
    fromAddress: ADDRESS,
    chainId: 1,
    usdValue: '600',
    status: 'filled',
    createdAt: Math.floor(Date.now() / 1000),
    ...over,
  }) as SavedOrder

/** Puts the order in the saved orders and returns it. */
const save = (order: SavedOrder) => {
  tradeOrders.saved.push(order)
  return order
}

const claim = (order: SavedOrder) =>
  useRewardsStore().claimTradeReward(order as never)

/**
 * What a Claim button does. The wallet's verdict is read first: the app has
 * it long before anyone can press.
 */
const pressClaim = async () => {
  const store = useRewardsStore()
  await store.fetchEligibility()
  return store.claimTradeRewards()
}

/**
 * The claim as saved on the order now. The object a test saved or passed in
 * is the caller's copy, and stays as it was.
 */
const savedClaim = (hash = ORDER_HASH) =>
  tradeOrders.saved.find(o => o.hash === hash)?.tradeRewardClaim

const toasts = () => useToastStore().messages.map(m => m.text)
const text = (key: string) => i18n.global.t(key)

/** Lets every pending answer land (fake timers). */
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  setActivePinia(createPinia())
  tradeOrders.saved.length = 0
  vi.mocked(analytics.trackRewardsEvent).mockClear()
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

    await select(ADDRESS)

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
      rewardsApi({ pool: () => ({ body: pool({ type: 'DEACTIVATED' }) }) }),
    )

    const store = useRewardsStore()
    await store.fetchPool()

    expect(store.isRewardsPaused).toBe(true)
  })

  it('calls the program paused when the active rule is deactivated', async () => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({ rules: () => ({ body: rules({ type: 'DEACTIVATED' }) }) }),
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
    const order = save(filledOrder())

    const result = await claim(order)

    expect(result).toEqual({ ok: true })
    expect(requested(fetchMock, 'claim')).toEqual([
      `${BASE}/v1/rewards/networks/ETH/orders/${ORDER_HASH}`,
    ])
    expect(savedClaim()).toMatchObject({ status: 'requested' })
    expect(toasts()).toEqual([text('rewards.claim_requested')])
  })
})

describe('rewardsStore — how long the balance must be held', () => {
  it.each([
    [14 * DAY_MS, '2 weeks'],
    [7 * DAY_MS, '1 week'],
    [10 * DAY_MS, '10 days'],
    [3 * DAY_MS, '3 days'],
    // Neither of these is a whole number of days: say exactly what it is.
    [1.5 * DAY_MS, '36 hours'],
    [90 * MINUTE_MS, '90 minutes'],
  ])('shows a rule of %i ms as "%s"', async (ms, label) => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        rules: () => ({
          body: rules(holdAndTradeRule({ minMaintainedBalanceDurationMs: ms })),
        }),
      }),
    )

    const store = useRewardsStore()
    await store.fetchRules()

    expect(store.holdDurationLabel).toBe(label)
  })

  it.each([0, -1, null])(
    'falls back to the configured duration for a rule of %s',
    async ms => {
      vi.stubGlobal(
        'fetch',
        rewardsApi({
          rules: () => ({
            body: rules(
              holdAndTradeRule({ minMaintainedBalanceDurationMs: ms }),
            ),
          }),
        }),
      )

      const store = useRewardsStore()
      await store.fetchRules()

      expect(store.holdDurationMs).toBe(
        configs.MEW_REWARDS_FALLBACK_RULES.HOLD_DURATION_DAYS * DAY_MS,
      )
      expect(store.holdDurationLabel).toBe('2 weeks')
    },
  )
})

describe('rewardsStore — when the selected wallet changes', () => {
  // Otherwise the new wallet is shown, and gated by, the previous one's answer
  // until its own arrives, or for good if that request fails.
  it('drops the previous wallet’s eligibility and rewards at once', async () => {
    const reward = { orderHash: '0xother', status: 'PROCESSING' }
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        rewards: () => ({ body: { items: [reward], next: null } }),
      }),
    )
    const store = useRewardsStore()
    await select(ADDRESS)
    await vi.waitFor(() => expect(store.canClaimTradeReward).toBe(true))
    expect(store.rewards).toHaveLength(1)

    // The next wallet's requests never answer.
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: () => new Promise<Reply>(() => {}),
        rewards: () => new Promise<Reply>(() => {}),
      }),
    )
    await select(OTHER_ADDRESS)

    expect(store.eligibility).toBeNull()
    expect(store.canClaimTradeReward).toBe(false)
    expect(store.rewards).toEqual([])
  })

  it('ignores an answer that arrives for a wallet no longer selected', async () => {
    const first = deferred()
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: url =>
          url.includes(ADDRESS)
            ? first.promise
            : { body: { eligible: false, reasons: ['BALANCE_TOO_LOW'] } },
      }),
    )
    const store = useRewardsStore()
    await select(ADDRESS)
    await select(OTHER_ADDRESS)
    await vi.waitFor(() => expect(store.isBalanceTooLow).toBe(true))

    first.resolve({ body: { eligible: true, reasons: [] } })
    await new Promise(r => setTimeout(r))

    expect(store.isEligible).toBe(false)
    expect(store.isBalanceTooLow).toBe(true)
    expect(store.isLoadingEligibility).toBe(false)
  })

  it('does not flag the newly selected wallet for the previous wallet’s trade', async () => {
    const first = deferred()
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: url =>
          url.includes(ADDRESS)
            ? first.promise
            : { body: { eligible: true, reasons: [] } },
      }),
    )
    const store = useRewardsStore()
    await select(ADDRESS)

    const check = store.checkAvailabilityAfterTransaction(ADDRESS)
    await select(OTHER_ADDRESS)
    await vi.waitFor(() => expect(store.isEligible).toBe(true))
    first.resolve({ body: { eligible: true, reasons: [] } })

    expect(await check).toBe(false)
    expect(store.earnedPotentialReward).toBe(false)
  })

  // The wallet can change while an order is being signed: the check that
  // follows is for the wallet that made the order, not the one selected now.
  it('flags nothing for a trade whose wallet is no longer selected', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    const store = useRewardsStore()
    await select(OTHER_ADDRESS)
    await vi.waitFor(() => expect(store.isEligible).toBe(true))
    const asked = fetchMock.mock.calls.length

    expect(await store.checkAvailabilityAfterTransaction(ADDRESS)).toBe(false)

    expect(store.earnedPotentialReward).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(asked)
  })

  it('answers whether a wallet can earn from the verdict it holds, for the selected wallet only', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    const store = useRewardsStore()
    await select(ADDRESS)
    await vi.waitFor(() => expect(store.isEligible).toBe(true))
    const asked = fetchMock.mock.calls.length

    expect(store.canClaimTradeRewardFor(ADDRESS)).toBe(true)
    expect(store.canClaimTradeRewardFor(OTHER_ADDRESS)).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(asked)
  })

  // A second request for the same wallet takes over what is shown. The first
  // one's caller still gets the answer it asked for.
  it('gives each eligibility request its own answer, and shows the latest request’s', async () => {
    const first = deferred()
    let asked = 0
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: () =>
          ++asked === 1
            ? first.promise
            : { body: { eligible: false, reasons: ['BALANCE_TOO_LOW'] } },
      }),
    )
    connect()
    const store = useRewardsStore()

    const earlier = store.fetchEligibility()
    await store.fetchEligibility()
    first.resolve({ body: { eligible: true, reasons: [] } })

    expect(await earlier).toEqual({ eligible: true, reasons: [] })
    expect(store.isEligible).toBe(false)
    expect(store.isBalanceTooLow).toBe(true)
    expect(store.isLoadingEligibility).toBe(false)
  })

  it('still flags the wallet when a later eligibility request overtakes the check', async () => {
    const first = deferred()
    let asked = 0
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: url =>
          ++asked === 1 ? first.promise : DEFAULT_REPLIES.eligibility(url),
      }),
    )
    connect()
    const store = useRewardsStore()

    const check = store.checkAvailabilityAfterTransaction(ADDRESS)
    await store.fetchEligibility()
    first.resolve({ body: { eligible: true, reasons: [] } })

    expect(await check).toBe(true)
    expect(store.earnedPotentialReward).toBe(true)
  })

  // Dropping the eligibility on a switch must not read as "not eligible".
  it('keeps a wallet’s badge when it is selected again', async () => {
    vi.stubGlobal('fetch', rewardsApi())
    const store = useRewardsStore()
    await select(ADDRESS)
    expect(await store.checkAvailabilityAfterTransaction(ADDRESS)).toBe(true)
    await select(OTHER_ADDRESS)
    await vi.waitFor(() => expect(store.isEligible).toBe(true))

    vi.stubGlobal(
      'fetch',
      rewardsApi({ eligibility: () => new Promise<Reply>(() => {}) }),
    )
    await select(ADDRESS)

    expect(store.earnedPotentialReward).toBe(true)
  })

  it('clears the badge once the wallet is found not eligible', async () => {
    vi.stubGlobal('fetch', rewardsApi())
    const store = useRewardsStore()
    await select(ADDRESS)
    expect(await store.checkAvailabilityAfterTransaction(ADDRESS)).toBe(true)

    vi.stubGlobal(
      'fetch',
      rewardsApi({
        eligibility: () => ({
          body: { eligible: false, reasons: ['ALREADY_GRANTED'] },
        }),
      }),
    )
    await store.fetchEligibility()

    expect(store.earnedPotentialReward).toBe(false)
  })
})

describe('rewardsStore — the minimum trade for a claim', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    connect()
  })

  // The figure it goes by is our own estimate, not the backend's: it holds the
  // claim back, and saves no verdict on the order.
  it('holds back a trade under the minimum without asking the backend, and saves no verdict', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder({ usdValue: '300.00' }))

    const result = await claim(order)

    expect(result).toEqual({
      ok: false,
      reason: 'SPEND_TOO_LOW',
      retryable: true,
    })
    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(savedClaim()).toBeUndefined()
  })

  it('can claim a trade it held back once the rules it reads bring the minimum down', async () => {
    let minimum = 499.5
    const fetchMock = rewardsApi({
      rules: () => ({
        body: rules(holdAndTradeRule({ minTradeAmountUsd: minimum })),
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ usdValue: '300.00' }))
    const store = useRewardsStore()

    expect(await pressClaim()).toBe(false)
    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(store.hasClaimableTradeReward).toBe(false)

    minimum = 250
    await store.fetchRules()
    expect(store.hasClaimableTradeReward).toBe(true)
    expect(await pressClaim()).toBe(true)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
    expect(savedClaim()).toMatchObject({ status: 'requested' })
  })

  it('asks for the rules once for a pass over several orders', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ hash: '0xa', usdValue: '10.00' }))
    save(filledOrder({ hash: '0xb', usdValue: '20.00' }))
    save(filledOrder({ hash: '0xc', usdValue: '30.00' }))

    await pressClaim()

    expect(requested(fetchMock, 'rules')).toHaveLength(1)
    expect(requested(fetchMock, 'claim')).toEqual([])
  })

  // The rules in memory may be hours old.
  it('asks for the rules again before holding a trade back, and goes by the new minimum', async () => {
    let minimum = 499.5
    const fetchMock = rewardsApi({
      rules: () => ({
        body: rules(holdAndTradeRule({ minTradeAmountUsd: minimum })),
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    await useRewardsStore().fetchRules()
    minimum = 250
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    const order = save(filledOrder({ usdValue: '300.00' }))

    const result = await claim(order)

    expect(result).toEqual({ ok: true })
    expect(requested(fetchMock, 'claim')).toHaveLength(1)
  })

  it('leaves the verdict to the backend when the rules cannot be refreshed', async () => {
    let rulesAreUp = true
    const fetchMock = rewardsApi({
      rules: () => (rulesAreUp ? { body: rules() } : { status: 503 }),
    })
    vi.stubGlobal('fetch', fetchMock)
    await useRewardsStore().fetchRules()
    rulesAreUp = false
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    const order = save(filledOrder({ usdValue: '300.00' }))

    const result = await claim(order)

    expect(result).toEqual({ ok: true })
    expect(requested(fetchMock, 'claim')).toHaveLength(1)
    expect(savedClaim()).toMatchObject({ status: 'requested' })
  })

  // The saved value is rounded to the cent: 250.00 may be a spend of 250.004.
  it('leaves a trade within rounding of the minimum to the backend', async () => {
    const fetchMock = rewardsApi({
      rules: () => ({
        body: rules(holdAndTradeRule({ minTradeAmountUsd: 250.004 })),
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder({ usdValue: '250.00' }))

    await claim(order)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
  })

  it('still holds back a trade that is under the minimum at the top of its rounding', async () => {
    const fetchMock = rewardsApi({
      rules: () => ({
        body: rules(holdAndTradeRule({ minTradeAmountUsd: 250.004 })),
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder({ usdValue: '249.99' }))

    const result = await claim(order)

    expect(result).toMatchObject({ ok: false, reason: 'SPEND_TOO_LOW' })
    expect(requested(fetchMock, 'claim')).toEqual([])
  })
})

// A claim can be asked for up to three days after the trade. A trade from
// before the campaign started is in that window on the first days of a
// campaign, and is not the campaign's to pay.
describe('rewardsStore — a trade placed before the campaign started', () => {
  const HOUR_MS = 60 * MINUTE_MS
  /** The campaign began an hour ago. */
  let startedAt: number
  const seconds = (ms: number) => Math.floor(ms / 1000)
  const campaignApi = (handlers: Parameters<typeof rewardsApi>[0] = {}) =>
    rewardsApi({
      rules: () => ({
        body: rules(
          holdAndTradeRule({ startedAt: new Date(startedAt).toISOString() }),
        ),
      }),
      ...handlers,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    startedAt = Date.now() - HOUR_MS
    connect()
  })

  it('is left out when the user claims: no claim, no verdict, no toast', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ createdAt: seconds(startedAt - 2 * DAY_MS) }))

    await pressClaim()

    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(savedClaim()).toBeUndefined()
    expect(toasts()).toEqual([])
  })

  // A claim for one order, whatever its age.
  it('is not claimed for however old it is', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    const order = save(
      filledOrder({ createdAt: seconds(startedAt - 30 * DAY_MS) }),
    )

    const result = await claim(order)

    expect(result).toEqual({
      ok: false,
      reason: 'BEFORE_CAMPAIGN',
      retryable: false,
    })
    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(savedClaim()).toBeUndefined()
    expect(toasts()).toEqual([])
  })

  it('is not posted again after a claim for it failed', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    save(
      filledOrder({
        createdAt: seconds(startedAt - DAY_MS),
        tradeRewardClaim: { status: 'failed', updatedAt: 0 },
      }),
    )

    await pressClaim()

    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(savedClaim()).toMatchObject({ status: 'failed' })
  })

  it('claims for a trade placed after the start, in the same pass', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ hash: '0xold', createdAt: seconds(startedAt) - 60 }))
    save(filledOrder({ hash: '0xnew', createdAt: seconds(startedAt) + 60 }))

    await pressClaim()

    expect(requested(fetchMock, 'claim')).toEqual([
      expect.stringContaining('/orders/0xnew'),
    ])
    expect(savedClaim('0xold')).toBeUndefined()
    expect(savedClaim('0xnew')).toMatchObject({ status: 'requested' })
  })

  // The saved time is cut to the second: a trade placed half a second after
  // the start is saved as the second the campaign started in.
  it('leaves a trade saved in the second of the start to the backend', async () => {
    startedAt = seconds(startedAt) * 1000 + 500
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder({ createdAt: seconds(startedAt) }))

    await claim(order)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
  })

  it('still holds back a trade saved a second earlier', async () => {
    startedAt = seconds(startedAt) * 1000 + 500
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder({ createdAt: seconds(startedAt) - 1 }))

    const result = await claim(order)

    expect(result).toMatchObject({ ok: false, reason: 'BEFORE_CAMPAIGN' })
    expect(requested(fetchMock, 'claim')).toEqual([])
  })

  // A claim the backend already took is its to settle: the payout is still
  // followed, and nothing is posted.
  it('still follows a claim that was already requested', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    save(
      filledOrder({
        createdAt: seconds(startedAt - DAY_MS),
        tradeRewardClaim: { status: 'requested', updatedAt: 0 },
      }),
    )

    useRewardsStore().followRequestedClaims(ADDRESS)
    await vi.advanceTimersByTimeAsync(15_000)

    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(requested(fetchMock, 'order')).toHaveLength(1)
  })

  it('goes by the start the backend serves now, not one read earlier', async () => {
    const fetchMock = campaignApi()
    vi.stubGlobal('fetch', fetchMock)
    const store = useRewardsStore()
    const order = save(filledOrder({ createdAt: seconds(Date.now()) - 60 }))
    await store.fetchRules()

    // A new rule takes over, starting now.
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    startedAt = Date.now()
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    await store.fetchRules()
    const result = await claim(order)

    expect(result).toMatchObject({ ok: false, reason: 'BEFORE_CAMPAIGN' })
    expect(requested(fetchMock, 'claim')).toEqual([])
  })

  it('leaves the verdict to the backend when the rules cannot be fetched', async () => {
    const fetchMock = campaignApi({ rules: () => ({ status: 503 }) })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(
      filledOrder({ createdAt: seconds(startedAt - 2 * DAY_MS) }),
    )

    const result = await claim(order)

    expect(result).toEqual({ ok: true })
    expect(requested(fetchMock, 'claim')).toHaveLength(1)
  })

  // `createdAt` is the browser's clock. A status answer for the order brings
  // the order service's own creation time, and that one decides.
  describe("with the order service's creation time on the order", () => {
    it('claims for a trade a slow browser clock dated before the start', async () => {
      const fetchMock = campaignApi()
      vi.stubGlobal('fetch', fetchMock)
      save(
        filledOrder({
          createdAt: seconds(startedAt - 2 * DAY_MS),
          serverCreatedAt: seconds(startedAt) + 60,
        }),
      )

      await pressClaim()

      expect(requested(fetchMock, 'claim')).toHaveLength(1)
      expect(savedClaim()).toMatchObject({ status: 'requested' })
    })

    it('holds back a trade placed before the start that a fast browser clock dated after it', async () => {
      const fetchMock = campaignApi()
      vi.stubGlobal('fetch', fetchMock)
      const order = save(
        filledOrder({
          createdAt: seconds(startedAt) + 60,
          serverCreatedAt: seconds(startedAt - DAY_MS),
        }),
      )

      const result = await claim(order)

      expect(result).toMatchObject({ ok: false, reason: 'BEFORE_CAMPAIGN' })
      expect(requested(fetchMock, 'claim')).toEqual([])
    })

    // A claim can be asked for up to three days after the trade. The cutoff
    // is this browser's clock.
    describe('in the three days a claim stays open', () => {
      const catchUp = async () => {
        const fetchMock = campaignApi()
        vi.stubGlobal('fetch', fetchMock)
        await pressClaim()
        return requested(fetchMock, 'claim')
      }

      beforeEach(() => {
        startedAt = Date.now() - 30 * DAY_MS
      })

      // The browser clock was days behind when the order was saved, and has
      // been put right since.
      it('takes in an order only the order service dates inside the window', async () => {
        save(
          filledOrder({
            createdAt: seconds(Date.now() - 5 * DAY_MS),
            serverCreatedAt: seconds(Date.now() - HOUR_MS),
          }),
        )

        expect(await catchUp()).toHaveLength(1)
      })

      // The browser clock is steadily days ahead: the order looks old to the
      // order service's time, and is a day old by the clock the cutoff uses.
      it('takes in an order only the saved time dates inside the window', async () => {
        save(
          filledOrder({
            createdAt: seconds(Date.now() - DAY_MS),
            serverCreatedAt: seconds(Date.now() - 5 * DAY_MS),
          }),
        )

        expect(await catchUp()).toHaveLength(1)
      })

      it('leaves out an order both times date outside the window', async () => {
        save(
          filledOrder({
            createdAt: seconds(Date.now() - 5 * DAY_MS),
            serverCreatedAt: seconds(Date.now() - 4 * DAY_MS),
          }),
        )

        expect(await catchUp()).toEqual([])
      })

      it('goes by the saved time alone when the order service gave none', async () => {
        save(filledOrder({ createdAt: seconds(Date.now() - 5 * DAY_MS) }))

        expect(await catchUp()).toEqual([])
      })
    })

    it.each([Number.NaN, 0, -1, '1765411200'])(
      'goes by the saved time when that time reads %s',
      async unreadable => {
        const fetchMock = campaignApi()
        vi.stubGlobal('fetch', fetchMock)
        const order = save(
          filledOrder({
            createdAt: seconds(startedAt - DAY_MS),
            serverCreatedAt: unreadable as number,
          }),
        )

        const result = await claim(order)

        expect(result).toMatchObject({ ok: false, reason: 'BEFORE_CAMPAIGN' })
        expect(requested(fetchMock, 'claim')).toEqual([])
      },
    )
  })
})

// A reward is asked for only when the user presses Claim. Until then a filled
// trade is listed as claimable, and nothing is posted.
describe('rewardsStore — the Claim button', () => {
  const HOUR_MS = 60 * MINUTE_MS
  const seconds = (ms: number) => Math.floor(ms / 1000)
  const refusal = (reason: string, message = 'Refused') => ({
    status: 422,
    body: { error: { code: 'UNPROCESSABLE', message, reason } },
  })

  /** The app as it stands with the wallet selected: rules, pool and verdict in. */
  const loaded = async (handlers: Parameters<typeof rewardsApi>[0] = {}) => {
    const fetchMock = rewardsApi(handlers)
    vi.stubGlobal('fetch', fetchMock)
    connect()
    const store = useRewardsStore()
    await store.fetchAll()
    return { store, fetchMock }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('asks for nothing by itself when a trade has filled', async () => {
    save(filledOrder())
    const { store, fetchMock } = await loaded()

    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS)

    expect(store.hasClaimableTradeReward).toBe(true)
    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(savedClaim()).toBeUndefined()
  })

  it('asks for nothing when the wallet with a filled trade is selected', async () => {
    save(filledOrder())
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    const store = useRewardsStore()

    await select(ADDRESS)
    store.followRequestedClaims(ADDRESS)
    await vi.advanceTimersByTimeAsync(10 * MINUTE_MS)

    expect(store.hasClaimableTradeReward).toBe(true)
    expect(requested(fetchMock, 'claim')).toEqual([])
  })

  it('lists a trade as it fills', async () => {
    save(filledOrder({ status: 'pending' }))
    const { store } = await loaded()
    expect(store.hasClaimableTradeReward).toBe(false)

    tradeOrders.updateOrder(ADDRESS, ORDER_HASH, { status: 'filled' })

    expect(store.claimableTradeOrders.map(o => o.hash)).toEqual([ORDER_HASH])
  })

  it('asks for the reward when pressed, and has nothing more to claim while that waits', async () => {
    save(filledOrder())
    const { store, fetchMock } = await loaded()

    expect(await store.claimTradeRewards()).toBe(true)

    expect(requested(fetchMock, 'claim')).toEqual([
      `${BASE}/v1/rewards/networks/ETH/orders/${ORDER_HASH}`,
    ])
    expect(savedClaim()).toMatchObject({ status: 'requested' })
    expect(toasts()).toEqual([text('rewards.claim_requested')])
    expect(store.hasClaimableTradeReward).toBe(false)
  })

  // A wallet earns once: one claim is enough.
  it('asks for the newest of several trades only', async () => {
    const now = seconds(Date.now())
    save(filledOrder({ hash: '0xolder', createdAt: now - 3600 }))
    save(filledOrder({ hash: '0xnewest', createdAt: now }))
    save(filledOrder({ hash: '0xmiddle', createdAt: now - 60 }))
    const { store, fetchMock } = await loaded()

    await store.claimTradeRewards()

    expect(requested(fetchMock, 'claim')).toEqual([
      expect.stringContaining('/orders/0xnewest'),
    ])
    expect(savedClaim('0xolder')).toBeUndefined()
    expect(savedClaim('0xmiddle')).toBeUndefined()
  })

  it('moves on to the next trade when the backend refuses the first for what that order is', async () => {
    const now = seconds(Date.now())
    save(filledOrder({ hash: '0xolder', createdAt: now - 3600 }))
    save(filledOrder({ hash: '0xnewest', createdAt: now }))
    const { store, fetchMock } = await loaded({
      claim: url =>
        url.endsWith('/0xnewest')
          ? refusal('ORDER_INVALID_DATA')
          : { body: { message: 'Claim created' } },
    })

    expect(await store.claimTradeRewards()).toBe(true)

    expect(requested(fetchMock, 'claim')).toHaveLength(2)
    expect(savedClaim('0xnewest')).toMatchObject({ status: 'rejected' })
    expect(savedClaim('0xolder')).toMatchObject({ status: 'requested' })
  })

  it('offers the next trade again once the claim that was waiting is refused', async () => {
    const now = seconds(Date.now())
    save(filledOrder({ hash: '0xolder', createdAt: now - 3600 }))
    save(filledOrder({ hash: '0xnewest', createdAt: now }))
    const { store } = await loaded({
      order: () => ({ body: { orderHash: '0xnewest', status: 'REJECTED' } }),
    })
    await store.claimTradeRewards()
    expect(store.hasClaimableTradeReward).toBe(false)

    await vi.advanceTimersByTimeAsync(15_000)

    expect(savedClaim('0xnewest')).toMatchObject({ status: 'rejected' })
    expect(store.claimableTradeOrders.map(o => o.hash)).toEqual(['0xolder'])
  })

  // The next trade would be refused for the same reason, and marked for good.
  it('stops at a refusal that is about the wallet', async () => {
    const now = seconds(Date.now())
    save(filledOrder({ hash: '0xolder', createdAt: now - 3600 }))
    save(filledOrder({ hash: '0xnewest', createdAt: now }))
    const { store, fetchMock } = await loaded({
      claim: () =>
        refusal(
          'MAKER_INELIGIBLE',
          'Maker is ineligible to receive rewards: BALANCE_TOO_LOW',
        ),
    })

    expect(await store.claimTradeRewards()).toBe(false)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
    expect(savedClaim('0xolder')).toBeUndefined()
    expect(toasts()).toEqual([text('rewards.claim_rejected')])
  })

  it.each([
    ['gives no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['answers with its own failure', () => ({ status: 503 })],
    [
      'cannot look the order up',
      () => ({
        status: 422,
        body: { error: { message: 'x', reason: 'ORDER_FUSION_5XX_ERROR' } },
      }),
    ],
  ] as const)(
    'says so when the backend %s, and leaves the trade claimable',
    async (_name, claimReply) => {
      const now = seconds(Date.now())
      save(filledOrder({ hash: '0xolder', createdAt: now - 3600 }))
      save(filledOrder({ hash: '0xnewest', createdAt: now }))
      const { store, fetchMock } = await loaded({ claim: claimReply })

      expect(await store.claimTradeRewards()).toBe(false)

      expect(requested(fetchMock, 'claim')).toHaveLength(1)
      expect(toasts()).toEqual([text('rwaRewards.claim_errors.generic')])
      expect(savedClaim('0xnewest')).toMatchObject({ status: 'failed' })
      expect(store.claimableTradeOrders.map(o => o.hash)).toEqual([
        '0xnewest',
        '0xolder',
      ])
    },
  )

  it('is busy while the claim is posted, and takes no second press', async () => {
    const posted = deferred()
    save(filledOrder())
    const { store, fetchMock } = await loaded({ claim: () => posted.promise })

    const first = store.claimTradeRewards()
    await settle()
    expect(store.isClaimingTradeReward).toBe(true)
    expect(await store.claimTradeRewards()).toBe(false)

    posted.resolve({ body: { message: 'Claim created' } })
    expect(await first).toBe(true)
    expect(store.isClaimingTradeReward).toBe(false)
    expect(requested(fetchMock, 'claim')).toHaveLength(1)
  })

  it('is not shown as busy for another wallet selected meanwhile', async () => {
    const posted = deferred()
    save(filledOrder())
    const { store } = await loaded({ claim: () => posted.promise })

    const first = store.claimTradeRewards()
    await settle()
    await select(OTHER_ADDRESS)

    expect(store.isClaimingTradeReward).toBe(false)
    posted.resolve({ body: { message: 'Claim created' } })
    await first
    expect(store.isClaimingTradeReward).toBe(false)
  })

  describe('has nothing to claim', () => {
    const none = async (
      order: Partial<SavedOrder>,
      handlers: Parameters<typeof rewardsApi>[0] = {},
    ) => {
      save(filledOrder(order))
      const { store, fetchMock } = await loaded(handlers)
      const listed = store.hasClaimableTradeReward
      const pressed = await store.claimTradeRewards()
      return { listed, pressed, claims: requested(fetchMock, 'claim') }
    }
    const NOTHING = { listed: false, pressed: false, claims: [] }

    it.each([
      ['has not filled', { status: 'pending' }],
      ['was cancelled', { status: 'cancelled' }],
      ['belongs to another wallet', { fromAddress: OTHER_ADDRESS }],
      ['is on a chain rewards are not paid on', { chainId: 137 }],
      ['is under the minimum', { usdValue: '300.00' }],
      [
        'filled more than three days ago',
        { createdAt: seconds(Date.now() - 4 * DAY_MS) },
      ],
      [
        'has a claim waiting for the backend',
        { tradeRewardClaim: { status: 'requested' } },
      ],
      ['was paid for', { tradeRewardClaim: { status: 'rewarded' } }],
      ['was refused', { tradeRewardClaim: { status: 'rejected' } }],
    ] as [string, Partial<SavedOrder>][])(
      'for a trade that %s',
      async (_name, order) => {
        expect(await none(order)).toEqual(NOTHING)
      },
    )

    it('for a trade placed before the campaign started', async () => {
      const startedAt = Date.now() - HOUR_MS
      const result = await none(
        { createdAt: seconds(startedAt - HOUR_MS) },
        {
          rules: () => ({
            body: rules(
              holdAndTradeRule({
                startedAt: new Date(startedAt).toISOString(),
              }),
            ),
          }),
        },
      )

      expect(result).toEqual(NOTHING)
    })

    it.each([
      [
        'the wallet is not eligible',
        { eligibility: () => ({ body: { eligible: false, reasons: [] } }) },
      ],
      [
        'the wallet is still being checked',
        {
          eligibility: () => ({
            body: { eligible: false, reasons: ['SYNCING'] },
          }),
        },
      ],
      [
        'the wallet already has its reward',
        {
          eligibility: () => ({
            body: { eligible: false, reasons: ['ALREADY_GRANTED'] },
          }),
        },
      ],
      [
        'no verdict on the wallet could be read',
        { eligibility: () => ({ status: 503 }) },
      ],
      [
        'rewards are switched off by rule',
        { rules: () => ({ body: rules({ type: 'DEACTIVATED' }) }) },
      ],
      [
        'no rewards are left',
        { pool: () => ({ body: pool({ remaining: 0 }) }) },
      ],
    ] as [string, Parameters<typeof rewardsApi>[0]][])(
      'while %s',
      async (_name, handlers) => {
        expect(await none({}, handlers)).toEqual(NOTHING)
      },
    )

    it('once the wallet is no longer the selected one', async () => {
      save(filledOrder())
      const { store } = await loaded()
      expect(store.hasClaimableTradeReward).toBe(true)

      await select(OTHER_ADDRESS)
      await settle()

      expect(store.hasClaimableTradeReward).toBe(false)
    })
  })

  it('lists a trade again after a claim for it failed for now', async () => {
    save(filledOrder({ tradeRewardClaim: { status: 'failed' } }))
    const { store } = await loaded()

    expect(store.hasClaimableTradeReward).toBe(true)
  })

  // With no rule to go by the trade is offered, and the claim decides.
  it('lists a trade while no rule could be read', async () => {
    save(filledOrder({ usdValue: '1.00' }))
    const { store } = await loaded({ rules: () => ({ status: 503 }) })

    expect(store.hasClaimableTradeReward).toBe(true)
  })

  it('goes by either time of the order for the three days', async () => {
    save(
      filledOrder({
        createdAt: seconds(Date.now() - 5 * DAY_MS),
        serverCreatedAt: seconds(Date.now() - HOUR_MS),
      }),
    )
    const { store } = await loaded({
      rules: () => ({
        body: rules(holdAndTradeRule({ startedAt: '2020-01-01T00:00:00Z' })),
      }),
    })

    expect(store.hasClaimableTradeReward).toBe(true)
  })
})

describe('rewardsStore — a claim and the wallet it belongs to', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    connect()
  })

  it('saves the claim but stays quiet when the wallet changed while it was posted', async () => {
    const posted = deferred()
    const fetchMock = rewardsApi({ claim: () => posted.promise })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    const claiming = claim(order)
    await settle()
    await select(OTHER_ADDRESS)
    posted.resolve({ body: { message: 'Claim created' } })

    expect(await claiming).toEqual({ ok: true })
    expect(savedClaim()).toMatchObject({ status: 'requested' })
    expect(toasts()).toEqual([])
    // No status poll was started for a wallet that is not selected.
    await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
    expect(requested(fetchMock, 'order')).toEqual([])
  })

  it('picks the claim up again when asked to follow its wallet', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ tradeRewardClaim: { status: 'requested' } }))

    useRewardsStore().followRequestedClaims(ADDRESS)
    await vi.advanceTimersByTimeAsync(15_000)

    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(requested(fetchMock, 'order')).toEqual([
      `${BASE}/v1/rewards/orders/${ORDER_HASH}`,
    ])
  })

  // Leaving the wallet stops the poll. Coming back starts it again.
  it('picks the claim up again by itself when its wallet is selected again', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ tradeRewardClaim: { status: 'requested' } }))
    useRewardsStore()

    await select(OTHER_ADDRESS)
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    expect(requested(fetchMock, 'order')).toEqual([])

    await select(ADDRESS)
    await vi.advanceTimersByTimeAsync(15_000)

    expect(requested(fetchMock, 'claim')).toEqual([])
    expect(requested(fetchMock, 'order')).toEqual([
      `${BASE}/v1/rewards/orders/${ORDER_HASH}`,
    ])
  })

  it('follows no claim of a wallet that is not the selected one', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(
      filledOrder({
        fromAddress: OTHER_ADDRESS,
        tradeRewardClaim: { status: 'requested' },
      }),
    )

    useRewardsStore().followRequestedClaims(OTHER_ADDRESS)
    await vi.advanceTimersByTimeAsync(MINUTE_MS)

    expect(requested(fetchMock, 'order')).toEqual([])
  })

  it('ignores a status answer that lands after the wallet changed', async () => {
    const status = deferred()
    const fetchMock = rewardsApi({ order: () => status.promise })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())
    await claim(order)
    useToastStore().messages.length = 0

    await vi.advanceTimersByTimeAsync(15_000)
    await select(OTHER_ADDRESS)
    status.resolve({ body: { orderHash: ORDER_HASH, status: 'REWARDED' } })
    await settle()

    expect(savedClaim()).toMatchObject({ status: 'requested' })
    expect(toasts()).toEqual([])
    expect(analytics.trackRewardsEvent).not.toHaveBeenCalled()
  })

  it('announces a payout the status poll finds', async () => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        order: () => ({ body: { orderHash: ORDER_HASH, status: 'REWARDED' } }),
      }),
    )
    const order = save(filledOrder())
    await claim(order)
    useToastStore().messages.length = 0

    await vi.advanceTimersByTimeAsync(15_000)

    expect(savedClaim()).toMatchObject({ status: 'rewarded' })
    expect(toasts()).toEqual([text('rewards.congratulations')])
  })
})

describe('rewardsStore — a claim that has settled', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('settles a requested claim from the rewards list, and announces it once', async () => {
    const fetchMock = rewardsApi({
      rewards: () => ({
        body: {
          items: [{ orderHash: ORDER_HASH, status: 'REWARDED' }],
          next: null,
        },
      }),
    })
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ tradeRewardClaim: { status: 'requested' } }))
    useRewardsStore()

    // Selecting the wallet loads its list; the payout then refreshes it again.
    await select(ADDRESS)
    await settle()
    await settle()

    expect(savedClaim()).toMatchObject({ status: 'rewarded' })
    expect(toasts()).toEqual([text('rewards.congratulations')])
    expect(analytics.trackRewardsEvent).toHaveBeenCalledTimes(1)
    expect(requested(fetchMock, 'rewards').length).toBeGreaterThan(1)
  })

  it('leaves a claim alone while the list still shows it in progress', async () => {
    vi.stubGlobal(
      'fetch',
      rewardsApi({
        rewards: () => ({
          body: {
            items: [{ orderHash: ORDER_HASH, status: 'PROCESSING' }],
            next: null,
          },
        }),
      }),
    )
    save(filledOrder({ tradeRewardClaim: { status: 'requested' } }))
    useRewardsStore()

    await select(ADDRESS)
    await settle()

    expect(savedClaim()).toMatchObject({ status: 'requested' })
    expect(toasts()).toEqual([])
  })

  it('goes by the saved claim, not the copy the caller holds', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()
    save(filledOrder({ tradeRewardClaim: { status: 'rewarded' } }))

    const result = await claim(filledOrder())

    expect(result).toEqual({ ok: true, duplicate: true })
    expect(requested(fetchMock, 'claim')).toEqual([])
  })

  // Two claims for one order can be in flight (a fill and a wallet reselect);
  // the slower answer must not reopen what the faster one led to.
  it.each([
    ['accepted', { body: { message: 'Claim created' } }],
    ['already claimed (409)', { status: 409, body: null }],
  ])(
    'does not reopen a claim that settled while its POST was in flight: %s',
    async (_, reply) => {
      const posted = deferred()
      const fetchMock = rewardsApi({ claim: () => posted.promise })
      vi.stubGlobal('fetch', fetchMock)
      connect()
      const order = save(filledOrder())

      const claiming = claim(order)
      await settle()
      tradeOrders.updateOrder(ADDRESS, ORDER_HASH, {
        tradeRewardClaim: { status: 'rewarded' },
      })
      posted.resolve(reply)

      expect(await claiming).toEqual({ ok: true, duplicate: true })
      expect(savedClaim()).toEqual({ status: 'rewarded' })
      expect(toasts()).toEqual([])
      await vi.advanceTimersByTimeAsync(5 * MINUTE_MS)
      expect(requested(fetchMock, 'order')).toEqual([])
    },
  )

  // Once a POST has been accepted the claim is settled by its reward status
  // alone: what a second POST for the same order comes back with says nothing
  // about it.
  it.each([
    ['fails on the server', { status: 503, body: null }],
    [
      'is refused',
      {
        status: 422,
        body: { error: { message: 'Too late', reason: 'REWARD_EXPIRED' } },
      },
    ],
  ] as [string, Reply][])(
    'keeps an accepted claim, and still follows it, when a second POST for the order %s',
    async (_, secondReply) => {
      const first = deferred()
      const second = deferred()
      let posted = 0
      const fetchMock = rewardsApi({
        claim: () => (posted++ === 0 ? first.promise : second.promise),
        order: () => ({ body: { orderHash: ORDER_HASH, status: 'REWARDED' } }),
      })
      vi.stubGlobal('fetch', fetchMock)
      connect()
      const order = save(filledOrder())

      const accepted = claim(order)
      const other = claim(order)
      await settle()
      expect(requested(fetchMock, 'claim')).toHaveLength(2)
      first.resolve({ body: { message: 'Claim created' } })
      await accepted
      second.resolve(secondReply)

      expect(await other).toEqual({ ok: true, duplicate: true })
      expect(savedClaim()).toMatchObject({ status: 'requested' })
      expect(toasts()).toEqual([text('rewards.claim_requested')])

      await vi.advanceTimersByTimeAsync(15_000)
      expect(savedClaim()).toMatchObject({ status: 'rewarded' })
    },
  )
})

describe('rewardsStore — a claim that failed for now', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    connect()
  })

  const fusionDown = {
    status: 422,
    body: {
      error: {
        code: 'UNPROCESSABLE',
        message: 'Fusion answered 502',
        reason: 'ORDER_FUSION_5XX_ERROR',
      },
    },
  }

  // The backend could not look the order up: that says nothing about the order.
  it('keeps the claim open when the backend’s order lookup failed', async () => {
    vi.stubGlobal('fetch', rewardsApi({ claim: () => fusionDown }))
    const order = save(filledOrder())

    const result = await claim(order)

    expect(result).toEqual({
      ok: false,
      reason: 'ORDER_FUSION_5XX_ERROR',
      retryable: true,
    })
    expect(savedClaim()).toMatchObject({ status: 'failed' })
    expect(toasts()).toEqual([])
  })

  it('still refuses for good on any other rejection', async () => {
    const expired = {
      status: 422,
      body: { error: { message: 'Too late', reason: 'REWARD_EXPIRED' } },
    }
    vi.stubGlobal('fetch', rewardsApi({ claim: () => expired }))
    const order = save(filledOrder())

    const result = await claim(order)

    expect(result).toEqual({
      ok: false,
      reason: 'REWARD_EXPIRED',
      retryable: false,
    })
    expect(savedClaim()).toMatchObject({ status: 'rejected' })
    expect(toasts()).toEqual([text('rewards.claim_rejected')])
  })

  it.each([
    ['no answer', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server error', () => ({ status: 503, body: null })],
    ['a failed order lookup', () => fusionDown],
  ] as [string, Handler][])(
    'posts the claim again a minute after %s',
    async (_, failure) => {
      let failing = true
      const fetchMock = rewardsApi({
        claim: url => (failing ? failure(url) : DEFAULT_REPLIES.claim(url)),
      })
      vi.stubGlobal('fetch', fetchMock)
      const order = save(filledOrder())

      expect(await claim(order)).toMatchObject({ ok: false, retryable: true })
      expect(savedClaim()).toMatchObject({ status: 'failed' })
      failing = false
      await vi.advanceTimersByTimeAsync(MINUTE_MS)

      expect(requested(fetchMock, 'claim')).toHaveLength(2)
      expect(savedClaim()).toMatchObject({ status: 'requested' })
    },
  )

  // A refusal the server stands by is not retried on a timer.
  it('does not retry a request the server refused outright', async () => {
    const fetchMock = rewardsApi({
      claim: () => ({ status: 400, body: null }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(30 * MINUTE_MS)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
    expect(savedClaim()).toMatchObject({ status: 'failed' })
  })

  it('waits while it cannot learn the wallet’s eligibility', async () => {
    let apiIsUp = false
    const fetchMock = rewardsApi({
      claim: url =>
        apiIsUp ? DEFAULT_REPLIES.claim(url) : { status: 503, body: null },
      eligibility: url =>
        apiIsUp ? DEFAULT_REPLIES.eligibility(url) : { status: 503 },
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS)
    expect(requested(fetchMock, 'claim')).toHaveLength(1)

    apiIsUp = true
    await vi.advanceTimersByTimeAsync(MINUTE_MS)

    expect(requested(fetchMock, 'claim')).toHaveLength(2)
    expect(savedClaim()).toMatchObject({ status: 'requested' })
  })

  it('waits while the wallet is still being indexed', async () => {
    let reasons = ['SYNCING']
    const fetchMock = rewardsApi({
      claim: url =>
        reasons.length
          ? { status: 503, body: null }
          : DEFAULT_REPLIES.claim(url),
      eligibility: () => ({ body: { eligible: !reasons.length, reasons } }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(3 * MINUTE_MS)
    expect(requested(fetchMock, 'claim')).toHaveLength(1)

    reasons = []
    await vi.advanceTimersByTimeAsync(MINUTE_MS)

    expect(requested(fetchMock, 'claim')).toHaveLength(2)
  })

  it('goes by the answer to its own eligibility request when another one overtakes it', async () => {
    const first = deferred()
    let asked = 0
    let claimsFail = true
    const fetchMock = rewardsApi({
      claim: url =>
        claimsFail ? { status: 503, body: null } : DEFAULT_REPLIES.claim(url),
      eligibility: url =>
        ++asked === 1 ? first.promise : DEFAULT_REPLIES.eligibility(url),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    claimsFail = false
    await vi.advanceTimersByTimeAsync(MINUTE_MS)
    await useRewardsStore().fetchEligibility()
    first.resolve({ body: { eligible: true, reasons: [] } })
    await settle()

    expect(requested(fetchMock, 'claim')).toHaveLength(2)
    expect(savedClaim()).toMatchObject({ status: 'requested' })
  })

  // A request that is never answered must not leave the retry asking for good.
  it('gives up on an eligibility request that is not answered, and stops when its attempts are used up', async () => {
    const fetchMock = rewardsApi({
      claim: () => ({ status: 503, body: null }),
      eligibility: () => new Promise<Reply>(() => {}),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(2 * 60 * MINUTE_MS)

    // One request for each of the 15 attempts, and none left waiting.
    expect(requested(fetchMock, 'eligibility')).toHaveLength(15)
    expect(requested(fetchMock, 'claim')).toHaveLength(1)
    expect(useRewardsStore().isLoadingEligibility).toBe(false)
  })

  it('does not ask again while its last eligibility request is still out', async () => {
    const fetchMock = rewardsApi(
      {
        claim: () => ({ status: 503, body: null }),
        eligibility: () => new Promise<Reply>(() => {}),
      },
      { ignoresAbort: true },
    )
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(30 * MINUTE_MS)

    expect(requested(fetchMock, 'eligibility')).toHaveLength(1)
  })

  it('gives up after its allowed attempts', async () => {
    const fetchMock = rewardsApi({
      claim: () => ({ status: 503, body: null }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS)
    const posts = requested(fetchMock, 'claim').length
    await vi.advanceTimersByTimeAsync(60 * MINUTE_MS)

    // The first POST, then one for each of the 15 attempts.
    expect(posts).toBe(16)
    expect(requested(fetchMock, 'claim')).toHaveLength(posts)
    expect(savedClaim()).toMatchObject({ status: 'failed' })
  })

  it('stops retrying when another wallet is selected', async () => {
    const fetchMock = rewardsApi({
      claim: () => ({ status: 503, body: null }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const order = save(filledOrder())

    await claim(order)
    await select(OTHER_ADDRESS)
    await vi.advanceTimersByTimeAsync(30 * MINUTE_MS)

    expect(requested(fetchMock, 'claim')).toHaveLength(1)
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

    await select(ADDRESS)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes no request after a trade, and promises no reward for it', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const store = useRewardsStore()
    const canEarn = await store.checkAvailabilityAfterTransaction(ADDRESS)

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
    const order = save(filledOrder())

    const result = await claim(order)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result).toEqual({
      ok: false,
      reason: 'REWARDS_DEACTIVATED',
      retryable: true,
    })
    expect(savedClaim()).toBeUndefined()
  })

  it('offers no claim for a filled order, and posts none when asked', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder())
    connect()
    const store = useRewardsStore()

    expect(store.hasClaimableTradeReward).toBe(false)
    expect(await pressClaim()).toBe(false)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(savedClaim()).toBeUndefined()
  })

  it('follows no claim that was requested before', async () => {
    vi.useFakeTimers()
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    save(filledOrder({ tradeRewardClaim: { status: 'requested' } }))
    connect()

    useRewardsStore().followRequestedClaims(ADDRESS)
    await vi.advanceTimersByTimeAsync(MINUTE_MS)

    expect(fetchMock).not.toHaveBeenCalled()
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
