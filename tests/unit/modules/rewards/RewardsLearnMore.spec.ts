import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import enRewards from '@/i18n/locales/rewards/en.json'

// The real module loads Amplitude and the hw-wallet chain.
vi.mock('@/analytics', () => ({
  analytics: {
    trackRewardsEvent: vi.fn(),
    trackRewardsAndOffersEvent: vi.fn(),
  },
  RewardsEvent: {},
  RerwadsAndOffersEvent: {},
}))
vi.mock('pinia', async orig => ({
  ...(await orig<typeof import('pinia')>()),
  storeToRefs: (store: unknown) => store,
}))

// What the active campaign rule serves, as the store presents it.
const holdDurationLabel = ref('3 days')
vi.mock('@/stores/rewardsStore', () => ({
  useRewardsStore: () => ({
    isBanned: ref(false),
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

const mountIt = () =>
  mount(RewardsLearnMore, {
    props: { isOpen: true },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enRewards },
        }),
      ],
      stubs: {
        AppModal: { template: '<div><slot /></div>' },
        RewardsRows: true,
        AppIcon: true,
        AppDivider: true,
        TradeIcon: true,
      },
    },
  })

describe('RewardsLearnMore', () => {
  // The rules endpoint sets how long the balance must be held: the terms must
  // quote it, not a duration written into the copy.
  it('quotes the balance and the hold duration the campaign rule serves', async () => {
    const wrapper = mountIt()

    expect(wrapper.text()).toContain(
      'The wallet must hold at least $100 in RWA assets for the 3 days leading up to the trade.',
    )

    holdDurationLabel.value = '2 weeks'
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('for the 2 weeks leading up to the trade')
  })
})
