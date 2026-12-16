import { describe, it, expect, beforeEach, vi } from 'vitest'

const walletStore = {
  activeId: 'EVM:0xactive',
  setWallet: vi.fn(),
  rememberActiveAddress: vi.fn(),
  disconnectWallet: vi.fn(),
  walletAddress: '0xactive',
  isWatchOnly: false,
  isWalletConnected: true,
  walletName: 'MetaMask',
  wallet: { getWalletType: () => 'INJECTED' },
}
const watchOnly = {
  activeId: 'EVM:0xactive',
  removeWallet: vi.fn(),
  allAccounts: [] as any[],
  watchOnlyAddresses: { EVM: [], BITCOIN: [] } as any,
  tryAddAddress: vi.fn(() => ({ added: true })),
  recordConnection: vi.fn(),
}
const chainsStore = {
  selectedChain: { type: 'EVM', name: 'ETH' },
  chains: [{ type: 'EVM', name: 'ETH' }, { type: 'BITCOIN', name: 'BTC' }],
}
const accessStore = { setSelectedChain: vi.fn(), openAccessDialog: vi.fn(), setCurrentView: vi.fn() }
const globalStore = { setSelectedNetwork: vi.fn() }
const toastStore = { addToastMessage: vi.fn() }

vi.mock('@/stores/walletStore', () => ({ useWalletStore: () => walletStore }))
vi.mock('@/stores/watchOnlyStore', () => ({ useWatchOnlyStore: () => watchOnly }))
vi.mock('@/stores/chainsStore', () => ({ useChainsStore: () => chainsStore }))
vi.mock('@/stores/accessStore', () => ({ useAccessStore: () => accessStore }))
vi.mock('@/stores/globalStore', () => ({ useGlobalStore: () => globalStore }))
vi.mock('@/stores/toastStore', () => ({ useToastStore: () => toastStore }))
const authStore = {
  endLoginFor: vi.fn(async () => undefined),
  resumeWallet: vi.fn(async () => false),
}
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => authStore }))
vi.mock('@/modules/access/common/walletConfigs', () => ({ walletConfigs: {} }))
vi.mock('@/providers/common/watchOnlyWallet', () => ({
  default: class { constructor(public a: string) {} },
}))

import { useAccountSwitch } from '@/composables/useAccountSwitch'
import type { SavedAccount } from '@/stores/saved_accounts/savedAccountsLogic'

const acc = (over: Partial<SavedAccount> = {}): SavedAccount => ({
  id: over.id ?? 'EVM:0xnew',
  address: over.address ?? '0xnew',
  chainType: 'EVM',
  kind: over.kind ?? 'watchOnly',
  walletConfigType: 'software' as any,
  providerType: 'INJECTED' as any,
  walletName: 'W',
  addressName: 'Address 2',
  icon: '',
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  watchOnly.activeId = 'EVM:0xactive'
  watchOnly.watchOnlyAddresses = { EVM: [], BITCOIN: [] }
  walletStore.walletAddress = '0xactive'
  walletStore.isWatchOnly = false
  walletStore.isWalletConnected = true
})

describe('useAccountSwitch', () => {
  it('no-ops when the account is already active', async () => {
    await useAccountSwitch().switchTo(acc({ id: 'EVM:0xactive', address: '0xactive' }))
    expect(walletStore.setWallet).not.toHaveBeenCalled()
  })

  it('watch-only target sets a WatchOnlyWallet (instant), no connect dialog', async () => {
    await useAccountSwitch().switchTo(acc({ kind: 'watchOnly' }))
    expect(walletStore.setWallet).toHaveBeenCalledTimes(1)
    expect(accessStore.openAccessDialog).not.toHaveBeenCalled()
  })

  it('signing target also switches read-only (view) and never opens the connect flow', async () => {
    await useAccountSwitch().switchTo(acc({ kind: 'signing' }))
    expect(walletStore.setWallet).toHaveBeenCalledTimes(1)
    expect(accessStore.openAccessDialog).not.toHaveBeenCalled()
  })

  it('makes an account on another network type the remembered one for that type, before the network follows', async () => {
    await useAccountSwitch().switchTo(
      acc({ id: 'BITCOIN:bc1q', address: 'bc1q', chainType: 'BITCOIN' as any }),
    )

    expect(walletStore.rememberActiveAddress).toHaveBeenCalledWith('BITCOIN', 'bc1q')
    // The network change is what triggers the wallet store's fallback.
    expect(
      walletStore.rememberActiveAddress.mock.invocationCallOrder[0],
    ).toBeLessThan(globalStore.setSelectedNetwork.mock.invocationCallOrder[0])
    expect(globalStore.setSelectedNetwork).toHaveBeenCalledWith('BTC')
  })

  it('leaves the remembered address alone for an account on the network type already selected', async () => {
    await useAccountSwitch().switchTo(acc())

    expect(walletStore.rememberActiveAddress).not.toHaveBeenCalled()
    expect(globalStore.setSelectedNetwork).not.toHaveBeenCalled()
  })

  it('deleteAccount removes and promotes the next entry as a read-only view when active', async () => {
    watchOnly.watchOnlyAddresses = {
      EVM: [{ address: '0xother', walletName: 'W', chain: { type: 'EVM', name: 'ETH' }, type: 'EVM', walletType: 'INJECTED', addressName: 'Address 3' }],
      BITCOIN: [],
    }
    await useAccountSwitch().deleteAccount(acc({ id: 'EVM:0xactive', address: '0xactive' }))
    expect(watchOnly.removeWallet).toHaveBeenCalledWith('0xactive', expect.objectContaining({ type: 'EVM' }))
    expect(walletStore.setWallet).toHaveBeenCalledTimes(1)
  })

  it('deleteAccount ends the Privy login of a deleted Privy address before removing it', async () => {
    const order: string[] = []
    authStore.endLoginFor.mockImplementationOnce(async () => {
      order.push('end-login')
    })
    watchOnly.removeWallet.mockImplementationOnce(() => order.push('remove'))

    await useAccountSwitch().deleteAccount({
      ...acc({ id: 'EVM:0xprivy', address: '0xprivy' }),
      providerType: 'PRIVY',
    } as SavedAccount)

    expect(authStore.endLoginFor).toHaveBeenCalledWith('0xprivy')
    expect(order).toEqual(['end-login', 'remove'])
  })

  it('deleteAccount leaves Privy alone when another kind of address is deleted', async () => {

    await useAccountSwitch().deleteAccount(acc({ id: 'EVM:0xother', address: '0xother' }))

    expect(authStore.endLoginFor).not.toHaveBeenCalled()
  })

  it('a Privy account whose login still holds its wallet gets that wallet back, not a watch-only one', async () => {
    authStore.resumeWallet.mockResolvedValueOnce(true)
    await useAccountSwitch().switchTo(acc({ providerType: 'PRIVY' as any }))
    expect(authStore.resumeWallet).toHaveBeenCalledWith('0xnew', chainsStore.selectedChain)
    expect(walletStore.setWallet).not.toHaveBeenCalled()
  })

  it('a Privy account the login holds no wallet for is viewed watch-only like any other', async () => {
    await useAccountSwitch().switchTo(acc({ providerType: 'PRIVY' as any }))
    expect(authStore.resumeWallet).toHaveBeenCalledTimes(1)
    expect(walletStore.setWallet).toHaveBeenCalledTimes(1)
    expect((walletStore.setWallet.mock.calls[0] as any[])[0]).toMatchObject({ a: '0xnew' })
  })

  it('an account of any other wallet is viewed watch-only without the Privy login being asked', async () => {
    authStore.resumeWallet.mockResolvedValue(true)
    await useAccountSwitch().switchTo(acc({ providerType: 'INJECTED' as any }))
    expect(authStore.resumeWallet).not.toHaveBeenCalled()
    expect(walletStore.setWallet).toHaveBeenCalledTimes(1)
    authStore.resumeWallet.mockResolvedValue(false)
  })

  it('deleteAccount disconnects when nothing remains', async () => {
    watchOnly.watchOnlyAddresses = { EVM: [], BITCOIN: [] }
    await useAccountSwitch().deleteAccount(acc({ id: 'EVM:0xactive', address: '0xactive' }))
    expect(walletStore.disconnectWallet).toHaveBeenCalledTimes(1)
  })

  it('deleteAccount auto-saves the connected over-cap address when a non-active address is deleted', async () => {
    // The connected address (0xactive) is NOT in the saved list — it was dropped
    // earlier because the cap was full. Deleting another address frees a slot.
    watchOnly.watchOnlyAddresses = { EVM: [], BITCOIN: [] }
    await useAccountSwitch().deleteAccount(acc({ id: 'EVM:0xother', address: '0xother' }))
    expect(watchOnly.tryAddAddress).toHaveBeenCalledWith(
      '0xactive', expect.anything(), 'INJECTED', 'EVM', 'MetaMask',
    )
    expect(watchOnly.recordConnection).toHaveBeenCalledWith('0xactive', 'EVM')
  })

  it('deleteAccount does not re-save when the connected address is already saved', async () => {
    watchOnly.watchOnlyAddresses = {
      EVM: [{ address: '0xactive', walletName: 'W', chain: { type: 'EVM', name: 'ETH' }, type: 'EVM', walletType: 'INJECTED', addressName: 'A' }],
      BITCOIN: [],
    }
    await useAccountSwitch().deleteAccount(acc({ id: 'EVM:0xother', address: '0xother' }))
    expect(watchOnly.tryAddAddress).not.toHaveBeenCalled()
  })
})
