import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import BigNumber from 'bignumber.js'

const switchTo = vi.fn()
const deleteAccount = vi.fn()
const startAdd = vi.fn()
const connectSaved = vi.fn()
const fetchIfStale = vi.fn()
const refreshOne = vi.fn()
const renameAccount = vi.fn(() => ({ ok: true }))
const tryAddAddress = vi.fn(() => ({ added: true }))
const backfill = vi.fn()
const clearDetectedAddress = vi.fn()

const store = {
  activeAccount: { id: 'EVM:0x1', address: '0x1', addressName: 'Address 1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
  allAccounts: [
    { id: 'EVM:0x1', address: '0x1', addressName: 'Address 1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
    { id: 'EVM:0x2', address: '0x2', addressName: 'Address 2', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
  ],
  renameAccount, tryAddAddress, backfill,
  watchOnlyAddresses: { EVM: [], BITCOIN: [] },
  connectionOrder: [] as string[],
  isAtCap: false,
}
const walletStore = { detectedAddress: ref<string | null>(null), walletName: ref('MetaMask'), totalFiatPortfolioValueBN: ref(130.23), tokens: ref([{}, {}]), isLoadingBalances: ref(false), setIsLoadingBalances: vi.fn(), refreshBalances: vi.fn(), walletAddress: ref('0xA000000000000000000000000000000000000001'), isWatchOnly: false, isWalletConnected: false, formattedTotalFiatPortfolioValue: '$130.23', disconnectWallet: vi.fn(), clearDetectedAddress }

vi.mock('@/stores/watchOnlyStore', () => ({ useWatchOnlyStore: () => store }))
vi.mock('@/composables/useAccountSwitch', () => ({ useAccountSwitch: () => ({ switchTo, deleteAccount }) }))
vi.mock('@/composables/useAddAccount', () => ({ useAddAccount: () => ({ startAdd, connectSaved }) }))
vi.mock('@/composables/useAccountBalances', () => ({ BALANCE_TTL_MS: 75000, useAccountBalances: () => ({ cached: vi.fn(() => undefined), loadingFor: vi.fn(() => false), fetchIfStale, refreshOne, set: vi.fn() }) }))
vi.mock('@/stores/walletStore', () => ({ useWalletStore: () => walletStore }))
vi.mock('@/stores/providerStore', () => ({ useProviderStore: () => ({ providers: [] }) }))
// The trigger pill reads the login email; the real store reaches the wallet configs (ledger).
const endLoginFor = vi.fn(async () => undefined)
vi.mock('@/stores/authStore', () => ({ useAuthStore: () => ({ email: ref(null), endLoginFor }) }))
vi.mock('@/stores/accessStore', () => ({ useAccessStore: () => ({ connectAddressInfo: ref(null), closeAccessDialog: vi.fn(), clearConnectAddressInfo: vi.fn() }) }))
// Mock the module to cut the useConnectWallet → wagmi/ledger import chain.
vi.mock('@/components/core_layouts/wallet/ManageAccountsConnectAddressView.vue', () => ({ default: { name: 'ManageAccountsConnectAddressView', template: '<div />' } }))
// A test of the Bitcoin group sets the type; it is put back after each test.
const selectedChain = { name: 'ETH', type: 'EVM', blockExplorerAddr: 'https://e/[[address]]' }
vi.mock('@/stores/chainsStore', () => ({ useChainsStore: () => ({ selectedChain }) }))
vi.mock('@/analytics', () => ({ analytics: { trackMultiAddressEvent: vi.fn() } }))
vi.mock('@/analytics/events', () => ({ MultiAddressEvent: { OPENED: 'o', SWITCHED: 's', ADD_STARTED: 'a', DELETED: 'd', RENAMED: 'r', DETECTED_SAVED: 'ds', FUND_BUY: 'fb', FUND_DEPOSIT: 'fd' } }))
// Whether the connected, signing wallet is the Privy one (the rule has its own spec).
const isPrivyConnected = ref(false)
// The login's Ethereum wallet, through which its Recovery Phrase is handed out.
const ethereumAddress = ref<string | null>(null)
vi.mock('@/composables/usePrivyAccount', () => ({ usePrivyAccount: () => ({ isPrivyConnected, ethereumAddress }) }))
const offer = { fundActions: true }
vi.mock('@/providers/privy/accountOffer', () => ({ fundActionsOffered: () => offer.fundActions }))
const openPanel = vi.fn()
vi.mock('@/stores/walletMenuStore', () => ({ useWalletMenuStore: () => ({ openPanel }) }))
const openRecoveryPhrase = vi.fn()
const openPrivateKey = vi.fn()
vi.mock('@/stores/appLayoutStore', () => ({ useAppLayoutStore: () => ({ openRecoveryPhrase, openPrivateKey }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }))

import TheManageAccounts from '@/components/core_layouts/wallet/TheManageAccounts.vue'

const stubs = {
  Teleport: true,
  AddressTriggerPill: { name: 'AddressTriggerPill', template: '<button />' },
  TheCurrentNetwork: true, ThePaperWallet: true,
  TheDepositDialog: { name: 'TheDepositDialog', props: ['openDialog'], template: '<div data-test="deposit-dialog" :data-open="openDialog" />' },
  ManageAccountsFundActions: { name: 'ManageAccountsFundActions', emits: ['buy', 'deposit'], template: '<div data-test="fund-actions" />' },
  ManageAccountsNetworkView: { name: 'ManageAccountsNetworkView', template: '<div />' },
  ManageAccountsConnectAddressView: { name: 'ManageAccountsConnectAddressView', template: '<div />' },
  ManageAccountsRenameModal: {
    name: 'ManageAccountsRenameModal',
    props: ['isOpen', 'currentName'],
    template: '<div data-test="rename-modal" :data-open="isOpen" @click="$emit(\'save\', \'Renamed\')" />',
  },
  ManageAccountsDeleteModal: {
    name: 'ManageAccountsDeleteModal',
    props: ['isOpen', 'accountName'],
    template: '<div data-test="delete-modal" :data-open="isOpen" @click="$emit(\'confirm\')" />',
  },
  ManageAccountsCard: {
    name: 'ManageAccountsCard',
    props: ['account', 'balance', 'canViewPhrase', 'canViewKey'],
    template: '<div data-test="active-card" :data-id="account.id" @click="$emit(\'rename\')"><button data-test="card-disconnect" @click.stop="$emit(\'disconnect\')" /><button data-test="card-connect-btn" @click.stop="$emit(\'connect\')" /></div>',
  },
  ManageAccountsRow: {
    name: 'ManageAccountsRow',
    props: ['account', 'isActive', 'balance', 'balanceLoading', 'scrollRoot', 'canViewPhrase', 'canViewKey'],
    template: '<div class="row" :data-id="account.id" :data-active="isActive" @click="$emit(\'rename\')"></div>',
  },
}
const factory = () =>
  mount(TheManageAccounts, { props: { openDialog: true, anchor: document.body }, global: { stubs, mocks: { $t: (k: string) => k } } })

beforeEach(() => { vi.clearAllMocks(); walletStore.detectedAddress.value = null; isPrivyConnected.value = false; ethereumAddress.value = null })

describe('TheManageAccounts', () => {
  it('shows the no-address empty state (no card) when there is no active account', () => {
    const original = store.activeAccount
    store.activeAccount = null
    try {
      const w = factory()
      expect(w.find('[data-test="active-card"]').exists()).toBe(false)
      expect(w.find('[data-test="no-active-address"]').exists()).toBe(true)
    } finally {
      store.activeAccount = original
    }
  })

  it('renders the active-account card, all accounts as rows, and the count', () => {
    const w = factory()
    expect(w.find('[data-test="active-card"]').exists()).toBe(true)
    const rows = w.findAll('.row')
    expect(rows).toHaveLength(2)
    // active account is highlighted in the list too
    expect(rows[0].attributes('data-active')).toBe('true')
    expect(w.text()).toContain('2')
  })

  it('opens the rename modal on a card rename request and saving calls renameAccount', async () => {
    const w = factory()
    await w.get('[data-test="active-card"]').trigger('click') // emits rename → opens modal + closes popup
    expect(w.get('[data-test="rename-modal"]').attributes('data-open')).toBe('true')
    expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
    await w.get('[data-test="rename-modal"]').trigger('click') // stub emits save
    expect(renameAccount).toHaveBeenCalled()
  })

  it('opens the delete modal on a row delete request, closes the popup, and confirming calls deleteAccount', async () => {
    const w = factory()
    w.findAllComponents({ name: 'ManageAccountsRow' })[0].vm.$emit('delete')
    await w.vm.$nextTick()
    // The confirmation lives in a modal; the popup closes so it isn't behind it.
    expect(w.get('[data-test="delete-modal"]').attributes('data-open')).toBe('true')
    expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
    // Nothing removed until the user confirms in the modal.
    expect(deleteAccount).not.toHaveBeenCalled()
    await w.get('[data-test="delete-modal"]').trigger('click') // stub emits confirm
    expect(deleteAccount).toHaveBeenCalledTimes(1)
  })

  it('disconnects the wallet but keeps the popup open when the card emits disconnect', async () => {
    const w = factory()
    await w.get('[data-test="card-disconnect"]').trigger('click')
    expect(walletStore.disconnectWallet).toHaveBeenCalledTimes(1)
    // Popup stays open (no close emitted) so the user stays in the manage-accounts context.
    expect(w.emitted('update:openDialog')).toBeUndefined()
  })

  it('disconnects the wallet in use when the row of the active address emits disconnect', async () => {
    const w = factory()
    const rows = w.findAllComponents({ name: 'ManageAccountsRow' })
    rows.find(r => r.props('account').id === 'EVM:0x1')!.vm.$emit('disconnect')
    expect(walletStore.disconnectWallet).toHaveBeenCalledTimes(1)
    expect(endLoginFor).not.toHaveBeenCalled()
  })

  it('ends the login of a connected address that is not the one in view, and leaves the wallet in use alone', async () => {
    const w = factory()
    const rows = w.findAllComponents({ name: 'ManageAccountsRow' })
    rows.find(r => r.props('account').id === 'EVM:0x2')!.vm.$emit('disconnect')
    expect(endLoginFor).toHaveBeenCalledWith('0x2')
    expect(walletStore.disconnectWallet).not.toHaveBeenCalled()
    expect(w.emitted('update:openDialog')).toBeUndefined()
  })

  it('connects the saved address directly (skips the chooser) and keeps the popup open', async () => {
    const w = factory()
    await w.get('[data-test="card-connect-btn"]').trigger('click')
    expect(connectSaved).toHaveBeenCalledTimes(1)
    expect(startAdd).not.toHaveBeenCalled()
    // Popup stays open so the connect-address prompt can slide in.
    expect(w.emitted('update:openDialog')).toBeUndefined()
  })

  it('backfills once on open', () => {
    factory()
    expect(backfill).toHaveBeenCalledTimes(1)
  })

  it('opens the rename modal on a row rename request and saving calls renameAccount', async () => {
    const w = factory()
    await w.findAll('.row')[0].trigger('click') // emits rename → opens modal
    expect(w.get('[data-test="rename-modal"]').attributes('data-open')).toBe('true')
    await w.get('[data-test="rename-modal"]').trigger('click') // stub emits save
    expect(renameAccount).toHaveBeenCalled()
  })

  it('shows the detected-address footer and saves only (no switch)', async () => {
    walletStore.detectedAddress.value = '0x9a8b'
    const w = factory()
    await w.get('[data-test="save-detected"]').trigger('click')
    expect(tryAddAddress).toHaveBeenCalled()
    expect(switchTo).not.toHaveBeenCalled()
  })

  it('hides the detected footer when there is no detected address', () => {
    expect(factory().find('[data-test="save-detected"]').exists()).toBe(false)
  })

  it('hides the detected footer when already at the address cap', () => {
    walletStore.detectedAddress.value = '0x9a8b'
    store.isAtCap = true
    try {
      expect(factory().find('[data-test="save-detected"]').exists()).toBe(false)
    } finally {
      store.isAtCap = false
    }
  })

  it('hides the detected footer when the detected address is already saved', () => {
    // Race: switching the extension account both saves the new address (connect
    // auto-retry) and flags it as detected (header listener). Once it's in the
    // saved list the prompt must disappear reactively.
    walletStore.detectedAddress.value = '0x1' // already present in allAccounts
    const w = factory()
    expect(w.find('[data-test="save-detected"]').exists()).toBe(false)
  })

  it('labels the detected footer with the connected wallet name', () => {
    walletStore.detectedAddress.value = '0x9a8b'
    const w = factory()
    // $t is stubbed to echo the key; the detected_wallet key is used for the label.
    expect(w.text()).toContain('multi_address.detected_wallet')
  })

  it('shows a duplicate message when the detected address is already saved', async () => {
    tryAddAddress.mockReturnValueOnce({ added: false, reason: 'duplicate' })
    walletStore.detectedAddress.value = '0x9a8b'
    const w = factory()
    await w.get('[data-test="save-detected"]').trigger('click')
    expect(w.get('[data-test="detected-message"]').text()).toBeTruthy()
    expect(clearDetectedAddress).not.toHaveBeenCalled() // keep the surface so the user can pick another
  })

  it('slides to the network view when the network row is clicked', async () => {
    const w = factory()
    await w.get('[data-test="network-row"]').trigger('click')
    expect(w.findComponent({ name: 'ManageAccountsNetworkView' }).exists()).toBe(true)
  })

  it('groups saved addresses by chain type; active group expanded, other collapsed', () => {
    const original = store.allAccounts
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
      { id: 'BITCOIN:bc1', address: 'bc1', addressName: 'B1', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'BITCOIN' },
    ]
    try {
      const w = factory()
      // Selected chain is EVM → EVM is the active group (first + expanded).
      // ($t is stubbed to echo the key, so assert on the per-group data-test +
      // count rather than the interpolated label.)
      expect(w.find('[data-test="group-header-EVM"]').exists()).toBe(true)
      expect(w.find('[data-test="group-header-EVM"]').text()).toContain('(1)')
      expect(w.find('[data-test="group-header-BITCOIN"]').exists()).toBe(true)
      expect(w.find('[data-test="group-body-EVM"]').exists()).toBe(true)
      expect(w.find('[data-test="group-body-BITCOIN"]').exists()).toBe(false)
    } finally {
      store.allAccounts = original
    }
  })

  it('does not render a group with no saved addresses', () => {
    // Default store has only EVM accounts → the Bitcoin group is absent entirely.
    const w = factory()
    expect(w.find('[data-test="group-header-EVM"]').exists()).toBe(true)
    expect(w.find('[data-test="group-header-BITCOIN"]').exists()).toBe(false)
  })

  it('expands a collapsed group when its header is clicked', async () => {
    const original = store.allAccounts
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
      { id: 'BITCOIN:bc1', address: 'bc1', addressName: 'B1', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'BITCOIN' },
    ]
    try {
      const w = factory()
      expect(w.find('[data-test="group-body-BITCOIN"]').exists()).toBe(false)
      await w.get('[data-test="group-header-BITCOIN"]').trigger('click')
      expect(w.find('[data-test="group-body-BITCOIN"]').exists()).toBe(true)
    } finally {
      store.allAccounts = original
    }
  })

  it('floats the most-recently-connected address to the top of its group', () => {
    const original = store.allAccounts
    // EVM:0x1 is saved LAST but was the last connection → it must render first.
    store.allAccounts = [
      { id: 'EVM:0x2', address: '0x2', addressName: 'A2', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
    ]
    store.connectionOrder = ['EVM:0x1']
    try {
      const rows = factory().findAll('[data-test="group-body-EVM"] .row')
      expect(rows[0].attributes('data-id')).toBe('EVM:0x1')
    } finally {
      store.allAccounts = original
      store.connectionOrder = []
    }
  })

  it('keeps a connected address at the top after selecting/viewing another (no reorder on select)', () => {
    const original = store.allAccounts
    // EVM:0x1 was connected (in the order stack) then EVM:0x2 is merely viewed; the
    // view is watch-only and never enters the stack, so 0x1 stays first.
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
      { id: 'EVM:0x2', address: '0x2', addressName: 'A2', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
    ]
    store.connectionOrder = ['EVM:0x1'] // 0x1 connected earlier; 0x2 only viewed
    try {
      const rows = factory().findAll('[data-test="group-body-EVM"] .row')
      expect(rows.map(r => r.attributes('data-id'))).toEqual(['EVM:0x1', 'EVM:0x2'])
    } finally {
      store.allAccounts = original
      store.connectionOrder = []
    }
  })

  it('stacks connections newest-first, pushing the previous one down', () => {
    const original = store.allAccounts
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
      { id: 'EVM:0x2', address: '0x2', addressName: 'A2', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' },
      { id: 'EVM:0x3', address: '0x3', addressName: 'A3', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' },
    ]
    // Connected 0x1 first, then 0x2 (newest) → [0x2, 0x1, then never-connected 0x3].
    store.connectionOrder = ['EVM:0x2', 'EVM:0x1']
    try {
      const rows = factory().findAll('[data-test="group-body-EVM"] .row')
      expect(rows.map(r => r.attributes('data-id'))).toEqual(['EVM:0x2', 'EVM:0x1', 'EVM:0x3'])
    } finally {
      store.allAccounts = original
      store.connectionOrder = []
    }
  })

  it('shows the unsaved-address note when the connected address is over the cap', () => {
    const origAddr = walletStore.walletAddress.value
    walletStore.isWalletConnected = true
    walletStore.isWatchOnly = false
    walletStore.walletAddress.value = '0xNOTSAVED' // not in allAccounts (0x1 / 0x2)
    try {
      expect(factory().find('[data-test="over-cap-note"]').exists()).toBe(true)
    } finally {
      walletStore.walletAddress.value = origAddr
      walletStore.isWalletConnected = false
    }
  })

  it('hides the unsaved-address note when the connected address is saved', () => {
    const origAddr = walletStore.walletAddress.value
    walletStore.isWalletConnected = true
    walletStore.isWatchOnly = false
    walletStore.walletAddress.value = '0x1' // present in allAccounts
    try {
      expect(factory().find('[data-test="over-cap-note"]').exists()).toBe(false)
    } finally {
      walletStore.walletAddress.value = origAddr
      walletStore.isWalletConnected = false
    }
  })

  it('fetches a visible non-active address (debounced); active is live and incompatible is skipped', () => {
    vi.useFakeTimers()
    const original = store.allAccounts
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' }, // active → live, excluded
      { id: 'EVM:0x2', address: '0x2', addressName: 'A2', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' }, // non-active EVM → fetched
      { id: 'BITCOIN:bc1', address: 'bc1', addressName: 'B1', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'BITCOIN' }, // incompatible on EVM chain
    ]
    try {
      const w = factory()
      // Every row reports itself visible; only the compatible, non-active one fetches.
      w.findAllComponents({ name: 'ManageAccountsRow' }).forEach(r =>
        r.vm.$emit('visibility-change', true),
      )
      vi.advanceTimersByTime(300) // flush the debounce
      const addrs = fetchIfStale.mock.calls.map(c => (c[0] as { address: string }).address)
      expect(addrs).toEqual(['0x2'])
    } finally {
      store.allAccounts = original
      vi.useRealTimers()
    }
  })

  it('polls visible non-active rows every TTL while open, and stops when closed', async () => {
    vi.useFakeTimers()
    const original = store.allAccounts
    store.allAccounts = [
      { id: 'EVM:0x1', address: '0x1', addressName: 'A1', walletName: 'W', kind: 'signing', icon: '', chainType: 'EVM' }, // active → skipped
      { id: 'EVM:0x2', address: '0x2', addressName: 'A2', walletName: 'W', kind: 'watchOnly', icon: '', chainType: 'EVM' }, // non-active → polled
    ]
    try {
      const w = factory() // openDialog: true → poll running
      w.findAllComponents({ name: 'ManageAccountsRow' }).forEach(r =>
        r.vm.$emit('visibility-change', true),
      )
      vi.advanceTimersByTime(300) // flush the initial debounced fetch
      fetchIfStale.mockClear()

      vi.advanceTimersByTime(75000) // one TTL tick
      const polled = fetchIfStale.mock.calls.map(c => (c[0] as { address: string }).address)
      expect(polled).toContain('0x2')
      expect(polled).not.toContain('0x1') // active stays live via walletStore

      // Closing the popup stops the poll — no further fetches.
      fetchIfStale.mockClear()
      await w.setProps({ openDialog: false })
      vi.advanceTimersByTime(75000 * 3)
      expect(fetchIfStale).not.toHaveBeenCalled()
    } finally {
      store.allAccounts = original
      vi.useRealTimers()
    }
  })

  it('re-measures the trigger clone on every open and leaves its width to the content', async () => {
    // The Address selector is content-width, so its size changes with the balance/name.
    const anchor = document.createElement('div')
    let rect = { top: 18, left: 900, right: 1040, width: 140, height: 40, bottom: 58 }
    anchor.getBoundingClientRect = () => rect as DOMRect
    const w = mount(TheManageAccounts, { props: { openDialog: true, anchor }, global: { stubs, mocks: { $t: (k: string) => k } } })
    const cloneStyle = () => w.findComponent({ name: 'AddressTriggerPill' }).attributes('style') ?? ''

    expect(cloneStyle()).toContain(`right: ${window.innerWidth - 1040}px`)
    expect(cloneStyle()).not.toContain('width')

    await w.setProps({ openDialog: false })
    rect = { ...rect, left: 860, right: 1000, width: 180 }
    await w.setProps({ openDialog: true })
    expect(cloneStyle()).toContain(`right: ${window.innerWidth - 1000}px`)
  })
})

describe('TheManageAccounts fund actions', () => {
  const oneAccount = [store.allAccounts[0]]
  const twoAccounts = store.allAccounts
  const fundActions = (w: ReturnType<typeof factory>) => w.findComponent({ name: 'ManageAccountsFundActions' })

  /** A connected Privy wallet with no funds and a single saved account. */
  const emptyPrivyWallet = () => {
    isPrivyConnected.value = true
    store.allAccounts = oneAccount
    walletStore.totalFiatPortfolioValueBN.value = new BigNumber(0) as never
    walletStore.isLoadingBalances.value = false
  }

  beforeEach(() => {
    store.allAccounts = twoAccounts
    walletStore.totalFiatPortfolioValueBN.value = new BigNumber(130.23) as never
    walletStore.isLoadingBalances.value = false
    offer.fundActions = true
  })

  it('shows no cards while the account menu is not offering them, even to an empty Privy wallet', () => {
    emptyPrivyWallet()
    offer.fundActions = false

    expect(fundActions(factory()).exists()).toBe(false)
  })

  it('offers to buy or deposit to a connected Privy wallet with no funds and one saved account, under the saved address', () => {
    emptyPrivyWallet()
    const w = factory()

    expect(fundActions(w).exists()).toBe(true)
    expect(w.findAll('.row')).toHaveLength(1)
  })

  it('never offers them to a wallet that is not the connected Privy one, whatever its balance', () => {
    emptyPrivyWallet()
    isPrivyConnected.value = false

    expect(fundActions(factory()).exists()).toBe(false)
  })

  it('stops offering them once the wallet holds anything', () => {
    emptyPrivyWallet()
    walletStore.totalFiatPortfolioValueBN.value = new BigNumber('0.01') as never

    expect(fundActions(factory()).exists()).toBe(false)
  })

  it('stops offering them once there is a second saved account', () => {
    emptyPrivyWallet()
    store.allAccounts = twoAccounts

    expect(fundActions(factory()).exists()).toBe(false)
  })

  it('waits for the balances, so the cards do not flash on a funded wallet', () => {
    emptyPrivyWallet()
    walletStore.isLoadingBalances.value = true

    expect(fundActions(factory()).exists()).toBe(false)
  })

  it('closes the menu and opens the Buy panel on "Buy crypto"', async () => {
    emptyPrivyWallet()
    const w = factory()

    fundActions(w).vm.$emit('buy')
    await w.vm.$nextTick()

    expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
    expect(openPanel).toHaveBeenCalledWith('purchase')
  })

  it('closes the menu and opens the deposit dialog on "Deposit from wallet"', async () => {
    emptyPrivyWallet()
    const w = factory()
    expect(w.get('[data-test="deposit-dialog"]').attributes('data-open')).toBe('false')

    fundActions(w).vm.$emit('deposit')
    await w.vm.$nextTick()

    expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
    expect(w.get('[data-test="deposit-dialog"]').attributes('data-open')).toBe('true')
    expect(openPanel).not.toHaveBeenCalled()
  })
})

// The account menu's "View Recovery Phrase": the same flow as the Recovery
// Phrase row in Settings, offered to the same wallet.
describe('TheManageAccounts "View Recovery Phrase"', () => {
  const card = (w: ReturnType<typeof factory>) => w.findComponent({ name: 'ManageAccountsCard' })
  const rows = (w: ReturnType<typeof factory>) => w.findAllComponents({ name: 'ManageAccountsRow' })
  // Address 1 is the connected one ('signing'); Address 2 is only saved.
  const twoAccounts = store.allAccounts

  beforeEach(() => {
    store.allAccounts = twoAccounts
  })

  it('offers it on the connected Privy wallet: its card and its row, and no other row', () => {
    isPrivyConnected.value = true
    const w = factory()

    expect(card(w).props('canViewPhrase')).toBe(true)
    expect(rows(w).map(r => r.props('canViewPhrase'))).toEqual([true, false])
  })

  // Another address of the same login can still be connected ('signing')
  // while it is not the one in use: the Bitcoin wallet beside the Ethereum
  // one. Its secret is its own, and Settings opens for the wallet in use.
  it('does not offer it on another address of the login that is not the one in use', () => {
    isPrivyConnected.value = true
    store.allAccounts = [twoAccounts[0], { ...twoAccounts[1], kind: 'signing' }]
    const w = factory()

    expect(card(w).props('canViewPhrase')).toBe(true)
    expect(rows(w).map(r => r.props('canViewPhrase'))).toEqual([true, false])
  })

  it('offers it nowhere while the connected wallet is not the Privy one', () => {
    isPrivyConnected.value = false
    const w = factory()

    expect(card(w).props('canViewPhrase')).toBe(false)
    expect(rows(w).map(r => r.props('canViewPhrase'))).toEqual([false, false])
  })

  it.each([
    ['the card', (w: ReturnType<typeof factory>) => card(w)],
    ['a row', (w: ReturnType<typeof factory>) => rows(w)[0]],
  ])('closes the menu and opens Settings on its Recovery Phrase screen, from %s', async (_from, source) => {
    isPrivyConnected.value = true
    const w = factory()

    source(w).vm.$emit('phrase')
    await w.vm.$nextTick()

    expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
    expect(openRecoveryPhrase).toHaveBeenCalledTimes(1)
    expect(openPrivateKey).not.toHaveBeenCalled()
  })

  // The Ethereum wallet's secret is the phrase: there is no key item for it.
  it('offers no "View Private Key" on an Ethereum account', () => {
    isPrivyConnected.value = true
    const w = factory()

    expect(card(w).props('canViewKey')).toBe(false)
    expect(rows(w).map(r => r.props('canViewKey'))).toEqual([false, false])
  })

  // The Recovery Phrase restores the Bitcoin wallet too, and the wallet also
  // has a private key of its own to take out: its account is offered both.
  describe("on the login's Bitcoin wallet", () => {
    const active = store.activeAccount
    const saved = store.allAccounts
    const bitcoin = { ...twoAccounts[0], id: 'BITCOIN:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', chainType: 'BITCOIN' }
    // Another saved Bitcoin address, in the same (open) group of the list.
    const otherBitcoin = { ...twoAccounts[1], id: 'BITCOIN:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', chainType: 'BITCOIN' }

    beforeEach(() => {
      isPrivyConnected.value = true
      selectedChain.type = 'BITCOIN'
      store.activeAccount = bitcoin
      store.allAccounts = [bitcoin, otherBitcoin]
    })
    afterEach(() => {
      selectedChain.type = 'EVM'
      store.activeAccount = active
      store.allAccounts = saved
    })

    it('offers "View Private Key" on its card and its row, and no other row', () => {
      const w = factory()

      expect(card(w).props('canViewKey')).toBe(true)
      expect(rows(w).map(r => r.props('canViewKey'))).toEqual([true, false])
    })

    it('offers "View Recovery Phrase" too once the login has its Ethereum wallet', () => {
      ethereumAddress.value = '0xA000000000000000000000000000000000000001'
      const w = factory()

      expect(card(w).props('canViewPhrase')).toBe(true)
      expect(rows(w).map(r => r.props('canViewPhrase'))).toEqual([true, false])
      expect(card(w).props('canViewKey')).toBe(true)
    })

    // The phrase is handed out through the Ethereum wallet: without one
    // there is nothing to open the export page for.
    it('offers the key alone while the login has no Ethereum wallet', () => {
      const w = factory()

      expect(card(w).props('canViewPhrase')).toBe(false)
      expect(rows(w).map(r => r.props('canViewPhrase'))).toEqual([false, false])
      expect(card(w).props('canViewKey')).toBe(true)
    })

    it('offers neither while the connected wallet is not the Privy one', () => {
      isPrivyConnected.value = false
      ethereumAddress.value = '0xA000000000000000000000000000000000000001'
      const w = factory()

      expect(card(w).props('canViewPhrase')).toBe(false)
      expect(card(w).props('canViewKey')).toBe(false)
    })

    it.each([
      ['the card', (w: ReturnType<typeof factory>) => card(w)],
      ['a row', (w: ReturnType<typeof factory>) => rows(w)[0]],
    ])('closes the menu and opens Settings on its Private Key screen, from %s', async (_from, source) => {
      const w = factory()

      source(w).vm.$emit('key')
      await w.vm.$nextTick()

      expect(w.emitted('update:openDialog')?.at(-1)).toEqual([false])
      expect(openPrivateKey).toHaveBeenCalledTimes(1)
      expect(openRecoveryPhrase).not.toHaveBeenCalled()
    })
  })
})
