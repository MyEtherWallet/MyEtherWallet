import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { nextTick, ref } from 'vue'

// AppAvatar's network type reaches chainsStore and, through it, the Ledger SDK.
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: defineStore('chains', () => ({ allChains: ref([]) })),
}))
// Its rules are covered in stocksUnlockStore.spec.
const showReminder = ref(true)
const dismissReminder = vi.fn()
vi.mock('@/stores/stocksUnlockStore', () => ({
  useStocksUnlockStore: defineStore('stocksUnlock', () => ({
    showReminder,
    dismissReminder,
  })),
}))

import StocksUnlockedTooltip from '@/components/core_layouts/StocksUnlockedTooltip.vue'
import BaseTooltip from '@/components/core_layouts/BaseTooltip.vue'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const mountTooltip = () =>
  mount(StocksUnlockedTooltip, {
    props: { anchor: document.createElement('button') },
    global: { plugins: [i18n], stubs: { teleport: true } },
  })

describe('StocksUnlockedTooltip', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    showReminder.value = true
  })

  it('points a dark reminder at Trade while the offer is open', () => {
    const tooltip = mountTooltip().getComponent(BaseTooltip)
    expect(tooltip.props()).toMatchObject({ visible: true, tone: 'dark' })
  })

  it('steps aside while a panel is open, and ends when dismissed', async () => {
    const wrapper = mountTooltip()
    useWalletMenuStore().openPanel('swap')
    await nextTick()
    expect(wrapper.getComponent(BaseTooltip).props('visible')).toBe(false)

    wrapper.getComponent(BaseTooltip).vm.$emit('dismiss')
    expect(dismissReminder).toHaveBeenCalledOnce()
  })
})
