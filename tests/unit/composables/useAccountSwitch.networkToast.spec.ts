// The toast shown when picking a saved account moves the app to another
// network: it is said in the language the user chose.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toastStore = { addToastMessage: vi.fn() }
const chainsStore = {
  selectedChain: { type: 'EVM', name: 'ETHEREUM', nameLong: 'Ethereum' },
  chains: [
    { type: 'EVM', name: 'ETHEREUM', nameLong: 'Ethereum' },
    { type: 'BITCOIN', name: 'BITCOIN', nameLong: 'Bitcoin' },
  ] as { type: string; name: string; nameLong?: string }[],
}

vi.mock('@/stores/walletStore', () => ({
  useWalletStore: () => ({
    setWallet: vi.fn(),
    rememberActiveAddress: vi.fn(),
  }),
}))
vi.mock('@/stores/watchOnlyStore', () => ({
  useWatchOnlyStore: () => ({ activeId: 'EVM:0xactive' }),
}))
vi.mock('@/stores/chainsStore', () => ({ useChainsStore: () => chainsStore }))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: () => ({ setSelectedNetwork: vi.fn() }),
}))
vi.mock('@/stores/toastStore', () => ({ useToastStore: () => toastStore }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({}) }))
vi.mock('@/providers/common/watchOnlyWallet', () => ({ default: class {} }))

import i18n from '@/i18n'
import { useAccountSwitch } from '@/composables/useAccountSwitch'
import type { SavedAccount } from '@/stores/saved_accounts/savedAccountsLogic'

const BITCOIN_ACCOUNT = {
  id: 'BITCOIN:bc1q',
  address: 'bc1q',
  chainType: 'BITCOIN',
  kind: 'watchOnly',
  walletName: 'Saved',
} as unknown as SavedAccount

describe('the toast for a network that followed the picked account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    chainsStore.chains[1].nameLong = 'Bitcoin'
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it.each([
    ['en', 'Network switched', 'Switched to Bitcoin to view this address'],
    ['es', 'Red cambiada', 'Se cambió a Bitcoin para ver esta dirección'],
    ['zh', '网络已切换', '已切换至 Bitcoin 以查看此地址'],
  ] as const)('is in the chosen language (%s)', async (locale, title, body) => {
    i18n.global.locale.value = locale

    await useAccountSwitch().switchTo(BITCOIN_ACCOUNT)

    expect(toastStore.addToastMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ text: title, textSecondary: body }),
    )
  })

  it('names the network by its short name when it has no long one', async () => {
    chainsStore.chains[1].nameLong = undefined

    await useAccountSwitch().switchTo(BITCOIN_ACCOUNT)

    expect(toastStore.addToastMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        textSecondary: 'Switched to BITCOIN to view this address',
      }),
    )
  })
})
