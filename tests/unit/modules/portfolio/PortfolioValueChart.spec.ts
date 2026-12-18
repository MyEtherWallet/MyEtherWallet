import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { ref } from 'vue'
import BigNumber from 'bignumber.js'

const points = ref<{ timestamp: number; value: number }[]>([])
const change = ref({ fiat: BigNumber(0), percent: BigNumber(0) })
vi.mock('@/modules/portfolio/composables/usePortfolioValueHistory', () => ({
  PORTFOLIO_PERIODS: ['1Y'],
  usePortfolioValueHistory: () => ({ points, change, isLoading: ref(false) }),
}))
// Chart.js needs a canvas jsdom doesn't have.
vi.mock('@/modules/portfolio/components/ValueChart.vue', () => ({
  default: { template: '<i />' },
}))

import PortfolioValueChart from '@/modules/portfolio/PortfolioValueChart.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        value_chart: {
          up: "You're up {percent} in this period",
          funded: 'You funded your account this period',
        },
      },
    },
  },
})

const mountChart = () =>
  mount(PortfolioValueChart, { global: { plugins: [i18n] } })

describe('PortfolioValueChart', () => {
  beforeEach(() => {
    points.value = [
      { timestamp: 1, value: 100 },
      { timestamp: 2, value: 110 },
    ]
    change.value = { fiat: BigNumber(10), percent: BigNumber(10) }
  })

  it('says how much the portfolio moved over the period', () => {
    expect(mountChart().text()).toContain("You're up +10.00% in this period")
  })

  it('says the account was funded when the period starts at $0', () => {
    points.value = [
      { timestamp: 1, value: 0 },
      { timestamp: 2, value: 187 },
    ]
    change.value = { fiat: BigNumber(187), percent: BigNumber(0) }
    expect(mountChart().text()).toContain('You funded your account this period')
  })
})
