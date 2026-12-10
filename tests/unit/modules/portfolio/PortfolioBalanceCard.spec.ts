import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'
import BigNumber from 'bignumber.js'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

// walletStore / chainsStore pull in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({
    walletAddress: ref('0x71C8000000000000000000000000000000389a'),
    isWatchOnly: ref(false),
    isLoadingBalances: ref(false),
    totalFiatPortfolioValueBN: ref(BigNumber(80.03)),
    totalStockBalanceFiatBN: ref(BigNumber(32.01)),
  })),
}))
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: defineStore('chains', () => ({
    selectedChain: ref({ nameLong: 'Ethereum' }),
  })),
}))
vi.mock('@/composables/useCurrency', () => ({
  useCurrency: () => ({
    formatFiat: (v: BigNumber.Value) => ({
      display: `$${BigNumber(v).toFixed(2)}`,
    }),
  }),
}))
vi.mock('@/modules/portfolio/composables/usePortfolioHoldings', () => ({
  usePortfolioHoldings: () => ({ holdings: ref([]) }),
}))
vi.mock('@/components/core_layouts/wallet/TheDepositDialog.vue', () => ({
  default: {
    name: 'TheDepositDialog',
    props: ['openDialog'],
    template: '<i />',
  },
}))

import PortfolioBalanceCard from '@/modules/portfolio/PortfolioBalanceCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      common: { crypto: 'Crypto', stocks: 'Stocks' },
      portfolio: {
        balance: {
          add: 'Add to portfolio',
          trade_stocks: 'Trade stocks',
          buy_crypto: 'Buy crypto',
          deposit_assets: 'Deposit assets',
        },
      },
    },
  },
})

const mountCard = () =>
  mount(PortfolioBalanceCard, {
    global: { plugins: [i18n] },
    attachTo: document.body,
  })

const pick = async (w: ReturnType<typeof mountCard>, title: string) => {
  await w.get('[aria-label="Add to portfolio"]').trigger('click')
  await flushPromises()
  const row = w.findAll('[role="menuitem"]').find(r => r.text() === title)
  await row!.trigger('click')
}

describe('PortfolioBalanceCard', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the address, network, total and its crypto / stocks split', () => {
    const text = mountCard().text()
    expect(text).toContain('0x71C8...389a')
    expect(text).toContain('Ethereum')
    expect(text).toContain('$80.03')
    expect(text).toMatch(/Crypto\s*\$48\.02/)
    expect(text).toMatch(/Stocks\s*\$32\.01/)
  })

  it('opens the menu entries in this order', async () => {
    const wrapper = mountCard()
    await wrapper.get('[aria-label="Add to portfolio"]').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="menuitem"]').map(r => r.text())).toEqual([
      'Trade stocks',
      'Buy crypto',
      'Deposit assets',
    ])
  })

  it('wires each entry to its panel or dialog', async () => {
    const wrapper = mountCard()
    const menu = useWalletMenuStore()

    await pick(wrapper, 'Trade stocks')
    expect(menu.walletPanel).toBe('trade')
    expect(menu.isOpenSideMenu).toBe(true)

    await pick(wrapper, 'Buy crypto')
    expect(menu.walletPanel).toBe('purchase')

    await pick(wrapper, 'Deposit assets')
    expect(
      wrapper.getComponent({ name: 'TheDepositDialog' }).props('openDialog'),
    ).toBe(true)
  })
})
