import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import enRewards from '@/i18n/locales/rewards/en.json'
import enRwaRewards from '@/i18n/locales/rwaRewards/en.json'

// The real module loads Amplitude and the hw-wallet chain.
const trackRewardsAndOffersEvent = vi.fn()
vi.mock('@/analytics', () => ({
  analytics: { trackRewardsAndOffersEvent },
  RerwadsAndOffersEvent: { CLICKED_CTA: 'Clicked_Reward_Offer_CTA' },
}))
vi.mock('pinia', async orig => ({
  ...(await orig<typeof import('pinia')>()),
  storeToRefs: (store: unknown) => store,
}))

// What the rewards store says of the selected wallet's trades.
const hasClaimableTradeReward = ref(false)
const isClaimingTradeReward = ref(false)
const claimTradeRewards = vi.fn()
vi.mock('@/stores/rewardsStore', () => ({
  useRewardsStore: () => ({
    rewardAmount: ref('5'),
    rewardAsset: ref('USDC'),
    hasClaimableTradeReward,
    isClaimingTradeReward,
    claimTradeRewards,
  }),
}))
vi.mock('@/stores/walletMenuStore', () => ({
  useWalletMenuStore: () => ({ isOpenSideMenu: ref(false) }),
}))

const { default: RewardsRows } =
  await import('@/modules/rewards/RewardsRows.vue')

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { ...enRewards, ...enRwaRewards } },
})

const CLAIM = '[data-test="rewards-row-claim"]'
const TRADE = '[data-test="rewards-row-trade"]'

const mountRows = (over: Record<string, unknown> = {}) =>
  mount(RewardsRows, {
    props: {
      tradeClaimed: false,
      tradeNoRewards: false,
      tradePaused: false,
      tradeRemainingPct: 50,
      tradeRemainingCount: 5,
      tradeTotal: 10,
      minSpendTrade: '250',
      ...over,
    },
    global: { plugins: [i18n], directives: { ripple: {} } },
  })

describe('RewardsRows — the trade reward button', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hasClaimableTradeReward.value = false
    isClaimingTradeReward.value = false
  })

  it('leads to a trade while there is no reward to claim', async () => {
    const rows = mountRows()
    expect(rows.find(CLAIM).exists()).toBe(false)
    expect(rows.get(TRADE).text()).toBe('Trade $250+')

    await rows.get(TRADE).trigger('click')

    expect(rows.emitted('trade')).toHaveLength(1)
    expect(claimTradeRewards).not.toHaveBeenCalled()
  })

  it('offers the claim in place of the trade once a reward is claimable', async () => {
    hasClaimableTradeReward.value = true
    const rows = mountRows()
    expect(rows.find(TRADE).exists()).toBe(false)
    expect(rows.get(CLAIM).text()).toBe('Claim 5 USDC')

    await rows.get(CLAIM).trigger('click')

    expect(claimTradeRewards).toHaveBeenCalledTimes(1)
    expect(rows.emitted('trade')).toBeUndefined()
    expect(trackRewardsAndOffersEvent).toHaveBeenCalledWith(
      'Clicked_Reward_Offer_CTA',
      { campaign: 'trade', cta: 'claim' },
    )
  })

  it('turns into the claim as a trade becomes claimable', async () => {
    const rows = mountRows()
    expect(rows.find(CLAIM).exists()).toBe(false)

    hasClaimableTradeReward.value = true
    await nextTick()

    expect(rows.get(CLAIM).text()).toBe('Claim 5 USDC')
    expect(rows.find(TRADE).exists()).toBe(false)
  })

  it('takes no second press while the claim is being posted', async () => {
    hasClaimableTradeReward.value = true
    isClaimingTradeReward.value = true
    const rows = mountRows()

    expect(rows.get(CLAIM).attributes('disabled')).toBeDefined()
    await rows.get(CLAIM).trigger('click')

    expect(claimTradeRewards).not.toHaveBeenCalled()
  })

  it.each([
    ['the wallet already has its reward', { tradeClaimed: true }],
    ['no rewards are left', { tradeNoRewards: true }],
    ['rewards are paused', { tradePaused: true }],
  ])('shows neither button while %s', (_name, over) => {
    hasClaimableTradeReward.value = true
    const rows = mountRows(over)

    expect(rows.find(CLAIM).exists()).toBe(false)
    expect(rows.find(TRADE).exists()).toBe(false)
  })
})
