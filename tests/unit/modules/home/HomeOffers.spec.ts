import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const openPanel = vi.fn()
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({ openPanel }),
}))
const openModal = vi.fn()
// Whether the hold offer is listed is the store's call: switched on, a first
// answer in, and the season not known to be before its start. It needs no
// season block, so a visitor the season refuses still sees the offer.
const isCampaignListed = ref(true)
vi.mock('@/stores/holdingsStore', () => ({
  useHoldingsStore: () => ({ openModal, isCampaignListed }),
}))
// The trade offer reads the campaign minimum and reward amount from the rewards store.
vi.mock('@/stores/rewardsStore', async () => {
  const { ref } = await import('vue')
  return {
    useRewardsStore: () => ({
      minSpendTrade: ref('250'),
      rewardAmount: ref('5'),
    }),
  }
})
// The trade-info modal self-fetches rewards data on mount — stub it.
vi.mock('@/modules/rwa_rewards/RwaTradeInfoModal.vue', () => ({
  default: {
    props: ['isOpen'],
    template: '<div data-test="trade-info-modal" />',
  },
}))

import HomeOffers from '@/modules/home/sections/HomeOffers.vue'
import configs from '@/configs'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const mountIt = () => mount(HomeOffers, { global: { plugins: [i18n] } })

describe('HomeOffers', () => {
  beforeEach(() => {
    openPanel.mockClear()
    openModal.mockClear()
    // The trade and hold offers promote the two rewards programs: the trade
    // offer follows its switch in configs, the hold offer the store's listing
    // rule. Both on here; the last block covers them.
    configs.MEW_REWARDS_API_ENABLED = true
    isCampaignListed.value = true
    // Each of the two also has a switch of its own for its card.
    configs.HOME_TRADE_OFFER_ENABLED = true
    configs.HOME_HOLD_OFFER_ENABLED = true
  })

  it('renders one AppRewardsCard per offer', () => {
    expect(mountIt().findAll('[data-test="rewards-card"]').length).toBe(3)
  })

  it('trade card opens the trade-info modal (Portfolio trade popup)', async () => {
    const w = mountIt()
    expect(w.find('[data-test="trade-info-modal"]').exists()).toBe(false)
    await w.findAll('[data-test="rewards-card"]')[0].trigger('click')
    expect(w.find('[data-test="trade-info-modal"]').exists()).toBe(true)
    expect(openPanel).not.toHaveBeenCalled()
  })

  it('buy card opens the purchase side-panel', async () => {
    await mountIt().findAll('[data-test="rewards-card"]')[1].trigger('click')
    expect(openPanel).toHaveBeenCalledWith('purchase')
  })

  it('hold card opens the holdings rewards modal (Portfolio hold popup)', async () => {
    await mountIt().findAll('[data-test="rewards-card"]')[2].trigger('click')
    expect(openModal).toHaveBeenCalledTimes(1)
    expect(openPanel).not.toHaveBeenCalled()
  })
})

describe('HomeOffers — a rewards program switched off', () => {
  beforeEach(() => {
    openPanel.mockClear()
    openModal.mockClear()
    configs.MEW_REWARDS_API_ENABLED = true
    isCampaignListed.value = true
    configs.HOME_TRADE_OFFER_ENABLED = true
    configs.HOME_HOLD_OFFER_ENABLED = true
  })

  // No messages are loaded, so each card shows its translation keys.
  const titles = () =>
    mountIt()
      .findAll('[data-test="rewards-title"]')
      .map(title => title.text())

  it('drops the trade offer while the Rewards API is off', () => {
    configs.MEW_REWARDS_API_ENABLED = false

    expect(titles()).toEqual([
      'homePage.offers.items.buy.title',
      'homePage.offers.items.hold.title',
    ])
  })

  // Not listed: the campaign is switched off, no answer is in yet, or the
  // season has not started.
  it('drops the hold offer while the hold campaign is not listed', () => {
    isCampaignListed.value = false

    expect(titles()).toEqual([
      'homePage.offers.items.trade.title',
      'homePage.offers.items.buy.title',
    ])
  })

  // The cards' own switches hide a card and nothing else: the program behind
  // it stays on.
  it('drops the trade offer while its card is switched off', () => {
    configs.HOME_TRADE_OFFER_ENABLED = false

    expect(titles()).toEqual([
      'homePage.offers.items.buy.title',
      'homePage.offers.items.hold.title',
    ])
  })

  it('drops the hold offer while its card is switched off', () => {
    configs.HOME_HOLD_OFFER_ENABLED = false

    expect(titles()).toEqual([
      'homePage.offers.items.trade.title',
      'homePage.offers.items.buy.title',
    ])
  })

  // A card's switch only hides: on, the card still follows its program.
  it('keeps the trade offer out while the Rewards API is off, whatever its card says', () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.HOME_TRADE_OFFER_ENABLED = true

    expect(titles()).not.toContain('homePage.offers.items.trade.title')
  })

  it('keeps the hold offer out while the campaign is not listed, whatever its card says', () => {
    isCampaignListed.value = false
    configs.HOME_HOLD_OFFER_ENABLED = true

    expect(titles()).not.toContain('homePage.offers.items.hold.title')
  })

  // Peggy is drawn peeking out from behind the right-hand card.
  const peggy = () => mountIt().find('img[src*="peggy-astronaut"]').exists()

  it('shows Peggy behind a full row of offers', () => {
    expect(peggy()).toBe(true)
  })

  it('drops Peggy once a card is switched off and the row has a gap', () => {
    configs.HOME_HOLD_OFFER_ENABLED = false

    expect(peggy()).toBe(false)
  })

  it('drops Peggy once the Rewards API is off and the row has a gap', () => {
    configs.MEW_REWARDS_API_ENABLED = false

    expect(peggy()).toBe(false)
  })

  it('drops Peggy once the hold campaign is not listed and the row has a gap', () => {
    isCampaignListed.value = false

    expect(peggy()).toBe(false)
  })

  it('keeps the buy offer working with both off', async () => {
    configs.MEW_REWARDS_API_ENABLED = false
    isCampaignListed.value = false

    const cards = mountIt().findAll('[data-test="rewards-card"]')
    expect(cards.length).toBe(1)
    await cards[0].trigger('click')

    expect(openPanel).toHaveBeenCalledWith('purchase')
  })
})
