import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import i18n from '@/i18n'
import type {
  RwaDuration,
  RwaRewardItem,
  RwaStatus,
} from '@/mew_api/schemaRwaRewards'

// ---------------------------------------------------------------------------
// Store doubles. The real holdingsStore imports walletStore, which pulls in the
// hw-wallet/Ledger chain — unresolvable under jsdom. Every ref here is
// module-level so a test can set the state before mounting.
// ---------------------------------------------------------------------------
const status = ref<RwaStatus>('default')
const activeReward = ref<RwaRewardItem | null>(null)
const isClaiming = ref(false)
const isHoldOfferDismissed = ref(false)
const isCampaignFull = ref(false)
const isUnderReview = ref(false)
const canEarnReward = ref(true)
const isEntryUsed = ref(false)
const qualificationAmount = ref('250')
const isRoundTwoActive = ref(false)
const holdTotalDays = ref(14)
const hasRoundTwo = ref(true)
const holdDurationLabel = ref('14 days')
const activeHoldDuration = ref<RwaDuration>({ amount: 14, unit: 'days' })
const activeHoldDurationLabel = ref('14 days')
const isCampaignVisible = ref(true)
const round2HoldDays = ref<number | null>(21)
const totalHoldDays = ref(35)
const rewardAmountLabel = ref<string | null>('10 USDC')
const round1RewardAmountLabel = ref<string | null>('10 USDC')
const round2RewardAmountLabel = ref<string | null>('15 USDC')
const totalRewardAmountLabel = ref<string | null>('25 USDC')
const openModal = vi.fn()
const claim = vi.fn()

vi.mock('@/stores/holdingsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useHoldingsStore: defineStore('holdingsStore', () => ({
      status,
      activeReward,
      isClaiming,
      isHoldOfferDismissed,
      isCampaignFull,
      isUnderReview,
      canEarnReward,
      isEntryUsed,
      qualificationAmount,
      isRoundTwoActive,
      holdTotalDays,
      hasRoundTwo,
      holdDurationLabel,
      activeHoldDuration,
      activeHoldDurationLabel,
      isCampaignVisible,
      round2HoldDays,
      totalHoldDays,
      rewardAmountLabel,
      round1RewardAmountLabel,
      round2RewardAmountLabel,
      totalRewardAmountLabel,
      openModal,
      claim,
    })),
  }
})

const isTradingRestrictedInRegion = ref(false)
vi.mock('@/stores/globalStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useGlobalStore: defineStore('globalStore', () => ({
      isTradingRestrictedInRegion,
    })),
  }
})

const openPanel = vi.fn()
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({ openPanel }),
}))

// RwaClaimCard consumes both; mocking the modules keeps the Ledger chain out.
const isWatchOnly = ref(false)
vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useWalletStore: defineStore('wallet', () => ({ isWatchOnly })),
  }
})
const openAccessDialog = vi.fn()
vi.mock('@/stores/accessStore', () => ({
  useAccessStore: () => ({ openAccessDialog }),
}))

// The Zero-MEW-Fees fallback card reads the legacy rewards store.
vi.mock('@/stores/rewardsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref: r } = await import('vue')
  return {
    useRewardsStore: defineStore('rewards', () => ({
      isBanned: r(false),
      isEligible: r(true),
      eligibility: r(null),
      isRewardsPaused: r(false),
      isSyncing: r(false),
      isBalanceTooLow: r(false),
      minRwaBalanceUsd: r(100),
      holdDurationLabel: r('2 weeks'),
      rewardAmount: r('5'),
      tradeClaimed: r(false),
      tradeNoRewards: r(false),
      tradeRemainingCount: r(null),
    })),
  }
})

// Hoisted: this factory reads the spies eagerly, so they must exist before the
// import graph pulls `@/analytics` in.
const { trackRewardsAndOffersEvent, trackHoldRewardsMainCardEvent } =
  vi.hoisted(() => ({
    trackRewardsAndOffersEvent: vi.fn(),
    trackHoldRewardsMainCardEvent: vi.fn(),
  }))
vi.mock('@/analytics', () => ({
  analytics: { trackRewardsAndOffersEvent, trackHoldRewardsMainCardEvent },
  HoldRewardsMainCardEvent: { MODAL_SHOWN: 'Hold_Rewards_Main_Card_Shown' },
  RerwadsAndOffersEvent: {
    CLICKED_CTA: 'Clicked_Reward_Offer_CTA',
    CLICKED_MORE_INFO: 'Clicked_Reward_Offer_More_Info',
  },
}))

vi.mock('@intercom/messenger-js-sdk', () => ({ show: vi.fn() }))

import RwaHeroCard from '@/modules/rwa_rewards/RwaHeroCard.vue'

const reward = (over: Partial<RwaRewardItem> = {}) =>
  ({
    uuid: 'entry-1',
    id: 'rwa:AAL',
    chain_id: 1,
    start_timestamp: new Date(Date.now() - 4 * 86_400_000).toISOString(),
    qualification_timestamp: new Date(
      Date.now() + 10 * 86_400_000,
    ).toISOString(),
    ...over,
  }) as RwaRewardItem

// `v-ripple` is registered globally by the app, not by the test harness.
const ripple = {}

// Every mount is tracked and torn down: the card runs 1s countdown intervals,
// and a live interval on a discarded tree patches a DOM that no longer exists.
let mounted: ReturnType<typeof mount>[] = []
const mountCard = () => {
  const w = mount(RwaHeroCard, {
    global: { plugins: [i18n], directives: { ripple } },
  })
  mounted.push(w)
  return w
}

/** Rendered text with newlines collapsed — several headlines wrap on `\n`. */
const flat = (w: ReturnType<typeof mountCard>) => w.text().replace(/\s+/g, ' ')

describe('RwaHeroCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // AppTooltip teleports into `#app`; without it the teleport target is null
    // and unmounting the tree throws.
    document.body.innerHTML = '<div id="app"></div>'
    setActivePinia(createPinia())
    status.value = 'default'
    activeReward.value = null
    isClaiming.value = false
    isHoldOfferDismissed.value = false
    isCampaignFull.value = false
    isUnderReview.value = false
    canEarnReward.value = true
    isEntryUsed.value = false
    isRoundTwoActive.value = false
    holdTotalDays.value = 14
    holdDurationLabel.value = '14 days'
    activeHoldDuration.value = { amount: 14, unit: 'days' }
    activeHoldDurationLabel.value = '14 days'
    isCampaignVisible.value = true
    qualificationAmount.value = '250'
    hasRoundTwo.value = true
    round2HoldDays.value = 21
    totalHoldDays.value = 35
    rewardAmountLabel.value = '10 USDC'
    round1RewardAmountLabel.value = '10 USDC'
    round2RewardAmountLabel.value = '15 USDC'
    totalRewardAmountLabel.value = '25 USDC'
    isTradingRestrictedInRegion.value = false
    isWatchOnly.value = false
  })

  afterEach(() => {
    mounted.forEach(w => w.unmount())
    mounted = []
  })

  describe('default offer', () => {
    it('headlines the combined reward and spells out both rounds', () => {
      const text = flat(mountCard())
      expect(text).toContain('Hold and get up to 25 USDC')
      expect(text).toContain('Trade $250 or more')
      expect(text).toContain('Hold 14 days: get 10 USDC')
      expect(text).toContain('Keep holding 21 more days: get 15 USDC')
    })

    it('labels the CTA with the qualifying amount', () => {
      const card = mountCard()
      expect(card.get('[data-test="rwa-hero-trade"]').text()).toBe(
        'Trade $250+',
      )
    })

    it('falls back to the single-round headline on a one-round season', () => {
      hasRoundTwo.value = false
      round2HoldDays.value = null
      totalRewardAmountLabel.value = '10 USDC'
      const text = flat(mountCard())
      expect(text).toContain('Hold and get 10 USDC')
      expect(text).not.toContain('Keep holding')
      expect(text).toContain('Get rewarded with 10 USDC')
    })

    it('opens the trade panel and the offer modal from its two CTAs', async () => {
      const card = mountCard()
      await card.get('[data-test="rwa-hero-trade"]').trigger('click')
      expect(openPanel).toHaveBeenCalledWith('trade')
      await card.get('[data-test="rwa-hero-more-info"]').trigger('click')
      expect(openModal).toHaveBeenCalledTimes(1)
    })

    it('disables the CTA when the season takes no new trades', () => {
      canEarnReward.value = false
      isCampaignFull.value = true
      const card = mountCard()
      expect(card.find('[data-test="rwa-hero-trade"]').exists()).toBe(false)
      expect(card.text()).toContain('Fully claimed')
    })
  })

  describe('holding', () => {
    it('states the active round-1 hold and its reward', () => {
      status.value = 'holding'
      activeReward.value = reward()
      const text = mountCard().text()
      expect(text).toContain('Hold for 14 days.')
      expect(text).toContain('Get 10 USDC.')
      expect(text).toContain('10 days left')
    })

    it('switches to the round-2 length and reward once the bonus runs', () => {
      status.value = 'holding'
      isRoundTwoActive.value = true
      holdTotalDays.value = 21
      activeHoldDuration.value = { amount: 21, unit: 'days' }
      activeHoldDurationLabel.value = '21 days'
      rewardAmountLabel.value = '15 USDC'
      activeReward.value = reward({
        round: 2,
        qualification_timestamp: new Date(
          Date.now() + 21 * 86_400_000,
        ).toISOString(),
      })
      const text = mountCard().text()
      expect(text).toContain('Hold for 21 days.')
      expect(text).toContain('Get 15 USDC.')
      expect(text).toContain('21 days left')
    })

    it('renders one chip per hold day', () => {
      status.value = 'holding'
      holdTotalDays.value = 21
      activeReward.value = reward()
      // The tracker grid holds `total` chips.
      expect(mountCard().findAll('.grid > div').length).toBe(21)
    })
  })

  describe('earned', () => {
    it('points round 1 at the bonus that follows the claim', () => {
      status.value = 'earned'
      activeReward.value = reward({ is_qualified: true })
      const text = mountCard().text()
      expect(text).toContain('Congrats!')
      expect(text).toContain("Here's your reward")
      expect(text).toContain(
        'Claim your reward and keep holding to get 15 USDC more in 21 days',
      )
    })

    it('sums both holds when the bonus itself is claimable', () => {
      status.value = 'earned'
      isRoundTwoActive.value = true
      rewardAmountLabel.value = '15 USDC'
      activeReward.value = reward({ round: 2, is_qualified: true })
      expect(mountCard().text()).toContain(
        'You held for 35 days total, claim your well deserved reward',
      )
    })

    it('omits the bonus promise on a single-round season', () => {
      status.value = 'earned'
      hasRoundTwo.value = false
      round2HoldDays.value = null
      activeReward.value = reward({ is_qualified: true })
      const text = mountCard().text()
      expect(text).toContain('Claim your reward before the window closes.')
      expect(text).not.toContain('keep holding')
    })

    it('claims the active reward', async () => {
      status.value = 'earned'
      const entry = reward({ is_qualified: true })
      activeReward.value = entry
      const card = mountCard()
      await card.get('[data-test="rwa-claim-card-button"]').trigger('click')
      expect(claim).toHaveBeenCalledWith(entry)
    })

    it('sends a watch-only address to log in instead of claiming', async () => {
      status.value = 'earned'
      isWatchOnly.value = true
      activeReward.value = reward({ is_qualified: true })
      const card = mountCard()
      await card.get('[data-test="rwa-claim-card-button"]').trigger('click')
      expect(openAccessDialog).toHaveBeenCalledTimes(1)
      expect(claim).not.toHaveBeenCalled()
    })
  })

  describe('claimed', () => {
    it('sends the user to the wider programme once both rounds are paid', async () => {
      status.value = 'claimed'
      isRoundTwoActive.value = true
      activeReward.value = reward({ round: 2, status: 'CLAIMED' })
      const card = mountCard()
      const text = flat(card)
      expect(text).toContain('Discover more rewards')
      expect(text).toContain(
        'You already got 25 USDC from rewards, explore more rewards to keep earning.',
      )
      expect(card.get('[data-test="rwa-hero-explore"]').text()).toBe(
        'Explore all rewards',
      )
    })

    it('confirms the first reward while a bonus round is still open', () => {
      status.value = 'claimed'
      activeReward.value = reward({ status: 'CLAIMED' })
      const text = mountCard().text()
      expect(text).toContain('Reward claimed')
      expect(text).toContain('Your 10 USDC is on its way to your wallet.')
      expect(text).not.toContain('Discover more rewards')
    })
  })

  describe('terminal states', () => {
    it('invites a fresh trade after a lost round 1', () => {
      status.value = 'lost'
      activeReward.value = reward({ is_disqualified: true })
      const card = mountCard()
      expect(card.text()).toContain('Reward lost')
      expect(card.text()).toContain(
        'You lost the reward this time, but you can always try again',
      )
      expect(card.get('[data-test="rwa-hero-trade"]').text()).toBe(
        'Trade $250+',
      )
    })

    it('offers no retry after a lost round 2 — the season is over', () => {
      status.value = 'lost'
      isRoundTwoActive.value = true
      activeReward.value = reward({ round: 2, is_disqualified: true })
      const card = mountCard()
      expect(card.find('[data-test="rwa-hero-trade"]').exists()).toBe(false)
      expect(card.find('[data-test="rwa-hero-more-info"]').exists()).toBe(true)
    })

    // One reward per wallet: an entry that qualified is the wallet's only
    // one, claimed in time or not.
    it('shows the closed window and no retry after an expired entry', () => {
      status.value = 'expired'
      isEntryUsed.value = true
      canEarnReward.value = false
      activeReward.value = reward({ is_qualified: true })
      const card = mountCard()
      expect(card.text()).toContain('Reward expired')
      // The entry cannot be replaced, so the card must not say it can.
      expect(card.text()).toContain(
        'The claim window for this reward has closed.',
      )
      expect(card.text()).not.toContain('participate again')
      expect(card.find('[data-test="rwa-hero-trade"]').exists()).toBe(false)
      expect(card.text()).not.toContain('Not eligible')
      expect(card.get('[data-test="rwa-hero-more-info"]').classes()).toContain(
        'w-full',
      )
    })

    it('says why a broken hold cannot be retried once the season is closed', () => {
      status.value = 'lost'
      canEarnReward.value = false
      isCampaignFull.value = true
      activeReward.value = reward({ is_disqualified: true })
      const card = mountCard()
      expect(card.find('[data-test="rwa-hero-trade"]').exists()).toBe(false)
      expect(card.text()).toContain('Fully claimed')
    })

    it('offers no retry after an expired round 2', () => {
      status.value = 'expired'
      isRoundTwoActive.value = true
      activeReward.value = reward({ round: 2, is_qualified: true })
      expect(mountCard().find('[data-test="rwa-hero-trade"]').exists()).toBe(
        false,
      )
    })
  })

  // Season 3 has one round, and the server states every rule. Staging runs
  // the same season on cents and minutes.
  describe('season 3 rules', () => {
    const DAY = 86_400_000
    const MINUTE = 60_000
    const useRules = (rules: 'production' | 'staging') => {
      const staging = rules === 'staging'
      hasRoundTwo.value = false
      round2HoldDays.value = null
      qualificationAmount.value = staging ? '0.10' : '250'
      holdDurationLabel.value = staging ? '5 minutes' : '21 days'
      activeHoldDurationLabel.value = holdDurationLabel.value
      activeHoldDuration.value = staging
        ? { amount: 5, unit: 'minutes' }
        : { amount: 21, unit: 'days' }
      holdTotalDays.value = activeHoldDuration.value.amount
      const amount = staging ? '0.1 USDC' : '10 USDC'
      rewardAmountLabel.value = amount
      round1RewardAmountLabel.value = amount
      totalRewardAmountLabel.value = amount
    }
    const chips = (card: ReturnType<typeof mountCard>) =>
      card.findAll('.grid > div')
    const currentChip = (card: ReturnType<typeof mountCard>) =>
      chips(card).findIndex(chip =>
        chip.classes().includes('border-border-brand'),
      ) + 1

    it('spells out the production offer: $250, 21 days, 10 USDC', () => {
      useRules('production')
      const card = mountCard()
      const text = flat(card)
      expect(text).toContain('Hold and get 10 USDC')
      expect(text).toContain('Trade $250 or more')
      expect(text).toContain('Hold 21 days: get 10 USDC')
      expect(text).toContain('Get rewarded with 10 USDC')
      expect(card.get('[data-test="rwa-hero-trade"]').text()).toBe(
        'Trade $250+',
      )
      expect(text).not.toContain('14')
    })

    it('spells out the staging offer: $0.10, 5 minutes, 0.1 USDC', () => {
      useRules('staging')
      const card = mountCard()
      const text = flat(card)
      expect(text).toContain('Hold and get 0.1 USDC')
      expect(text).toContain('Trade $0.10 or more')
      expect(text).toContain('Hold 5 minutes: get 0.1 USDC')
      expect(card.get('[data-test="rwa-hero-trade"]').text()).toBe(
        'Trade $0.10+',
      )
    })

    it('titles a production hold "Hold for 21 days" and marks the day it is on', () => {
      useRules('production')
      status.value = 'holding'
      // 9.5 days left of 21: eleven days are behind, the twelfth is running.
      activeReward.value = reward({
        qualification_timestamp: new Date(Date.now() + 9.5 * DAY).toISOString(),
      })
      const card = mountCard()
      expect(flat(card)).toContain('Hold for 21 days. Get 10 USDC.')
      expect(flat(card)).toContain('10 days left')
      expect(chips(card)).toHaveLength(21)
      expect(currentChip(card)).toBe(12)
    })

    it('titles a staging hold "Hold for 5 minutes" and draws one chip a minute', () => {
      useRules('staging')
      status.value = 'holding'
      // 2.5 minutes left of 5: two minutes are behind, the third is running.
      activeReward.value = reward({
        qualification_timestamp: new Date(
          Date.now() + 2.5 * MINUTE,
        ).toISOString(),
      })
      const card = mountCard()
      expect(flat(card)).toContain('Hold for 5 minutes. Get 0.1 USDC.')
      // Counted in days, every moment of this hold would read "1 day left".
      expect(flat(card)).toContain('3 minutes left')
      expect(flat(card)).not.toContain('day left')
      expect(chips(card)).toHaveLength(5)
      expect(currentChip(card)).toBe(3)
    })

    it('marks the chip where a production hold was broken', () => {
      useRules('production')
      status.value = 'lost'
      activeReward.value = reward({
        is_disqualified: true,
        qualification_timestamp: new Date(
          Date.now() + 17.5 * DAY,
        ).toISOString(),
      })
      const card = mountCard()
      const failed = chips(card).findIndex(chip =>
        chip.classes().includes('bg-background-error'),
      )
      expect(chips(card)).toHaveLength(21)
      expect(failed + 1).toBe(4)
    })
  })

  describe('analytics', () => {
    it('reports the round alongside the shared status', () => {
      status.value = 'holding'
      isRoundTwoActive.value = true
      activeReward.value = reward({ round: 2 })
      mountCard()
      expect(trackHoldRewardsMainCardEvent).toHaveBeenCalledWith(
        'Hold_Rewards_Main_Card_Shown',
        { status: 'holding', round: 2 },
      )
    })

    it('tags a CTA click with the round', async () => {
      status.value = 'default'
      const card = mountCard()
      await card.get('[data-test="rwa-hero-trade"]').trigger('click')
      expect(trackRewardsAndOffersEvent).toHaveBeenCalledWith(
        'Clicked_Reward_Offer_CTA',
        expect.objectContaining({ cta: 'trade', round: 1 }),
      )
    })
  })

  it('hands the slot to the fees offer for a restricted region', () => {
    isTradingRestrictedInRegion.value = true
    const text = mountCard().text()
    expect(text).toContain('Zero MEW Fees!')
    expect(text).not.toContain('Hold and get')
  })

  // Not visible: the campaign is switched off, its season block has not
  // arrived, or the season has not started.
  it('hands the slot to the fees offer while the hold campaign is not visible', () => {
    isCampaignVisible.value = false

    const card = mountCard()

    expect(card.text()).toContain('Zero MEW Fees!')
    expect(card.text()).not.toContain('Hold and get')
    expect(card.find('[data-test^="rwa-hero-"]').exists()).toBe(false)
  })

  it('reports no hold card impression while the hold campaign is not visible', () => {
    isCampaignVisible.value = false

    mountCard()

    expect(trackHoldRewardsMainCardEvent).not.toHaveBeenCalled()
  })
})
