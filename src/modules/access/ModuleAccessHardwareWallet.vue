<template>
  <div class="flex min-h-0 flex-col gap-5">
    <AccessStepIndicator :step="accessStep" />

    <!-- Step 1: plug in / pair the device -->
    <template v-if="accessStep === 1">
      <div class="flex flex-col items-center gap-4 py-4 text-center">
        <img
          v-if="deviceMark"
          :src="deviceMark"
          alt=""
          class="size-16 rounded-full"
        />
        <p class="text-sm text-text-subtle">
          {{ stepDescription }}
        </p>
      </div>
      <AppBaseButton
        v-if="currentView !== 'ledger' || usbSupported"
        data-testid="hw-connect"
        class="w-full"
        :is-loading="connectingWallet"
        :disabled="connectingWallet || !selectedChain"
        @click="currentView === 'ledger' ? connectViaUSB() : unlockWallet()"
      >
        {{
          currentView === 'ledger'
            ? t('access_wallet_ledger.connect_usb')
            : t('access_wallet_trezor.connect')
        }}
      </AppBaseButton>
      <button
        v-if="currentView === 'ledger' && bleSupported"
        type="button"
        data-testid="hw-connect-bluetooth"
        class="mx-auto text-sm font-semibold text-text-brand cursor-pointer disabled:cursor-default disabled:opacity-50"
        :disabled="connectingWallet || !selectedChain"
        @click="connectViaBluetooth"
      >
        {{ t('access_wallet_ledger.connect_bluetooth') }}
      </button>
    </template>

    <!-- Step 2: pick network, path and address -->
    <template v-else>
      <div class="grid grid-cols-1 gap-2 xs:grid-cols-2">
        <AccessDropdown
          :label="$t('access_wallet.advanced.network')"
          :items="deviceChains"
          :model-value="selectedChain ?? undefined"
          :search-placeholder="$t('access_wallet.networks.search')"
          :empty-text="$t('access_wallet.networks.not_found')"
          :item-key="chainKey"
          :search-text="chainSearchText"
          @update:model-value="updateChain"
        >
          <template #selected="{ item }">
            <AppAvatar v-if="item" type="network" size="s" :chain="item.name" />
            <span class="truncate">{{ item?.nameLong }}</span>
          </template>
          <template #item="{ item }">
            <AppAvatar type="network" size="s" :chain="item.name" />
            <span class="text-sm">{{ item.nameLong }}</span>
          </template>
        </AccessDropdown>
        <AccessDerivationPath
          :paths="paths"
          :model-value="selectedDerivation"
          @update:model-value="setSelectedDerivation"
        />
      </div>
      <AccessAddressList
        v-model="selectedIndex"
        :entries="walletList"
        :is-loading="isLoadingWalletList"
        :balances-error="balancesError"
        :currency="selectedChain?.currencyName"
        @show-more="showMore"
        @retry="retryBalances"
      />
      <AppBaseButton
        data-testid="hw-access"
        class="w-full"
        :disabled="walletList.length === 0 || isLoadingWalletList"
        :is-loading="isUnlockingWallet"
        @click="access"
      >
        {{ $t('create_wallet.connect') }}
      </AppBaseButton>
    </template>

    <AccessHelpFooter />
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  shallowRef,
  watch,
  markRaw,
  computed,
  onMounted,
  onBeforeUnmount,
  onUnmounted,
  nextTick,
} from 'vue'
import type { ComputedRef } from 'vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AccessStepIndicator from './components/AccessStepIndicator.vue'
import AccessDerivationPath from './components/AccessDerivationPath.vue'
import AccessDropdown from './components/AccessDropdown.vue'
import AccessAddressList from './components/AccessAddressList.vue'
import AccessHelpFooter from './components/AccessHelpFooter.vue'
import { useChainsStore } from '@/stores/chainsStore'
import { useWalletStore } from '@/stores/walletStore'
import { type SelectAddress } from './types/selectAddress'
import {
  walletConfigs,
  WalletConfigType,
} from '@/modules/access/common/walletConfigs'
import { useRecentWalletsStore } from '@/stores/recentWalletsStore'
import { useI18n } from 'vue-i18n'
import {
  getLocalizedWalletError,
  isTransientTrezorError,
  isTrezorDeviceStateError,
} from '@/utils/walletUtils'
import { useDerivationStore } from '@/stores/derivationStore'
import { storeToRefs } from 'pinia'
import LedgerManager from '@/providers/hw/ledger'
import { getTrezorManager } from '@/providers/hw/trezorManager'
import type { HWManager } from '@/providers/hw/types'
import {
  getLedgerWebUSBTransport,
  getLedgerBLETransport,
  closeLedgerTransport,
  isLedgerInterfaceBusyError,
  isLedgerListenTimeoutError,
  isWebUSBSupported,
  isWebBLESupported,
} from '@/providers/hw/ledger/transport'
import { HWwalletType } from '@enkryptcom/types'
import { chainToEnum } from '@/providers/ethereum/chainToEnum'
import type { PathType } from '@/stores/derivationStore'
import type { Chain } from '@/mew_api/types'
import EvmHardwareWallet from '@/providers/ethereum/evmHardwareWallet'
import { WalletType, type HexPrefixedString } from '@/providers/types'
import {
  fetchNativeBalances,
  formatNativeBalance,
} from '@/composables/useNativeBalances'
import type { WalletInterface } from '@/providers/common/walletInterface'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import type { WalletConfig } from '@/modules/access/common/walletConfigs'
import { NetworkNames } from '@enkryptcom/types'
import { useAccessStore } from '@/stores/accessStore'
import { useGlobalStore } from '@/stores/globalStore'
import { isTrezorSupported } from '@/utils/walletUtils'
import BtcHardwareWallet from '@/providers/bitcoin/btcHardwareWallet'
import { analytics, ConnectWalletEvent } from '@/analytics'
import { captureException } from '@sentry/vue'
import { SENTRY_MODULE_TAGS } from '@/sentry/constants'
import {
  evmSupportedPaths,
  btcSupportedPaths,
} from '@/providers/hw/ledger/configs'

// store instantiation needs to be at the top level
// to avoid late initialization issues
const derivationStore = useDerivationStore()
const { trezorSelectedDerivation, ledgerSelectedDerivation } =
  storeToRefs(derivationStore)
const recentWalletsStore = useRecentWalletsStore()
const { addWallet } = recentWalletsStore
const walletStore = useWalletStore()
const { setSelectedTrezorDerivation, setSelectedLedgerDerivation } =
  derivationStore
const { wallet } = storeToRefs(walletStore)
const { t } = useI18n()
const globalStore = useGlobalStore()
const { setSelectedNetwork: setSelectedChainGlobalStore } = globalStore

/**------------------------
 * Access Store and Chain in the store
 -------------------------*/
const accessStore = useAccessStore()
const { currentView, selectedChain, isEvmChain, accessStep } =
  storeToRefs(accessStore)
const { chains } = storeToRefs(useChainsStore())

// Reuse one Trezor manager for the whole session: creating a fresh manager on
// every connect / chain / derivation change re-ran the process-wide
// `TrezorConnect.init()`, which threw "TrezorConnect has been already
// initialized" and poisoned the cached provider (MEW-2042). Ledger keeps a
// fresh manager per connection.
const createHwManager = (): HWManager =>
  currentView.value === 'ledger' ? new LedgerManager() : getTrezorManager()

// Wallet instance
let hwWalletInstance: HWManager | null = createHwManager()

const updateChain = (chain: Chain) => {
  accessStore.setSelectedChain(chain)
}
const chainKey = (chain: Chain) => chain.name
const chainSearchText = (chain: Chain) => chain.nameLong

/**------------------------
 * Derivation Path
 -------------------------*/
const paths = ref<PathType[]>([])

// Held true while this component itself rewrites the stored derivation (on
// connect, on a chain switch) so the path watcher below doesn't queue a second
// loadList on top of the one the flow already runs. Cleared after nextTick,
// because the watcher runs in the flush after the write, not synchronously.
let suppressPathWatcher = false
const setSelectedDerivationSilently = async (path: PathType) => {
  suppressPathWatcher = true
  setSelectedDerivation(path)
  await nextTick()
  suppressPathWatcher = false
}

/**
 * Wallet identifier
 *
 * route based selection since the enkrypt hw-wallets library
 * allows for uniformity in accessing different hardware wallets
 */
const selectedHwWalletType = computed(() => {
  switch (currentView.value) {
    case 'trezor':
      return HWwalletType.trezor
    case 'ledger':
      return HWwalletType.ledger
    default:
      return null
  }
})

const stepDescription = computed(() =>
  currentView.value === 'trezor'
    ? t('access_wallet_trezor.step.step1.description')
    : t('access_wallet_ledger.step.step1.description'),
)

const selectedDerivation: ComputedRef<PathType | undefined> = computed(() => {
  switch (currentView.value) {
    case 'trezor':
      return trezorSelectedDerivation.value
    case 'ledger':
      return ledgerSelectedDerivation.value
    default:
      return {
        basePath: '',
        path: '',
        label: '',
      }
  }
})

const setSelectedDerivation = (path: PathType) => {
  if (currentView.value === 'trezor') {
    setSelectedTrezorDerivation(path)
  } else if (currentView.value === 'ledger') {
    setSelectedLedgerDerivation(path)
  }
}

const connectingWallet = ref(false)
let isUnmounted = false

const unlockWallet = async () => {
  // Gate Trezor on browser capability: @enkryptcom/hw-wallets `getTrezorConnect`
  // references the bare `chrome` global, which is undefined on non-Chromium
  // browsers (e.g. iOS Safari) and throws an uncaught ReferenceError. Fail
  // gracefully with a friendly message instead. See MEW-2041.
  if (currentView.value === 'trezor' && !isTrezorSupported()) {
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('access_wallet_trezor.not_supported'),
    })
    return
  }

  // Read the wallet type once. The Ledger flow awaits the transport before
  // calling us, and the user can close the dialog or press Back meanwhile,
  // which resets the view to 'default'. Going on would pair the Trezor manager
  // with a null wallet and crash in hw-wallets (APP-MEW-WEB-1ND). The same can
  // happen during the awaits below, so recheck after each one.
  const walletType = selectedHwWalletType.value
  const isStale = () => isUnmounted || selectedHwWalletType.value !== walletType
  if (!walletType || isStale()) return

  connectingWallet.value = true
  const networkName = chainToEnum[
    selectedChain.value?.name as string
  ] as NetworkNames

  // Ensure the manager matches the current view (ledger vs trezor)
  hwWalletInstance = createHwManager()

  try {
    await hwWalletInstance!
      .isConnected({
        wallet: walletType,
        networkName: networkName as any,
      })
      .then(() => {
        return new Promise(r => setTimeout(r, 1000))
      })
    if (isStale()) return
    paths.value = (await hwWalletInstance!.getSupportedPaths({
      wallet: walletType,
      networkName: networkName as any,
    })) as PathType[]
    if (isStale()) return

    // Guard against empty paths array
    if (paths.value.length === 0) {
      throw new Error('No supported derivation paths found for this wallet')
    }

    // if path is empty, set a path
    // if currently selected path is not in the list, set the first one
    if (
      selectedDerivation.value?.path === '' ||
      !paths.value.some(
        // This handles Ledger case where user may have selected a different app or an app only supports certain paths
        (path: PathType) => path.path === selectedDerivation.value?.path,
      )
    ) {
      await setSelectedDerivationSilently(paths.value[0])
    }

    // Only advance to step 2 after all validations pass
    accessStep.value = 2
    void loadList()
  } catch (e) {
    if (isStale()) return
    const errorMessage = e instanceof Error ? e.message : String(e)
    const isNoDerivationPaths =
      errorMessage === 'No supported derivation paths found for this wallet'
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('error_connecting'),
      textSecondary: isNoDerivationPaths
        ? t('access.no_supported_derivation_paths')
        : (getLocalizedWalletError(errorMessage) ?? errorMessage),
    })
    // Don't report expected user / environment errors to Sentry
    if (
      !errorMessage.includes('Make sure you have') &&
      !isLedgerInterfaceBusyError(e) &&
      !isLedgerListenTimeoutError(e)
    ) {
      captureException(e, SENTRY_MODULE_TAGS.ACCESS)
    }
  } finally {
    connectingWallet.value = false
  }
}

const usbSupported = ref(false)
const bleSupported = ref(false)

onBeforeUnmount(() => {
  isUnmounted = true
  // Also cancel an address list that is still loading.
  loadListGeneration++
})

onMounted(async () => {
  if (currentView.value === 'ledger') {
    ;[usbSupported.value, bleSupported.value] = await Promise.all([
      isWebUSBSupported(),
      isWebBLESupported(),
    ])
  }
})

// User dismissing the WebUSB/BLE device picker is an expected action, not an
// error. WebUSB surfaces it as TransportOpenUserCancelled / "No device selected"
// (or a DOMException NotFoundError); the BLE flow surfaces it as a generic
// "...was cancelled" message. Detect all of these so we don't toast or report
// the cancellation to Sentry as noise.
const isUserCancelledTransport = (e: unknown): boolean => {
  const name = (e as { name?: string })?.name
  const message = e instanceof Error ? e.message : String(e ?? '')
  return (
    name === 'TransportOpenUserCancelled' ||
    name === 'NotFoundError' ||
    /no device selected|was cancelled|user cancel(l)?ed/i.test(message)
  )
}

// True once this flow opened a Ledger transport, so unmount knows whether there
// is anything of ours to release.
let ledgerTransportOpened = false

const openTransport = async (getTransport: () => Promise<unknown>) => {
  try {
    await getTransport()
    ledgerTransportOpened = true
    // Closed while the device picker was open: the unmount had nothing to free
    // yet, so release it now.
    if (isUnmounted) {
      releaseLedgerIfUnused()
      return false
    }
    return true
  } catch (e) {
    if (isUserCancelledTransport(e)) return false
    const errorMessage = e instanceof Error ? e.message : String(e)
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('error_connecting'),
      textSecondary: getLocalizedWalletError(errorMessage) ?? errorMessage,
    })
    // The device being held by Ledger Live / another tab, or never picked
    // before the listen timeout, is the user's environment, not a defect —
    // keep it out of Sentry.
    if (!isLedgerInterfaceBusyError(e) && !isLedgerListenTimeoutError(e)) {
      captureException(e, SENTRY_MODULE_TAGS.ACCESS)
    }
    return false
  }
}

// One Ledger connect at a time (MEW-2523, Sentry APP-MEW-WEB-1QE): a second
// click while the transport was opening started another flow whose transport
// open released the one the first flow was using. Keep the button busy from
// the transport open on; unlockWallet takes the flag over in the same tick, so
// no click gets in between.
const connectLedger = async (getTransport: () => Promise<unknown>) => {
  if (connectingWallet.value) return
  connectingWallet.value = true
  const opened = await openTransport(getTransport)
  connectingWallet.value = false
  if (opened) await unlockWallet()
}

const connectViaUSB = () => connectLedger(getLedgerWebUSBTransport)
const connectViaBluetooth = () => connectLedger(getLedgerBLETransport)

/**------------------------
 *  Wallet List
 ------------------------*/
// Shallow: keeps the device wallet instances out of deep reactivity.
const walletList = shallowRef<SelectAddress[]>([])
const isLoadingWalletList = ref(true)
const selectedIndex = ref(0)
const balancesError = ref(false)
const toastStore = useToastStore()

// Bumped on every load (and every scheduled reload) so a superseded load stops
// before its next device read or balance request and never writes into the list.
let loadListGeneration = 0

// Device settle time before reloading after a chain / path change (as before).
const RELOAD_SETTLE_MS = 1000
let scheduledLoad: ReturnType<typeof setTimeout> | null = null
const cancelScheduledLoad = () => {
  if (scheduledLoad) {
    clearTimeout(scheduledLoad)
    scheduledLoad = null
  }
}

/**
 * Reload the first page after the device settles. Back-to-back triggers (a
 * chain switch that also rewrites the derivation, quick path changes) collapse
 * into one load, and the load already in flight is invalidated immediately so
 * it stops issuing device and balance calls during the wait.
 */
const scheduleLoadList = () => {
  cancelScheduledLoad()
  loadListGeneration++
  isLoadingWalletList.value = true
  // Drop the previous chain's / path's rows now: the list only shows skeletons
  // while empty, and the old balances would otherwise sit under the new chain's
  // currency until the device settles.
  walletList.value = []
  balancesError.value = false
  scheduledLoad = setTimeout(() => {
    scheduledLoad = null
    void loadList()
  }, RELOAD_SETTLE_MS)
}

// One batched request against the chain picked in this dialog, instead of a
// per-address token-list fetch (5x the calls to a rate-limited endpoint, and
// against the app's global chain). Throws on failure; the addresses stay
// connectable with a 0 balance and the list offers a retry.
const fetchBalances = async (entries: SelectAddress[]) => {
  const chain = selectedChain.value
  const type = chain?.type ?? 'EVM'
  const balances = await fetchNativeBalances(
    { name: chain?.name ?? 'ETHEREUM', type, chainID: chain?.chainID ?? '1' },
    entries.map(e => e.address),
  )
  for (const entry of entries) {
    const raw = balances.get(entry.address.toLowerCase())
    if (raw !== undefined) entry.balance = formatNativeBalance(raw, type)
  }
}

const retryBalances = async () => {
  const generation = loadListGeneration
  try {
    await fetchBalances(walletList.value)
    if (generation !== loadListGeneration) return
    // New array so the shallow list re-renders the updated balances.
    walletList.value = [...walletList.value]
    balancesError.value = false
  } catch {
    // Still failing: the retry link stays.
  }
}

/** Reads the next five addresses; `append` keeps the ones already listed ("Show more"). */
const loadList = async (append = false) => {
  // The chain and derivation watchers call us after a 1s wait.
  if (isUnmounted) return
  cancelScheduledLoad()
  const generation = ++loadListGeneration
  const isStale = () => generation !== loadListGeneration
  isLoadingWalletList.value = true
  if (!append) {
    walletList.value = []
    balancesError.value = false
  }
  const startIndex = walletList.value.length
  const chain = selectedChain.value
  const chainId = chain?.chainID ?? '1'
  const chainName = chain?.name ?? 'ETHEREUM'
  const networkName = chainToEnum[chainName] ?? 'Ethereum'
  const instance = wallet.value
    ? wallet.value.getWalletInstance?.()
      ? wallet.value.getWalletInstance()
      : hwWalletInstance
    : hwWalletInstance

  try {
    const entries: SelectAddress[] = []
    for (let i = startIndex; i < startIndex + 5; i++) {
      if (selectedDerivation.value?.basePath === '') return
      if (isStale()) return
      const addressResponse = await instance!.getAddress({
        confirmAddress: false,
        networkName: networkName as any,
        pathType: selectedDerivation.value as PathType,
        pathIndex: i.toString(),
        wallet: selectedHwWalletType.value as HWwalletType,
      })
      if (isStale()) return

      const hardwareWalletInstance = isEvmChain.value
        ? new EvmHardwareWallet(
            chainId,
            addressResponse.address as HexPrefixedString,
            networkName,
            i.toString(),
            selectedDerivation.value as PathType,
            selectedHwWalletType.value as HWwalletType,
            instance!,
          )
        : new BtcHardwareWallet(
            addressResponse.publicKey as HexPrefixedString,
            chainName,
            i.toString(),
            selectedDerivation.value as PathType,
            selectedHwWalletType.value as HWwalletType,
            instance!,
          )
      entries.push({
        address: await hardwareWalletInstance.getAddress(),
        index: i,
        balance: '0',
        walletInstance: hardwareWalletInstance,
      })
    }
    if (isStale()) return

    let balancesFailed = false
    try {
      await fetchBalances(entries)
    } catch {
      balancesFailed = true
    }
    if (isStale()) return
    // "Show more" only fetches the new page, so an earlier failure still stands.
    balancesError.value = (append && balancesError.value) || balancesFailed
    walletList.value = append ? [...walletList.value, ...entries] : entries
    if (!append && entries.length > 0) selectedIndex.value = entries[0].index
  } catch (e) {
    if (generation !== loadListGeneration) return
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('common.something_went_wrong'),
      textSecondary:
        getLocalizedWalletError(e instanceof Error ? e.message : String(e)) ??
        (e instanceof Error ? e.message : String(e)),
    })
    // Skip Sentry for the known transient Trezor connect state (APP-MEW-WEB-P5):
    // the popup returns success with an empty payload and retrying works.
    // Same for device / user state the toast already explains (APP-MEW-WEB-1TA).
    if (!isTransientTrezorError(e) && !isTrezorDeviceStateError(e)) {
      captureException(e, SENTRY_MODULE_TAGS.ACCESS)
    }
  } finally {
    if (generation === loadListGeneration) {
      isLoadingWalletList.value = false
    }
  }
}

watch(
  () => selectedChain.value,
  async (newValue, oldValue) => {
    if (!oldValue) return
    if (newValue === null) return
    // Only the address step has a list to rebuild; on the connect step the new
    // chain is simply picked up by unlockWallet.
    if (accessStep.value !== 2) return

    paths.value = []
    // Invalidate the load in flight right away and hold the path watcher: every
    // derivation write below belongs to this switch and must not queue its own
    // reload — the single scheduleLoadList() at the end does that (for Ledger
    // and Trezor alike; the guard used to cover only Ledger's local paths).
    // Back, a newer switch or the unmount bump it again and stop this one.
    const generation = ++loadListGeneration
    const isStale = () => generation !== loadListGeneration
    cancelScheduledLoad()
    isLoadingWalletList.value = true
    // The rows belong to the old chain: drop them before the app switch (~6s on
    // Ledger) rather than showing their balances under the new currency, and so
    // nothing stays connectable against the wrong chain if the switch fails.
    walletList.value = []
    balancesError.value = false
    suppressPathWatcher = true
    hwWalletInstance = createHwManager()
    const networkName = chainToEnum[newValue.name as string] as NetworkNames

    // For Ledger, pre-populate paths from local config immediately — no transport needed.
    // This avoids the UI showing empty paths while isConnected switches the Ledger app (~6s).
    if (currentView.value === 'ledger') {
      const localPaths = (evmSupportedPaths[networkName] ??
        btcSupportedPaths[networkName] ??
        []) as PathType[]
      if (localPaths.length > 0) {
        paths.value = localPaths
        if (!localPaths.some(p => p.path === selectedDerivation.value?.path)) {
          setSelectedDerivation(localPaths[0])
        }
      }
    }

    let connected = false
    try {
      await hwWalletInstance!.isConnected({
        wallet: selectedHwWalletType.value as HWwalletType,
        networkName: networkName as any,
      })
      if (isStale()) return
      const newPaths = (await hwWalletInstance!.getSupportedPaths({
        wallet: selectedHwWalletType.value as HWwalletType,
        networkName: networkName as any,
      })) as PathType[]
      if (isStale()) return
      paths.value = newPaths
      if (
        newPaths.length > 0 &&
        (selectedDerivation.value?.path === '' ||
          !newPaths.some(p => p.path === selectedDerivation.value?.path))
      ) {
        setSelectedDerivation(newPaths[0])
      }
      connected = true
    } catch (e) {
      if (isStale()) return
      const errorMessage = e instanceof Error ? e.message : String(e)
      toastStore.addToastMessage({
        type: ToastType.Error,
        text: t('error_connecting'),
        textSecondary: getLocalizedWalletError(errorMessage) ?? errorMessage,
      })
      captureException(e, SENTRY_MODULE_TAGS.ACCESS)
    } finally {
      // The watcher runs in the flush after the last derivation write above.
      await nextTick()
      suppressPathWatcher = false
    }
    if (isStale()) return
    if (connected) scheduleLoadList()
    else isLoadingWalletList.value = false
  },
)

watch(
  () => selectedDerivation.value?.path,
  (newValue: string | undefined, oldValue: string | undefined) => {
    // if old value was empty or undefined, it means this is the first time the path is set
    if (!oldValue || oldValue === '') return
    // this component is rewriting the path itself and already reloads
    if (suppressPathWatcher) return
    if (newValue) {
      hwWalletInstance = createHwManager()
      scheduleLoadList()
    }
  },
)

const showMore = () => loadList(true)

/** ------------------------
 * Access Wallet
 ------------------------*/
const { setWallet } = walletStore
const isUnlockingWallet = ref(false)
const walletConfig: ComputedRef<WalletConfig | null> = computed(() => {
  switch (currentView.value) {
    case 'trezor':
      return walletConfigs.trezor
    case 'ledger':
      return walletConfigs.ledger
    default:
      return null
  }
})
const deviceMark = computed(() => {
  const icon = walletConfig.value?.icon
  return typeof icon === 'string' ? icon : undefined
})
/** Only the networks this device's app can sign for. */
const deviceChains = computed(() =>
  chains.value.filter(chain => walletConfig.value?.canSupport?.(chain) ?? true),
)
// Opening this step from the URL (browser Back, a refresh, a deep link to
// ?type=ledger) skips the wallet chooser, which only offers the device on chains
// it supports. The access chain is then the app's chain, which the device may not
// sign on, and connecting threw "ledger: no provider for network: ARBNova"
// (APP-MEW-WEB-1GR). Move it to the first chain the network dropdown offers; also
// when no chain resolved at all, which would hand the device `undefined`.
watch(
  [selectedChain, deviceChains],
  ([chain, supported]) => {
    if (chain && supported.some(c => c.name === chain.name)) return
    if (supported.length) updateChain(supported[0])
  },
  { immediate: true },
)
const { closeAccessDialog } = useAccessStore()

// Set once a wallet from this flow was handed to the store: its Ledger
// transport must then stay open for signing.
let accessed = false

// If we opened a Ledger transport without connecting a wallet, release the
// USB/BLE interface so Ledger Live / another tab can claim the device — unless
// a Ledger wallet from an earlier session is still connected and signing over
// that same transport.
const releaseLedgerIfUnused = () => {
  if (
    ledgerTransportOpened &&
    !accessed &&
    wallet.value?.getWalletType() !== WalletType.LEDGER
  ) {
    void closeLedgerTransport()
  }
}

// Header Back (address step → connect step) starts over, like keystore and
// phrase: stop the pending or in-flight load so it doesn't keep reading the
// device under the next connect, and clear the list the next connect rebuilds.
watch(accessStep, step => {
  if (step !== 1) return
  cancelScheduledLoad()
  loadListGeneration++
  walletList.value = []
  balancesError.value = false
  isLoadingWalletList.value = true
})

// Leaving the flow (back to the wallet list, dialog closed): stop any pending or
// in-flight load and free the Ledger if nothing uses it.
onUnmounted(() => {
  cancelScheduledLoad()
  loadListGeneration++
  releaseLedgerIfUnused()
})

const access = async () => {
  // `selectedIndex` holds the derivation index (set by SelectAddressList from
  // `walletList[i].index`), not the array position. On page 2+ those differ, so
  // indexing the array directly returned undefined and crashed in
  // markRaw(undefined). Look the entry up by its derivation index and bail out
  // if none matches.
  const wallet = walletList.value.find(
    item => item.index === selectedIndex.value,
  )?.walletInstance
  if (!wallet) return
  // Closing the dialog while connecting resets `currentView`, which nulls
  // `walletConfig` before the lines after the await run.
  const connectedWalletConfig = walletConfig.value
  const connectedWalletName = connectedWalletConfig?.name || 'hardware'
  isUnlockingWallet.value = true
  accessed = true
  try {
    // Await so a getAddress()/restriction failure is toasted here instead of
    // closing the dialog with no wallet (MEW-2185).
    await setWallet(
      markRaw(wallet as EvmHardwareWallet) as WalletInterface,
      connectedWalletName,
      WalletConfigType.HARDWARE,
    )
  } catch (e) {
    // Not connected after all, so leaving the flow must still free the Ledger;
    // if it was already left while connecting, the unmount skipped that.
    accessed = false
    if (isUnmounted) releaseLedgerIfUnused()
    const errorMessage = e instanceof Error ? e.message : String(e)
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('error_connecting'),
      textSecondary: getLocalizedWalletError(errorMessage) ?? errorMessage,
    })
    captureException(e, SENTRY_MODULE_TAGS.ACCESS)
    return
  } finally {
    isUnlockingWallet.value = false
  }
  if (connectedWalletConfig) addWallet(connectedWalletConfig)
  hwWalletInstance = null
  setSelectedChainGlobalStore(selectedChain.value?.name || '')
  analytics.trackConnectWalletEvent(ConnectWalletEvent.SUCCESS, {
    walletName: connectedWalletName,
    walletType: WalletConfigType.HARDWARE,
    network: selectedChain.value?.name,
  })
  closeAccessDialog()
}
</script>
