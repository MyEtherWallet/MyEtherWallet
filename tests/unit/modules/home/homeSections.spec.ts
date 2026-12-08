import { describe, it, expect, vi, beforeEach } from 'vitest'
import { reactive } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import configs from '@/configs'

// The real section list, rendered by the real ModuleHome. Only the section
// bodies are stubbed: each one pulls in its own stores and requests.
const { section } = vi.hoisted(() => ({
  section: (id: string) => async () => {
    const { defineComponent, h } = await import('vue')
    return {
      // Lets Vue's async loader see an ES module and take its default export.
      __esModule: true,
      default: defineComponent({
        render: () => h('div', { 'data-test': `home-${id}` }),
      }),
    }
  },
}))
vi.mock('@/modules/home/sections/HomeHero.vue', section('hero'))
vi.mock('@/modules/home/sections/HomeOffers.vue', section('offers'))
vi.mock('@/modules/home/sections/HomeNewListings.vue', section('listings'))
vi.mock('@/modules/home/sections/HomeIndustrySectors.vue', section('sectors'))
vi.mock('@/modules/home/sections/HomeMarketNews.vue', section('news'))

vi.mock('@/stores/walletStore', () => ({
  useWalletStore: () => reactive({ isWalletConnected: false }),
}))

import ModuleHome from '@/modules/home/ModuleHome.vue'

// No messages: a title renders as its key.
const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const OFFERS_TITLE = 'homePage.offers.title'

/** Mounts the home page and waits for its lazy sections to load. */
const mountHome = async () => {
  const w = mount(ModuleHome, { global: { plugins: [i18n] } })
  await vi.waitFor(() =>
    expect(w.find('[data-test="home-news"]').exists()).toBe(true),
  )
  return w
}

const titles = (w: Awaited<ReturnType<typeof mountHome>>) =>
  w.findAll('[data-test="section-title"]').map(t => t.text())

describe('home sections — "Exclusive Offers"', () => {
  beforeEach(() => {
    configs.MEW_REWARDS_API_ENABLED = true
    configs.RWA_REWARDS_API_ENABLED = true
    configs.HOME_TRADE_OFFER_ENABLED = true
    configs.HOME_HOLD_OFFER_ENABLED = true
  })

  it('is on the home page while the rewards programs are on', async () => {
    const w = await mountHome()

    expect(titles(w)).toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(true)
  })

  it('stays while only the trade rewards program is on', async () => {
    configs.RWA_REWARDS_API_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(true)
  })

  it('stays while only the hold campaign is on', async () => {
    configs.MEW_REWARDS_API_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(true)
  })

  it('is left out, header and all, while both are off', async () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.RWA_REWARDS_API_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).not.toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(false)
  })

  // Each rewards offer has a switch for its card too. A card switched off
  // counts like a program switched off: one card alone does not make a section.
  it('stays while one of the two offer cards is switched off', async () => {
    configs.HOME_TRADE_OFFER_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(true)
  })

  it('is left out while both offer cards are switched off', async () => {
    configs.HOME_TRADE_OFFER_ENABLED = false
    configs.HOME_HOLD_OFFER_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).not.toContain(OFFERS_TITLE)
    expect(w.find('[data-test="home-offers"]').exists()).toBe(false)
  })

  it('is left out while the only program still on has its card switched off', async () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.HOME_HOLD_OFFER_ENABLED = false

    const w = await mountHome()

    expect(titles(w)).not.toContain(OFFERS_TITLE)
  })

  it('takes no other section with it', async () => {
    configs.MEW_REWARDS_API_ENABLED = false
    configs.RWA_REWARDS_API_ENABLED = false

    const w = await mountHome()

    expect(w.findAll('section')).toHaveLength(4)
    for (const id of ['hero', 'listings', 'sectors', 'news'])
      expect(w.find(`[data-test="home-${id}"]`).exists()).toBe(true)
  })
})
