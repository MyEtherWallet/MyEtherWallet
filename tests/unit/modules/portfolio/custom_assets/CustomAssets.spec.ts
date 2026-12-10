import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

vi.mock('@/stores/chainsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useChainsStore: defineStore('chainsStore', () => ({
      selectedChain: ref({
        name: 'ETHEREUM',
        nameLong: 'Ethereum',
        chainID: '1',
      }),
    })),
  }
})
// addressUtils reads the global store, whose real module pulls analytics.
vi.mock('@/stores/globalStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useGlobalStore: defineStore('global', () => ({
      selectedNetwork: ref('ETHEREUM'),
    })),
  }
})

import CustomAssets from '@/modules/portfolio/components/custom_assets/CustomAssets.vue'
import type {
  CustomAssetRow,
  CustomAssetsView,
} from '@/modules/portfolio/components/custom_assets/types'
import { useCustomTokenStore } from '@/stores/customTokenStore'
import { useToastStore } from '@/stores/toastStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      portfolio: {
        custom_assets: {
          decimals: '{count} decimal | {count} decimals',
          added_toast: '{symbol} added to your assets',
          removed_toast: '{symbol} removed from your list',
        },
      },
    },
  },
})

const ADDRESS = '0x7a3b5e2f9c41d8a06b1e3f7c2d9a4b8e5f6091c2'
const KEY = 'portfolio.custom_assets'

const fetchMock = vi.fn()

const mountAssets = (view: CustomAssetsView, rows: CustomAssetRow[] = []) => {
  const wrapper = mount(CustomAssets, {
    props: {
      view,
      rows,
      'onUpdate:view': (v: CustomAssetsView) => wrapper.setProps({ view: v }),
    },
    global: {
      plugins: [i18n],
      directives: { ripple: {} },
      stubs: { teleport: true },
    },
  })
  return wrapper
}

type Wrapper = ReturnType<typeof mountAssets>

// Past the input debounce, then let the metadata request settle.
const typeAddress = async (w: Wrapper, value: string) => {
  await w.find('input').setValue(value)
  await vi.advanceTimersByTimeAsync(400)
  await flushPromises()
}

const KITE = { name: 'Kite Network', symbol: 'KITE', decimals: 18 }

// Lookup answers with KITE, then the found card is on screen.
const findKite = async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => KITE })
  const w = mountAssets('add')
  await typeAddress(w, ADDRESS)
  return { w, card: w.find('[data-test="custom-asset-found"]') }
}

const buttonByText = (w: Wrapper, text: string) =>
  w.findAll('button').find(b => b.text() === text)!

const pnda: CustomAssetRow = {
  address: ADDRESS,
  symbol: 'PNDA',
  name: 'Panda Token',
  balance: '1,500.00 PNDA',
  fiat: '$1.20',
  hidden: false,
}

describe('CustomAssets', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe('add', () => {
    it('flags a value that is not a contract address without looking it up', async () => {
      const w = mountAssets('add')
      await typeAddress(w, '0x7a3b5e')
      expect(w.text()).toContain(`${KEY}.invalid_address`)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('looks the token up, stores it on add, toasts and closes', async () => {
      const { w, card } = await findKite()

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining(`/v1/evm/chains/1/erc20/${ADDRESS}/metadata`),
      )
      expect(card.text()).toContain('Kite Network')
      expect(card.text()).toContain(
        'KITE · Ethereum · 0x7a3b...91c2 · 18 decimals',
      )
      expect(card.find('input').exists()).toBe(false)

      await card.find('[data-test="custom-asset-add"]').trigger('click')

      const [saved] = useCustomTokenStore().customTokens.ETHEREUM
      expect(saved).toMatchObject(KITE)
      expect(saved.address.toLowerCase()).toBe(ADDRESS)
      expect(useToastStore().messages.map(m => m.text)).toEqual([
        'KITE added to your assets',
      ])
      expect(w.props('view')).toBeNull()
    })

    it('adds the name, symbol and decimals the user corrected', async () => {
      const { card } = await findKite()

      await card.find('[data-test="custom-asset-edit"]').trigger('click')
      const [name, symbol, decimals] = card.findAll('input')
      await name.setValue('  Kite  ')
      await symbol.setValue('KTE')
      await decimals.setValue('1')
      expect(card.text()).toContain('KTE · Ethereum · 0x7a3b...91c2 · 1 decimal')

      // Done editing goes back to read mode with the new values.
      await card.find('[data-test="custom-asset-edit"]').trigger('click')
      expect(card.find('input').exists()).toBe(false)

      await card.find('[data-test="custom-asset-add"]').trigger('click')
      expect(useCustomTokenStore().customTokens.ETHEREUM[0]).toMatchObject({
        name: 'Kite',
        symbol: 'KTE',
        decimals: 1,
      })
      expect(useToastStore().messages.map(m => m.text)).toEqual([
        'KTE added to your assets',
      ])
    })

    it.each([
      ['', `${KEY}.decimals_required`],
      ['40', `${KEY}.decimals_range`],
      ['1.5', `${KEY}.decimals_range`],
    ])('blocks adding with decimals "%s"', async (value, error) => {
      const { card } = await findKite()

      await card.find('[data-test="custom-asset-edit"]').trigger('click')
      await card.findAll('input')[2].setValue(value)

      expect(card.text()).toContain(error)
      expect(
        card.find('[data-test="custom-asset-edit"]').attributes(),
      ).toHaveProperty('disabled')
      await card.find('[data-test="custom-asset-add"]').trigger('click')
      expect(useCustomTokenStore().customTokens.ETHEREUM).toBeUndefined()
    })

    it('blocks adding without a name or symbol', async () => {
      const { card } = await findKite()

      await card.find('[data-test="custom-asset-edit"]').trigger('click')
      const [name, symbol] = card.findAll('input')
      await name.setValue(' ')
      await symbol.setValue('')

      expect(card.text()).toContain(`${KEY}.name_required`)
      expect(card.text()).toContain(`${KEY}.symbol_required`)
      await card.find('[data-test="custom-asset-add"]').trigger('click')
      expect(useCustomTokenStore().customTokens.ETHEREUM).toBeUndefined()
    })

    it('shows the no-token state when the lookup fails', async () => {
      fetchMock.mockResolvedValue({ ok: false, json: async () => ({}) })
      const w = mountAssets('add')
      await typeAddress(w, ADDRESS)

      expect(w.text()).toContain(`${KEY}.not_found_title`)
      expect(w.find('[data-test="custom-asset-found"]').exists()).toBe(false)
      expect(useCustomTokenStore().customTokens.ETHEREUM).toBeUndefined()
    })

    it('rejects an address that is already in the list', async () => {
      useCustomTokenStore().addCustomToken('ETHEREUM', {
        address: ADDRESS.toUpperCase().replace('0X', '0x'),
        name: 'Kite Network',
        symbol: 'KITE',
        decimals: 18,
      })
      const w = mountAssets('add')
      await typeAddress(w, ADDRESS)

      expect(w.text()).toContain(`${KEY}.already_added`)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('list', () => {
    beforeEach(() => {
      useCustomTokenStore().addCustomToken('ETHEREUM', {
        address: ADDRESS,
        name: 'Panda Token',
        symbol: 'PNDA',
        decimals: 18,
      })
    })

    it('hides and shows a token through the store flag', async () => {
      const store = useCustomTokenStore()
      const w = mountAssets('list', [pnda])

      await w.find('[data-test="custom-asset-hide"]').trigger('click')
      expect(store.customTokens.ETHEREUM[0].hidden).toBe(true)

      await w.setProps({ rows: [{ ...pnda, hidden: true }] })
      await w.find('[data-test="custom-asset-hide"]').trigger('click')
      expect(store.customTokens.ETHEREUM[0].hidden).toBe(false)
    })

    it('asks before removing, then removes and toasts', async () => {
      const store = useCustomTokenStore()
      const w = mountAssets('list', [pnda])

      await w.find('[data-test="custom-asset-remove"]').trigger('click')
      expect(w.text()).toContain(`${KEY}.remove_title`)
      expect(store.customTokens.ETHEREUM).toHaveLength(1)

      await buttonByText(w, `${KEY}.remove_confirm`).trigger('click')
      expect(store.customTokens.ETHEREUM).toHaveLength(0)
      expect(useToastStore().messages.map(m => m.text)).toEqual([
        'PNDA removed from your list',
      ])
      expect(w.text()).not.toContain(`${KEY}.remove_title`)
    })

    it('cancelling the removal keeps the token', async () => {
      const w = mountAssets('list', [pnda])
      await w.find('[data-test="custom-asset-remove"]').trigger('click')
      await buttonByText(w, 'common.cancel').trigger('click')
      expect(useCustomTokenStore().customTokens.ETHEREUM).toHaveLength(1)
      expect(w.text()).not.toContain(`${KEY}.remove_title`)
    })

    it('opens Add from the list and goes back to it', async () => {
      const w = mountAssets('list', [pnda])
      await w.find('[data-test="custom-assets-add"]').trigger('click')
      expect(w.props('view')).toBe('add')

      await w.find('button[aria-label="common.back"]').trigger('click')
      expect(w.props('view')).toBe('list')
    })

    it('shows the empty state with the Add button when there are no rows', () => {
      const w = mountAssets('list', [])
      expect(w.text()).toContain(`${KEY}.empty`)
      expect(w.find('[data-test="custom-assets-add"]').exists()).toBe(true)
    })
  })
})
