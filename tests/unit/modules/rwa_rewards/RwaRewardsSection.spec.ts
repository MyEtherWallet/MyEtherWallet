import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import i18n from '@/i18n'
import type {
  RwaDuration,
  RwaRewardItem,
  RwaStatus,
} from '@/mew_api/schemaRwaRewards'

const status = ref<RwaStatus>('default')
const activeReward = ref<RwaRewardItem | null>(null)
const canRegisterTrade = ref(true)
const canRetryTrade = ref(true)
const canEarnReward = ref(true)
const isCampaignEnded = ref(false)
const isUnderReview = ref(false)
const isClaiming = ref(false)
const qualificationAmount = ref('250')
const isRoundTwoActive = ref(false)
const activeHoldDuration = ref<RwaDuration>({ amount: 14, unit: 'days' })
const activeHoldDurationLabel = ref('14 days')
const isCampaignVisible = ref(true)
const isCampaignListed = ref(true)
const rewardAmountLabel = ref<string | null>('10 USDC')
const totalRewardAmountLabel = ref<string | null>('25 USDC')
const openModal = vi.fn()
const claim = vi.fn()

vi.mock('@/stores/holdingsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useHoldingsStore: defineStore('holdingsStore', () => ({
      status,
      activeReward,
      canRegisterTrade,
      canRetryTrade,
      canEarnReward,
      isCampaignEnded,
      isUnderReview,
      isClaiming,
      qualificationAmount,
      isRoundTwoActive,
      activeHoldDuration,
      activeHoldDurationLabel,
      isCampaignVisible,
      isCampaignListed,
      rewardAmountLabel,
      totalRewardAmountLabel,
      openModal,
      claim,
    })),
  }
})

// The trade card's Claim button: what the rewards store says of the selected
// wallet's trades.
const hasClaimableTradeReward = ref(false)
const isClaimingTradeReward = ref(false)
const tradeClaimed = ref(false)
const claimTradeRewards = vi.fn()

vi.mock('@/stores/rewardsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref: r } = await import('vue')
  return {
    useRewardsStore: defineStore('rewards', () => ({
      hasClaimableTradeReward,
      isClaimingTradeReward,
      claimTradeRewards,
      rewardAsset: r('USDC'),
      minSpendTrade: r('50'),
      isBanned: r(false),
      isEligible: r(true),
      eligibility: r(null),
      isRewardsPaused: r(false),
      isSyncing: r(false),
      isBalanceTooLow: r(false),
      minRwaBalanceUsd: r(100),
      holdDurationLabel: r('2 weeks'),
      rewardAmount: r('5'),
      tradeClaimed,
      tradeNoRewards: r(false),
      tradeRemainingCount: r(null),
    })),
  }
})

const openPanel = vi.fn()
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({ openPanel }),
}))

const isWatchOnly = ref(false)
vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  return { useWalletStore: defineStore('wallet', () => ({ isWatchOnly })) }
})
const openAccessDialog = vi.fn()
vi.mock('@/stores/accessStore', () => ({
  useAccessStore: () => ({ openAccessDialog }),
}))

// Self-fetches the legacy rewards info on mount.
vi.mock('@/modules/rwa_rewards/RwaTradeInfoModal.vue', () => ({
  default: { props: ['isOpen'], template: '<div />' },
}))

const { trackRewardsAndOffersEvent } = vi.hoisted(() => ({
  trackRewardsAndOffersEvent: vi.fn(),
}))
vi.mock('@/analytics', () => ({
  analytics: { trackRewardsAndOffersEvent },
  RerwadsAndOffersEvent: {
    CLICKED_CTA: 'Clicked_Reward_Offer_CTA',
    CLICKED_MORE_INFO: 'Clicked_Reward_Offer_More_Info',
  },
}))

import RwaRewardsSection from '@/modules/rwa_rewards/RwaRewardsSection.vue'
import AppTag from '@/components/tag/AppTag.vue'
import configs from '@/configs'

// Both rewards programs can be switched off in configs. On for everything
// below; the last block of this file covers the switches.
beforeEach(() => {
  configs.MEW_REWARDS_API_ENABLED = true
  configs.RWA_REWARDS_API_ENABLED = true
})

const reward = (over: Partial<RwaRewardItem> = {}) =>
  ({
    uuid: 'entry-1',
    id: 'rwa:AAL',
    chain_id: 1,
    qualification_timestamp: new Date(
      Date.now() + 4 * 86_400_000,
    ).toISOString(),
    ...over,
  }) as RwaRewardItem

let mounted: ReturnType<typeof mount>[] = []
const HOLD = '[data-test="rwa-offer-card-hold"]'

const mountSection = () => {
  const w = mount(RwaRewardsSection, {
    global: { plugins: [i18n], directives: { ripple: {} } },
  })
  mounted.push(w)
  return w
}
const holdCard = () => {
  const card = mountSection().get(HOLD)
  return {
    card,
    text: card.text().replace(/\s+/g, ' '),
    cardStatus: card.attributes('data-status'),
    buttons: card.findAll('button'),
  }
}

describe('RwaRewardsSection — hold card', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = '<div id="app"></div>'
    setActivePinia(createPinia())
    // jsdom has no ResizeObserver; the carousel observes its track.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    status.value = 'default'
    activeReward.value = null
    canRegisterTrade.value = true
    canRetryTrade.value = true
    canEarnReward.value = true
    isCampaignEnded.value = false
    isUnderReview.value = false
    isClaiming.value = false
    isRoundTwoActive.value = false
    activeHoldDuration.value = { amount: 14, unit: 'days' }
    activeHoldDurationLabel.value = '14 days'
    isCampaignVisible.value = true
    isCampaignListed.value = true
    rewardAmountLabel.value = '10 USDC'
    totalRewardAmountLabel.value = '25 USDC'
    isWatchOnly.value = false
  })

  afterEach(() => {
    mounted.forEach(w => w.unmount())
    mounted = []
  })

  it('describes the offer as both rounds combined', () => {
    const { text } = holdCard()
    expect(text).toContain('Hold and get rewarded')
    expect(text).toContain(
      'Trade at least $250 and hold it to get up to 25 USDC',
    )
  })

  it('invites a trade by default, with no badge and no season countdown', () => {
    const { card, text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('ongoing')
    expect(text).not.toMatch(/ends in/i)
    expect(card.findComponent(AppTag).exists()).toBe(false)
    expect(buttons[0]!.text()).toContain('Trade')
  })

  it('shows the remaining hold and the reward it earns', () => {
    status.value = 'holding'
    activeReward.value = reward()
    const { text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('holding')
    expect(text).toContain('4 more days for 10 USDC')
    expect(buttons[0]!.text()).toContain('Check progress')
  })

  // Staging holds for 5 minutes. Counted in days, all five of them would read
  // "1 more day".
  it('counts a hold stated in minutes in minutes', () => {
    status.value = 'holding'
    activeHoldDuration.value = { amount: 5, unit: 'minutes' }
    rewardAmountLabel.value = '0.1 USDC'
    activeReward.value = reward({
      qualification_timestamp: new Date(
        Date.now() + 2.5 * 60_000,
      ).toISOString(),
    })
    const { text } = holdCard()
    expect(text).toContain('3 minutes more for 0.1 USDC')
    expect(text).not.toContain('more day')
  })

  // Listed, but the season has not started (or nothing is known of it yet):
  // the store reports no season to show and no trade to register.
  describe('before the season starts', () => {
    beforeEach(() => {
      isCampaignVisible.value = false
      canRegisterTrade.value = false
      canEarnReward.value = false
      canRetryTrade.value = false
    })

    it.each(['notStarted', 'default'] as const)(
      'shows the offer with no badge and only "More info" (status %s)',
      async storeStatus => {
        status.value = storeStatus
        const { card, text, cardStatus, buttons } = holdCard()

        expect(cardStatus).toBe('ongoing')
        expect(text).toContain('Hold and get rewarded')
        expect(text).not.toMatch(/ended/i)
        expect(card.findComponent(AppTag).exists()).toBe(false)
        expect(buttons.map(b => b.text())).toEqual(['More info'])

        await buttons[0]!.trigger('click')
        expect(openModal).toHaveBeenCalledTimes(1)
      },
    )

    it('still tells a visitor the season refuses that they are not eligible', () => {
      status.value = 'notEligible'

      expect(holdCard().cardStatus).toBe('notEligible')
    })
  })

  // The hold card joins the row when its campaign is listed. The row keeps
  // its size, so only the card's arrival says there is now more to scroll to.
  it('measures the row again when the hold card joins it', async () => {
    isCampaignListed.value = false
    const section = mountSection()
    const track = section.get('.carousel-track').element
    Object.defineProperty(track, 'clientWidth', { value: 900 })
    Object.defineProperty(track, 'scrollWidth', {
      get: () => (section.find(HOLD).exists() ? 1400 : 900),
    })
    const next = () =>
      section.get<HTMLElement>('button[aria-label="Next"]').element
    expect(next().style.display).toBe('none')

    isCampaignListed.value = true
    await nextTick()

    expect(section.find(HOLD).exists()).toBe(true)
    expect(next().style.display).toBe('')
  })

  it('names the bonus reward in the badge during round 2', () => {
    status.value = 'holding'
    isRoundTwoActive.value = true
    rewardAmountLabel.value = '15 USDC'
    activeReward.value = reward({ round: 2 })
    expect(holdCard().text).toContain('4 more days for 15 USDC')
  })

  it('opens the offer modal from "Check progress"', async () => {
    status.value = 'holding'
    activeReward.value = reward()
    const { buttons } = holdCard()
    await buttons[0]!.trigger('click')
    expect(openModal).toHaveBeenCalledTimes(1)
    expect(openPanel).not.toHaveBeenCalled()
  })

  it('reports the completed hold in weeks and claims the reward', async () => {
    status.value = 'earned'
    const entry = reward({ is_qualified: true })
    activeReward.value = entry
    const { text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('claimable')
    expect(text).toContain('Held for 2 weeks')
    expect(buttons[0]!.text()).toContain('Claim 10 USDC')
    await buttons[0]!.trigger('click')
    expect(claim).toHaveBeenCalledWith(entry)
  })

  it('reports the longer bonus hold and its own amount', () => {
    status.value = 'earned'
    isRoundTwoActive.value = true
    activeHoldDuration.value = { amount: 21, unit: 'days' }
    activeHoldDurationLabel.value = '21 days'
    rewardAmountLabel.value = '15 USDC'
    activeReward.value = reward({ round: 2, is_qualified: true })
    const { text, buttons } = holdCard()
    expect(text).toContain('Held for 3 weeks')
    expect(buttons[0]!.text()).toContain('Claim 15 USDC')
  })

  it('falls back to days when the hold is not whole weeks', () => {
    status.value = 'earned'
    activeHoldDuration.value = { amount: 5, unit: 'days' }
    activeHoldDurationLabel.value = '5 days'
    activeReward.value = reward({ is_qualified: true })
    expect(holdCard().text).toContain('Held for 5 days')
  })

  // Season 3 states the hold with its unit: 21 days in production, 5 minutes
  // on staging. Only whole weeks of days read as weeks.
  it.each<[RwaDuration, string, string]>([
    [{ amount: 21, unit: 'days' }, '21 days', 'Held for 3 weeks'],
    [{ amount: 5, unit: 'minutes' }, '5 minutes', 'Held for 5 minutes'],
    // Seven of anything but days is not a week.
    [{ amount: 7, unit: 'hours' }, '7 hours', 'Held for 7 hours'],
  ])(
    'reports a completed hold of %o ("%s") as "%s"',
    (duration, label, text) => {
      status.value = 'earned'
      activeHoldDuration.value = duration
      activeHoldDurationLabel.value = label
      activeReward.value = reward({ is_qualified: true })
      expect(holdCard().text).toContain(text)
    },
  )

  // The web budget is spent. The mobile app has no hold reward to send the
  // user to, so the card only says what happened.
  it('says a fully claimed season is over and points nowhere else', async () => {
    status.value = 'campaignFull'
    canRegisterTrade.value = false
    canRetryTrade.value = false
    canEarnReward.value = false
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const { card, text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('full')
    expect(text).toContain(
      'Trade at least $250 and hold it to get up to 25 USDC',
    )
    expect(text).toContain('Trading period ended')
    expect(text).not.toMatch(/mobile/i)
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.text()).toBe('More info')
    await card.trigger('click')
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('states the reward is claimed and drops the CTA', () => {
    status.value = 'claimed'
    activeReward.value = reward({ status: 'CLAIMED' })
    const { text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('claimed')
    expect(text).toContain('Reward claimed')
    // Nothing left to do on this card but read more.
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.text()).toBe('More info')
  })

  it('explains a broken hold and offers a fresh trade', async () => {
    status.value = 'lost'
    activeReward.value = reward({ is_disqualified: true })
    const { text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('lost')
    expect(text).toContain("Didn't hold long enough")
    expect(buttons[0]!.text()).toContain('Trade again')
    await buttons[0]!.trigger('click')
    expect(openPanel).toHaveBeenCalledWith('trade')
  })

  // One reward per wallet: an entry that qualified is the wallet's only one.
  it('explains a closed claim window and offers no second try', () => {
    status.value = 'expired'
    canRetryTrade.value = false
    canEarnReward.value = false
    activeReward.value = reward({ is_qualified: true })
    const { text, cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('expired')
    expect(text).toContain('Reward expired')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.text()).toBe('More info')
  })

  // The entry was hidden, so the card is back on the offer; the season is
  // still open to other wallets.
  it('invites no trade from a wallet that has used its entry', () => {
    canRetryTrade.value = false
    canEarnReward.value = false
    const { cardStatus, buttons } = holdCard()
    expect(cardStatus).toBe('ongoing')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.text()).toBe('More info')
  })

  it('offers no retry once the bonus round is terminal', () => {
    status.value = 'lost'
    isRoundTwoActive.value = true
    canRetryTrade.value = false
    activeReward.value = reward({ round: 2, is_disqualified: true })
    const { text, buttons } = holdCard()
    expect(text).toContain("Didn't hold long enough")
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.text()).toBe('More info')
  })

  it('offers no retry while the season takes no new trades', () => {
    status.value = 'lost'
    canRetryTrade.value = false
    activeReward.value = reward({ is_disqualified: true })
    expect(holdCard().buttons).toHaveLength(1)
  })

  it('lets the review outrank the wallet’s own progress', () => {
    status.value = 'holding'
    isUnderReview.value = true
    activeReward.value = reward()
    const { text, cardStatus } = holdCard()
    expect(cardStatus).toBe('underReview')
    expect(text).toContain('Under review')
  })

  it('keeps an earned reward claimable after the budget runs out', () => {
    status.value = 'earned'
    canRegisterTrade.value = false
    activeReward.value = reward({ is_qualified: true })
    expect(holdCard().cardStatus).toBe('claimable')
  })

  it('tags a carousel CTA with the active round', async () => {
    status.value = 'holding'
    isRoundTwoActive.value = true
    activeReward.value = reward({ round: 2 })
    const { buttons } = holdCard()
    await buttons[0]!.trigger('click')
    expect(trackRewardsAndOffersEvent).toHaveBeenCalledWith(
      'Clicked_Reward_Offer_CTA',
      expect.objectContaining({ campaign: 'hold', round: 2 }),
    )
  })
})

describe('RwaRewardsSection — trade card', () => {
  const TRADE = '[data-test="rwa-offer-card-trade"]'
  const tradeButton = () => mountSection().get(TRADE).findAll('button')[0]!
  const clickedCta = () =>
    trackRewardsAndOffersEvent.mock.calls.map(([, payload]) => payload.cta)

  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = '<div id="app"></div>'
    setActivePinia(createPinia())
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    hasClaimableTradeReward.value = false
    isClaimingTradeReward.value = false
    tradeClaimed.value = false
    isWatchOnly.value = false
  })

  afterEach(() => {
    mounted.forEach(w => w.unmount())
    mounted = []
  })

  it('leads to a trade while there is no reward to claim', async () => {
    const button = tradeButton()
    expect(button.text()).toBe('Trade')

    await button.trigger('click')

    expect(openPanel).toHaveBeenCalledWith('trade')
    expect(claimTradeRewards).not.toHaveBeenCalled()
    expect(clickedCta()).toEqual(['trade'])
  })

  it('offers the claim in place of the trade once a reward is claimable', async () => {
    hasClaimableTradeReward.value = true
    const button = tradeButton()
    expect(button.text()).toBe('Claim 5 USDC')

    await button.trigger('click')

    expect(claimTradeRewards).toHaveBeenCalledTimes(1)
    expect(openPanel).not.toHaveBeenCalled()
    expect(clickedCta()).toEqual(['claim'])
  })

  it('turns into the claim as a trade becomes claimable, without a remount', async () => {
    const button = tradeButton()
    expect(button.text()).toBe('Trade')

    hasClaimableTradeReward.value = true
    await nextTick()

    expect(button.text()).toBe('Claim 5 USDC')
  })

  // No signature is needed for it, unlike the hold reward.
  it('claims for a watch-only address without sending it to log in', async () => {
    hasClaimableTradeReward.value = true
    isWatchOnly.value = true

    await tradeButton().trigger('click')

    expect(claimTradeRewards).toHaveBeenCalledTimes(1)
    expect(openAccessDialog).not.toHaveBeenCalled()
  })

  it('takes no second press while the claim is being posted', async () => {
    hasClaimableTradeReward.value = true
    isClaimingTradeReward.value = true
    const button = tradeButton()

    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')

    expect(claimTradeRewards).not.toHaveBeenCalled()
    expect(clickedCta()).toEqual([])
  })

  it('keeps its button closed for a wallet that already has its reward', async () => {
    tradeClaimed.value = true
    const button = tradeButton()

    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')

    expect(openPanel).not.toHaveBeenCalled()
    expect(claimTradeRewards).not.toHaveBeenCalled()
  })
})

describe('RwaRewardsSection — a rewards program switched off', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    document.body.innerHTML = '<div id="app"></div>'
    setActivePinia(createPinia())
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    status.value = 'default'
    activeReward.value = null
    isCampaignVisible.value = true
    isCampaignListed.value = true
  })

  afterEach(() => {
    mounted.forEach(w => w.unmount())
    mounted = []
  })

  const cards = () =>
    mountSection()
      .findAll('[data-test^="rwa-offer-card-"]')
      .map(card => card.attributes('data-test')!.replace('rwa-offer-card-', ''))
      .sort()

  it('shows the trade, hold and fees cards while both are on', () => {
    expect(cards()).toEqual(['buy_no_fees', 'hold', 'trade'])
  })

  it('drops the trade card while the Rewards API is off', () => {
    configs.MEW_REWARDS_API_ENABLED = false

    expect(cards()).toEqual(['buy_no_fees', 'hold'])
  })

  // Not listed: the campaign is switched off.
  it('drops the hold card while the hold campaign is not listed', () => {
    isCampaignListed.value = false

    expect(cards()).toEqual(['buy_no_fees', 'trade'])
  })

  // The fees offer alone is what the portfolio's top card already shows then.
  it('renders nothing at all while both are off', () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.RWA_REWARDS_API_ENABLED = false
    isCampaignVisible.value = false
    isCampaignListed.value = false

    const section = mountSection()

    expect(section.find('[data-test^="rwa-offer-card-"]').exists()).toBe(false)
    expect(section.text()).toBe('')
  })
})
