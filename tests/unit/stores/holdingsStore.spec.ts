import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { RwaInfoResponse, RwaRewardItem } from '@/mew_api/schemaRwaRewards'
import configs from '@/configs'

// The store mirrors its status onto the analytics profile and reports a claim
// as an event; the real module loads Amplitude and the hw-wallet chain, neither
// of which resolves in jsdom.
vi.mock('@/analytics', () => ({
  analytics: {
    setHoldCampaignStatus: vi.fn(),
    trackHoldRewardsClaimEvent: vi.fn(),
  },
  HoldRewardsClaimEvent: { CLAIMED: 'Hold_Rewards_Claimed' },
}))

// A 422 from `/info` is reported as a configuration error; the real helper
// goes to Sentry.
vi.mock('@/utils/reportModuleError', () => ({
  reportModuleError: vi.fn(),
}))

// holdingsStore imports walletStore, which transitively pulls in the wallet
// provider chain (Ledger / hw wallets) — irrelevant here and unresolvable under
// jsdom. Stub it with a minimal real setup store so `storeToRefs` still works.
vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useWalletStore: defineStore('wallet', () => ({
      wallet: ref(null),
      walletAddress: ref(''),
    })),
  }
})

const { useHoldingsStore } = await import('@/stores/holdingsStore')
const { analytics } = await import('@/analytics')
const { reportModuleError } = await import('@/utils/reportModuleError')

// The campaign's requests can be switched off in configs. Everything below
// describes the campaign itself, so it runs with the switch on; the last block
// of this file covers the switch.
beforeEach(() => {
  configs.RWA_REWARDS_API_ENABLED = true
})

const ADDRESS = '0x1111111111111111111111111111111111111111'

const season = (over: Partial<RwaInfoResponse['info']> = {}) => ({
  now: '2026-01-01T00:00:00Z',
  end: '2099-01-01T00:00:00Z',
  rewards: [],
  qualification_value: '500',
  ...over,
})

// `/info` with no address answers with the season block and no entries of its
// own; the address-scoped route adds the wallet's buckets.
const campaignBody = (over: Partial<RwaInfoResponse> = {}): RwaInfoResponse =>
  ({
    info: season(),
    qualified: [],
    disqualified: [],
    claimed: [],
    pending: [],
    ...over,
  }) as RwaInfoResponse

const walletBody = (): RwaInfoResponse =>
  campaignBody({
    pending: [{ uuid: 'entry-1', address: ADDRESS }],
  } as unknown as Partial<RwaInfoResponse>)

const ok = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
})
const fail = (status: number, body: unknown = {}) => ({
  ok: false,
  status,
  json: async () => body,
})

/** A response whose resolution we control, to interleave the two requests. */
const deferred = <T>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>(r => {
    resolve = r
  })
  return { promise, resolve }
}

describe('holdingsStore — addressless first load', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('requests /info with no address query', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(campaignBody()))
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toMatch(/\/info$/)
    expect(url).not.toContain('address')
  })

  // The point of the call: the countdown and threshold render pre-connect.
  it('exposes the season data to a visitor with no wallet', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(campaignBody())))

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.seasonEnd).toBe('2099-01-01T00:00:00Z')
    expect(store.qualificationValue).toBe('500')
    expect(store.status).toBe('default')
    expect(store.hadInitialLoad).toBe(true)
    expect(store.isLoading).toBe(false)
  })

  it('skips the request entirely once an address poll owns the state', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(walletBody()))
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    await store.fetchInfo(ADDRESS)
    fetchMock.mockClear()

    await store.fetchCampaignInfo()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  // The race that matters: a wallet connects while the addressless request is
  // still open. Its bucket-less body must not land on top of the wallet's.
  it('discards its own response if a wallet connected mid-flight', async () => {
    const campaign = deferred<ReturnType<typeof ok>>()
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      return String(url).includes('address')
        ? Promise.resolve(ok(walletBody()))
        : campaign.promise
    })
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    const pendingCampaign = store.fetchCampaignInfo()

    // Wallet connects and its poll resolves first.
    await store.fetchInfo(ADDRESS)
    expect(store.pending).toHaveLength(1)

    // Now the slower addressless response arrives.
    campaign.resolve(ok(campaignBody()))
    await pendingCampaign

    expect(store.pending).toHaveLength(1)
    expect(store.pending[0].uuid).toBe('entry-1')
    expect(store.isLoading).toBe(false)
  })

  it('reads a season-wide refusal as a block, not a transient failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fail(404)))

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.isCampaignFull).toBe(true)
    expect(store.status).toBe('campaignFull')
    expect(store.canRegisterTrade).toBe(false)
  })

  it('leaves the season open on a transient failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fail(500)))

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.status).toBe('default')
    expect(store.isCampaignFull).toBe(false)
    expect(store.error).toBe('Failed to fetch RWA rewards')
    expect(store.hadInitialLoad).toBe(true)
  })

  // The live route answers with the season block and no buckets at all.
  it('normalises a bucket-less body to empty buckets', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({ info: season() })))

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.pending).toEqual([])
    expect(store.qualified).toEqual([])
    expect(store.hasReward).toBe(false)
    expect(store.seasonEnd).toBe('2099-01-01T00:00:00Z')
  })

  describe('the address poll must not erase the season block', () => {
    // The reported bug: connecting a wallet with no entries blanked the
    // "Expires in" countdown, because a refused address-scoped response nulled
    // the whole payload — season block included.
    it('keeps the countdown alive when the wallet is refused', async () => {
      const fetchMock = vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            String(url).includes('address') ? fail(403) : ok(campaignBody()),
          ),
        )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      expect(store.seasonEnd).toBe('2099-01-01T00:00:00Z')

      await store.fetchInfo(ADDRESS)

      expect(store.seasonEnd).toBe('2099-01-01T00:00:00Z')
      expect(store.qualificationValue).toBe('500')
      // The wallet's own buckets are still dropped — a refusal must not leave
      // an entry looking claimable.
      expect(store.hasReward).toBe(false)
    })

    it('keeps the season block when the wallet response omits it', async () => {
      const walletOnly = {
        qualified: [],
        disqualified: [],
        claimed: [],
        pending: [{ uuid: 'entry-1', address: ADDRESS }],
      }
      const fetchMock = vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            String(url).includes('address')
              ? ok(walletOnly)
              : ok(campaignBody()),
          ),
        )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      await store.fetchInfo(ADDRESS)

      expect(store.seasonEnd).toBe('2099-01-01T00:00:00Z')
      expect(store.qualificationValue).toBe('500')
      expect(store.pending).toHaveLength(1)
      expect(store.status).toBe('holding')
    })

    it('still lets the wallet response update the season block', async () => {
      const fetchMock = vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes('address')
            ? ok(
                campaignBody({
                  info: season({ end: '2100-06-01T00:00:00Z' }),
                }),
              )
            : ok(campaignBody()),
        ),
      )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      await store.fetchInfo(ADDRESS)

      expect(store.seasonEnd).toBe('2100-06-01T00:00:00Z')
    })
  })

  // A 403 covers both a blocked region and a banned wallet, and the two get
  // different copy. Only the bare `Forbidden` may be read as a region block.
  describe('403 refusals', () => {
    const refused = (body: unknown) =>
      vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            String(url).includes('address')
              ? fail(403, body)
              : ok(campaignBody()),
          ),
        )

    it('reads a bare Forbidden as a region block', async () => {
      vi.stubGlobal('fetch', refused({ msg: 'Forbidden' }))

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notEligible')
      expect(store.isRegionBlocked).toBe(true)
    })

    it('leaves a wallet-level refusal off the region copy', async () => {
      vi.stubGlobal('fetch', refused({ msg: 'Address is banned' }))

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notEligible')
      expect(store.isRegionBlocked).toBe(false)
    })

    it('treats a 403 with no readable body as unexplained', async () => {
      const noBody = {
        ok: false,
        status: 403,
        json: async () => {
          throw new Error('not json')
        },
      }
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementation((url: string) =>
            Promise.resolve(
              String(url).includes('address') ? noBody : ok(campaignBody()),
            ),
          ),
      )

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notEligible')
      expect(store.isRegionBlocked).toBe(false)
    })

    it('clears the region block once the wallet is let through', async () => {
      const fetchMock = refused({ msg: 'Forbidden' })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.isRegionBlocked).toBe(true)

      fetchMock.mockResolvedValue(ok(walletBody()))
      await store.fetchInfo(ADDRESS)

      expect(store.isRegionBlocked).toBe(false)
      expect(store.status).toBe('holding')
    })
  })

  it('does not let a stale refusal block a wallet that has entries', async () => {
    const campaign = deferred<ReturnType<typeof fail>>()
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      return String(url).includes('address')
        ? Promise.resolve(ok(walletBody()))
        : campaign.promise
    })
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    const pendingCampaign = store.fetchCampaignInfo()
    await store.fetchInfo(ADDRESS)

    campaign.resolve(fail(404))
    await pendingCampaign

    expect(store.isCampaignFull).toBe(false)
    expect(store.status).toBe('holding')
  })
})

describe('qualification threshold (server-driven)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('parses the server value for comparisons and for copy', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(campaignBody())))
    const store = useHoldingsStore()
    await store.fetchCampaignInfo()
    expect(store.qualificationUsd).toBe(500)
    expect(store.qualificationAmount).toBe('500')
  })

  it('normalises a decimal string so copy reads "250", not "250.00"', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          ok(campaignBody({ info: season({ qualification_value: '250.00' }) })),
        ),
    )
    const store = useHoldingsStore()
    await store.fetchCampaignInfo()
    expect(store.qualificationUsd).toBe(250)
    expect(store.qualificationAmount).toBe('250')
  })

  // A minimum with cents is money: two decimals, and never rounded below the
  // amount the server will ask for.
  it.each([
    ['0.10', '0.10'],
    ['99.5', '99.50'],
    ['0.125', '0.13'],
    ['250', '250'],
  ])('renders a threshold of %s as "%s"', async (served, shown) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          ok(campaignBody({ info: season({ qualification_value: served }) })),
        ),
    )
    const store = useHoldingsStore()
    await store.fetchCampaignInfo()
    expect(store.qualificationAmount).toBe(shown)
  })

  it('reports null before /info lands, so no caller promises a reward on an unknown threshold', () => {
    const store = useHoldingsStore()
    expect(store.qualificationUsd).toBeNull()
    // ...but copy still renders a number rather than a bare '$'.
    expect(store.qualificationAmount).toBe('250')
  })

  it('treats an unusable server value as unknown', async () => {
    for (const bad of ['', '0', 'abc', '-5']) {
      setActivePinia(createPinia())
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            ok(campaignBody({ info: season({ qualification_value: bad }) })),
          ),
      )
      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      expect(store.qualificationUsd, `value ${JSON.stringify(bad)}`).toBeNull()
    }
  })
})

/**------------------------
 * Season 2 — second reward round. Fixtures mirror the API doc's payloads:
 * the claimed round-1 entry stays in `claimed` while the round-2 entry moves
 * through the buckets, and the top-level `round2` summary is authoritative
 * for everything after the round-1 claim.
 -------------------------*/
const R1_UUID = 'f3f3d13f-42cf-4686-b6d0-bdfb129202d6'
const R2_UUID = '33d868d9-f418-4b22-9e6a-412a33a9fc55'
const USDC_ETH = 'crypto:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'

const metas = [
  {
    id: USDC_ETH,
    name: 'USDC',
    symbol: 'USDC',
    icon: '',
    crypto: {
      ids: ['1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
      decimals: [6],
      price: '1',
      market_data: { change: '0' },
    },
  },
]

const entry = (over: Record<string, unknown> = {}) => ({
  uuid: R1_UUID,
  id: 'rwa:AAL',
  season: 'season2',
  round: 1,
  address: ADDRESS,
  chain_id: 1,
  contract_address: '0xbe8e',
  timestamp: '2026-09-08T21:18:43.120Z',
  start_timestamp: '2026-09-08T21:18:43.120Z',
  initial_timestamp: '2026-09-08T21:18:43.120Z',
  value: '1.72',
  current_amount: '0x1',
  original_amount: '0x1',
  qualifying_amount: '0x1',
  qualification_timestamp: '2026-09-08T21:23:43.120Z',
  is_qualified: false,
  is_disqualified: false,
  ...over,
})

const claimedR1 = (over: Record<string, unknown> = {}) =>
  entry({
    is_qualified: true,
    status: 'CLAIMED',
    expiration_timestamp: '2099-10-31T22:00:00.000Z',
    round2: { uuid: R2_UUID, spawned_timestamp: '2026-09-08T21:25:22.861Z' },
    ...over,
  })

const entryR2 = (over: Record<string, unknown> = {}) =>
  entry({
    uuid: R2_UUID,
    round: 2,
    parent_uuid: R1_UUID,
    start_timestamp: '2026-09-08T21:25:21.460Z',
    qualification_timestamp: '2026-09-08T21:30:21.460Z',
    ...over,
  })

const seasonTwo = (over: Partial<RwaInfoResponse['info']> = {}) =>
  season({
    rounds: 2,
    hold: { amount: 14, unit: 'days' },
    rewards: [{ id: USDC_ETH, amount: '0x989680' }], // 10 USDC @ 6 decimals
    round2: {
      days_to_hold: 5,
      days_to_claim: 14,
      rewards: [{ id: USDC_ETH, amount: '0xf4240' }], // 1 USDC @ 6 decimals
    },
    ...over,
  })

const load = async (body: RwaInfoResponse) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(body)))
  const store = useHoldingsStore()
  await store.fetchInfo(ADDRESS)
  return store
}

describe('holdingsStore — round 2', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps holding after the round-1 claim, on the round-2 entry', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [claimedR1()],
        pending: [entryR2()],
        round2: {
          eligible: true,
          status: 'PENDING',
          uuid: R2_UUID,
          parent_uuid: R1_UUID,
          start_timestamp: '2026-09-08T21:25:21.460Z',
          qualification_timestamp: '2026-09-08T21:30:21.460Z',
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('holding')
    expect(store.activeReward?.uuid).toBe(R2_UUID)
    expect(store.isRoundTwoActive).toBe(true)
    // The round-2 tracker length is the server's, not the round-1 constant.
    expect(store.holdTotalDays).toBe(5)
    // The second round is served in days, whatever unit the first hold uses.
    expect(store.activeHoldDuration).toEqual({ amount: 5, unit: 'days' })
    expect(store.activeHoldDurationLabel).toBe('5 days')
    // No new-trade invitations during or after round 2.
    expect(store.canRetryTrade).toBe(false)
  })

  it('offers the round-2 claim on QUALIFIED, against the round-2 uuid', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [claimedR1()],
        qualified: [
          entryR2({
            is_qualified: true,
            expiration_timestamp: '2099-09-22T21:30:21.460Z',
          }),
        ],
        round2: {
          eligible: true,
          status: 'QUALIFIED',
          uuid: R2_UUID,
          parent_uuid: R1_UUID,
          expiration_timestamp: '2099-09-22T21:30:21.460Z',
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('earned')
    // What the claim signs — the round-2 uuid, never the round-1 one.
    expect(store.activeReward?.uuid).toBe(R2_UUID)
    // The round-2 amount comes from `info.round2.rewards`, never round 1's.
    expect(store.rewardAmountLabel).toBe('1 USDC')
  })

  it('reads QUALIFIED past its deadline as expired, before the server flips it', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [claimedR1()],
        qualified: [
          entryR2({
            is_qualified: true,
            expiration_timestamp: '2020-01-01T00:00:00.000Z',
          }),
        ],
        round2: {
          eligible: true,
          status: 'QUALIFIED',
          uuid: R2_UUID,
          expiration_timestamp: '2020-01-01T00:00:00.000Z',
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('expired')
    expect(store.isRoundTwoActive).toBe(true)
  })

  it('shows the loss when round 2 is disqualified — round 1 stays claimed underneath', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [claimedR1()],
        disqualified: [
          entryR2({
            current_amount: '0',
            is_disqualified: true,
            disqualified_reason: 'sold_off_no_balance',
            disqualified_timestamp: '2026-09-08T21:28:51.692Z',
          }),
        ],
        round2: {
          eligible: true,
          status: 'DISQUALIFIED',
          uuid: R2_UUID,
          parent_uuid: R1_UUID,
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('lost')
    expect(store.activeReward?.uuid).toBe(R2_UUID)
    expect(store.isRoundTwoActive).toBe(true)
    // Terminal — no retry, no round 3.
    expect(store.canRetryTrade).toBe(false)
  })

  it('settles on claimed once round 2 completes', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [
          claimedR1(),
          entryR2({ is_qualified: true, status: 'CLAIMED' }),
        ],
        round2: {
          eligible: true,
          status: 'CLAIMED',
          uuid: R2_UUID,
          complete: true,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('claimed')
    expect(store.activeReward?.uuid).toBe(R2_UUID)
    expect(store.isRoundTwoActive).toBe(true)
  })

  it('keeps the claimed round-1 view when the pool ran out of a second round', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [
          claimedR1({
            round2: { skipped: 'BUDGET', skipped_timestamp: '2026-09-08' },
          }),
        ],
        round2: {
          eligible: true,
          status: 'UNAVAILABLE',
          unavailable_reason: 'BUDGET',
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('claimed')
    expect(store.activeReward?.uuid).toBe(R1_UUID)
    expect(store.isRoundTwoActive).toBe(false)
    expect(store.round2Status).toBe('UNAVAILABLE')
  })

  it('treats a season-1 response (no round2 anywhere) exactly as before', async () => {
    const store = await load(
      campaignBody({
        info: season({ hold: { amount: 14, unit: 'days' } }),
        claimed: [
          entry({
            round: undefined,
            is_qualified: true,
            status: 'CLAIMED',
          }),
        ],
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('claimed')
    expect(store.round2Status).toBeNull()
    expect(store.holdTotalDays).toBe(14)
  })

  it('round 1 shows its own reward amount from info.rewards', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        pending: [entry()],
        round2: { eligible: false, status: 'NOT_ELIGIBLE', complete: false },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('holding')
    expect(store.isRoundTwoActive).toBe(false)
    expect(store.rewardAmountLabel).toBe('10 USDC')
  })

  // The reported bug: two qualifying trades on different assets, claim one —
  // the other stays `qualified` server-side (its hold completed), but "one
  // reward per customer" means claiming it would only ever 409. No Claim
  // button may survive the first claim.
  describe('a second round-1 entry on another asset', () => {
    const B_UUID = 'bbbbbbbb-0000-4000-8000-000000000bbb'
    const qualifiedB = () =>
      entry({
        uuid: B_UUID,
        id: 'rwa:MSFT',
        is_qualified: true,
        expiration_timestamp: '2099-10-31T22:00:00.000Z',
      })

    it('stops being claimable the moment the first reward is claimed', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1()],
          qualified: [qualifiedB()],
          pending: [entryR2()],
          round2: {
            eligible: true,
            status: 'PENDING',
            uuid: R2_UUID,
            parent_uuid: R1_UUID,
            qualification_timestamp: '2099-09-08T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      // The claimed entry's round 2 owns the card — not asset B's dead claim.
      expect(store.status).toBe('holding')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
      expect(store.isRoundTwoActive).toBe(true)
    })

    it('stays on the round-2 story after the other asset is traded away', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1()],
          disqualified: [
            entry({
              uuid: B_UUID,
              id: 'rwa:MSFT',
              current_amount: '0',
              is_disqualified: true,
              disqualified_reason: 'sold_off_no_balance',
            }),
          ],
          pending: [entryR2()],
          round2: {
            eligible: true,
            status: 'PENDING',
            uuid: R2_UUID,
            parent_uuid: R1_UUID,
            qualification_timestamp: '2099-09-08T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      // Selling the unrelated asset neither loses the offer nor revives a
      // Claim button; round 2 keeps holding.
      expect(store.status).toBe('holding')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
    })

    it('claims round 2 — not the leftover sibling — once QUALIFIED', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1()],
          qualified: [
            qualifiedB(),
            entryR2({
              is_qualified: true,
              expiration_timestamp: '2099-09-22T21:30:21.460Z',
            }),
          ],
          round2: {
            eligible: true,
            status: 'QUALIFIED',
            uuid: R2_UUID,
            expiration_timestamp: '2099-09-22T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('earned')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
    })

    it('refuses to sign a second round-1 claim locally', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1()],
          qualified: [qualifiedB()],
          round2: { eligible: true, status: 'UNAVAILABLE', complete: false },
        } as unknown as Partial<RwaInfoResponse>),
      )

      const { useWalletStore } = await import('@/stores/walletStore')
      const walletStore = useWalletStore()
      const sign = vi.fn(async () => '0xsigned')
      // @ts-expect-error minimal signer stub for the claim path
      walletStore.wallet = {
        getAddress: async () => ADDRESS,
        SignMessage: sign,
      }

      // Even if some surface hands over the dead sibling entry, the store
      // refuses before asking for a signature or hitting the server.
      const leftover = store.qualified.find(r => r.uuid === B_UUID)!
      const result = await store.claim(leftover)

      expect(result).toEqual({ success: false, errorKey: 'alreadyClaimed' })
      expect(sign).not.toHaveBeenCalled()
      const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>
      expect(
        fetchMock.mock.calls.some(c => String(c[0]).includes('/claim')),
      ).toBe(false)
    })

    it('never revives a Claim button when a legacy dismissal hid only the claimed entry', async () => {
      // The old "Hide this offer" stored just the visible uuid. Hiding the
      // claimed entry must hide the whole spent offer — not promote the
      // leftover sibling back to claimable.
      localStorage.setItem('mew-rwa-dismissed', JSON.stringify([R1_UUID]))
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1()],
          qualified: [qualifiedB()],
          round2: { eligible: true, status: 'UNAVAILABLE', complete: false },
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('default')
      expect(store.activeReward).toBeNull()
      expect(store.isHoldOfferDismissed).toBe(true)
    })

    it('dismissOffer hides the leftover sibling too', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [
            claimedR1(),
            entryR2({ is_qualified: true, status: 'CLAIMED' }),
          ],
          qualified: [qualifiedB()],
          round2: {
            eligible: true,
            status: 'CLAIMED',
            uuid: R2_UUID,
            complete: true,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('claimed')
      store.dismissOffer()

      // Nothing resurfaces — least of all asset B's dead Claim button.
      expect(store.status).toBe('default')
      expect(store.isHoldOfferDismissed).toBe(true)
    })
  })

  it('dismissOffer hides both rounds at once', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [
          claimedR1(),
          entryR2({ is_qualified: true, status: 'CLAIMED' }),
        ],
        round2: {
          eligible: true,
          status: 'CLAIMED',
          uuid: R2_UUID,
          complete: true,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.status).toBe('claimed')
    store.dismissOffer()

    // Neither round's terminal state resurfaces, and the hero card is told to
    // hand the slot to the next offer.
    expect(store.status).toBe('default')
    expect(store.isHoldOfferDismissed).toBe(true)
  })

  it('a claim response keeps the round2 summary it just created', async () => {
    // Start qualified on round 1.
    const infoBody = campaignBody({
      info: seasonTwo(),
      metas,
      qualified: [
        entry({
          is_qualified: true,
          expiration_timestamp: '2099-10-31T22:00:00.000Z',
        }),
      ],
      round2: { eligible: false, status: 'NOT_ELIGIBLE', complete: false },
    } as unknown as Partial<RwaInfoResponse>)

    // The claim answer is what spawns round 2 — the summary must survive the
    // merge, not wait for the next poll.
    const claimBody = {
      msg: 'ok',
      uuid: R1_UUID,
      claim: {},
      info: seasonTwo(),
      metas,
      qualified: [],
      disqualified: [],
      claimed: [claimedR1()],
      pending: [entryR2()],
      round2: {
        eligible: true,
        status: 'PENDING',
        uuid: R2_UUID,
        parent_uuid: R1_UUID,
        qualification_timestamp: '2099-09-08T21:30:21.460Z',
        complete: false,
      },
    }

    const fetchMock = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes('/claim') ? ok(claimBody) : ok(infoBody),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    await store.fetchInfo(ADDRESS)
    expect(store.status).toBe('earned')

    const { useWalletStore } = await import('@/stores/walletStore')
    const walletStore = useWalletStore()
    // @ts-expect-error minimal signer stub for the claim path
    walletStore.wallet = {
      getAddress: async () => ADDRESS,
      SignMessage: async () => '0xsigned',
    }

    const result = await store.claim(store.activeReward!)
    expect(result.success).toBe(true)

    // What was actually signed and sent must be the ROUND-1 uuid here.
    const claimCall = fetchMock.mock.calls.find(c =>
      String(c[0]).includes('/claim'),
    )!
    const { transaction } = JSON.parse(String(claimCall[1].body))
    expect(JSON.parse(atob(transaction))).toEqual({
      uuid: R1_UUID,
      platform: 'web',
    })
    expect(store.status).toBe('holding')
    expect(store.activeReward?.uuid).toBe(R2_UUID)
    expect(store.isRoundTwoActive).toBe(true)
  })

  // One claim per round, round 2 included: with a round-2 claim on the books,
  // another round-2 entry (a second track from another asset) must never show
  // holding progress or a Claim button — the season is over for this wallet.
  describe('a second round-2 entry after the round-2 claim', () => {
    const R2B_UUID = 'cccccccc-0000-4000-8000-000000000ccc'
    const otherTrackR2 = (over: Record<string, unknown> = {}) =>
      entryR2({
        uuid: R2B_UUID,
        id: 'rwa:MSFT',
        parent_uuid: undefined,
        ...over,
      })
    const claimedRoundTwo = () =>
      entryR2({ is_qualified: true, status: 'CLAIMED' })

    it('stays claimed while the other round-2 entry is pending', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1(), claimedRoundTwo()],
          pending: [otherTrackR2()],
          round2: {
            eligible: true,
            status: 'PENDING',
            uuid: R2B_UUID,
            qualification_timestamp: '2099-09-08T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('claimed')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
      expect(store.isRoundTwoActive).toBe(true)
    })

    it('shows no Claim button when the other round-2 entry qualifies', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1(), claimedRoundTwo()],
          qualified: [
            otherTrackR2({
              is_qualified: true,
              expiration_timestamp: '2099-09-22T21:30:21.460Z',
            }),
          ],
          round2: {
            eligible: true,
            status: 'QUALIFIED',
            uuid: R2B_UUID,
            expiration_timestamp: '2099-09-22T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      // Not 'earned' — the round-2 reward was already claimed.
      expect(store.status).toBe('claimed')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
    })

    it('refuses to sign a second round-2 claim locally', async () => {
      const store = await load(
        campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [claimedR1(), claimedRoundTwo()],
          qualified: [
            otherTrackR2({
              is_qualified: true,
              expiration_timestamp: '2099-09-22T21:30:21.460Z',
            }),
          ],
          round2: {
            eligible: true,
            status: 'QUALIFIED',
            uuid: R2B_UUID,
            expiration_timestamp: '2099-09-22T21:30:21.460Z',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
      )

      const { useWalletStore } = await import('@/stores/walletStore')
      const walletStore = useWalletStore()
      const sign = vi.fn(async () => '0xsigned')
      // @ts-expect-error minimal signer stub for the claim path
      walletStore.wallet = {
        getAddress: async () => ADDRESS,
        SignMessage: sign,
      }

      const leftover = store.qualified.find(r => r.uuid === R2B_UUID)!
      const result = await store.claim(leftover)

      expect(result).toEqual({ success: false, errorKey: 'alreadyClaimed' })
      expect(sign).not.toHaveBeenCalled()
    })
  })

  it('reclaims: the round-2 claim signs the round-2 uuid and completes the season', async () => {
    // Round 2 qualified — the state the second Claim button renders from.
    const infoBody = campaignBody({
      info: seasonTwo(),
      metas,
      claimed: [claimedR1()],
      qualified: [
        entryR2({
          is_qualified: true,
          expiration_timestamp: '2099-09-22T21:30:21.460Z',
        }),
      ],
      round2: {
        eligible: true,
        status: 'QUALIFIED',
        uuid: R2_UUID,
        parent_uuid: R1_UUID,
        expiration_timestamp: '2099-09-22T21:30:21.460Z',
        complete: false,
      },
    } as unknown as Partial<RwaInfoResponse>)

    // The claim answer per the API doc: both entries claimed, summary CLAIMED.
    const claimBody = {
      msg: 'ok',
      uuid: R2_UUID,
      claim: {},
      info: seasonTwo(),
      metas,
      qualified: [],
      disqualified: [],
      claimed: [
        claimedR1(),
        entryR2({
          is_qualified: true,
          status: 'CLAIMED',
          claim: { round: 2, reward: { round: 2 } },
        }),
      ],
      pending: [],
      round2: {
        eligible: true,
        status: 'CLAIMED',
        uuid: R2_UUID,
        parent_uuid: R1_UUID,
        complete: true,
      },
    }

    const fetchMock = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes('/claim') ? ok(claimBody) : ok(infoBody),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    await store.fetchInfo(ADDRESS)

    // The Claim button is offered again after the first claim...
    expect(store.status).toBe('earned')
    expect(store.isRoundTwoActive).toBe(true)

    const { useWalletStore } = await import('@/stores/walletStore')
    const walletStore = useWalletStore()
    // @ts-expect-error minimal signer stub for the claim path
    walletStore.wallet = {
      getAddress: async () => ADDRESS,
      SignMessage: async () => '0xsigned',
    }

    const result = await store.claim(store.activeReward!)
    expect(result.success).toBe(true)

    // ...and what it signs is the ROUND-2 uuid — never the round-1 one, never
    // parent_uuid.
    const claimCall = fetchMock.mock.calls.find(c =>
      String(c[0]).includes('/claim'),
    )!
    const { transaction } = JSON.parse(String(claimCall[1].body))
    expect(JSON.parse(atob(transaction))).toEqual({
      uuid: R2_UUID,
      platform: 'web',
    })

    // Season over: both rewards paid, nothing follows.
    expect(store.status).toBe('claimed')
    expect(store.round2Status).toBe('CLAIMED')
    expect(store.round2Summary?.complete).toBe(true)

    // The claim is reported for the round that was claimed.
    await nextTick()
    expect(
      vi.mocked(analytics.trackHoldRewardsClaimEvent),
    ).toHaveBeenLastCalledWith('Hold_Rewards_Claimed', { round: 2 })
  })
})

/**------------------------
 * Per-round reward amounts and hold lengths. The UI headlines the two rounds
 * together ("up to 25 USDC") and names each round's own amount, so it needs
 * all three labels regardless of which round is currently active.
 -------------------------*/
describe('holdingsStore — per-round amounts and hold lengths', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('labels each round from its own denominations, and both together', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.round1RewardAmountLabel).toBe('10 USDC')
    expect(store.round2RewardAmountLabel).toBe('1 USDC')
    expect(store.totalRewardAmountLabel).toBe('11 USDC')
  })

  it('exposes both hold lengths and their sum', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
      } as unknown as Partial<RwaInfoResponse>),
    )

    // Both come from the payload: `hold` for round 1, `round2` for round 2.
    expect(store.round1HoldDays).toBe(14)
    expect(store.round2HoldDays).toBe(5)
    expect(store.totalHoldDays).toBe(19)
    expect(store.hasRoundTwo).toBe(true)
  })

  // Round 2 is always stated in days. Round 1 is not, on staging.
  it.each([
    ['minutes', { amount: 5, unit: 'minutes' }, 5],
    ['hours', { amount: 48, unit: 'hours' }, 7],
  ] as const)(
    'adds the two holds in days when round 1 is stated in %s',
    async (_unit, hold, total) => {
      const store = await load(
        campaignBody({
          info: seasonTwo({ hold }),
          metas,
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.round2HoldDays).toBe(5)
      expect(store.totalHoldDays).toBe(total)
    },
  )

  it('reports a single-round season as having no second round', async () => {
    const store = await load(
      campaignBody({
        info: season({
          rounds: 1,
          hold: { amount: 14, unit: 'days' },
          rewards: [{ id: USDC_ETH, amount: '0x989680' }],
        }),
        metas,
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.hasRoundTwo).toBe(false)
    expect(store.round2HoldDays).toBeNull()
    expect(store.round2RewardAmountLabel).toBeNull()
    // With nothing to add, the "up to" total is just the one reward.
    expect(store.totalRewardAmountLabel).toBe('10 USDC')
    expect(store.totalHoldDays).toBe(14)
  })

  it('refuses to add rewards paid in different tokens', async () => {
    const DAI_ETH = 'crypto:1:0x6b175474e89094c44da98b954eedeac495271d0f'
    const store = await load(
      campaignBody({
        info: seasonTwo({
          round2: {
            days_to_hold: 5,
            days_to_claim: 14,
            rewards: [{ id: DAI_ETH, amount: '0xde0b6b3a7640000' }],
          },
        }),
        metas: [
          ...metas,
          {
            id: DAI_ETH,
            name: 'DAI',
            symbol: 'DAI',
            icon: '',
            crypto: {
              ids: ['1:0x6b175474e89094c44da98b954eedeac495271d0f'],
              decimals: [18],
              price: '1',
              market_data: { change: '0' },
            },
          },
        ],
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.round1RewardAmountLabel).toBe('10 USDC')
    expect(store.round2RewardAmountLabel).toBe('1 DAI')
    // "10 USDC + 1 DAI" is not a number — callers fall back to one round.
    expect(store.totalRewardAmountLabel).toBeNull()
  })

  it('stays null until the metas needed for decimals arrive', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.round1RewardAmountLabel).toBeNull()
    expect(store.round2RewardAmountLabel).toBeNull()
    expect(store.totalRewardAmountLabel).toBeNull()
  })

  it('takes decimals from the reward’s own chain, not the first listed', async () => {
    // One meta spanning both chains, with BSC (18) listed first — reading
    // index 0 for an Ethereum reward would render 10 USDC as a dust amount.
    const multiChainMeta = [
      {
        id: USDC_ETH,
        name: 'USDC',
        symbol: 'USDC',
        icon: '',
        crypto: {
          ids: [
            '56:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d',
            '1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
          ],
          decimals: [18, 6],
          price: '1',
          market_data: { change: '0' },
        },
      },
    ]
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas: multiChainMeta,
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.round1RewardAmountLabel).toBe('10 USDC')
    expect(store.round2RewardAmountLabel).toBe('1 USDC')
  })

  it('follows the active round for the shared label', async () => {
    const store = await load(
      campaignBody({
        info: seasonTwo(),
        metas,
        claimed: [claimedR1()],
        pending: [entryR2()],
        round2: {
          eligible: true,
          status: 'PENDING',
          uuid: R2_UUID,
          parent_uuid: R1_UUID,
          start_timestamp: '2026-09-08T21:25:21.460Z',
          qualification_timestamp: '2026-09-08T21:30:21.460Z',
          complete: false,
        },
      } as unknown as Partial<RwaInfoResponse>),
    )

    expect(store.isRoundTwoActive).toBe(true)
    // The active label switches, but each round's own label stays readable so
    // round-1 copy ("you claimed 10 USDC") survives into the bonus round.
    expect(store.rewardAmountLabel).toBe('1 USDC')
    expect(store.round1RewardAmountLabel).toBe('10 USDC')
    expect(store.round2RewardAmountLabel).toBe('1 USDC')
  })
})

describe('holdingsStore — claim failures that invalidate our snapshot', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const claimable = () =>
    campaignBody({
      info: seasonTwo(),
      metas,
      qualified: [
        entry({
          is_qualified: true,
          expiration_timestamp: '2099-01-01T00:00:00Z',
        }),
      ],
    } as unknown as Partial<RwaInfoResponse>)

  /** Fails the claim with `status`, then counts the `/info` re-reads. */
  const claimWith = async (status: number) => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes('/claim')
            ? fail(status, { msg: 'nope' })
            : ok(claimable()),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    const store = useHoldingsStore()
    await store.fetchInfo(ADDRESS)

    const { useWalletStore } = await import('@/stores/walletStore')
    const walletStore = useWalletStore()
    // @ts-expect-error minimal signer stub for the claim path
    walletStore.wallet = {
      getAddress: async () => ADDRESS,
      SignMessage: async () => '0xsigned',
    }

    const result = await store.claim(store.activeReward!)
    const infoCalls = fetchMock.mock.calls.filter(c =>
      String(c[0]).includes('/info'),
    ).length
    return { result, infoCalls }
  }

  it.each([
    [404, 'notClaimable'],
    [409, 'alreadyClaimed'],
    [410, 'windowClosed'],
    // A kill-switch mid-session: without a re-read the Claim button stays live
    // and the user keeps signing claims the server will not accept.
    [423, 'locked'],
  ])('re-reads /info after a %i and reports %s', async (status, errorKey) => {
    const { result, infoCalls } = await claimWith(status)
    expect(result).toEqual({ success: false, errorKey })
    // One for the initial load, one because the refusal invalidated it.
    expect(infoCalls).toBe(2)
  })

  it('leaves the snapshot alone for a failure that says nothing about it', async () => {
    const { result, infoCalls } = await claimWith(500)
    expect(result).toEqual({ success: false, errorKey: 'generic' })
    expect(infoCalls).toBe(1)
  })
})

/**------------------------
 * Season 3 (web). One round, and every rule is served: the hold length and
 * claim window as `{ amount, unit }`, the registration start, and the server's
 * own clock. Fixtures mirror the backend handoff.
 -------------------------*/
const USDC_BSC = 'crypto:56:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d'
const SEASON_START = '2026-12-10T13:00:00.000Z'

const seasonThree = (over: Partial<RwaInfoResponse['info']> = {}) =>
  season({
    now: '2026-12-12T15:00:00.000Z',
    season: 'web-season3',
    start: SEASON_START,
    end: '2027-01-10T13:00:00.000Z',
    rewards: [
      { id: USDC_ETH, amount: '0x989680' }, // 10 USDC @ 6 decimals
      { id: USDC_BSC, amount: '0x8ac7230489e80000' }, // 10 USDC @ 18 decimals
    ],
    qualification_value: '250.00',
    hold: { amount: 21, unit: 'days' },
    claim_window: { amount: 14, unit: 'days' },
    rounds: 1,
    under_review: false,
    is_available: true,
    ...over,
  })

/** Staging runs the same season on minutes and cents. */
const stagingSeason = (over: Partial<RwaInfoResponse['info']> = {}) =>
  seasonThree({
    qualification_value: '0.10',
    hold: { amount: 5, unit: 'minutes' },
    claim_window: { amount: 2, unit: 'hours' },
    rewards: [{ id: USDC_ETH, amount: '0x186a0' }], // 0.1 USDC @ 6 decimals
    ...over,
  })

/** One day before registration opens: no buy can register yet. */
const beforeStart = (over: Partial<RwaInfoResponse['info']> = {}) =>
  seasonThree({
    now: '2026-12-09T13:00:00.000Z',
    is_available: false,
    ...over,
  })

/** Answers the season-wide route and the address route separately. */
const routes = (handlers: { campaign: () => unknown; wallet: () => unknown }) =>
  vi
    .fn()
    .mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes('address')
          ? handlers.wallet()
          : handlers.campaign(),
      ),
    )

describe('holdingsStore — season 3 rules from the server', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(reportModuleError).mockClear()
    vi.mocked(analytics.setHoldCampaignStatus).mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('requests the web season 3 routes', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(ok(campaignBody({ info: seasonThree() })))
    vi.stubGlobal('fetch', fetchMock)

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()
    await store.fetchInfo(ADDRESS)

    const urls = fetchMock.mock.calls.map(call => String(call[0]))
    expect(urls).toEqual([
      `${configs.RWA_REWARDS_API}/info`,
      `${configs.RWA_REWARDS_API}/info?address=${ADDRESS}`,
    ])
    expect(configs.RWA_REWARDS_API).toMatch(/\/rwa-rewards\/web\/season3$/)
  })

  describe('hold length and claim window', () => {
    it('reads the production rules: 21 days to hold, 14 days to claim', async () => {
      const store = await load(campaignBody({ info: seasonThree(), metas }))

      expect(store.holdDuration).toEqual({ amount: 21, unit: 'days' })
      expect(store.holdDurationLabel).toBe('21 days')
      expect(store.claimWindowLabel).toBe('14 days')
      expect(store.qualificationAmount).toBe('250')
      expect(store.round1RewardAmountLabel).toBe('10 USDC')
    })

    it('reads the staging rules: 5 minutes to hold, 2 hours to claim', async () => {
      const store = await load(campaignBody({ info: stagingSeason(), metas }))

      expect(store.holdDuration).toEqual({ amount: 5, unit: 'minutes' })
      expect(store.holdDurationLabel).toBe('5 minutes')
      expect(store.claimWindowLabel).toBe('2 hours')
      // Cents keep both digits: "$0.10", not "$0.1".
      expect(store.qualificationAmount).toBe('0.10')
      expect(store.round1RewardAmountLabel).toBe('0.1 USDC')
    })

    it('uses the singular for one unit', async () => {
      const store = await load(
        campaignBody({
          info: seasonThree({ hold: { amount: 1, unit: 'hours' } }),
        }),
      )

      expect(store.holdDurationLabel).toBe('1 hour')
    })

    it('falls back to 21 and 14 days when the block has no usable value', async () => {
      const store = await load(
        campaignBody({
          info: seasonThree({
            hold: { amount: 0, unit: 'days' },
            claim_window: undefined,
          }),
        }),
      )

      expect(store.holdDuration).toEqual({ amount: 21, unit: 'days' })
      expect(store.holdDurationLabel).toBe('21 days')
      expect(store.claimWindowLabel).toBe('14 days')
    })

    it('shows the fallback before any response, never "undefined"', () => {
      const store = useHoldingsStore()

      expect(store.holdDurationLabel).toBe('21 days')
      expect(store.claimWindowLabel).toBe('14 days')
    })

    // What the tracker and the "Hold for …" title show: the hold of the round
    // the card is on. Season 3 has one round, so it is the season's own hold.
    it.each([
      ['production', seasonThree, { amount: 21, unit: 'days' }, '21 days'],
      ['staging', stagingSeason, { amount: 5, unit: 'minutes' }, '5 minutes'],
    ] as const)(
      'names the hold on the card with the %s rules',
      async (_label, rules, duration, label) => {
        const store = await load(campaignBody({ info: rules(), metas }))

        expect(store.activeHoldDuration).toEqual(duration)
        expect(store.activeHoldDurationLabel).toBe(label)
        expect(store.holdTotalDays).toBe(duration.amount)
      },
    )

    // Existing callers count chips and days off these two.
    it('feeds the hold amount to the round-1 day getters', async () => {
      const store = await load(campaignBody({ info: stagingSeason() }))

      expect(store.round1HoldDays).toBe(5)
      expect(store.holdTotalDays).toBe(5)
    })

    // The tracker repeats a chip this many times, so it has to be a whole
    // number, and not thousands of them. The label keeps what the server said.
    it.each([
      ['a part unit', { amount: 2.5, unit: 'hours' }, 3, '2.5 hours'],
      [
        'a week stated in minutes',
        { amount: 10_080, unit: 'minutes' },
        63,
        '10080 minutes',
      ],
    ] as const)(
      'keeps the chip count drawable for %s',
      async (_label, hold, chips, label) => {
        const store = await load(campaignBody({ info: seasonThree({ hold }) }))

        expect(store.holdTotalDays).toBe(chips)
        expect(store.holdDuration).toEqual(hold)
        expect(store.holdDurationLabel).toBe(label)
      },
    )

    it('has no second round', async () => {
      const store = await load(campaignBody({ info: seasonThree(), metas }))

      expect(store.hasRoundTwo).toBe(false)
      expect(store.round2HoldDays).toBeNull()
      expect(store.totalRewardAmountLabel).toBe('10 USDC')
    })
  })

  describe('before the season starts', () => {
    it('is notStarted for a visitor with no wallet', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(ok(campaignBody({ info: beforeStart() }))),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.status).toBe('notStarted')
      expect(store.isNotStarted).toBe(true)
      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
      // `is_available` is false before the start too; that is not a spent budget.
      expect(store.isCampaignFull).toBe(false)
    })

    // The address route answers 404 for a wallet with no entries, before the
    // start and once the budget is spent alike. The season-wide route is what
    // tells the two apart.
    it('is notStarted, not campaignFull, for a wallet the address route refuses', async () => {
      const fetchMock = routes({
        campaign: () => ok(campaignBody({ info: beforeStart() })),
        wallet: () => fail(404),
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notStarted')
      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
      expect(store.isCampaignFull).toBe(false)
      expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual([
        `${configs.RWA_REWARDS_API}/info?address=${ADDRESS}`,
        `${configs.RWA_REWARDS_API}/info`,
      ])
    })

    it('reports the new status to analytics, and nothing else new', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(ok(campaignBody({ info: beforeStart() }))),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      await Promise.resolve()

      expect(store.status).toBe('notStarted')
      expect(
        vi.mocked(analytics.setHoldCampaignStatus).mock.calls.map(c => c[0]),
      ).toEqual(['default', 'notStarted'])
    })

    it('counts a season block with no start as started', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            ok(campaignBody({ info: seasonThree({ start: undefined }) })),
          ),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isNotStarted).toBe(false)
      expect(store.isCampaignVisible).toBe(true)
    })

    // The browser clock is no judge of the start: only the server's is.
    it('compares the start with the server clock, not the browser clock', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-11T00:00:00.000Z'))
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(ok(campaignBody({ info: beforeStart() }))),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.status).toBe('notStarted')
    })
  })

  describe('with no season block', () => {
    it('shows nothing while the first load is pending', () => {
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))

      const store = useHoldingsStore()
      void store.fetchCampaignInfo()

      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
    })

    it('shows nothing when both routes refuse the region', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(fail(403, { msg: 'Forbidden' })),
      )

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.isCampaignVisible).toBe(false)
      expect(store.status).toBe('notEligible')
      expect(store.isRegionBlocked).toBe(true)
    })

    it('shows nothing when the network fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
    })
  })

  // The home page's static "Trade & Hold" offer, and the modal it opens, state
  // no rule of the season, so they need no season block: as in season 2 they
  // show while the switch is on. They wait for the first answer, and stay out
  // before a start the server has told us about.
  describe('listing the offer', () => {
    it('lists the offer while the first load is pending', () => {
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))

      const store = useHoldingsStore()
      void store.fetchCampaignInfo()

      expect(store.isCampaignListed).toBe(true)
      expect(store.isCampaignVisible).toBe(false)
    })

    it('lists the offer once a started season is in', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(ok(campaignBody({ info: seasonThree() }))),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isCampaignListed).toBe(true)
      expect(store.isCampaignVisible).toBe(true)
    })

    it('lists the offer for a visitor whose region the season refuses', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(fail(403, { msg: 'Forbidden' })),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isCampaignListed).toBe(true)
      // Nothing that states the season's rules or invites a trade comes with it.
      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
      expect(store.status).toBe('notEligible')
    })

    it('lists the offer for a connected wallet both routes refuse', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(fail(403, { msg: 'Forbidden' })),
      )

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.isCampaignListed).toBe(true)
      expect(store.isCampaignVisible).toBe(false)
    })

    it('lists the offer when the network fails', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isCampaignListed).toBe(true)
      expect(store.canRegisterTrade).toBe(false)
    })

    // The card states no rule of the season, so it does not wait for the
    // start. Everything that does state one, or invites a trade, still waits.
    it('lists the offer before the season starts, and nothing else of the campaign', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(ok(campaignBody({ info: beforeStart() }))),
      )

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      expect(store.isCampaignListed).toBe(true)
      expect(store.isCampaignVisible).toBe(false)
      expect(store.canRegisterTrade).toBe(false)
      expect(store.canEarnReward).toBe(false)
      expect(store.status).toBe('notStarted')
    })
  })

  describe('the season-wide fallback for a refused wallet', () => {
    it('reads a 404 after the start as a spent budget', async () => {
      vi.stubGlobal(
        'fetch',
        routes({
          campaign: () =>
            ok(campaignBody({ info: seasonThree({ is_available: false }) })),
          wallet: () => fail(404),
        }),
      )

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('campaignFull')
      expect(store.isCampaignVisible).toBe(true)
      expect(store.canRegisterTrade).toBe(false)
    })

    it('asks once per wallet, however often the address route refuses', async () => {
      const fetchMock = routes({
        campaign: () => fail(403, { msg: 'Forbidden' }),
        wallet: () => fail(403, { msg: 'Forbidden' }),
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      const seasonWide = fetchMock.mock.calls.filter(
        call => !String(call[0]).includes('address'),
      )
      expect(seasonWide).toHaveLength(1)
    })

    it('asks again after a network failure', async () => {
      let online = false
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (String(url).includes('address')) return Promise.resolve(fail(404))
        return online
          ? Promise.resolve(ok(campaignBody({ info: beforeStart() })))
          : Promise.reject(new Error('offline'))
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.isCampaignVisible).toBe(false)

      online = true
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notStarted')
    })

    it('asks again after a server error', async () => {
      let up = false
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        if (String(url).includes('address')) return Promise.resolve(fail(404))
        return Promise.resolve(
          up ? ok(campaignBody({ info: beforeStart() })) : fail(503),
        )
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.isCampaignVisible).toBe(false)

      up = true
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('notStarted')
    })

    it('does not ask when a season block is already held', async () => {
      const fetchMock = routes({
        campaign: () => ok(campaignBody({ info: seasonThree() })),
        wallet: () => fail(404),
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      fetchMock.mockClear()
      await store.fetchInfo(ADDRESS)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(String(fetchMock.mock.calls[0][0])).toContain('address')
    })

    it('leaves the wallet refusal in place', async () => {
      vi.stubGlobal(
        'fetch',
        routes({
          campaign: () => ok(campaignBody({ info: seasonThree() })),
          wallet: () => fail(423),
        }),
      )

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('temporarilyPaused')
      expect(store.canRegisterTrade).toBe(false)
    })
  })

  describe('when the start passes', () => {
    const NOW = new Date('2026-12-10T12:59:00.000Z')

    it('turns visible without a reload, on a fresh read of info', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      const fetchMock = vi.fn().mockResolvedValueOnce(
        ok(
          campaignBody({
            info: beforeStart({ now: NOW.toISOString() }),
          }),
        ),
      )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      expect(store.isCampaignVisible).toBe(false)

      fetchMock.mockResolvedValue(
        ok(
          campaignBody({
            info: seasonThree({ now: '2026-12-10T13:00:01.000Z' }),
          }),
        ),
      )
      await vi.advanceTimersByTimeAsync(61_000)

      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(store.isCampaignVisible).toBe(true)
      expect(store.status).toBe('default')
      expect(store.canRegisterTrade).toBe(true)
    })

    it('re-reads through the address route for a connected wallet', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      let started = false
      const fetchMock = vi.fn().mockImplementation((url: string) => {
        const withAddress = String(url).includes('address')
        if (!started) {
          return Promise.resolve(
            withAddress
              ? fail(404)
              : ok(
                  campaignBody({
                    info: beforeStart({ now: NOW.toISOString() }),
                  }),
                ),
          )
        }
        return Promise.resolve(
          ok(
            campaignBody({
              info: seasonThree({ now: '2026-12-10T13:00:01.000Z' }),
            }),
          ),
        )
      })
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.status).toBe('notStarted')
      fetchMock.mockClear()

      started = true
      await vi.advanceTimersByTimeAsync(61_000)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(String(fetchMock.mock.calls[0][0])).toContain('address')
      expect(store.status).toBe('default')
      expect(store.isCampaignVisible).toBe(true)
    })

    it('turns visible even when that read fails', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      const fetchMock = vi.fn().mockResolvedValueOnce(
        ok(
          campaignBody({
            info: beforeStart({ now: NOW.toISOString() }),
          }),
        ),
      )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()

      fetchMock.mockRejectedValue(new Error('offline'))
      await vi.advanceTimersByTimeAsync(61_000)

      expect(store.isNotStarted).toBe(false)
      expect(store.isCampaignVisible).toBe(true)
    })

    // A visitor with no wallet has no poll. Without another try, the block
    // from before the start would stand, and it says the season takes no
    // entries.
    describe('and the read at that moment fails', () => {
      const STARTED = '2026-12-10T13:00:08.000Z'
      const untilTheStart = async () => {
        vi.useFakeTimers()
        vi.setSystemTime(NOW)
        const fetchMock = vi.fn().mockResolvedValueOnce(
          ok(
            campaignBody({
              info: beforeStart({ now: NOW.toISOString() }),
            }),
          ),
        )
        vi.stubGlobal('fetch', fetchMock)
        const store = useHoldingsStore()
        await store.fetchCampaignInfo()
        fetchMock.mockClear()
        fetchMock.mockRejectedValue(new Error('offline'))
        await vi.advanceTimersByTimeAsync(60_000)
        return { store, fetchMock }
      }
      const started = () =>
        ok(campaignBody({ info: seasonThree({ now: STARTED }) }))

      it('asks again, each wait double the last, until it is answered', async () => {
        const { store, fetchMock } = await untilTheStart()
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(store.canRegisterTrade).toBe(false)

        await vi.advanceTimersByTimeAsync(1_000)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        await vi.advanceTimersByTimeAsync(2_000)
        expect(fetchMock).toHaveBeenCalledTimes(3)

        fetchMock.mockResolvedValue(started())
        await vi.advanceTimersByTimeAsync(4_000)
        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(store.canRegisterTrade).toBe(true)

        await vi.advanceTimersByTimeAsync(5 * 60_000)
        expect(fetchMock).toHaveBeenCalledTimes(4)
      })

      it('waits no longer between tries than the poll does', async () => {
        const { fetchMock } = await untilTheStart()

        // Tries 1, 2, 4, 8 and 16 seconds apart.
        await vi.advanceTimersByTimeAsync(31_000)
        expect(fetchMock).toHaveBeenCalledTimes(6)

        await vi.advanceTimersByTimeAsync(30_000)
        expect(fetchMock).toHaveBeenCalledTimes(7)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(fetchMock).toHaveBeenCalledTimes(8)
      })

      it('stops once any other read is answered', async () => {
        const { store, fetchMock } = await untilTheStart()

        fetchMock.mockResolvedValue(started())
        await store.fetchCampaignInfo()
        const reads = fetchMock.mock.calls.length
        await vi.advanceTimersByTimeAsync(5 * 60_000)

        expect(fetchMock).toHaveBeenCalledTimes(reads)
      })

      it('takes a refusal for an answer', async () => {
        const { fetchMock } = await untilTheStart()

        fetchMock.mockResolvedValue(fail(423))
        await vi.advanceTimersByTimeAsync(1_000)
        const reads = fetchMock.mock.calls.length
        await vi.advanceTimersByTimeAsync(5 * 60_000)

        expect(fetchMock).toHaveBeenCalledTimes(reads)
      })
    })

    it('sets one timer for the start, and none once the season has started', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
      const fetchMock = vi.fn().mockResolvedValue(
        ok(
          campaignBody({
            info: beforeStart({ now: NOW.toISOString() }),
          }),
        ),
      )
      vi.stubGlobal('fetch', fetchMock)

      const store = useHoldingsStore()
      const timersBefore = vi.getTimerCount()
      await store.fetchCampaignInfo()
      // A second answer replaces the timer instead of stacking another.
      await store.fetchCampaignInfo()
      expect(vi.getTimerCount()).toBe(timersBefore + 1)

      fetchMock.mockResolvedValue(
        ok(
          campaignBody({
            info: seasonThree({ now: '2026-12-10T13:00:01.000Z' }),
          }),
        ),
      )
      await store.fetchCampaignInfo()

      expect(vi.getTimerCount()).toBe(timersBefore)
    })
  })

  describe('deadlines by the server clock', () => {
    const qualifiedEntry = (expiration: string) =>
      entry({
        season: 'web-season3',
        is_qualified: true,
        qualification_timestamp: '2026-12-31T14:00:00.000Z',
        expiration_timestamp: expiration,
      })

    it('reads an entry past its deadline as expired while the browser clock is behind', async () => {
      vi.useFakeTimers()
      // The browser thinks it is still December; the server knows better.
      vi.setSystemTime(new Date('2026-12-20T00:00:00.000Z'))

      const store = await load(
        campaignBody({
          info: seasonThree({ now: '2027-01-20T00:00:00.000Z' }),
          qualified: [qualifiedEntry('2027-01-14T14:00:00.000Z')],
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('expired')
    })

    it('keeps an entry claimable while the browser clock is ahead', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2027-03-01T00:00:00.000Z'))

      const store = await load(
        campaignBody({
          info: seasonThree({ now: '2027-01-10T00:00:00.000Z' }),
          qualified: [qualifiedEntry('2027-01-14T14:00:00.000Z')],
        } as unknown as Partial<RwaInfoResponse>),
      )

      expect(store.status).toBe('earned')
    })

    it('ends the season by the server clock', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-20T00:00:00.000Z'))

      const store = await load(
        campaignBody({
          info: seasonThree({ now: '2027-01-10T13:00:01.000Z' }),
        }),
      )

      expect(store.isCampaignEnded).toBe(true)
      expect(store.status).toBe('campaignEnded')
      // Claims run on after the end, so the campaign stays on screen.
      expect(store.isCampaignVisible).toBe(true)
    })
  })

  describe('an unknown season (422)', () => {
    it('is reported once and shown as paused', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fail(422)))

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(store.status).toBe('temporarilyPaused')
      expect(store.canRegisterTrade).toBe(false)
      expect(reportModuleError).toHaveBeenCalledTimes(1)
    })

    it('reports nothing for the other refusals', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fail(423)))

      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      await store.fetchInfo(ADDRESS)

      expect(reportModuleError).not.toHaveBeenCalled()
    })
  })
})

/**------------------------
 * Registration. The client registers nothing: the Fusion proxy does it when
 * the order fills, and the entry shows up in `pending` a few seconds later.
 * What is left for the client is to look again after a fill, and to notice an
 * entry that was not there before.
 -------------------------*/
describe('holdingsStore — a buy the server registered', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const OTHER_ADDRESS = '0x2222222222222222222222222222222222222222'
  const RWA_TOKEN = '0xBE8e000000000000000000000000000000000001'

  const pendingEntry = (over: Record<string, unknown> = {}) =>
    entry({
      uuid: 'entry-new',
      season: 'web-season3',
      contract_address: RWA_TOKEN.toLowerCase(),
      ...over,
    })

  const body = (pending: unknown[] = [], info = seasonThree()) =>
    campaignBody({ info, pending } as unknown as Partial<RwaInfoResponse>)

  /** One answer per call, in order; the last one repeats. */
  const answers = (...bodies: unknown[]) => {
    const fetchMock = vi.fn()
    bodies.forEach((b, i) =>
      i === bodies.length - 1
        ? fetchMock.mockResolvedValue(b)
        : fetchMock.mockResolvedValueOnce(b),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  const spyOnToasts = async () => {
    const { useToastStore } = await import('@/stores/toastStore')
    return vi.spyOn(useToastStore(), 'addToastMessage')
  }

  const savedOrder = (over: Record<string, unknown> = {}) => ({
    hash: '0xorder',
    status: 'filled',
    fromAmount: '250',
    fromSymbol: 'USDC',
    fromDecimals: 6,
    fromTokenAddress: '0xa0b8',
    expectedToAmount: '1',
    toSymbol: 'AAL',
    toDecimals: 18,
    toTokenAddress: RWA_TOKEN,
    createdAt: 1,
    duration: 180,
    fills: [],
    chainId: 1,
    chainName: 'Ethereum',
    fromAddress: ADDRESS,
    ...over,
  })

  describe('refreshAfterFill', () => {
    it('reads info for the wallet about 10 seconds after the fill', async () => {
      vi.useFakeTimers()
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      fetchMock.mockClear()

      store.refreshAfterFill()
      await vi.advanceTimersByTimeAsync(9_000)
      expect(fetchMock).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(String(fetchMock.mock.calls[0][0])).toBe(
        `${configs.RWA_REWARDS_API}/info?address=${ADDRESS}`,
      )
    })

    it('reads once for two fills close together, 10 seconds after the last', async () => {
      vi.useFakeTimers()
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      fetchMock.mockClear()

      store.refreshAfterFill()
      await vi.advanceTimersByTimeAsync(4_000)
      store.refreshAfterFill()
      await vi.advanceTimersByTimeAsync(9_000)
      expect(fetchMock).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1_000)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('does nothing with no wallet', async () => {
      vi.useFakeTimers()
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      fetchMock.mockClear()

      store.refreshAfterFill()
      await vi.advanceTimersByTimeAsync(60_000)

      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('on a disconnect', () => {
    it('drops the read that was waiting on a fill', async () => {
      vi.useFakeTimers()
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()
      store.startPolling(ADDRESS)
      await vi.advanceTimersByTimeAsync(0)

      store.refreshAfterFill()
      store.stopPolling()
      fetchMock.mockClear()
      await vi.advanceTimersByTimeAsync(5 * 60_000)

      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('takes no answer that was still on its way', async () => {
      const late = deferred<ReturnType<typeof ok>>()
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(ok(body()))
        .mockReturnValueOnce(late.promise)
      vi.stubGlobal('fetch', fetchMock)
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)

      const read = store.fetchInfo(ADDRESS)
      store.stopPolling()
      late.resolve(ok(body([pendingEntry()])))
      await read

      expect(store.pending).toHaveLength(0)
      expect(toastSpy).not.toHaveBeenCalled()
      expect(store.isLoading).toBe(false)
    })

    it('reads as usual for the wallet that connects next', async () => {
      answers(ok(body()), ok(body([pendingEntry()])))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      store.stopPolling()

      await store.fetchInfo(ADDRESS)

      expect(store.pending).toHaveLength(1)
    })
  })

  // What the app calls when the wallet is disconnected: the store goes back
  // to answering for a visitor with no wallet.
  describe('when the wallet is cleared', () => {
    const withAddress = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls.filter(c => String(c[0]).includes('address'))
    const seasonWide = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls.filter(c => !String(c[0]).includes('address'))

    it('forgets the entries of the wallet that left and offers the season again', async () => {
      const fetchMock = answers(ok(body([pendingEntry()])), ok(body()))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.status).toBe('holding')
      expect(store.canEarnReward).toBe(false)

      store.clearWallet()

      expect(store.pending).toHaveLength(0)
      expect(store.hasReward).toBe(false)
      expect(store.isEntryUsed).toBe(false)
      expect(store.status).toBe('default')
      expect(store.canEarnReward).toBe(true)
      // The season is read again, with no address.
      await vi.waitFor(() => expect(seasonWide(fetchMock)).toHaveLength(1))
    })

    it('offers the season again when the wallet left before its answer came', async () => {
      const late = deferred<ReturnType<typeof ok>>()
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(ok(body()))
        .mockReturnValueOnce(late.promise)
        .mockResolvedValue(ok(body()))
      vi.stubGlobal('fetch', fetchMock)
      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      const read = store.fetchInfo(ADDRESS)
      expect(store.canEarnReward).toBe(false)

      store.clearWallet()
      expect(store.canEarnReward).toBe(true)

      // The answer about the wallet that left is not taken.
      late.resolve(ok(body([pendingEntry()])))
      await read
      await vi.waitFor(() => expect(store.isLoading).toBe(false))
      expect(store.pending).toHaveLength(0)
      expect(store.canEarnReward).toBe(true)
    })

    it('drops the refusal and the review of the wallet that left', async () => {
      answers(ok(body([], seasonThree({ under_review: true }))), ok(body()))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.isUnderReview).toBe(true)

      store.clearWallet()

      expect(store.isUnderReview).toBe(false)
      expect(store.isCampaignVisible).toBe(true)
    })

    it('does not carry a wallet refused for the season over to the visitor', async () => {
      const fetchMock = vi
        .fn()
        .mockImplementation((url: string) =>
          Promise.resolve(
            String(url).includes('address')
              ? fail(403, { msg: 'Address is banned' })
              : ok(body()),
          ),
        )
      vi.stubGlobal('fetch', fetchMock)
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      expect(store.status).toBe('notEligible')

      store.clearWallet()

      expect(store.status).toBe('default')
      expect(store.canEarnReward).toBe(true)
    })

    it('still makes the next wallet wait for its own answer', async () => {
      const fetchMock = answers(ok(body()), ok(body()))
      const store = useHoldingsStore()
      await store.fetchInfo(ADDRESS)
      store.clearWallet()
      await vi.waitFor(() => expect(seasonWide(fetchMock)).toHaveLength(1))
      fetchMock.mockReturnValue(new Promise(() => {}))

      void store.fetchInfo(OTHER_ADDRESS)

      expect(store.canEarnReward).toBe(false)
    })

    it('stops asking about the wallet that left', async () => {
      vi.useFakeTimers()
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()
      store.startPolling(ADDRESS)
      await vi.advanceTimersByTimeAsync(0)
      store.refreshAfterFill()

      store.clearWallet()
      fetchMock.mockClear()
      await vi.advanceTimersByTimeAsync(5 * 60_000)

      expect(withAddress(fetchMock)).toEqual([])
    })

    it('asks nothing while no wallet has been connected', async () => {
      const fetchMock = answers(ok(body()))
      const store = useHoldingsStore()

      store.clearWallet()
      await Promise.resolve()

      expect(fetchMock).not.toHaveBeenCalled()
      expect(store.canEarnReward).toBe(false)
    })
  })

  // The poll, the read after a fill and the re-read after a refused claim can
  // all be out for one wallet, and the network does not keep them in order.
  describe('two reads of one wallet answered out of order', () => {
    const twoReads = () => {
      const older = deferred<ReturnType<typeof ok>>()
      const newer = deferred<ReturnType<typeof ok>>()
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockReturnValueOnce(older.promise)
          .mockReturnValueOnce(newer.promise),
      )
      const store = useHoldingsStore()
      const first = store.fetchInfo(ADDRESS)
      const second = store.fetchInfo(ADDRESS)
      return { store, older, newer, first, second }
    }

    it('keeps the newer answer when the older one lands after it', async () => {
      const { store, older, newer, first, second } = twoReads()

      newer.resolve(ok(body([pendingEntry()])))
      await second
      older.resolve(ok(body()))
      await first

      expect(store.pending).toHaveLength(1)
      expect(store.status).toBe('holding')
    })

    it('keeps the newer answer when the older read was refused', async () => {
      const { store, older, newer, first, second } = twoReads()

      newer.resolve(ok(body([pendingEntry()])))
      await second
      older.resolve(fail(404))
      await first

      expect(store.pending).toHaveLength(1)
      expect(store.status).toBe('holding')
    })

    it('reports no error for an older read that fails after it', async () => {
      const { store, older, newer, first, second } = twoReads()

      newer.resolve(ok(body()))
      await second
      older.resolve(fail(500))
      await first

      expect(store.error).toBeNull()
    })

    it('takes both when they land in the order they were sent', async () => {
      const { store, older, newer, first, second } = twoReads()

      older.resolve(ok(body()))
      await first
      expect(store.pending).toHaveLength(0)

      newer.resolve(ok(body([pendingEntry()])))
      await second
      expect(store.pending).toHaveLength(1)
    })
  })

  describe('the "Trade registered" toast', () => {
    it('shows once for an entry that appears after the first load', async () => {
      answers(ok(body()), ok(body([pendingEntry()])))
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      expect(toastSpy).not.toHaveBeenCalled()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).toHaveBeenCalledTimes(1)
      expect(toastSpy.mock.calls[0][0].text).toBe(
        'Trade registered! Hold for 21 days to earn your reward.',
      )
    })

    // Staging holds for minutes; "Hold for 5 days" would be wrong there.
    it('states the hold in the unit the season uses', async () => {
      answers(
        ok(body([], stagingSeason())),
        ok(body([pendingEntry()], stagingSeason())),
      )
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).toHaveBeenCalledTimes(1)
      expect(toastSpy.mock.calls[0][0].text).toBe(
        'Trade registered! Hold for 5 minutes to earn your reward.',
      )
    })

    it('says nothing about entries that were there on the first load', async () => {
      answers(ok(body([pendingEntry()])))
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).not.toHaveBeenCalled()
    })

    it('says nothing on a wallet switch', async () => {
      answers(
        ok(body()),
        ok(body([pendingEntry({ address: OTHER_ADDRESS })])),
        ok(body()),
      )
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(OTHER_ADDRESS)
      // Back to the first wallet: what it holds is its baseline again.
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).not.toHaveBeenCalled()
    })

    // A wallet with no entries is refused with a 404 once the budget is spent
    // or before the start. That answer is a first load like any other.
    it('counts a refused first load as the baseline', async () => {
      answers(
        fail(404),
        ok(body([], beforeStart())),
        ok(body([pendingEntry()])),
      )
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).toHaveBeenCalledTimes(1)
    })

    // A pause or a refused region turns the wallet away without saying what
    // it holds. Its entries are still there when the refusal lifts, and they
    // are not news.
    it.each([
      ['a pause', 423, {}],
      ['a refused region', 403, { msg: 'Forbidden' }],
    ])(
      'does not take %s for a wallet with no entries',
      async (_label, status, refusal) => {
        answers(
          fail(status, refusal),
          // The season-wide read that a first refusal sets off.
          ok(body()),
          ok(body([pendingEntry()])),
          ok(body([pendingEntry(), pendingEntry({ uuid: 'entry-newer' })])),
        )
        const toastSpy = await spyOnToasts()
        const store = useHoldingsStore()

        await store.fetchInfo(ADDRESS)
        await store.fetchInfo(ADDRESS)
        expect(toastSpy).not.toHaveBeenCalled()

        // What comes after that first answer is still announced.
        await store.fetchInfo(ADDRESS)
        expect(toastSpy).toHaveBeenCalledTimes(1)
      },
    )

    it('waits for a first load that got an answer', async () => {
      answers(fail(500), ok(body([pendingEntry()])))
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).not.toHaveBeenCalled()
    })

    it('says nothing when an entry it knows moves between buckets', async () => {
      answers(
        ok(body([pendingEntry()])),
        ok(
          campaignBody({
            info: seasonThree(),
            qualified: [pendingEntry({ is_qualified: true })],
          } as unknown as Partial<RwaInfoResponse>),
        ),
      )
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).not.toHaveBeenCalled()
    })

    it('leaves a new second-round entry to the claim that opened it', async () => {
      answers(
        ok(body()),
        ok(body([entryR2({ uuid: 'round-two-entry' })], seasonTwo())),
      )
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      expect(toastSpy).not.toHaveBeenCalled()
    })
  })

  describe('the saved order', () => {
    it('is marked when it bought the new entry: same wallet, chain and token', async () => {
      const { useTradeOrdersStore } = await import('@/stores/tradeOrdersStore')
      const orders = useTradeOrdersStore()
      orders.addOrder(savedOrder({ hash: '0xother-chain', chainId: 56 }))
      orders.addOrder(
        savedOrder({ hash: '0xother-token', toTokenAddress: '0xdead' }),
      )
      orders.addOrder(savedOrder({ hash: '0xmatch' }))
      answers(ok(body()), ok(body([pendingEntry()])))
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      const marked = orders
        .getOrdersByAddress(ADDRESS)
        .filter(order => order.rewardRegistered)
        .map(order => order.hash)
      expect(marked).toEqual(['0xmatch'])
    })

    const markedOrders = async (...saved: Record<string, unknown>[]) => {
      const { useTradeOrdersStore } = await import('@/stores/tradeOrdersStore')
      const orders = useTradeOrdersStore()
      saved.forEach(order => orders.addOrder(savedOrder(order)))
      answers(ok(body()), ok(body([pendingEntry()])))
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      return orders
        .getOrdersByAddress(ADDRESS)
        .filter(order => order.rewardRegistered)
        .map(order => order.hash)
    }

    // An entry does not say which order bought it.
    it('is left alone when two filled orders could have bought the entry', async () => {
      expect(
        await markedOrders({ hash: '0xfirst' }, { hash: '0xsecond' }),
      ).toEqual([])
    })

    it('is left alone while it is still pending', async () => {
      expect(await markedOrders({ hash: '0xopen', status: 'pending' })).toEqual(
        [],
      )
    })

    it('is marked when the only other candidate is marked already', async () => {
      const marked = await markedOrders(
        { hash: '0xearlier', rewardRegistered: true },
        { hash: '0xlater' },
      )

      expect(marked).toContain('0xlater')
    })

    it('is left alone when no order matches', async () => {
      const { useTradeOrdersStore } = await import('@/stores/tradeOrdersStore')
      const orders = useTradeOrdersStore()
      orders.addOrder(savedOrder({ toTokenAddress: '0xdead' }))
      answers(ok(body()), ok(body([pendingEntry()])))
      const toastSpy = await spyOnToasts()
      const store = useHoldingsStore()

      await store.fetchInfo(ADDRESS)
      await store.fetchInfo(ADDRESS)

      // The entry is real either way, so the toast still shows.
      expect(toastSpy).toHaveBeenCalledTimes(1)
      expect(orders.getOrdersByAddress(ADDRESS)[0].rewardRegistered).toBeFalsy()
    })
  })

  // The response is outside data. A thin entry must not stop the state from
  // settling, whatever the toast and the order lookup make of it.
  it('settles the wallet state even for an entry with fields missing', async () => {
    // A 404 says the wallet holds nothing, so the thin entry is news.
    answers(fail(404), fail(404), ok(body([{ uuid: 'thin-entry' }])))
    const toastSpy = await spyOnToasts()
    const store = useHoldingsStore()

    await store.fetchInfo(ADDRESS)
    await store.fetchInfo(ADDRESS)

    expect(store.status).toBe('holding')
    expect(store.error).toBeNull()
    expect(toastSpy).toHaveBeenCalledTimes(1)
  })

  it('asks the server to register nothing', async () => {
    vi.useFakeTimers()
    const fetchMock = answers(ok(body()), ok(body([pendingEntry()])))
    const store = useHoldingsStore()

    await store.fetchInfo(ADDRESS)
    store.refreshAfterFill()
    await vi.advanceTimersByTimeAsync(10_000)

    expect(store.pending).toHaveLength(1)
    expect(
      fetchMock.mock.calls.some(call => String(call[0]).includes('register')),
    ).toBe(false)
    expect(store).not.toHaveProperty('register')
  })
})

/**------------------------
 * The Season 3 claim. The signed payload is season 2's, `{ uuid, platform }`;
 * the body gains the claiming `address`. A 409 is one of three errors, told
 * apart by its message.
 -------------------------*/
describe('holdingsStore — the season 3 claim', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // What the wallet reports: the same account as the entry, in checksum case.
  const SIGNER = '0x1111111111111111111111111111111111111111'.replace(
    /1{4}$/,
    '1AbC',
  )
  const ENTRY_ADDRESS = SIGNER.toLowerCase()

  const claimableEntry = () =>
    entry({
      uuid: 'entry-claimable',
      season: 'web-season3',
      address: ENTRY_ADDRESS,
      is_qualified: true,
      qualification_timestamp: '2026-12-11T14:00:00.000Z',
      expiration_timestamp: '2026-12-25T14:00:00.000Z',
    })

  const infoBody = () =>
    campaignBody({
      info: seasonThree(),
      metas,
      qualified: [claimableEntry()],
    } as unknown as Partial<RwaInfoResponse>)

  const claimedBody = () => ({
    ...campaignBody({
      info: seasonThree(),
      metas,
      claimed: [
        {
          ...claimableEntry(),
          status: 'CLAIMED',
          claim: {
            status: 'CLAIMED',
            claimed_timestamp: '2026-12-12T15:00:05.000Z',
            signer: ENTRY_ADDRESS,
            wallet_id: 'w',
            reward: {
              status: 'PENDING',
              chain: 'ETH',
              to: ENTRY_ADDRESS,
              attempts: 0,
            },
          },
        },
      ],
    } as unknown as Partial<RwaInfoResponse>),
    msg: 'ok',
    uuid: 'entry-claimable',
  })

  const connect = async (wallet: unknown) => {
    const { useWalletStore } = await import('@/stores/walletStore')
    const walletStore = useWalletStore()
    walletStore.walletAddress = ENTRY_ADDRESS
    // @ts-expect-error minimal signer stub for the claim path
    walletStore.wallet = wallet
  }

  const signer = (address = SIGNER) => ({
    getAddress: async () => address,
    SignMessage: vi.fn(async () => '0xsigned'),
  })

  /** Loads the claimable entry, then answers the claim with `claimAnswer`. */
  const setUp = async (claimAnswer: unknown, wallet: unknown = signer()) => {
    const fetchMock = vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes('/claim') ? claimAnswer : ok(infoBody()),
        ),
      )
    vi.stubGlobal('fetch', fetchMock)
    await connect(wallet)
    const store = useHoldingsStore()
    await store.fetchInfo(ENTRY_ADDRESS)
    const { useToastStore } = await import('@/stores/toastStore')
    const toastSpy = vi.spyOn(useToastStore(), 'addToastMessage')
    const claimCalls = () =>
      fetchMock.mock.calls.filter(c => String(c[0]).includes('/claim'))
    const infoCalls = () =>
      fetchMock.mock.calls.filter(c => String(c[0]).includes('/info'))
    return { store, toastSpy, claimCalls, infoCalls }
  }

  it('posts the address beside the season 2 payload and signature', async () => {
    const wallet = signer()
    const { store, claimCalls } = await setUp(ok(claimedBody()), wallet)

    const result = await store.claim(store.activeReward!)

    expect(result.success).toBe(true)
    expect(claimCalls()).toHaveLength(1)
    const [url, init] = claimCalls()[0]
    expect(String(url)).toBe(`${configs.RWA_REWARDS_API}/claim`)
    expect(init.method).toBe('POST')

    const sent = JSON.parse(String(init.body))
    expect(Object.keys(sent).sort()).toEqual([
      'address',
      'signature',
      'transaction',
    ])
    // The signer that was just checked against the entry.
    expect(sent.address).toBe(SIGNER)
    expect(sent.signature).toBe('0xsigned')
    expect(JSON.parse(atob(sent.transaction))).toEqual({
      uuid: 'entry-claimable',
      platform: 'web',
    })
    // The signature is over the base64 string itself.
    expect(wallet.SignMessage).toHaveBeenCalledWith({
      message: sent.transaction,
    })
  })

  it('moves the entry to claimed and says so, in the season 2 words', async () => {
    const { store, toastSpy } = await setUp(ok(claimedBody()))

    await store.claim(store.activeReward!)

    expect(store.status).toBe('claimed')
    expect(store.activeReward?.uuid).toBe('entry-claimable')
    expect(toastSpy).toHaveBeenCalledTimes(1)
    expect(toastSpy.mock.calls[0][0].text).toBe(
      'Reward claimed! Your 10 USDC is on its way.',
    )
  })

  describe('the claim event', () => {
    const claimEvents = () =>
      vi.mocked(analytics.trackHoldRewardsClaimEvent).mock.calls

    beforeEach(() => {
      vi.mocked(analytics.trackHoldRewardsClaimEvent).mockClear()
    })

    it('reports the claim when the status turns claimed', async () => {
      const { store } = await setUp(ok(claimedBody()))

      await store.claim(store.activeReward!)
      await nextTick()

      expect(store.status).toBe('claimed')
      expect(claimEvents()).toEqual([['Hold_Rewards_Claimed', { round: 1 }]])
    })

    // In a season with two rounds the round-1 claim opens the second one, and
    // the card goes from "earned" straight to "holding" on the new entry.
    it('reports a round-1 claim that opens the second round', async () => {
      const [paid] = claimedBody().claimed
      const opensRoundTwo = {
        ...campaignBody({
          info: seasonTwo(),
          metas,
          claimed: [paid],
          pending: [
            entryR2({ address: ENTRY_ADDRESS, parent_uuid: 'entry-claimable' }),
          ],
          round2: {
            eligible: true,
            status: 'PENDING',
            uuid: R2_UUID,
            parent_uuid: 'entry-claimable',
            complete: false,
          },
        } as unknown as Partial<RwaInfoResponse>),
        msg: 'ok',
        uuid: 'entry-claimable',
      }
      const { store } = await setUp(ok(opensRoundTwo))

      await store.claim(store.activeReward!)
      await nextTick()

      expect(store.status).toBe('holding')
      expect(store.activeReward?.uuid).toBe(R2_UUID)
      expect(claimEvents()).toEqual([['Hold_Rewards_Claimed', { round: 1 }]])
    })

    it('reports it once, however often the entries are read after', async () => {
      const { store } = await setUp(ok(claimedBody()))
      await store.claim(store.activeReward!)
      await nextTick()

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(claimedBody())))
      await store.fetchInfo(ENTRY_ADDRESS)
      await nextTick()

      expect(claimEvents()).toHaveLength(1)
    })

    it('says nothing for a wallet that had claimed before the page loaded', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(claimedBody())))
      await connect(signer())
      const store = useHoldingsStore()

      await store.fetchInfo(ENTRY_ADDRESS)
      await nextTick()

      expect(store.status).toBe('claimed')
      expect(claimEvents()).toEqual([])
    })

    it('says nothing when the wallet changes to one that has claimed', async () => {
      const { store } = await setUp(ok(claimedBody()))
      expect(store.status).toBe('earned')

      const other = '0x2222222222222222222222222222222222222222'
      const otherClaimed = campaignBody({
        info: seasonThree(),
        metas,
        claimed: [{ ...claimableEntry(), uuid: 'other-entry', address: other }],
      })
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(otherClaimed)))
      await store.fetchInfo(other)
      await nextTick()

      expect(store.status).toBe('claimed')
      expect(claimEvents()).toEqual([])
    })

    it('says nothing when the claim is refused', async () => {
      const { store } = await setUp(fail(409, { msg: 'Invalid payload' }))

      await store.claim(store.activeReward!)
      await nextTick()

      expect(claimEvents()).toEqual([])
    })
  })

  describe('a 409', () => {
    it.each([
      [
        'Invalid signature',
        'wrongAddress',
        'This reward was earned by a different address. Switch to that wallet to claim.',
      ],
      [
        'Invalid payload',
        'invalidRequest',
        "We couldn't process this claim. Please try again.",
      ],
      [
        'Already claimed',
        'alreadyClaimed',
        'This reward has already been claimed.',
      ],
    ])('"%s" reports %s', async (msg, errorKey, text) => {
      const { store, toastSpy, infoCalls } = await setUp(fail(409, { msg }))

      const result = await store.claim(store.activeReward!)

      expect(result).toEqual({ success: false, errorKey })
      expect(toastSpy.mock.calls[0][0].text).toBe(text)
      // One for the initial load, one because the refusal invalidated it.
      expect(infoCalls()).toHaveLength(2)
    })

    it('reads the message whatever its case', async () => {
      const { store } = await setUp(fail(409, { msg: 'INVALID SIGNATURE' }))

      expect(await store.claim(store.activeReward!)).toEqual({
        success: false,
        errorKey: 'wrongAddress',
      })
    })

    it.each([
      ['an unknown message', fail(409, { msg: 'Conflict' })],
      ['no message', fail(409, {})],
      [
        'a body that is not JSON',
        {
          ok: false,
          status: 409,
          json: async () => {
            throw new Error('not json')
          },
        },
      ],
    ])('with %s falls back to already claimed', async (_label, answer) => {
      const { store } = await setUp(answer)

      expect(await store.claim(store.activeReward!)).toEqual({
        success: false,
        errorKey: 'alreadyClaimed',
      })
    })
  })

  describe('the guards from season 2', () => {
    it('sends a watch-only address to connect a wallet', async () => {
      const { store, claimCalls } = await setUp(ok(claimedBody()), null)

      const result = await store.claim(store.activeReward!)

      expect(result).toEqual({ success: false, errorKey: 'walletMissing' })
      expect(claimCalls()).toHaveLength(0)
    })

    it('refuses a signer other than the entry owner before asking for a signature', async () => {
      const wallet = signer('0x9999999999999999999999999999999999999999')
      const { store, claimCalls } = await setUp(ok(claimedBody()), wallet)

      const result = await store.claim(store.activeReward!)

      expect(result).toEqual({ success: false, errorKey: 'wrongAddress' })
      expect(wallet.SignMessage).not.toHaveBeenCalled()
      expect(claimCalls()).toHaveLength(0)
    })

    it('posts nothing when the signature is rejected', async () => {
      const wallet = {
        getAddress: async () => SIGNER,
        SignMessage: vi.fn(async () => {
          throw new Error('rejected')
        }),
      }
      const { store, claimCalls } = await setUp(ok(claimedBody()), wallet)

      const result = await store.claim(store.activeReward!)

      expect(result).toEqual({ success: false, errorKey: 'signatureFailed' })
      expect(claimCalls()).toHaveLength(0)
    })
  })
})

/**------------------------
 * One reward per wallet. Season 3 registers one entry for a wallet: an entry
 * that is holding, has qualified (claimed in time or not) or has been paid is
 * the wallet's only one. Only a disqualified entry leaves room for another buy.
 -------------------------*/
describe('holdingsStore — one reward per wallet', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  type Buckets = Partial<
    Record<'pending' | 'qualified' | 'claimed' | 'disqualified', unknown[]>
  >
  const walletWith = (buckets: Buckets, info = seasonThree()) =>
    campaignBody({
      info,
      metas,
      ...buckets,
    } as unknown as Partial<RwaInfoResponse>)

  const seasonThreeEntry = (over: Record<string, unknown> = {}) =>
    entry({ season: 'web-season3', ...over })
  // The fixture's server clock reads 2026-12-12T15:00Z.
  const claimable = () =>
    seasonThreeEntry({
      is_qualified: true,
      expiration_timestamp: '2027-01-15T00:00:00.000Z',
    })
  const windowClosed = () =>
    seasonThreeEntry({
      is_qualified: true,
      expiration_timestamp: '2026-12-11T00:00:00.000Z',
    })
  const paid = () => seasonThreeEntry({ is_qualified: true, status: 'CLAIMED' })
  const soldEarly = (over: Record<string, unknown> = {}) =>
    seasonThreeEntry({
      is_disqualified: true,
      disqualified_reason: 'sold_off_no_balance',
      ...over,
    })

  it('offers the reward to a wallet with no entry', async () => {
    const store = await load(walletWith({}))

    expect(store.isEntryUsed).toBe(false)
    expect(store.canEarnReward).toBe(true)
    expect(store.canRetryTrade).toBe(true)
  })

  // Between asking about a wallet and the answer, what the store holds is the
  // season alone, or the wallet that was selected before.
  describe('a wallet the server has not answered about yet', () => {
    const OTHER = '0x2222222222222222222222222222222222222222'
    const holding = () => walletWith({ pending: [seasonThreeEntry()] })

    /** A visitor with the season loaded, then the next answers in order. */
    const visitorThen = async (...next: unknown[]) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(ok(campaignBody({ info: seasonThree(), metas })))
      next.forEach(answer => fetchMock.mockReturnValueOnce(answer))
      vi.stubGlobal('fetch', fetchMock)
      const store = useHoldingsStore()
      await store.fetchCampaignInfo()
      return store
    }

    it('offers the season to a visitor with no wallet', async () => {
      const store = await visitorThen()

      expect(store.canEarnReward).toBe(true)
    })

    it('offers nothing to a wallet that just connected, until its answer is in', async () => {
      const answer = deferred<ReturnType<typeof ok>>()
      const store = await visitorThen(answer.promise)

      const read = store.fetchInfo(ADDRESS)
      expect(store.canEarnReward).toBe(false)

      answer.resolve(ok(walletWith({})))
      await read
      expect(store.canEarnReward).toBe(true)
    })

    it('does not offer a wallet what the one before it could earn', async () => {
      const answer = deferred<ReturnType<typeof ok>>()
      const store = await load(walletWith({}))
      expect(store.canEarnReward).toBe(true)
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(answer.promise))

      const read = store.fetchInfo(OTHER)
      expect(store.canEarnReward).toBe(false)

      answer.resolve(ok(holding()))
      await read
      expect(store.canEarnReward).toBe(false)
    })

    it('keeps waiting when the read about the new wallet fails in passing', async () => {
      const store = await visitorThen(
        Promise.resolve(fail(503)),
        Promise.resolve(ok(walletWith({}))),
      )

      await store.fetchInfo(ADDRESS)
      expect(store.canEarnReward).toBe(false)

      await store.fetchInfo(ADDRESS)
      expect(store.canEarnReward).toBe(true)
    })

    it('goes on offering while the same wallet is read again', async () => {
      const store = await load(walletWith({}))
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))

      void store.fetchInfo(ADDRESS)

      expect(store.canEarnReward).toBe(true)
    })
  })

  it.each<[string, Buckets, string]>([
    ['holding', { pending: [seasonThreeEntry()] }, 'holding'],
    ['waiting to be claimed', { qualified: [claimable()] }, 'earned'],
    ['past its claim window', { qualified: [windowClosed()] }, 'expired'],
    ['paid', { claimed: [paid()] }, 'claimed'],
  ])(
    'does not offer it again while the entry is %s',
    async (_label, buckets, status) => {
      const store = await load(walletWith(buckets))

      expect(store.status).toBe(status)
      // The season itself still takes entries, from other wallets.
      expect(store.canRegisterTrade).toBe(true)
      expect(store.isEntryUsed).toBe(true)
      expect(store.canEarnReward).toBe(false)
      expect(store.canRetryTrade).toBe(false)
    },
  )

  it('offers it again after a hold that was broken', async () => {
    const store = await load(walletWith({ disqualified: [soldEarly()] }))

    expect(store.status).toBe('lost')
    expect(store.isEntryUsed).toBe(false)
    expect(store.canEarnReward).toBe(true)
    expect(store.canRetryTrade).toBe(true)
  })

  it('does not offer it when a second buy is already holding', async () => {
    const store = await load(
      walletWith({
        disqualified: [soldEarly()],
        pending: [seasonThreeEntry({ uuid: 'second-try' })],
      }),
    )

    expect(store.status).toBe('holding')
    expect(store.canEarnReward).toBe(false)
  })

  it.each<[string, Buckets]>([
    ['a paid entry', { claimed: [paid()] }],
    ['an entry past its claim window', { qualified: [windowClosed()] }],
  ])('still counts %s the user has hidden', async (_label, buckets) => {
    const store = await load(walletWith(buckets))
    store.dismissOffer()

    // Hidden entries are out of the card, which shows the offer state again.
    expect(store.status).toBe('default')
    expect(store.canRegisterTrade).toBe(true)
    expect(store.isEntryUsed).toBe(true)
    expect(store.canEarnReward).toBe(false)
    expect(store.canRetryTrade).toBe(false)
  })

  it.each<[string, Partial<RwaInfoResponse['info']>]>([
    ['the budget is spent', { is_available: false }],
    ['the wallet is under review', { under_review: true }],
    ['registration has ended', { now: '2027-01-11T00:00:00.000Z' }],
    ['registration has not started', { now: '2026-12-09T13:00:00.000Z' }],
  ])('offers nothing when %s', async (_label, over) => {
    const store = await load(walletWith({}, seasonThree(over)))

    expect(store.isEntryUsed).toBe(false)
    expect(store.canEarnReward).toBe(false)
    expect(store.canRetryTrade).toBe(false)
  })

  it('offers nothing after a broken hold once the budget is spent', async () => {
    const store = await load(
      walletWith(
        { disqualified: [soldEarly()] },
        seasonThree({ is_available: false }),
      ),
    )

    expect(store.status).toBe('lost')
    expect(store.canEarnReward).toBe(false)
  })
})

describe('holdingsStore — campaign API switched on', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  // Nothing may invite a trade on rules the app has not been told yet: the
  // season block is what says the season has started.
  it('invites no trade until the season block arrives', () => {
    const store = useHoldingsStore()

    expect(store.status).toBe('default')
    expect(store.isCampaignVisible).toBe(false)
    expect(store.canRegisterTrade).toBe(false)
  })

  it('is open to trades once a started season is in', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(campaignBody())))

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.status).toBe('default')
    expect(store.isCampaignVisible).toBe(true)
    expect(store.canRegisterTrade).toBe(true)
  })
})

// The backend's rule: every buy of a tradable asset is registered right after
// its order is submitted, on the web path, and has 15 minutes from then to fill.
describe('holdingsStore — registering a buy', () => {
  const ORDER = '0xorderhash'
  const REGISTER_URL = `${configs.RWA_REWARDS_API}/register?hash=${ORDER}&chainId=56`

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.mocked(reportModuleError).mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('asks the web season route with the order hash and chain, and no platform header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({ msg: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)

    const taken = await useHoldingsStore().registerBuy(ORDER, 56)

    expect(taken).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(REGISTER_URL)
    // Only the deadline goes with it: a GET, and no header of ours.
    expect(Object.keys(init)).toEqual(['signal'])
    expect(REGISTER_URL).toContain('/rwa-rewards/web/season3/register?')
  })

  it.each([403, 404, 422, 423])(
    'takes a %i as the answer and does not ask again',
    async status => {
      vi.useFakeTimers()
      const fetchMock = vi.fn().mockResolvedValue(fail(status))
      vi.stubGlobal('fetch', fetchMock)

      const taken = await useHoldingsStore().registerBuy(ORDER, 56)
      await vi.advanceTimersByTimeAsync(60_000)

      expect(taken).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(reportModuleError).not.toHaveBeenCalled()
    },
  )

  it('asks again when the server did not answer, until it does', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(fail(503))
      .mockResolvedValue(ok({ msg: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)

    const registering = useHoldingsStore().registerBuy(ORDER, 56)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await registering).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(reportModuleError).not.toHaveBeenCalled()
  })

  // A request the server never answers: it only ends when its signal aborts.
  const stalled = (_url: string, init: RequestInit) =>
    new Promise<never>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      )
    })

  it('gives a request that is never answered a deadline, then asks again', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(stalled)
      .mockResolvedValue(ok({ msg: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)

    const registering = useHoldingsStore().registerBuy(ORDER, 56)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await registering).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(reportModuleError).not.toHaveBeenCalled()
  })

  it('gives up inside a minute when no request is ever answered, and reports it', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockImplementation(stalled)
    vi.stubGlobal('fetch', fetchMock)
    let taken: boolean | undefined

    void useHoldingsStore()
      .registerBuy(ORDER, 56)
      .then(result => {
        taken = result
      })
    await vi.advanceTimersByTimeAsync(60_000)

    expect(taken).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(reportModuleError).toHaveBeenCalledTimes(1)
    expect(
      vi.mocked(reportModuleError).mock.calls[0][0].error.message,
    ).toContain('timeout')
  })

  it('gives up inside a minute and reports a buy that could not be registered', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    const registering = useHoldingsStore().registerBuy(ORDER, 56)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(await registering).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(reportModuleError).toHaveBeenCalledTimes(1)
  })
})

describe('holdingsStore — campaign API switched off', () => {
  beforeEach(() => {
    configs.RWA_REWARDS_API_ENABLED = false
    localStorage.clear()
    setActivePinia(createPinia())
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** An API that would answer, so a request that slips through is seen. */
  const api = () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(walletBody()))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  const connectWallet = async (wallet: unknown = null) => {
    const { useWalletStore } = await import('@/stores/walletStore')
    const walletStore = useWalletStore()
    walletStore.walletAddress = ADDRESS
    // @ts-expect-error minimal signer stub for the claim path
    walletStore.wallet = wallet
  }

  it('makes no request for the season', async () => {
    const fetchMock = api()

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.isLoading).toBe(false)
  })

  it('lists no offer on the home page', async () => {
    api()

    const store = useHoldingsStore()
    await store.fetchCampaignInfo()

    expect(store.isCampaignListed).toBe(false)
    expect(store.isCampaignVisible).toBe(false)
  })

  it('makes no request for a wallet', async () => {
    const fetchMock = api()

    const store = useHoldingsStore()
    await store.fetchInfo(ADDRESS)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(store.isLoading).toBe(false)
  })

  it('polls nothing for a connected wallet', async () => {
    vi.useFakeTimers()
    const fetchMock = api()

    useHoldingsStore().startPolling(ADDRESS)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('schedules no read after a fill', async () => {
    vi.useFakeTimers()
    const fetchMock = api()
    await connectWallet()

    const store = useHoldingsStore()
    const timersBefore = vi.getTimerCount()
    store.refreshAfterFill()

    expect(vi.getTimerCount()).toBe(timersBefore)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('registers no buy', async () => {
    const fetchMock = api()

    expect(await useHoldingsStore().registerBuy('0xorderhash', 1)).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a claim before the wallet is asked to sign', async () => {
    const fetchMock = api()
    const SignMessage = vi.fn(async () => '0xsigned')
    await connectWallet({ getAddress: async () => ADDRESS, SignMessage })

    const result = await useHoldingsStore().claim(
      entry({ is_qualified: true }) as unknown as RwaRewardItem,
    )

    expect(result).toEqual({ success: false, errorKey: 'locked' })
    expect(SignMessage).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('presents the campaign as temporarily paused', () => {
    api()

    expect(useHoldingsStore().status).toBe('temporarilyPaused')
  })

  // The promo, "Trade again" and the trade confirmation banner all check
  // these before promising a reward for a trade nobody would register.
  it('invites no trade', () => {
    api()

    const store = useHoldingsStore()

    expect(store.canRegisterTrade).toBe(false)
    expect(store.canRetryTrade).toBe(false)
  })
})
