import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, defineStore, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { PerpsEventSource } from '@/analytics/events'

const isWatchOnly = ref(false)
const selectedNetwork = ref('ETHEREUM')
// walletStore pulls in the Ledger SDK, which breaks test load.
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: defineStore('wallet', () => ({ isWatchOnly })),
}))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: defineStore('global', () => ({ selectedNetwork })),
}))

const token = ref<string | null>(null)
const login = vi.fn()
vi.mock('@/modules/perps/composables/usePerpsAuth', () => ({
  usePerpsAuth: () => ({
    token,
    login,
    isAuthenticating: ref(false),
    showSigningPrompt: ref(false),
    signingMessage: ref(''),
    isHardwareWalletSigning: ref(false),
    isWaitingForConfirm: ref(false),
    confirmSign: vi.fn(),
    cancelSign: vi.fn(),
  }),
}))
const positions = ref<unknown[]>([])
vi.mock('@/modules/perps/composables/usePerpsPositions', () => ({
  usePerpsPositions: () => ({ positions }),
}))
const isPerpsRestricted = ref(false)
vi.mock('@/modules/perps/composables/usePerpsRestriction', () => ({
  usePerpsRestriction: () => ({ isPerpsRestricted }),
}))
vi.mock('@/modules/perps/composables/usePerpsStatus', () => ({
  usePerpsStatus: () => ({ isServiceUnavailable: ref(false) }),
}))
const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/modules/perps/components/PerpsSigningPrompt.vue', () => ({
  default: { template: '<i />' },
}))

import PortfolioPerpsCard from '@/modules/portfolio/PortfolioPerpsCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      perps: { banner: { 'sign-in-button': 'Sign in' } },
      portfolio: {
        perps: {
          title: 'Perpetuals account',
          open_positions:
            'No open positions | {count} open position | {count} open positions',
          not_connected: 'Not connected',
        },
      },
    },
  },
})

const mountCard = () =>
  mount(PortfolioPerpsCard, { global: { plugins: [i18n] } })

const signIn = (w: ReturnType<typeof mountCard>) =>
  w.findAll('button').find(b => b.text() === 'Sign in')

describe('PortfolioPerpsCard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    token.value = null
    positions.value = []
    isWatchOnly.value = false
    selectedNetwork.value = 'ETHEREUM'
    isPerpsRestricted.value = false
  })

  it('signs in to perps from the card when not connected', async () => {
    const wrapper = mountCard()
    expect(wrapper.text()).toContain('Not connected')
    await signIn(wrapper)!.trigger('click')
    expect(login).toHaveBeenCalledWith(PerpsEventSource.PORTFOLIO_PAGE)
    expect(push).not.toHaveBeenCalled()
  })

  it('shows the open positions once signed in and links to perps', async () => {
    token.value = 'jwt'
    positions.value = [{}, {}]
    const wrapper = mountCard()
    expect(wrapper.text()).toContain('2 open positions')
    expect(signIn(wrapper)).toBeUndefined()
    await wrapper.get('[data-testid="cell"]').trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'Perps' })
  })

  it('leaves signing to the perps page off Ethereum or watch-only', () => {
    selectedNetwork.value = 'BASE'
    expect(signIn(mountCard())).toBeUndefined()
    selectedNetwork.value = 'ETHEREUM'
    isWatchOnly.value = true
    expect(signIn(mountCard())).toBeUndefined()
  })

  it('hides itself where perps is restricted', () => {
    isPerpsRestricted.value = true
    expect(
      mountCard().find('[data-testid="portfolio-perps-card"]').exists(),
    ).toBe(false)
  })
})
