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

const { useRewardsStore } = await import('@/stores/rewardsStore')
const { useWalletStore } = await import('@/stores/walletStore')

const ADDRESS = '0x1111111111111111111111111111111111111111'
const BASE = configs.MEW_REWARDS_API_URL

const typePool = (over: Record<string, unknown> = {}) => ({
  open: true,
  hourlyRewardCount: 5,
  hourlyRemainingRewardCount: 10,
  minSpendUsd: 499.5,
  reasons: [],
  ...over,
})

const pool = (over: Record<string, unknown> = {}) => ({
  open: true,
  eth: '0',
  usdc: '0',
  campaignStartDate: '2026-01-01T00:00:00Z',
  campaignEndDate: '2099-01-01T00:00:00Z',
  nextWeekStart: '2099-01-01T00:00:00Z',
  nextHourStart: '2099-01-01T00:00:00Z',
  swap: typePool(),
  trade: typePool(),
  reasons: [],
  ...over,
})

const eligibility = () => ({
  swap: { eligible: true, nextEligibleDate: null, reasons: [] },
  trade: { eligible: true, nextEligibleDate: null, reasons: [] },
})

/** Answers every Rewards API route; the pool body is the caller's. */
const rewardsApi = (poolBody: unknown = pool()) =>
  vi.fn(async (input: unknown) => {
    const url = String(input)
    const body = url.endsWith('/rewards/pool')
      ? poolBody
      : url.endsWith('/rewards/eligibility')
        ? eligibility()
        : []
    return { ok: true, status: 200, json: async () => body }
  })

const requested = (fetchMock: ReturnType<typeof rewardsApi>) =>
  fetchMock.mock.calls.map(([input]) => String(input))

const connect = () => {
  useWalletStore().walletAddress = ADDRESS
}

beforeEach(() => {
  setActivePinia(createPinia())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('rewardsStore — Rewards API switched on', () => {
  beforeEach(() => {
    configs.MEW_REWARDS_API_ENABLED = true
  })

  it('loads the pool, the eligibility and the rewards of the wallet', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    const store = useRewardsStore()
    await store.fetchAll()

    expect(requested(fetchMock).sort()).toEqual(
      [
        `${BASE}/v2/addresses/${ADDRESS}/rewards`,
        `${BASE}/v2/addresses/${ADDRESS}/rewards/eligibility`,
        `${BASE}/v2/rewards/pool`,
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
        `${BASE}/v2/addresses/${ADDRESS}/rewards`,
        `${BASE}/v2/addresses/${ADDRESS}/rewards/eligibility`,
      ].sort(),
    )
  })

  it('shows the trade minimum the pool serves, rounded up', async () => {
    vi.stubGlobal('fetch', rewardsApi())

    const store = useRewardsStore()
    await store.fetchPool()

    expect(store.minSpendTrade).toBe('500')
  })

  it('has no trade minimum to show until the pool has answered', () => {
    vi.stubGlobal('fetch', rewardsApi())

    expect(useRewardsStore().minSpendTrade).toBe('-')
  })

  it('does not call the program paused before the pool has answered', () => {
    vi.stubGlobal('fetch', rewardsApi())

    const store = useRewardsStore()

    expect(store.tradePaused).toBe(false)
    expect(store.isRewardsPaused).toBe(false)
  })

  it('calls the program paused when the pool says rewards are disabled', async () => {
    const disabled = { reasons: [{ type: 'REWARDS_DISABLED' }], open: false }
    vi.stubGlobal(
      'fetch',
      rewardsApi(pool({ open: false, trade: typePool(disabled) })),
    )

    const store = useRewardsStore()
    await store.fetchPool()

    expect(store.tradePaused).toBe(true)
    expect(store.isRewardsPaused).toBe(true)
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

  it.each(['fetchPool', 'fetchEligibility', 'fetchUserRewards'] as const)(
    'makes no request from %s',
    async action => {
      const fetchMock = rewardsApi()
      vi.stubGlobal('fetch', fetchMock)
      connect()

      await useRewardsStore()[action]()

      expect(fetchMock).not.toHaveBeenCalled()
    },
  )

  it('makes no request when the wallet changes', async () => {
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    useRewardsStore()

    connect()
    await nextTick()

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['swap', 'trade'] as const)(
    'makes no request after a %s, and promises no reward for it',
    async type => {
      const fetchMock = rewardsApi()
      vi.stubGlobal('fetch', fetchMock)
      connect()

      const store = useRewardsStore()
      const canEarn = await store.checkAvailabilityAfterTransaction(type)

      expect(fetchMock).not.toHaveBeenCalled()
      expect(canEarn).toBe(false)
      expect(store.earnedPotentialReward).toBe(false)
    },
  )

  it('polls nothing afterwards', async () => {
    vi.useFakeTimers()
    const fetchMock = rewardsApi()
    vi.stubGlobal('fetch', fetchMock)
    connect()

    await useRewardsStore().fetchAll()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)

    expect(fetchMock).not.toHaveBeenCalled()
  })

  // Without this the trade card would read "No rewards left this hour", which
  // tells the user to come back in an hour for a program that is switched off.
  it('presents the program as paused', () => {
    vi.stubGlobal('fetch', rewardsApi())

    const store = useRewardsStore()

    expect(store.tradePaused).toBe(true)
    expect(store.isRewardsPaused).toBe(true)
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

    expect(useRewardsStore().minSpendTrade).toBe('500')
  })
})
