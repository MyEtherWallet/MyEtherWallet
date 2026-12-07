import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useCustomTokenStore } from '@/stores/customTokenStore'

const token = {
  address: '0xAbC0000000000000000000000000000000000001',
  name: 'Panda Token',
  symbol: 'PNDA',
  decimals: 18,
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('customTokenStore.setCustomTokenHidden', () => {
  it('sets and clears the hidden flag, matching the address case-insensitively', () => {
    const store = useCustomTokenStore()
    store.addCustomToken('ETHEREUM', { ...token })

    store.setCustomTokenHidden('ETHEREUM', token.address.toLowerCase(), true)
    expect(store.customTokens.ETHEREUM[0].hidden).toBe(true)

    store.setCustomTokenHidden('ETHEREUM', token.address, false)
    expect(store.customTokens.ETHEREUM[0].hidden).toBe(false)
  })

  it('ignores unknown chains and addresses', () => {
    const store = useCustomTokenStore()
    store.addCustomToken('ETHEREUM', { ...token })

    store.setCustomTokenHidden('POLYGON', token.address, true)
    store.setCustomTokenHidden('ETHEREUM', '0x0', true)
    expect(store.customTokens.ETHEREUM[0].hidden).toBeUndefined()
    expect(store.customTokens.POLYGON).toBeUndefined()
  })
})
