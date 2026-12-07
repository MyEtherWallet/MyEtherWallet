import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const openPanel = vi.fn()
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({ openPanel }),
}))
const openModal = vi.fn()
vi.mock('@/stores/holdingsStore', () => ({
  useHoldingsStore: () => ({ openModal }),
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
    // The trade and hold offers promote the two rewards programs, which can be
    // switched off in configs. On here; the last block covers the switches.
    configs.MEW_REWARDS_API_ENABLED = true
    configs.RWA_REWARDS_API_ENABLED = true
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
    configs.RWA_REWARDS_API_ENABLED = true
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

  it('drops the hold offer while the hold campaign API is off', () => {
    configs.RWA_REWARDS_API_ENABLED = false

    expect(titles()).toEqual([
      'homePage.offers.items.trade.title',
      'homePage.offers.items.buy.title',
    ])
  })

  // Peggy is drawn peeking out from behind the right-hand card.
  const peggy = () => mountIt().find('img[src*="peggy-astronaut"]').exists()

  it('shows Peggy behind a full row of offers', () => {
    expect(peggy()).toBe(true)
  })

  it.each([
    ['the Rewards API', 'MEW_REWARDS_API_ENABLED'],
    ['the hold campaign API', 'RWA_REWARDS_API_ENABLED'],
  ] as const)('drops Peggy once %s is off and the row has a gap', (_, key) => {
    configs[key] = false

    expect(peggy()).toBe(false)
  })

  it('keeps the buy offer working with both off', async () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.RWA_REWARDS_API_ENABLED = false

    const cards = mountIt().findAll('[data-test="rewards-card"]')
    expect(cards.length).toBe(1)
    await cards[0].trigger('click')

    expect(openPanel).toHaveBeenCalledWith('purchase')
  })
})
