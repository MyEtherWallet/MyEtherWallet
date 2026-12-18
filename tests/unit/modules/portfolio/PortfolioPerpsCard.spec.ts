import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { ref } from 'vue'

const token = ref<string | null>(null)
vi.mock('@/modules/perps/composables/usePerpsAuth', () => ({
  usePerpsAuth: () => ({ token }),
}))
const positions = ref<unknown[]>([])
vi.mock('@/modules/perps/composables/usePerpsPositions', () => ({
  usePerpsPositions: () => ({ positions }),
}))
const isPerpsRestricted = ref(false)
vi.mock('@/modules/perps/composables/usePerpsRestriction', () => ({
  usePerpsRestriction: () => ({ isPerpsRestricted }),
}))
const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

import PortfolioPerpsCard from '@/modules/portfolio/PortfolioPerpsCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        perps: {
          title: 'Perpetuals account',
          open_positions:
            'No open positions | {count} open position | {count} open positions',
          sign_up: 'Sign up',
        },
      },
    },
  },
})

const mountCard = () =>
  mount(PortfolioPerpsCard, { global: { plugins: [i18n] } })

describe('PortfolioPerpsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    token.value = null
    positions.value = []
    isPerpsRestricted.value = false
  })

  it('asks to sign up without a perps session, and the row opens perps', async () => {
    const wrapper = mountCard()
    expect(wrapper.text()).toContain('Sign up')
    expect(wrapper.find('button').exists()).toBe(false)
    await wrapper.get('[data-testid="cell"]').trigger('click')
    expect(push).toHaveBeenCalledWith({ name: 'Perps' })
  })

  it('shows the open positions once signed in', () => {
    token.value = 'jwt'
    positions.value = [{}, {}]
    expect(mountCard().text()).toContain('2 open positions')
  })

  it('hides itself where perps is restricted', () => {
    isPerpsRestricted.value = true
    expect(
      mountCard().find('[data-testid="portfolio-perps-card"]').exists(),
    ).toBe(false)
  })
})
