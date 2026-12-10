import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import i18n from '@/i18n'

// Store doubles: the real stores import walletStore and the hw-wallet chain.
const canEarnReward = ref(true)
const qualificationAmount = ref('250')
const openModal = vi.fn()
vi.mock('@/stores/holdingsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useHoldingsStore: defineStore('holdingsStore', () => ({
      canEarnReward,
      qualificationAmount,
      openModal,
    })),
  }
})

const isBanned = ref<boolean | null>(false)
const isRewardsPaused = ref(false)
vi.mock('@/stores/rewardsStore', async () => {
  const { defineStore } = await import('pinia')
  return {
    useRewardsStore: defineStore('rewards', () => ({
      isBanned,
      isRewardsPaused,
    })),
  }
})

import RewardsSmallBanner from '@/modules/rewards/RewardsSmallBanner.vue'

type Location =
  'small-banner-swap' | 'small-banner-trade' | 'small-banner-bridge'
const mountBanner = (location: Location) =>
  mount(RewardsSmallBanner, {
    props: { location },
    global: { plugins: [i18n] },
  })
const flat = (w: ReturnType<typeof mountBanner>) =>
  w.text().replace(/\s+/g, ' ')

describe('RewardsSmallBanner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    canEarnReward.value = true
    qualificationAmount.value = '250'
    isBanned.value = false
    isRewardsPaused.value = false
  })

  describe.each<Location>(['small-banner-trade', 'small-banner-bridge'])(
    'the hold offer at %s',
    location => {
      it('advertises the hold reward and its minimum', async () => {
        const banner = mountBanner(location)

        expect(flat(banner)).toContain('Trade, hold and get 10 USDC')
        expect(flat(banner)).toContain('Trade $250 to qualify')

        await banner.get('.cursor-pointer').trigger('click')
        expect(openModal).toHaveBeenCalledTimes(1)
      })

      // The season is closed to new entries, or this wallet has used its own.
      it('is hidden when a new trade cannot earn the reward', () => {
        canEarnReward.value = false

        expect(mountBanner(location).text()).toBe('')
      })

      it('is hidden for a banned wallet', () => {
        isBanned.value = true

        expect(mountBanner(location).text()).toBe('')
      })
    },
  )

  describe('the swap offer', () => {
    it('does not depend on the hold reward', () => {
      canEarnReward.value = false

      expect(flat(mountBanner('small-banner-swap'))).toContain(
        'Swap $50+ on Ethereum and Earn 5 USDC',
      )
    })

    it('is hidden while the rewards are paused and the hold reward is spent', () => {
      canEarnReward.value = false
      isRewardsPaused.value = true

      expect(mountBanner('small-banner-swap').text()).toBe('')
    })
  })
})
