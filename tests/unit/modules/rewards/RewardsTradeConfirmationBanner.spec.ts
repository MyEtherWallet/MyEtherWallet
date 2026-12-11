import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import i18n from '@/i18n'
import type { RwaStatus } from '@/mew_api/schemaRwaRewards'

// ---------------------------------------------------------------------------
// Store doubles. The real stores import walletStore, which pulls in the
// hw-wallet chain. Every ref is module-level so a test sets the state before
// mounting.
// ---------------------------------------------------------------------------
// The hold campaign (season 3).
const status = ref<RwaStatus>('default')
const canRetryTrade = ref(true)
// The season takes new entries, per the server's last answer.
const canRegisterTrade = ref(true)
const qualificationUsd = ref<number | null>(250)
const openModal = vi.fn()
vi.mock('@/stores/holdingsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useHoldingsStore: defineStore('holdingsStore', () => ({
      status,
      canRetryTrade,
      canRegisterTrade,
      qualificationUsd,
      openModal,
    })),
  }
})

// The trade rewards (Rewards V2).
const isBanned = ref<boolean | null>(false)
const canClaimTradeReward = ref(true)
const ruleMinSpendUsd = ref<number | null>(50)
// The backend switched the program off (by rule or by pool).
const isRewardsPaused = ref(false)
vi.mock('@/stores/rewardsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useRewardsStore: defineStore('rewards', () => ({
      isBanned,
      canClaimTradeReward,
      ruleMinSpendUsd,
      isRewardsPaused,
    })),
  }
})

const { trackRewardsAndOffersEvent, trackTradeConfirmationBannerEvent } =
  vi.hoisted(() => ({
    trackRewardsAndOffersEvent: vi.fn(),
    trackTradeConfirmationBannerEvent: vi.fn(),
  }))
vi.mock('@/analytics', () => ({
  analytics: { trackRewardsAndOffersEvent, trackTradeConfirmationBannerEvent },
  TradeConfirmationBannerEvent: { SHOWN: 'Trade_Confirmation_Banner_Shown' },
  RerwadsAndOffersEvent: {
    CLICKED_MORE_INFO: 'Clicked_Reward_Offer_More_Info',
  },
}))

// The trade rewards info modal fetches on mount, so the module is replaced.
// Replacing the module (not registering a global component or a stub, which
// both resolve by tag name) means the modal only renders when the banner
// imports it itself: a global registration here once hid a missing import.
const TradeInfoModalStub = vi.hoisted(() => ({
  name: 'RwaTradeInfoModal',
  props: ['isOpen'],
  template: '<div />',
}))
vi.mock('@/modules/rwa_rewards/RwaTradeInfoModal.vue', () => ({
  default: TradeInfoModalStub,
}))

import RewardsTradeConfirmationBanner from '@/modules/rewards/RewardsTradeConfirmationBanner.vue'
import AppIcon from '@/components/icon/AppIcon.vue'

// Every banner is unmounted after its test. The store doubles are shared, so
// one left mounted would report an impression when a later test changes them.
let mounted: ReturnType<typeof mount>[] = []
const mountBanner = (tradeAmount: string, isCashout = false) => {
  const banner = mount(RewardsTradeConfirmationBanner, {
    props: { tradeAmount, isCashout },
    global: {
      plugins: [i18n],
    },
  })
  mounted.push(banner)
  return banner
}

const hasCaret = (banner: ReturnType<typeof mount>) =>
  banner
    .findAllComponents(AppIcon)
    .some(icon => icon.props('name') === 'chevron-right')

const shownCampaign = () =>
  trackTradeConfirmationBannerEvent.mock.calls.map(call => call[1].campaign)

describe('RewardsTradeConfirmationBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    status.value = 'default'
    canRetryTrade.value = true
    canRegisterTrade.value = true
    qualificationUsd.value = 250
    isBanned.value = false
    canClaimTradeReward.value = true
    ruleMinSpendUsd.value = 50
    isRewardsPaused.value = false
  })

  afterEach(() => {
    mounted.forEach(banner => banner.unmount())
    mounted = []
  })

  describe('while a trade can earn the hold reward', () => {
    it('says a trade at the hold minimum qualifies', async () => {
      const banner = mountBanner('250')

      expect(banner.text()).toContain('This trade qualifies for rewards')
      expect(hasCaret(banner)).toBe(false)
      expect(shownCampaign()).toEqual(['hold'])

      await banner.get('button').trigger('click')
      expect(openModal).toHaveBeenCalledTimes(1)
    })

    it('says how much more a smaller trade needs', () => {
      const banner = mountBanner('100')

      expect(banner.text()).toContain("This trade isn't eligible for rewards")
      expect(banner.text()).toContain('Trade $150.00 more to qualify')
      expect(hasCaret(banner)).toBe(true)
    })

    it('says a cash out does not qualify', () => {
      const banner = mountBanner('300', true)

      expect(banner.text()).toContain(
        "Cash out transactions don't qualify for rewards.",
      )
    })

    it('makes the same offer after a hold that was broken', () => {
      status.value = 'lost'

      expect(mountBanner('250').text()).toContain(
        'This trade qualifies for rewards',
      )
      expect(shownCampaign()).toEqual(['hold'])
    })
  })

  // One hold reward per wallet: once the wallet's entry is holding, qualified
  // or paid, the store stops offering a new trade, and this banner is about
  // the trade reward only.
  describe('once the wallet has used its hold entry', () => {
    it.each<RwaStatus>(['holding', 'earned', 'expired', 'claimed', 'default'])(
      'judges the trade by the trade reward while the hold card reads "%s"',
      async cardStatus => {
        status.value = cardStatus
        canRetryTrade.value = false

        // Over the trade minimum of $50, under the hold minimum of $250.
        const banner = mountBanner('60')

        expect(banner.text()).toContain('This trade qualifies for rewards')
        expect(shownCampaign()).toEqual(['trade'])

        // The hold season still takes entries, so the trade reward's banner
        // opens the Trade & Hold pop up too.
        await banner.get('button').trigger('click')
        expect(openModal).toHaveBeenCalledTimes(1)
        expect(banner.findComponent(TradeInfoModalStub).exists()).toBe(false)
      },
    )

    it('opens the Trade & Hold pop up from the not-eligible banner', async () => {
      status.value = 'holding'
      canRetryTrade.value = false

      const banner = mountBanner('20')
      expect(banner.text()).toContain('Trade $30.00 more to qualify')

      await banner.get('button').trigger('click')
      expect(openModal).toHaveBeenCalledTimes(1)
      expect(banner.findComponent(TradeInfoModalStub).exists()).toBe(false)
    })

    it('asks for the trade minimum, not the hold minimum', () => {
      status.value = 'holding'
      canRetryTrade.value = false

      expect(mountBanner('20').text()).toContain('Trade $30.00 more to qualify')
    })

    // The trade minimum is the served rule's. Until it is known there is no
    // amount to judge the trade by, and nothing to tell the user.
    it('shows nothing while the trade minimum is not known', () => {
      status.value = 'holding'
      canRetryTrade.value = false
      canClaimTradeReward.value = true
      ruleMinSpendUsd.value = null

      const banner = mountBanner('300')

      expect(banner.find('button').exists()).toBe(false)
      expect(trackTradeConfirmationBannerEvent).not.toHaveBeenCalled()
    })

    it('shows nothing when the backend has paused the trade rewards', () => {
      status.value = 'holding'
      canRetryTrade.value = false
      isRewardsPaused.value = true

      const banner = mountBanner('300')

      expect(banner.find('button').exists()).toBe(false)
      expect(trackTradeConfirmationBannerEvent).not.toHaveBeenCalled()
    })

    it('shows nothing when the trade reward is not on offer either', () => {
      status.value = 'holding'
      canRetryTrade.value = false
      canClaimTradeReward.value = false

      const banner = mountBanner('300')

      expect(banner.find('button').exists()).toBe(false)
      expect(trackTradeConfirmationBannerEvent).not.toHaveBeenCalled()
    })
  })

  // The server says the hold season takes no new entry (not started, ended,
  // budget spent, refused, or our switch is off): only the trade reward is
  // left, and the click explains that one.
  describe('while the hold season is closed', () => {
    beforeEach(() => {
      status.value = 'campaignFull'
      canRetryTrade.value = false
      canRegisterTrade.value = false
    })

    it.each([
      ['qualifying', '60', 'This trade qualifies for rewards'],
      ['not-eligible', '20', 'Trade $30.00 more to qualify'],
    ])(
      'opens the trade rewards info from the %s banner',
      async (_variant, amount, copy) => {
        const banner = mountBanner(amount)
        expect(banner.text()).toContain(copy)
        expect(shownCampaign()).toEqual(['trade'])
        expect(banner.findComponent(TradeInfoModalStub).exists()).toBe(false)

        await banner.get('button').trigger('click')
        expect(openModal).not.toHaveBeenCalled()
        expect(banner.getComponent(TradeInfoModalStub).props('isOpen')).toBe(
          true,
        )
      },
    )

    it('shows nothing when the trade rewards are off too', () => {
      isRewardsPaused.value = true

      const banner = mountBanner('300')

      expect(banner.find('button').exists()).toBe(false)
      expect(trackTradeConfirmationBannerEvent).not.toHaveBeenCalled()
    })
  })
})
