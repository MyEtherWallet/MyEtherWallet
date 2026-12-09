import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { reactive, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import i18n from '@/i18n'
import configs from '@/configs'
import type { RwaInfoResponse } from '@/mew_api/schemaRwaRewards'

// ---------------------------------------------------------------------------
// The dialog is tested against the real holdings store and the real
// announcement store: what it waits for is their state. Only the edges are
// doubles: the wallet, the region check, the trade rewards rule, the router
// and analytics.
// ---------------------------------------------------------------------------
const { trackHoldRewardsBannerEvent, trackRewardsAndOffersEvent } = vi.hoisted(
  () => ({
    trackHoldRewardsBannerEvent: vi.fn(),
    trackRewardsAndOffersEvent: vi.fn(),
  }),
)
vi.mock('@/analytics', () => ({
  analytics: {
    setHoldCampaignStatus: vi.fn(),
    trackHoldRewardsBannerEvent,
    trackRewardsAndOffersEvent,
  },
  HoldRewardsBannerEvent: {
    MODAL_SHOWN: 'Hold_Rewards_Banner_Shown',
    MODAL_DISMISSED: 'Hold_Rewards_Banner_Dismissed',
  },
  RerwadsAndOffersEvent: {
    CLICKED_MORE_INFO: 'Clicked_Reward_Offer_More_Info',
  },
}))
vi.mock('@/utils/reportModuleError', () => ({ reportModuleError: vi.fn() }))

// The real wallet store pulls in the hw-wallet chain.
const isWalletUnlocked = ref(false)
vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref: r } = await import('vue')
  return {
    useWalletStore: defineStore('wallet', () => ({
      wallet: r(null),
      walletAddress: r(''),
      isWalletUnlocked,
    })),
  }
})

// The region check: `isTradingAllowedInRegion` is true only once the check
// has answered, and answered "allowed".
const isTradingAllowedInRegion = ref(true)
const fetchTradingRestriction = vi.fn(() => Promise.resolve(false))
vi.mock('@/stores/globalStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useGlobalStore: defineStore('globalStore', () => ({
      isTradingAllowedInRegion,
      fetchTradingRestriction,
    })),
  }
})

// The weekly trade reward of the trade rewards rule, as the store serves it.
const rewardAmount = ref('5')
vi.mock('@/stores/rewardsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useRewardsStore: defineStore('rewards', () => ({ rewardAmount })),
  }
})

// Overlay routes (access, create) carry `meta.walletFlow`.
const route = reactive<{ meta: { walletFlow?: string } }>({ meta: {} })
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ isReady: () => Promise.resolve() }),
}))

const { useHoldingsStore } = await import('@/stores/holdingsStore')
const { useRwaAnnouncementStore } =
  await import('@/stores/rwaAnnouncementStore')
const { default: RwaAnnouncementDialog } =
  await import('@/modules/rwa_rewards/RwaAnnouncementDialog.vue')

const ADDRESS = '0x1111111111111111111111111111111111111111'
const USDC_ETH = 'crypto:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const SEEN_KEY = 'mew-rwa-announcement-seen'
const CLOSED_AT_KEY = 'mew-rwa-announcement-closed-at'
const SEASON_KEY = 'mew-rwa-announcement-season'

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

type Season = NonNullable<RwaInfoResponse['info']>
/** The season block of the backend handoff, two days into registration. */
const seasonThree = (over: Partial<Season> = {}) => ({
  now: '2026-12-12T15:00:00.000Z',
  season: 'web-season3',
  start: '2026-12-10T13:00:00.000Z',
  end: '2027-01-10T13:00:00.000Z',
  rewards: [{ id: USDC_ETH, amount: '0x989680' }], // 10 USDC @ 6 decimals
  qualification_value: '250.00',
  hold: { amount: 21, unit: 'days' },
  claim_window: { amount: 14, unit: 'days' },
  rounds: 1,
  under_review: false,
  is_available: true,
  ...over,
})
/** Staging runs the same season on minutes and cents. */
const stagingSeason = () =>
  seasonThree({
    qualification_value: '0.10',
    hold: { amount: 5, unit: 'minutes' },
    rewards: [{ id: USDC_ETH, amount: '0x186a0' }], // 0.1 USDC @ 6 decimals
  })
/** One day before registration opens. */
const beforeStart = () =>
  seasonThree({ now: '2026-12-09T13:00:00.000Z', is_available: false })

const body = (info: unknown, buckets: Record<string, unknown[]> = {}) =>
  ({
    info,
    metas,
    qualified: [],
    disqualified: [],
    claimed: [],
    pending: [],
    ...buckets,
  }) as unknown as RwaInfoResponse

const serve = (response: RwaInfoResponse) =>
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => response,
    }),
  )

/** The season block arrives, as it does on app load. */
const loadSeason = async (info: unknown = seasonThree()) => {
  serve(body(info))
  await useHoldingsStore().fetchCampaignInfo()
  await flushPromises()
}
/** A wallet's own entries arrive, as they do once it is connected. */
const loadWallet = async (
  buckets: Record<string, unknown[]>,
  info: unknown = seasonThree(),
) => {
  serve(body(info, buckets))
  await useHoldingsStore().fetchInfo(ADDRESS)
  await flushPromises()
}

const AppModalStub = {
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['update:modelValue'],
  template: `<div v-if="modelValue" data-test="announcement">
    <button data-test="dismiss" @click="$emit('update:modelValue', false)" />
    <slot />
  </div>`,
}

let mounted: ReturnType<typeof mount>[] = []
const mountDialog = async () => {
  const w = mount(RwaAnnouncementDialog, {
    global: {
      plugins: [i18n],
      directives: { ripple: {} },
      stubs: { AppModal: AppModalStub },
    },
  })
  mounted.push(w)
  await flushPromises()
  return w
}
const isShown = (w: ReturnType<typeof mount>) =>
  w.find('[data-test="announcement"]').exists()
const flat = (w: ReturnType<typeof mount>) => w.text().replace(/\s+/g, ' ')
/** The announcement's sentences as the English locale file has them today. */
const copy = (key: string, named: Record<string, string> = {}) =>
  i18n.global.t(`rwaRewards.${key}`, named).replace(/\s+/g, ' ')
const shownEvents = () =>
  trackHoldRewardsBannerEvent.mock.calls.filter(
    call => call[0] === 'Hold_Rewards_Banner_Shown',
  )

describe('RwaAnnouncementDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    configs.RWA_REWARDS_API_ENABLED = true
    isWalletUnlocked.value = false
    isTradingAllowedInRegion.value = true
    rewardAmount.value = '5'
    route.meta = {}
  })
  afterEach(() => {
    mounted.forEach(w => w.unmount())
    mounted = []
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('when it opens', () => {
    it('opens once the season block arrives, after it was mounted', async () => {
      const dialog = await mountDialog()
      expect(isShown(dialog)).toBe(false)

      await loadSeason()

      expect(isShown(dialog)).toBe(true)
      expect(shownEvents()).toHaveLength(1)
    })

    it('opens at once when the season block is already in', async () => {
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(true)
    })

    it('states the production offer: 10 USDC to hold, 5 a week to trade', async () => {
      await loadSeason()
      const text = flat(await mountDialog())

      expect(text).toContain(copy('announcement_title'))
      expect(text).toContain(
        copy('announcement_desc', { amount: '10 USDC', tradeAmount: '5' }),
      )
      expect(text).toContain('10 USDC')
    })

    it('states the amounts the servers send, not fixed ones', async () => {
      rewardAmount.value = '2'
      await loadSeason(stagingSeason())
      const text = flat(await mountDialog())

      expect(text).toContain(
        copy('announcement_desc', { amount: '0.1 USDC', tradeAmount: '2' }),
      )
      expect(text).toContain('0.1 USDC')
      expect(text).not.toContain('10 USDC')
    })

    // The season 2 announcement set this flag for good.
    it('opens for a browser that saw the season 2 announcement', async () => {
      localStorage.setItem(SEEN_KEY, 'true')
      localStorage.setItem(CLOSED_AT_KEY, '1700000000000')
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(true)
    })

    it('waits for the region check to answer', async () => {
      isTradingAllowedInRegion.value = false
      await loadSeason()
      const dialog = await mountDialog()
      expect(isShown(dialog)).toBe(false)
      expect(fetchTradingRestriction).toHaveBeenCalled()

      isTradingAllowedInRegion.value = true
      await flushPromises()

      expect(isShown(dialog)).toBe(true)
    })

    it('opens for a wallet whose only entry was a broken hold', async () => {
      await loadWallet({
        disqualified: [{ uuid: 'entry-1', address: ADDRESS, round: 1 }],
      })

      expect(isShown(await mountDialog())).toBe(true)
    })
  })

  describe('when it stays closed', () => {
    it('stays closed before the season starts', async () => {
      await loadSeason(beforeStart())

      expect(isShown(await mountDialog())).toBe(false)
      expect(useRwaAnnouncementStore().seenSeason).toBe('')
    })

    it('stays closed while the campaign is switched off', async () => {
      configs.RWA_REWARDS_API_ENABLED = false
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(false)
    })

    it('stays closed where trading is restricted', async () => {
      isTradingAllowedInRegion.value = false
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(false)
      expect(shownEvents()).toHaveLength(0)
    })

    it.each([
      ['is holding', { pending: [{ uuid: 'entry-1', address: ADDRESS }] }],
      ['has qualified', { qualified: [{ uuid: 'entry-1', address: ADDRESS }] }],
      ['was paid', { claimed: [{ uuid: 'entry-1', address: ADDRESS }] }],
    ])('stays closed for a wallet whose entry %s', async (_label, buckets) => {
      await loadWallet(buckets)

      expect(isShown(await mountDialog())).toBe(false)
    })

    it('stays closed once the budget is spent', async () => {
      await loadSeason(seasonThree({ is_available: false }))

      expect(isShown(await mountDialog())).toBe(false)
    })

    it('stays closed in a browser that was shown this season', async () => {
      localStorage.setItem(SEASON_KEY, 'web-season3')
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(false)
    })

    it('stays closed when the season block names no season', async () => {
      await loadSeason(seasonThree({ season: undefined }))

      expect(isShown(await mountDialog())).toBe(false)
    })
  })

  describe('once per season, once per page load', () => {
    it('remembers the season it was shown for', async () => {
      await loadSeason()
      await mountDialog()

      const announcement = useRwaAnnouncementStore()
      expect(announcement.seenSeason).toBe('web-season3')
      expect(localStorage.getItem(SEASON_KEY)).toBe('web-season3')
      // The flag the weekend-trading follow-ups read is still written.
      expect(announcement.modalSeen).toBe(true)
    })

    it('opens again for the season after this one', async () => {
      localStorage.setItem(SEASON_KEY, 'web-season3')
      await loadSeason(seasonThree({ season: 'web-season4' }))

      expect(isShown(await mountDialog())).toBe(true)
      expect(localStorage.getItem(SEASON_KEY)).toBe('web-season4')
    })

    it('does not open twice in one page load', async () => {
      await loadSeason()
      const dialog = await mountDialog()
      await dialog.get('[data-test="dismiss"]').trigger('click')
      expect(isShown(dialog)).toBe(false)

      // A different season id is unseen, but this page already announced.
      await loadSeason(seasonThree({ season: 'web-season4' }))

      expect(isShown(dialog)).toBe(false)
      expect(shownEvents()).toHaveLength(1)
    })
  })

  describe('closing it', () => {
    it('records when it was dismissed', async () => {
      await loadSeason()
      const dialog = await mountDialog()
      const announcement = useRwaAnnouncementStore()
      expect(announcement.modalClosedAt).toBe(0)

      await dialog.get('[data-test="dismiss"]').trigger('click')

      expect(announcement.modalClosedAt).toBeGreaterThan(0)
      expect(localStorage.getItem(CLOSED_AT_KEY)).not.toBeNull()
      expect(trackHoldRewardsBannerEvent).toHaveBeenCalledWith(
        'Hold_Rewards_Banner_Dismissed',
      )
    })

    it('"Go to offer" opens the offer and is not a dismissal', async () => {
      await loadSeason()
      const dialog = await mountDialog()
      const announcement = useRwaAnnouncementStore()

      const goToOffer = dialog
        .findAll('button')
        .find(button => button.text() === 'Go to offer')
      await goToOffer!.trigger('click')

      expect(isShown(dialog)).toBe(false)
      expect(useHoldingsStore().isModalOpen).toBe(true)
      expect(announcement.modalClosedAt).toBeGreaterThan(0)
      expect(trackHoldRewardsBannerEvent).not.toHaveBeenCalledWith(
        'Hold_Rewards_Banner_Dismissed',
      )
      expect(trackRewardsAndOffersEvent).toHaveBeenCalledWith(
        'Clicked_Reward_Offer_More_Info',
        { campaign: 'hold', cta: 'go_to_offer', location: 'main-banner' },
      )
    })
  })

  // An access or create overlay is on screen for a wallet that is not
  // unlocked yet: the announcement must not cover it.
  describe('behind a wallet-flow overlay', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      route.meta = { walletFlow: 'access' }
    })

    it('waits for the unlock, then two seconds more', async () => {
      await loadSeason()
      const dialog = await mountDialog()
      expect(isShown(dialog)).toBe(false)

      isWalletUnlocked.value = true
      await flushPromises()
      expect(isShown(dialog)).toBe(false)

      await vi.advanceTimersByTimeAsync(1999)
      expect(isShown(dialog)).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(isShown(dialog)).toBe(true)
    })

    it('opens at once for a wallet that is already unlocked', async () => {
      isWalletUnlocked.value = true
      await loadSeason()

      expect(isShown(await mountDialog())).toBe(true)
    })

    it('stays closed when the unlocked wallet turns out to have used its entry', async () => {
      await loadSeason()
      const dialog = await mountDialog()

      isWalletUnlocked.value = true
      await flushPromises()
      // The wallet's entries arrive inside the two seconds.
      await loadWallet({ pending: [{ uuid: 'entry-1', address: ADDRESS }] })
      await vi.advanceTimersByTimeAsync(2000)

      expect(isShown(dialog)).toBe(false)
      expect(useRwaAnnouncementStore().seenSeason).toBe('')
    })
  })
})
