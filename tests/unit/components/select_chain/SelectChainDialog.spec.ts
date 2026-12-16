import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import i18n from '@/i18n'
import type { Chain } from '@/mew_api/types'

const chain = (name: string, nameLong: string, type = 'EVM') =>
  ({ name, nameLong, type, icon: '' }) as Chain

const ETHEREUM = chain('ETHEREUM', 'Ethereum')
const BSC = chain('BSC', 'BNB Smart Chain')
const ARBITRUM = chain('ARBITRUM', 'Arbitrum')
const BITCOIN = chain('BITCOIN', 'Bitcoin', 'BITCOIN')

const chains = ref<Chain[]>([])
const isWalletConnected = ref(false)
const walletName = ref('')

vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: () => ({
    chains,
    allChains: chains,
    isLoaded: ref(true),
    selectedChain: ref(null),
  }),
}))
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: () => ({ isWalletConnected, walletName }),
}))

import SelectChainDialog from '@/components/select_chain/SelectChainDialog.vue'
import { ALL_CHAINS } from '@/components/select_chain/helpers'

const mounted: VueWrapper[] = []

const mountDialog = async (props: Record<string, unknown> = {}) => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(SelectChainDialog, {
    props: {
      isOpen: true,
      'onUpdate:isOpen': (value: boolean) =>
        wrapper.setProps({ isOpen: value }),
      selectedChain: ETHEREUM,
      ...props,
    } as never,
    global: { plugins: [pinia, i18n] },
    attachTo: '#app',
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}

const rows = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[data-testid="select-chain-row"]'),
  )
const rowTitles = () => rows().map(row => row.textContent?.trim())
const search = async (query: string) => {
  const input = document.querySelector<HTMLInputElement>('input[type=search]')!
  input.value = query
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>'
  chains.value = [ARBITRUM, BITCOIN, BSC, ETHEREUM]
  isWalletConnected.value = false
  walletName.value = ''
})

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount())
})

describe('SelectChainDialog', () => {
  it('lists every chain as a cell, selected first and then the popular ones', async () => {
    await mountDialog()
    expect(rowTitles()).toEqual([
      'Ethereum',
      'BNB Smart Chain',
      'Bitcoin',
      'Arbitrum',
    ])
  })

  it('marks only the selected chain with the check accessory', async () => {
    await mountDialog({ selectedChain: BSC })
    const marked = rows().filter(row =>
      row.querySelector('[data-test="cell-accessory-icon"]'),
    )
    expect(marked.map(row => row.textContent?.trim())).toEqual([
      'BNB Smart Chain',
    ])
    expect(marked[0].getAttribute('aria-current')).toBe('true')
  })

  it('emits the picked chain and closes', async () => {
    const wrapper = await mountDialog()
    rows()[3].click()
    await flushPromises()
    expect(wrapper.emitted('update:chain')).toEqual([[ARBITRUM]])
    expect(wrapper.props('isOpen')).toBe(false)
  })

  it('filters by name and shows the empty state when nothing matches', async () => {
    await mountDialog()
    await search('bi')
    expect(rowTitles()).toEqual(['Bitcoin', 'Arbitrum'])

    await search('zzz')
    expect(rows()).toHaveLength(0)
    expect(
      document.querySelector('[data-testid="select-chain-empty"]'),
    ).not.toBeNull()
  })

  it('lists chains of another type as incompatible and not pickable', async () => {
    isWalletConnected.value = true
    walletName.value = 'MetaMask'
    const wrapper = await mountDialog()

    const incompatible = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="select-chain-incompatible"] [data-testid="select-chain-row"]',
      ),
    )
    expect(incompatible.map(row => row.textContent?.trim())).toEqual([
      'Bitcoin',
    ])
    expect(incompatible[0].getAttribute('aria-disabled')).toBe('true')

    incompatible[0].click()
    await flushPromises()
    expect(wrapper.emitted('update:chain')).toBeUndefined()
  })

  it('keeps "All networks" pinned first when the caller opts in', async () => {
    await mountDialog({ hasAll: true })
    expect(rowTitles()[0]).toBe(ALL_CHAINS.value.nameLong)
  })
})
