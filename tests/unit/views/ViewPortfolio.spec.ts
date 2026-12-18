import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'

const isWalletConnected = ref(true)
// walletStore pulls in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({ isWalletConnected })),
}))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: defineStore('global', () => ({
    isTradingRestrictedInRegion: ref(false),
  })),
}))
const isEmpty = ref(false)
vi.mock('@/modules/portfolio/composables/usePortfolioHoldings', () => ({
  usePortfolioHoldings: () => ({ isEmpty }),
}))
// Sections are stubbed by shallowMount; these keep their imports from loading
// stores the test doesn't provide.
const stub = vi.hoisted(() => (name: string) => ({
  default: { name, template: '<i />' },
}))
vi.mock('@/modules/portfolio/PortfolioBalanceCard.vue', () =>
  stub('PortfolioBalanceCard'),
)
vi.mock('@/modules/portfolio/PortfolioPerpsCard.vue', () =>
  stub('PortfolioPerpsCard'),
)
vi.mock('@/modules/portfolio/PortfolioValueChart.vue', () =>
  stub('PortfolioValueChart'),
)
vi.mock('@/modules/portfolio/PortfolioAssets.vue', () =>
  stub('PortfolioAssets'),
)
vi.mock('@/modules/portfolio/PortfolioBreakdown.vue', () =>
  stub('PortfolioBreakdown'),
)
vi.mock('@/modules/portfolio/PortfolioPerformance.vue', () =>
  stub('PortfolioPerformance'),
)
vi.mock('@/modules/portfolio/PortfolioActivity.vue', () =>
  stub('PortfolioActivity'),
)
vi.mock('@/modules/portfolio/components/ConnectWallet.vue', () =>
  stub('ConnectWallet'),
)
vi.mock('@/modules/portfolio/components/PortfolioEmptyCard.vue', () =>
  stub('PortfolioEmptyCard'),
)
vi.mock('@/modules/portfolio/components/PortfolioExplore.vue', () =>
  stub('PortfolioExplore'),
)
vi.mock('@/modules/rwa_rewards/RwaRewardsSection.vue', () =>
  stub('RwaRewardsSection'),
)

import ViewPortfolio from '@/views/ViewPortfolio.vue'

const shown = () => {
  const wrapper = shallowMount(ViewPortfolio)
  return [
    'PortfolioBalanceCard',
    'PortfolioPerpsCard',
    'ConnectWallet',
    'PortfolioEmptyCard',
    'PortfolioValueChart',
    'PortfolioExplore',
    'PortfolioAssets',
    'PortfolioBreakdown',
    'PortfolioPerformance',
    'PortfolioActivity',
    'RwaRewardsSection',
  ].filter(name => wrapper.findComponent({ name }).exists())
}

describe('ViewPortfolio', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    isWalletConnected.value = true
    isEmpty.value = false
  })

  it('asks to connect a wallet, next to a greyed-out balance card', () => {
    isWalletConnected.value = false
    isEmpty.value = true
    expect(shown()).toEqual(['PortfolioBalanceCard', 'ConnectWallet'])
  })

  it('asks for ETH on an empty account, with Explore portfolios below', () => {
    isEmpty.value = true
    expect(shown()).toEqual([
      'PortfolioBalanceCard',
      'PortfolioPerpsCard',
      'PortfolioEmptyCard',
      'PortfolioExplore',
    ])
  })

  it('shows every section once the account holds something', () => {
    expect(shown()).toEqual([
      'PortfolioBalanceCard',
      'PortfolioPerpsCard',
      'PortfolioValueChart',
      'PortfolioAssets',
      'PortfolioBreakdown',
      'PortfolioPerformance',
      'PortfolioActivity',
      'RwaRewardsSection',
    ])
  })
})
