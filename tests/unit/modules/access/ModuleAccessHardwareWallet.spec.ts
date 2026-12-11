import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

/**
 * Regression test for Sentry APP-MEW-WEB-1ND.
 *
 * The Ledger connect awaits the WebUSB/BLE transport before running the unlock
 * flow. If the user closes the access dialog (or presses Back) while that is
 * pending, `currentView` resets to 'default'. The unlock then picked a manager
 * for the *current* view (Trezor, since it isn't 'ledger') with a null wallet
 * type, and the real hw-wallets manager threw
 * `TypeError: this.providerTypes[wallet] is not iterable`.
 *
 * The real TrezorManager is used, on top of a fake hw-wallets base (the real
 * package doesn't load under vitest) that keeps the library's provider lookup,
 * `for (const P of this.providerTypes[wallet])`, so the failure is the exact
 * Sentry TypeError.
 */
const h = vi.hoisted(() => ({
  addToastMessage: vi.fn(),
  captureException: vi.fn(),
  ledgerIsConnected: vi.fn(),
  ledgerGetSupportedPaths: vi.fn(),
  ledgerGetAddress: vi.fn(),
  resolveTransport: null as null | ((v: unknown) => void),
  rejectTransport: null as null | ((e: unknown) => void),
}))

vi.mock('@enkryptcom/hw-wallets', () => {
  class FakeProvider {
    static getSupportedNetworks = () => ['ETH']
    async isConnected() {
      return true
    }
  }
  class FakeHWwalletManager {
    providerTypes: Record<string, (typeof FakeProvider)[]> = {
      ledger: [FakeProvider],
      trezor: [FakeProvider],
    }
    providers: Record<string, FakeProvider> = {}
    async isConnected(options: { wallet: string; networkName: string }) {
      // Mirrors @enkryptcom/hw-wallets HWwalletManager#getProvider.
      for (const P of this.providerTypes[options.wallet]) {
        if (P.getSupportedNetworks().includes(options.networkName)) {
          this.providers[options.networkName] = new P()
        }
      }
      return this.providers[options.networkName].isConnected()
    }
  }
  return { default: FakeHWwalletManager }
})

vi.mock('@/stores/accessStore', async () => {
  const { ref, computed } = await import('vue')
  const currentView = ref('ledger')
  const accessStep = ref(1)
  const selectedChain = ref({ chainID: '1', name: 'ETHEREUM', type: 'EVM' })
  const store = {
    currentView,
    accessStep,
    selectedChain,
    isEvmChain: computed(() => selectedChain.value?.type === 'EVM'),
    setSelectedChain: vi.fn(),
    setCurrentView: (view: string) => {
      currentView.value = view
    },
    closeAccessDialog: () => {
      currentView.value = 'default'
    },
  }
  return { useAccessStore: () => store }
})
vi.mock('@/stores/derivationStore', async () => {
  const { ref } = await import('vue')
  const store = {
    trezorSelectedDerivation: ref({ basePath: '', path: '' }),
    ledgerSelectedDerivation: ref({ basePath: '', path: '' }),
    setSelectedTrezorDerivation: vi.fn(),
    setSelectedLedgerDerivation: vi.fn(),
  }
  return { useDerivationStore: () => store }
})
vi.mock('@/stores/chainsStore', async () => {
  const { ref } = await import('vue')
  return { useChainsStore: () => ({ chains: ref([]) }) }
})
vi.mock('@/stores/walletStore', async () => {
  const { ref } = await import('vue')
  const store = { wallet: ref(null), setWallet: vi.fn() }
  return { useWalletStore: () => store, MAIN_TOKEN_CONTRACT: '0xeee' }
})
vi.mock('@/stores/recentWalletsStore', () => ({
  useRecentWalletsStore: () => ({ addWallet: vi.fn() }),
}))
vi.mock('@/stores/globalStore', () => ({
  useGlobalStore: () => ({ setSelectedNetwork: vi.fn() }),
}))
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: h.addToastMessage }),
}))
vi.mock('pinia', async importOriginal => {
  const actual = await importOriginal<typeof import('pinia')>()
  return { ...actual, storeToRefs: (store: Record<string, unknown>) => store }
})
vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (k: string) => k }) }
})
vi.mock('@sentry/vue', () => ({ captureException: h.captureException }))
vi.mock('@/analytics', () => ({
  analytics: { trackConnectWalletEvent: vi.fn() },
  ConnectWalletEvent: { SUCCESS: 'success' },
}))
vi.mock('@/utils/walletUtils', () => ({
  getLocalizedWalletError: () => null,
  isTransientTrezorError: () => false,
  isTrezorDeviceStateError: () => false,
  isTrezorSupported: () => true,
}))
vi.mock('@/modules/access/common/walletConfigs', () => ({
  walletConfigs: { ledger: { name: 'Ledger' }, trezor: { name: 'Trezor' } },
  WalletConfigType: { HARDWARE: 'hardware' },
}))
vi.mock('@/providers/ethereum/chainToEnum', () => ({
  chainToEnum: { ETHEREUM: 'ETH' },
}))
vi.mock('@/providers/ethereum/evmHardwareWallet', () => ({ default: class {} }))
vi.mock('@/providers/bitcoin/btcHardwareWallet', () => ({ default: class {} }))
vi.mock('@/providers/hw/ledger', () => ({
  default: class LedgerManager {
    isConnected = h.ledgerIsConnected
    getSupportedPaths = h.ledgerGetSupportedPaths
    getAddress = h.ledgerGetAddress
  },
}))
vi.mock('@/providers/hw/ledger/transport', () => ({
  getLedgerWebUSBTransport: vi.fn(
    () =>
      new Promise((resolve, reject) => {
        h.resolveTransport = resolve
        h.rejectTransport = reject
      }),
  ),
  getLedgerBLETransport: vi.fn(),
  closeLedgerTransport: vi.fn(async () => undefined),
  isLedgerInterfaceBusyError: () => false,
  isLedgerListenTimeoutError: () => false,
  isWebUSBSupported: async () => true,
  isWebBLESupported: async () => false,
}))

import ModuleAccessHardwareWallet from '@/modules/access/ModuleAccessHardwareWallet.vue'
import { useAccessStore } from '@/stores/accessStore'
import { useDerivationStore } from '@/stores/derivationStore'
import { resetTrezorManager } from '@/providers/hw/trezorManager'
import { getLedgerWebUSBTransport } from '@/providers/hw/ledger/transport'

const stubs = {
  AppBaseButton: {
    emits: ['click'],
    template: '<button @click="$emit(\'click\')"><slot /></button>',
  },
  AccessDropdown: { template: '<div />' },
  AccessDerivationPath: { template: '<div />' },
  AccessAddressList: { template: '<div />' },
}

const factory = () =>
  mount(ModuleAccessHardwareWallet, {
    global: { stubs, mocks: { $t: (k: string) => k } },
  })

beforeEach(() => {
  vi.clearAllMocks()
  // Only setTimeout: unlockWallet waits 1s after isConnected, and flushPromises
  // needs the real setImmediate.
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  resetTrezorManager()
  h.resolveTransport = null
  h.rejectTransport = null
  h.ledgerIsConnected.mockResolvedValue(true)
  h.ledgerGetSupportedPaths.mockResolvedValue([
    { basePath: "m/44'/60'/0'", path: "m/44'/60'/0'/0", label: 'Ethereum' },
  ])
  useAccessStore().setCurrentView('ledger')
  useAccessStore().accessStep.value = 1
  useAccessStore().selectedChain.value = {
    chainID: '1',
    name: 'ETHEREUM',
    type: 'EVM',
  }
  useDerivationStore().ledgerSelectedDerivation.value = {
    basePath: '',
    path: '',
  }
})

// Connects the Ledger and lands on the address list step.
const connectLedger = async () => {
  const wrapper = factory()
  await flushPromises()
  await wrapper.find('button').trigger('click')
  h.resolveTransport!({})
  await flushPromises()
  await vi.advanceTimersByTimeAsync(1000)
  return wrapper
}

afterEach(() => {
  vi.useRealTimers()
})

describe('ModuleAccessHardwareWallet – Ledger connect (APP-MEW-WEB-1ND)', () => {
  it('does not run the unlock flow when the dialog closes while the Ledger transport is opening', async () => {
    const wrapper = factory()
    await flushPromises() // usbSupported -> true, Connect USB button renders

    await wrapper.find('button').trigger('click') // connectViaUSB, transport pending

    // User closes the access dialog; the parent unmounts this view.
    useAccessStore().closeAccessDialog()
    wrapper.unmount()

    h.resolveTransport!({}) // device picker finally resolves
    await flushPromises()

    expect(h.captureException).not.toHaveBeenCalled()
    expect(h.addToastMessage).not.toHaveBeenCalled()
  })

  it('stops the unlock when the dialog closes while isConnected is pending', async () => {
    const wrapper = factory()
    await flushPromises()

    await wrapper.find('button').trigger('click')
    h.resolveTransport!({})
    await flushPromises() // isConnected resolved, 1s wait pending

    useAccessStore().closeAccessDialog()
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(1000)

    expect(h.ledgerGetSupportedPaths).not.toHaveBeenCalled()
    expect(h.addToastMessage).not.toHaveBeenCalled()
  })

  it('does not toast or report when isConnected fails after the dialog closes', async () => {
    let rejectConnected!: (e: Error) => void
    h.ledgerIsConnected.mockReturnValue(
      new Promise((_, reject) => {
        rejectConnected = reject
      }),
    )
    const wrapper = factory()
    await flushPromises()

    await wrapper.find('button').trigger('click')
    h.resolveTransport!({})
    await flushPromises()

    useAccessStore().closeAccessDialog()
    wrapper.unmount()
    rejectConnected(new Error('Device disconnected'))
    await flushPromises()

    expect(h.addToastMessage).not.toHaveBeenCalled()
    expect(h.captureException).not.toHaveBeenCalled()
  })

  it('still connects through the Ledger manager when the view is unchanged', async () => {
    const wrapper = factory()
    await flushPromises()

    await wrapper.find('button').trigger('click')
    h.resolveTransport!({})
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)

    expect(h.ledgerIsConnected).toHaveBeenCalledWith(
      expect.objectContaining({ wallet: 'ledger', networkName: 'ETH' }),
    )
    expect(h.ledgerGetSupportedPaths).toHaveBeenCalledWith(
      expect.objectContaining({ wallet: 'ledger', networkName: 'ETH' }),
    )
    expect(h.captureException).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('stops a chain switch that is still connecting when the view unmounts', async () => {
    const wrapper = await connectLedger()
    h.ledgerGetSupportedPaths.mockClear()
    let resolveConnected!: () => void
    h.ledgerIsConnected.mockReturnValue(
      new Promise<void>(resolve => {
        resolveConnected = resolve
      }),
    )

    useAccessStore().selectedChain.value = {
      chainID: '137',
      name: 'POLYGON',
      type: 'EVM',
    }
    await flushPromises() // chain watcher waiting on isConnected

    useAccessStore().closeAccessDialog()
    wrapper.unmount()
    resolveConnected()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)

    expect(h.ledgerGetSupportedPaths).not.toHaveBeenCalled()
    expect(h.addToastMessage).not.toHaveBeenCalled()
  })

  it('does not load addresses from a derivation change once the view unmounts', async () => {
    const derivation = useDerivationStore().ledgerSelectedDerivation
    derivation.value = { basePath: "m/44'/60'/0'", path: "m/44'/60'/0'/0" }
    const wrapper = await connectLedger()
    h.ledgerGetAddress.mockClear()

    derivation.value = { basePath: "m/44'/60'", path: "m/44'/60'/0'" }
    await flushPromises() // derivation watcher scheduled loadList in 1s

    // Unmount without leaving the Ledger view, as when the dialog is closed
    // and reopened on Ledger right away.
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(1000)

    expect(h.ledgerGetAddress).not.toHaveBeenCalled()
  })
})

/**
 * Regression test for Sentry APP-MEW-WEB-1QE (with 13K and 57 from the same
 * session), ported from feat/v7-develop (MEW-2523). A second "Connect via USB"
 * click while the first connect was still running started another flow: its
 * getLedgerWebUSBTransport closed the transport the first flow was using, and
 * both flows hit the device at once.
 */
describe('ModuleAccessHardwareWallet – Ledger connect runs once at a time (APP-MEW-WEB-1QE)', () => {
  it('ignores a second USB click while the first connect is in flight', async () => {
    const wrapper = factory()
    await flushPromises()

    const button = wrapper.find('button')
    await button.trigger('click') // transport opening
    await button.trigger('click')
    h.resolveTransport!({})
    await flushPromises()
    await button.trigger('click') // unlock running, 1s wait pending
    await vi.advanceTimersByTimeAsync(1000)

    expect(getLedgerWebUSBTransport).toHaveBeenCalledTimes(1)
    expect(h.ledgerIsConnected).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('lets the user try again after cancelling the device picker', async () => {
    const wrapper = factory()
    await flushPromises()

    const button = wrapper.find('button')
    await button.trigger('click')
    h.rejectTransport!(new Error('No device selected'))
    await flushPromises()
    await button.trigger('click')

    expect(getLedgerWebUSBTransport).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
