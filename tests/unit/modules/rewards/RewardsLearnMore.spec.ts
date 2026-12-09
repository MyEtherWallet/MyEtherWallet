import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import enRewards from '@/i18n/locales/rewards/en.json'
import enRwaRewards from '@/i18n/locales/rwaRewards/en.json'

// The real module loads Amplitude and the hw-wallet chain.
const trackRewardsAndOffersEvent = vi.fn()
vi.mock('@/analytics', () => ({
  analytics: {
    trackRewardsEvent: vi.fn(),
    trackRewardsAndOffersEvent,
  },
  RewardsEvent: {},
  RerwadsAndOffersEvent: { CLICKED_CTA: 'Clicked_Reward_Offer_CTA' },
}))
vi.mock('pinia', async orig => ({
  ...(await orig<typeof import('pinia')>()),
  storeToRefs: (store: unknown) => store,
}))

// What the active campaign rule serves, as the store presents it.
const holdDurationLabel = ref('3 days')
const isBanned = ref(false)
vi.mock('@/stores/rewardsStore', () => ({
  useRewardsStore: () => ({
    isBanned,
    minSpendTrade: ref('250'),
    rewardAmount: ref('5'),
    minRwaBalanceUsd: ref(100),
    holdDurationLabel,
    tradeClaimed: ref(false),
    tradeNoRewards: ref(false),
    isRewardsPaused: ref(false),
    tradeRemainingPct: ref(100),
    tradeRemainingCount: ref(5),
    tradeTotal: ref(10),
  }),
}))
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({
    isOpenSideMenu: ref(false),
    setWalletPanel: vi.fn(),
    setIsOpenSideMenu: vi.fn(),
  }),
}))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: () => ({
    selectedNetwork: ref('ETHEREUM'),
    setSelectedNetwork: vi.fn(),
  }),
}))
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: vi.fn() }),
}))

const { default: RewardsLearnMore } =
  await import('@/modules/rewards/RewardsLearnMore.vue')

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { ...enRewards, ...enRwaRewards } },
})

// The sentence is the locale file's to word. What the pop up owes is the
// served figures in it.
const minBalanceLine = (duration: string) =>
  i18n.global.t('rewards.info_min_rwa_balance', { amount: 100, duration })

const mountIt = () =>
  mount(RewardsLearnMore, {
    props: { isOpen: true },
    global: {
      plugins: [i18n],
      stubs: {
        AppModal: { template: '<div><slot /></div>' },
        RewardsRows: true,
        AppIcon: true,
        AppDivider: true,
        TradeIcon: true,
      },
    },
  })

const TERMS = '[data-test="rewards-learn-more-terms"]'

describe('RewardsLearnMore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    holdDurationLabel.value = '3 days'
    isBanned.value = false
  })

  // The rules endpoint sets how long the balance must be held: the terms must
  // quote it, not a duration written into the copy.
  it('quotes the balance and the hold duration the campaign rule serves', async () => {
    const wrapper = mountIt()

    expect(minBalanceLine('3 days')).toContain('$100')
    expect(minBalanceLine('3 days')).toContain('3 days')
    expect(wrapper.text()).toContain(minBalanceLine('3 days'))

    holdDurationLabel.value = '2 weeks'
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain(minBalanceLine('2 weeks'))
    expect(wrapper.text()).not.toContain('3 days')
  })

  // The same row the Trade & Hold modal ends with.
  describe('terms and conditions', () => {
    it('links the terms of service under the reward row', () => {
      const wrapper = mountIt()

      const terms = wrapper.get(TERMS)
      expect(terms.text()).toBe('Terms & conditions')
      expect(terms.attributes('href')).toBe(
        'https://www.myetherwallet.com/terms-of-service',
      )
      expect(terms.attributes('target')).toBe('_blank')
      expect(terms.attributes('rel')).toBe('noopener')

      // Info, reward row, terms: a divider between each.
      const order = wrapper
        .findAll(`app-divider-stub, rewards-rows-stub, ${TERMS}`)
        .map(part => part.element.tagName.toLowerCase())
      expect(order).toEqual([
        'app-divider-stub',
        'rewards-rows-stub',
        'app-divider-stub',
        'a',
      ])
    })

    it('reports a click on the link as a trade campaign CTA', async () => {
      const wrapper = mountIt()

      await wrapper.get(TERMS).trigger('click')

      expect(trackRewardsAndOffersEvent).toHaveBeenCalledTimes(1)
      expect(trackRewardsAndOffersEvent).toHaveBeenCalledWith(
        'Clicked_Reward_Offer_CTA',
        { campaign: 'trade', cta: 'terms' },
      )
    })

    // A banned wallet gets no reward row, and no second divider with it.
    it('keeps the link for a banned wallet', () => {
      isBanned.value = true

      const wrapper = mountIt()

      expect(wrapper.find('rewards-rows-stub').exists()).toBe(false)
      expect(wrapper.findAll('app-divider-stub')).toHaveLength(1)
      expect(wrapper.get(TERMS).text()).toBe('Terms & conditions')
    })
  })
})
