import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'

const markShown = vi.fn(() => ({
  entry: { title: 'Trade AAPL', description: 'Now', ctaText: 'Go' },
  variant: 'A',
}))
vi.mock('@/stores/marketingVariantStore', () => ({
  useMarketingVariantStore: defineStore('marketing', () => ({
    canShow: ref(true),
    load: vi.fn(),
    markShown,
    trackDismiss: vi.fn(),
    trackCtaClick: vi.fn(),
  })),
}))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: defineStore('global', () => ({
    isTradingRestrictedInRegion: ref(false),
  })),
}))
const showReminder = ref(true)
vi.mock('@/stores/stocksUnlockStore', () => ({
  useStocksUnlockStore: defineStore('stocksUnlock', () => ({ showReminder })),
}))

import MarketingTooltip from '@/components/core_layouts/MarketingTooltip.vue'
import BaseTooltip from '@/components/core_layouts/BaseTooltip.vue'

const i18n = createI18n({ legacy: false, locale: 'en', missingWarn: false })

describe('MarketingTooltip', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    showReminder.value = true
  })

  it('waits behind the Stocks trading unlocked reminder', async () => {
    const wrapper = mount(MarketingTooltip, {
      props: { anchor: document.createElement('button') },
      global: { plugins: [i18n], stubs: { teleport: true } },
    })
    expect(markShown).not.toHaveBeenCalled()
    expect(wrapper.getComponent(BaseTooltip).props('visible')).toBe(false)

    showReminder.value = false
    await nextTick()
    expect(markShown).toHaveBeenCalledOnce()
    expect(wrapper.getComponent(BaseTooltip).props('visible')).toBe(true)
  })
})
