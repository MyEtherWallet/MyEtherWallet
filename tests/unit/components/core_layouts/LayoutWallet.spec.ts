import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'vue/compiler-sfc'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

const walletStore = vi.hoisted(() => ({ isWalletConnected: false }))

vi.mock('@/stores/walletStore', async () => {
  const { reactive } = await import('vue')
  const store = reactive(walletStore)
  return { useWalletStore: () => store }
})
const holdingsStore = vi.hoisted(() => ({ isCampaignListed: true }))
vi.mock('@/stores/holdingsStore', async () => {
  const { reactive } = await import('vue')
  const store = reactive(holdingsStore)
  return { useHoldingsStore: () => store }
})
vi.mock('pinia', async importOriginal => {
  const actual = await importOriginal<typeof import('pinia')>()
  const { toRefs } = await import('vue')
  return {
    ...actual,
    storeToRefs: (store: Record<string, unknown>) => toRefs(store),
  }
})
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }))
const route = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  matched: [] as { name?: string }[],
}))
const router = vi.hoisted(() => ({
  isReady: () => Promise.resolve(),
  push: () => Promise.resolve(),
}))
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => router,
}))
const pageName = vi.hoisted(() => ({ value: 'home' }))
vi.mock('@/router/routeHierarchy', () => ({
  pageRouteName: () => pageName.value,
}))
const viewport = vi.hoisted(() => ({ isXL: false }))
vi.mock('@/composables/useAppBreakpoints', async () => {
  const { ref } = await import('vue')
  return {
    useAppBreakpoints: () => ({
      isXLAndUp: ref(viewport.isXL),
      isMDAndUp: ref(false),
    }),
  }
})
vi.mock('@/analytics', () => ({
  analytics: { trackClickMainMenuEvent: vi.fn() },
  ClickMainMenuEvent: 'click_main_menu',
}))
const stub = vi.hoisted(() => () => ({ default: { render: () => null } }))
vi.mock('@/modules/send/ModuleSend.vue', stub)
vi.mock('@/modules/swap/ModuleSwap.vue', stub)
vi.mock('@/modules/trade/ModuleTrade.vue', stub)
vi.mock('@/modules/perps/ModulePerpsTrade.vue', stub)
vi.mock('@/modules/purchase/ModulePurchase.vue', stub)
vi.mock('@/components/core_layouts/MarketingTooltip.vue', () => ({
  default: { props: ['anchor'], render: () => null },
}))
vi.mock('@/modules/rwa_rewards/RwaRewardModal.vue', stub)
// The real card reads the auth store, which Vitest cannot load.
vi.mock('@/modules/home/components/PasskeyAddedCard.vue', () => ({
  default: { name: 'PasskeyAddedCard', render: () => null },
}))
vi.mock('@/components/core_layouts/wallet/TheDepositDialog.vue', () => ({
  default: {
    name: 'TheDepositDialog',
    props: ['openDialog'],
    render: () => null,
  },
}))

import LayoutWallet from '@/components/core_layouts/LayoutWallet.vue'
import AppBtnIconClose from '@/components/AppBtnIconClose.vue'
import AppActionBar from '@/components/action_bar/AppActionBar.vue'
import MarketingTooltip from '@/components/core_layouts/MarketingTooltip.vue'
import RwaRewardModal from '@/modules/rwa_rewards/RwaRewardModal.vue'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { analytics } from '@/analytics'
import { TRADE_CAMPAIGN_UTM } from '@/composables/useTradeCampaignEntry'
import { ROUTES_MAIN, STOCK_INFO_ROUTE_NAMES } from '@/router/routeNames'

// Attach it for focus: document.activeElement only follows connected elements.
const factory = (attachTo?: HTMLElement) =>
  mount(LayoutWallet, { attachTo, global: { mocks: { $t: (k: string) => k } } })

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

const ids = (w: ReturnType<typeof mount>) =>
  w.findAll('[data-action-id]').map(b => b.attributes('data-action-id'))

describe('LayoutWallet action bar wiring', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    walletStore.isWalletConnected = false
    route.query = {}
    route.matched = []
    pageName.value = 'home'
    viewport.isXL = false
  })

  it('carries the "Passkey added" confirmation, so it can show on any wallet page', () => {
    const w = factory()

    expect(w.findComponent({ name: 'PasskeyAddedCard' }).exists()).toBe(true)
  })

  it('closes the panel on an info page below XL', async () => {
    pageName.value = STOCK_INFO_ROUTE_NAMES.stocks
    const store = useWalletMenuStore()
    store.openPanel('trade')
    factory()
    await flush()
    expect(store.isOpenSideMenu).toBe(false)
  })

  it('keeps the trade panel open for a campaign deep link on any breakpoint', async () => {
    route.query = { ...TRADE_CAMPAIGN_UTM }
    route.matched = [{ name: ROUTES_MAIN.STOCKS.NAME }]
    pageName.value = STOCK_INFO_ROUTE_NAMES.stocks
    const store = useWalletMenuStore()
    factory()
    await flush()
    expect(store.isOpenSideMenu).toBe(true)
    expect(store.walletPanel).toBe('trade')
  })

  it('lists the rail items in Figma order, Deposit only when connected', async () => {
    const w = factory()
    expect(ids(w)).toEqual([
      'trade',
      'swap',
      'perps',
      'bridge',
      'send',
      'purchase',
    ])

    walletStore.isWalletConnected = true
    w.unmount()
    const connected = factory()
    expect(ids(connected)).toEqual([
      'trade',
      'swap',
      'perps',
      'bridge',
      'deposit',
      'send',
      'purchase',
    ])
  })

  it('opens the panel and tracks the click on select', async () => {
    const w = factory()
    const menu = useWalletMenuStore()
    await w.get('[data-action-id="bridge"]').trigger('click')
    expect(menu.walletPanel).toBe('bridge')
    expect(menu.isOpenSideMenu).toBe(true)
    expect(analytics.trackClickMainMenuEvent).toHaveBeenCalledWith(
      'click_main_menu',
      { button: 'bridge' },
    )
  })

  it('opens the deposit dialog instead of a panel', async () => {
    walletStore.isWalletConnected = true
    const w = factory()
    const menu = useWalletMenuStore()
    await w.get('[data-action-id="deposit"]').trigger('click')
    expect(
      w.findComponent({ name: 'TheDepositDialog' }).props('openDialog'),
    ).toBe(true)
    expect(menu.isOpenSideMenu).toBe(false)
    expect(analytics.trackClickMainMenuEvent).not.toHaveBeenCalled()
  })

  it('opens from an action, closes from the drawer X and only marks the open panel active', async () => {
    const w = factory()
    const menu = useWalletMenuStore()
    const bar = w.findComponent(AppActionBar)
    expect(bar.props('activeId')).toBeNull()

    await w.get('[data-action-id="swap"]').trigger('click')
    expect(menu.isOpenSideMenu).toBe(true)
    expect(bar.props('activeId')).toBe('swap')

    w.findComponent(AppBtnIconClose).vm.$emit('close')
    await nextTick()
    expect(menu.isOpenSideMenu).toBe(false)
    expect(bar.props('activeId')).toBeNull()
  })

  it('returns focus to the rail button of the panel the drawer X closes', async () => {
    const w = factory(document.body)
    const menu = useWalletMenuStore()
    const send = w.get<HTMLElement>('[data-action-id="send"]')
    await send.trigger('click')

    // The X holds focus, as it does for a keyboard user about to press it.
    const close = w.get<HTMLElement>(
      'button[aria-label="common.close_side_menu"]',
    )
    close.element.focus()
    expect(document.activeElement).toBe(close.element)

    await close.trigger('click')
    expect(menu.isOpenSideMenu).toBe(false)
    expect(close.element.isConnected).toBe(false)
    expect(document.activeElement).toBe(send.element)
    w.unmount()
  })

  // Below XL the panel covers the page (phone) or dims it; from XL it sits
  // beside a page that stays in use. main.css stops the page rubber-banding
  // behind whatever carries the mark.
  describe('page behind the panel', () => {
    const openPanel = async () => {
      const w = factory()
      await w.get('[data-action-id="swap"]').trigger('click')
      return w.get('button[aria-label="common.close_side_menu"]').element
        .parentElement!
    }

    it('is marked as covered below XL', async () => {
      expect((await openPanel()).hasAttribute('data-covers-page')).toBe(true)
    })

    it('is left free from XL up', async () => {
      viewport.isXL = true
      expect((await openPanel()).hasAttribute('data-covers-page')).toBe(false)
    })

    it('has its rule in the global stylesheet', () => {
      const css = readFileSync(
        resolve(__dirname, '../../../../src/assets/main.css'),
        'utf8',
      )
      expect(css).toMatch(
        /html:has\(\[data-covers-page\]\) \{\s*overscroll-behavior: none;/,
      )
    })
  })

  it('anchors the marketing tooltip on the Trade button', async () => {
    const w = factory()
    // The rail's template ref is set after the first render.
    await nextTick()
    expect(w.findComponent(MarketingTooltip).props('anchor')).toBe(
      w.get('[data-action-id="trade"]').element,
    )
  })
})

// The panels swap inside <transition mode="out-in">. Dev keeps template
// comments, so a root-level comment makes a fragment root: its leave never
// finishes and every panel opened after it stays blank (MEW-2699 smoke).
describe('LayoutWallet panel modules', () => {
  it.each([
    'trade/ModuleTrade.vue',
    'send/ModuleSend.vue',
    'swap/ModuleSwap.vue',
    'perps/ModulePerpsTrade.vue',
    'purchase/ModulePurchase.vue',
  ])('%s has a single element root', file => {
    const { descriptor } = parse(
      readFileSync(resolve(__dirname, '../../../../src/modules', file), 'utf8'),
    )
    expect(descriptor.template?.ast?.children.map(n => n.type)).toEqual([1])
  })
})

describe('LayoutWallet hold reward modal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    walletStore.isWalletConnected = false
    route.query = {}
    route.matched = []
    pageName.value = 'home'
  })

  it('is mounted while the hold offer is listed', () => {
    holdingsStore.isCampaignListed = true

    expect(factory().findComponent(RwaRewardModal).exists()).toBe(true)
  })

  // Not listed: the campaign is switched off, no answer is in yet, or the
  // season has not started. The home page's offer card is out then too, so
  // nothing is left that could open the modal.
  it('is left out while the hold offer is not listed', () => {
    holdingsStore.isCampaignListed = false

    expect(factory().findComponent(RwaRewardModal).exists()).toBe(false)
  })
})
