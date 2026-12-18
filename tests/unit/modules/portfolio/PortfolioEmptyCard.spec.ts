import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

vi.mock('@/stores/stocksStore', () => ({
  useStocksStore: defineStore('stocks', () => ({
    stockIconBySymbol: () => undefined,
  })),
}))
const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
// The real module reaches walletStore and, through it, the Ledger SDK.
const trackClickTokenTradeEvent = vi.hoisted(() => vi.fn())
vi.mock('@/analytics', () => ({
  analytics: { trackClickTokenTradeEvent },
  ClickTokenTradeEvent: { BUY: 'buy' },
  ClickTokenTradeLocation: { PORTFOLIO_NO_BALANCE: 'portfolio_no_balance' },
}))
vi.mock('@/components/core_layouts/wallet/TheDepositDialog.vue', () => ({
  default: {
    name: 'TheDepositDialog',
    props: ['openDialog'],
    template: '<i />',
  },
}))

import PortfolioEmptyCard from '@/modules/portfolio/components/PortfolioEmptyCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const mountCard = () =>
  mount(PortfolioEmptyCard, { global: { plugins: [i18n] } })

describe('PortfolioEmptyCard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('opens the deposit modal', async () => {
    const wrapper = mountCard()
    await wrapper.get('[data-testid="empty-deposit"]').trigger('click')
    expect(
      wrapper.getComponent({ name: 'TheDepositDialog' }).props('openDialog'),
    ).toBe(true)
  })

  it('opens Buy with ETH picked', async () => {
    const menu = useWalletMenuStore()
    await mountCard().get('[data-testid="empty-buy"]').trigger('click')
    expect(menu.selectedPurchaseCoinId).toBe('ethereum')
    expect(menu.walletPanel).toBe('purchase')
    expect(trackClickTokenTradeEvent).toHaveBeenCalledWith('buy', {
      location: 'portfolio_no_balance',
      token: 'ETH',
    })
  })

  it('takes Discover stocks to the Stocks page', async () => {
    await mountCard()
      .get('[data-testid="empty-discover-stocks"]')
      .trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'Stocks' })
  })
})
