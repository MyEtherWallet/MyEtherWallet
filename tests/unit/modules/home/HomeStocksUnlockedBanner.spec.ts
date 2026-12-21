import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'

// Its rules are covered in stocksUnlockStore.spec.
const showBanner = ref(true)
const dismissBanner = vi.fn()
vi.mock('@/stores/stocksUnlockStore', () => ({
  useStocksUnlockStore: defineStore('stocksUnlock', () => ({
    showBanner,
    dismissBanner,
  })),
}))

import HomeStocksUnlockedBanner from '@/modules/home/components/HomeStocksUnlockedBanner.vue'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const mountBanner = () =>
  mount(HomeStocksUnlockedBanner, { global: { plugins: [i18n] } })

describe('HomeStocksUnlockedBanner', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    showBanner.value = true
  })

  it('opens the trading module from Start trading', async () => {
    await mountBanner()
      .get('[data-testid="stocks-unlocked-banner-cta"]')
      .trigger('click')
    expect(useWalletMenuStore().walletPanel).toBe('trade')
  })

  it('dismisses for good from its close button', async () => {
    await mountBanner()
      .get('[data-testid="stocks-unlocked-banner-dismiss"]')
      .trigger('click')
    expect(dismissBanner).toHaveBeenCalledOnce()
  })

  it('renders nothing once the store says so', () => {
    showBanner.value = false
    expect(
      mountBanner().find('[data-testid="stocks-unlocked-banner"]').exists(),
    ).toBe(false)
  })
})
