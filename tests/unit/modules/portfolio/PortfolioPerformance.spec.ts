import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const { mockReturns } = vi.hoisted(() => ({
  mockReturns: {
    benchmarks: {
      sp500: 6.03,
      nasdaq100: 8.46,
      dowJones: 4,
      russell2000: 2,
      msciWorld: 5,
      bitcoin: 18.4,
    },
    parts: { whole: 7, stocks: 8.46, crypto: 3 },
  },
}))

vi.mock('@/modules/portfolio/mocks/performance', () => ({
  MOCK_PERFORMANCE_1Y: mockReturns,
}))

import PortfolioPerformance from '@/modules/portfolio/PortfolioPerformance.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        performance: {
          title: 'Performance comparison',
          ahead:
            '{subject} {gap} percentage points ahead of {benchmark} over the past year.',
          behind:
            '{subject} {gap} percentage points behind {benchmark} over the past year.',
          level: '{subject} level with {benchmark} over the past year.',
          pts: '{value} pts',
          subject: {
            whole: 'Your portfolio is',
            stocks: 'Your stocks are',
            crypto: 'Your crypto is',
          },
          tile: {
            whole: 'Your portfolio',
            stocks: 'Your stocks',
            crypto: 'Your crypto',
          },
          part: {
            whole: 'Whole portfolio',
            stocks: 'Stocks',
            crypto: 'Crypto',
          },
        },
      },
    },
  },
})

const mountIt = () =>
  mount(PortfolioPerformance, { global: { plugins: [i18n] } })

type Wrapper = ReturnType<typeof mountIt>

const pick = async (w: Wrapper, picker: 0 | 1, option: string) => {
  await w.findAll('[data-testid="dropdown-trigger"]')[picker]!.trigger('click')
  const cell = w.findAll('[data-testid="cell"]').find(c => c.text() === option)
  expect(cell, option).toBeDefined()
  await cell!.trigger('click')
}

const text = (w: Wrapper, id: string) => w.get(`[data-testid="${id}"]`).text()

describe('PortfolioPerformance', () => {
  it('says how far the stocks are ahead of the S&P 500 by default', () => {
    const w = mountIt()
    expect(text(w, 'performance-sentence')).toBe(
      'Your stocks are 2.43 percentage points ahead of S&P 500 over the past year.',
    )
    expect(text(w, 'benchmark-return')).toBe('+6.03%')
    expect(text(w, 'part-return')).toBe('+8.46%')
    const gap = w.get('[data-testid="performance-gap"]')
    expect(gap.text()).toBe('+2.43 pts')
    expect(gap.classes()).toContain('text-text-success')
    expect(w.text()).toContain('Your stocks')
  })

  it('switches to behind when a stronger benchmark is picked', async () => {
    const w = mountIt()
    await pick(w, 0, 'Bitcoin')
    expect(text(w, 'benchmark-return')).toBe('+18.40%')
    expect(text(w, 'performance-sentence')).toBe(
      'Your stocks are 9.94 percentage points behind Bitcoin over the past year.',
    )
    const gap = w.get('[data-testid="performance-gap"]')
    expect(gap.text()).toBe('−9.94 pts')
    expect(gap.classes()).toContain('text-text-error')
  })

  it('updates the part tile and subject when another part is picked', async () => {
    const w = mountIt()
    await pick(w, 1, 'Crypto')
    expect(text(w, 'part-return')).toBe('+3.00%')
    expect(text(w, 'performance-sentence')).toBe(
      'Your crypto is 3.03 percentage points behind S&P 500 over the past year.',
    )
    expect(w.text()).toContain('Your crypto')
  })

  it('reads level when both returns match', async () => {
    const w = mountIt()
    await pick(w, 0, 'Nasdaq-100')
    expect(text(w, 'performance-sentence')).toBe(
      'Your stocks are level with Nasdaq-100 over the past year.',
    )
    expect(text(w, 'performance-gap')).toBe('0.00 pts')
  })
})
