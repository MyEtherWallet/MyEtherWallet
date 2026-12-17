<template>
  <teleport to="#app">
    <!-- Full-screen dim backdrop. Teleported into #app so global z-index applies and
         no header stacking context can trap it: it covers the page, side drawers
         (z-100) and the entire header (z-10). Only the trigger clone and the popup,
         teleported into the same layer at higher z, sit above it. -->
    <transition
      enter-from-class="opacity-0"
      enter-active-class="transition-opacity ease-out duration-200"
      enter-to-class="opacity-100"
      leave-from-class="opacity-100"
      leave-active-class="transition-opacity ease-in duration-150"
      leave-to-class="opacity-0"
    >
      <div
        v-if="openDialog"
        class="fixed inset-0 z-[2100] bg-black/40"
        @click="openDialog = false"
      />
    </transition>

    <!-- Trigger clone: bright above the backdrop, positioned exactly over the real
         trigger. Clicking it closes the popup. -->
    <address-trigger-pill
      v-if="openDialog && triggerCloneStyle"
      open
      :style="triggerCloneStyle"
      @click="openDialog = false"
    />

    <!-- Popup -->
    <transition
      enter-from-class="opacity-0 scale-95"
      enter-active-class="transform ease-out duration-200 transition"
      enter-to-class="opacity-100 scale-100"
      leave-from-class="opacity-100 scale-100"
      leave-active-class="transform ease-in duration-150 transition"
      leave-to-class="opacity-0 scale-95"
    >
      <div
        v-show="openDialog"
        ref="popupRef"
        :style="popupStyle"
        class="fixed z-[2102] w-96 max-w-[calc(100vw-32px)] max-h-[calc(100vh-96px)] bg-white rounded-32 overflow-hidden shadow-[0px_3px_12px_-6px_rgba(0,0,0,0.30)] transition-[height] duration-[400ms] ease-[cubic-bezier(0.25,0.1,0,1)]"
        :class="view === 'connect-address' ? 'h-[440px]' : 'h-[720px]'"
      >
        <!-- Slide track: fixed height, panels slide horizontally -->
        <div class="relative h-full overflow-hidden">
          <!-- Accounts panel -->
          <div
            ref="accountsPanelRef"
            :inert="view !== 'accounts'"
            class="absolute inset-0 w-full h-full"
            :style="{
              transform:
                view === 'accounts'
                  ? 'translateX(0)'
                  : `translateX(calc(-100% - ${GAP}px))`,
              opacity: view === 'accounts' ? 1 : 0,
              transition:
                'transform 400ms cubic-bezier(0.25, 0.1, 0, 1), opacity 250ms cubic-bezier(0.25, 0.1, 0, 1)',
            }"
          >
            <div class="flex flex-col h-full">
              <!-- Section 1: network pill + active-account card -->
              <div class="shrink-0 p-4">
                <div
                  class="bg-background-default rounded-20 overflow-hidden transition-colors has-[[data-test=network-row]:hover]:bg-background-default-hover"
                >
                  <button
                    data-test="network-row"
                    class="flex items-center justify-between gap-2.5 w-full pl-3 pr-4 py-3 text-left rounded-[22px]"
                    @click="view = 'network'"
                  >
                    <div class="flex items-center gap-2.5 min-w-0">
                      <img
                        v-if="chainsStore.selectedChain?.icon"
                        :src="chainsStore.selectedChain.icon"
                        alt=""
                        aria-hidden="true"
                        class="w-7 h-7 rounded-full object-contain flex-shrink-0"
                      />
                      <div
                        v-else
                        class="w-7 h-7 rounded-full bg-white flex-shrink-0"
                      />
                      <span class="text-s-14 font-semibold text-black truncate">
                        {{ chainsStore.selectedChain?.nameLong }}
                      </span>
                    </div>
                    <AppIcon
                      name="chevron-right"
                      variant="filled"
                      size="xs"
                      class="text-black flex-shrink-0"
                    />
                  </button>
                  <manage-accounts-card
                    v-if="activeAccount"
                    :account="activeAccount"
                    :balance="balanceFor(activeAccount)"
                    :balance-loading="balanceLoadingFor(activeAccount)"
                    :connecting="connecting"
                    :can-view-phrase="canViewPhrase(activeAccount)"
                    :can-view-key="canViewKey(activeAccount)"
                    @copy="copy(activeAccount.address)"
                    @refresh="refresh(activeAccount)"
                    @rename="onRenameRequest(activeAccount)"
                    @paper="onPaper(activeAccount)"
                    @phrase="onPhrase"
                    @key="onKey"
                    @explorer="openExplorer(activeAccount)"
                    @disconnect="onDisconnect()"
                    @delete="onDeleteRequest(activeAccount)"
                    @connect="onConnect"
                  />
                  <!-- No connected address for the selected network: keep the popup
                       usable (pick another address below or switch network). -->
                  <div
                    v-else
                    data-test="no-active-address"
                    class="px-4 py-6 text-center"
                  >
                    <p class="text-s-16 font-semibold text-black">
                      {{ $t('multi_address.no_address_title') }}
                    </p>
                    <p class="mt-1 text-s-14 text-text-subtle">
                      {{ $t('multi_address.no_address_subtitle') }}
                    </p>
                  </div>
                  <!-- Over-cap: the connected address couldn't be saved. Fused under
                       the card inside the same rounded container. -->
                  <div
                    v-if="isOverCap"
                    data-test="over-cap-note"
                    class="flex flex-col items-center gap-1 p-5 text-center"
                  >
                    <p class="text-label-base text-black">
                      {{ $t('multi_address.cap_note_title') }}
                    </p>
                    <p class="text-s-14 text-text-subtle leading-5">
                      {{ $t('multi_address.cap_note_description') }}
                    </p>
                  </div>
                </div>
              </div>

              <!-- Section 2: all-accounts list -->
              <div class="relative flex-1 min-h-0">
                <div ref="scrollContainer" class="h-full overflow-y-auto px-2">
                  <template v-if="groups.length">
                    <div v-for="group in groups" :key="group.type" class="pt-2">
                      <button
                        :data-test="`group-header-${group.type}`"
                        class="flex items-center justify-between w-full px-4 py-3 text-left"
                        @click="toggleGroup(group.type)"
                      >
                        <span class="text-s-14 text-text-subtle leading-5">
                          {{
                            $t('multi_address.saved_group', {
                              type: group.label,
                            })
                          }}
                          ({{ group.accounts.length }})
                        </span>
                        <AppIcon
                          name="chevron-down"
                          variant="filled"
                          size="s"
                          class="text-text-subtle flex-shrink-0 transition-transform duration-200"
                          :class="{ 'rotate-180': !collapsed[group.type] }"
                        />
                      </button>
                      <expand-transition>
                        <div
                          v-if="!collapsed[group.type]"
                          :data-test="`group-body-${group.type}`"
                        >
                          <transition-group tag="div" name="acct-row">
                            <manage-accounts-row
                              v-for="acc in group.accounts"
                              :key="acc.id"
                              :account="acc"
                              :is-active="acc.id === activeAccount?.id"
                              :balance="balanceFor(acc)"
                              :balance-loading="balanceLoadingFor(acc)"
                              :scroll-root="scrollContainer"
                              :can-view-phrase="canViewPhrase(acc)"
                              :can-view-key="canViewKey(acc)"
                              @visibility-change="onRowVisibility(acc, $event)"
                              @select="onSelect(acc)"
                              @copy="copy(acc.address)"
                              @refresh="refresh(acc)"
                              @rename="onRenameRequest(acc)"
                              @paper="onPaper(acc)"
                              @phrase="onPhrase"
                              @key="onKey"
                              @explorer="openExplorer(acc)"
                              @disconnect="onDisconnect(acc)"
                              @delete="onDeleteRequest(acc)"
                            />
                          </transition-group>
                        </div>
                      </expand-transition>
                    </div>
                  </template>
                  <p v-else class="text-center text-text-subtle py-6">
                    {{ $t('multi_address.empty') }}
                  </p>
                  <!-- An empty Privy wallet: the two ways to fund it, under
                       the saved address so that stays in view. -->
                  <manage-accounts-fund-actions
                    v-if="showFundActions"
                    @buy="onFundBuy"
                    @deposit="onFundDeposit"
                  />
                  <div class="pb-10" />
                </div>
                <div
                  class="pointer-events-none absolute bottom-0 left-0 right-0 h-8"
                  style="
                    background: linear-gradient(
                      180deg,
                      rgba(245, 245, 245, 0) 0%,
                      #f5f5f5 100%
                    );
                  "
                  aria-hidden="true"
                />
              </div>

              <!-- Section 3: detected footer + connect-another -->
              <div class="shrink-0 p-4">
                <!-- Hide the "save this address?" prompt at the cap: saving would
                     fail, so the prompt makes no sense there. -->
                <div
                  v-if="
                    detectedAddress &&
                    !detectedIsSaved &&
                    !watchOnlyStore.isAtCap
                  "
                  class="mb-4 flex items-center gap-2 px-2"
                >
                  <div class="flex-1 min-w-0">
                    <p class="text-s-12 text-text-subtle leading-[18px]">
                      {{
                        $t('multi_address.detected_wallet', {
                          wallet: detectedWalletName,
                        })
                      }}
                    </p>
                    <div class="flex items-center gap-1.5 min-w-0">
                      <span
                        class="text-s-16 font-semibold text-black leading-[22px] truncate"
                      >
                        {{ truncateAddress(detectedAddress, 6, 4) }}
                      </span>
                      <img
                        v-if="detectedWalletIcon"
                        :src="detectedWalletIcon"
                        alt=""
                        aria-hidden="true"
                        class="size-[22px] rounded-full object-contain bg-background-default p-[3px] shrink-0"
                      />
                    </div>
                    <p
                      v-if="detectedMessage"
                      data-test="detected-message"
                      class="text-s-12 text-text-error mt-1"
                    >
                      {{ detectedMessage }}
                    </p>
                  </div>
                  <button
                    data-test="save-detected"
                    class="h-10 px-3 border-[1.5px] border-border-brand rounded-[24px] text-text-brand text-s-14 font-semibold shrink-0"
                    @click="saveDetected"
                  >
                    {{ $t('multi_address.save_address') }}
                  </button>
                </div>

                <button
                  data-test="add-address"
                  class="w-full h-12 rounded-24 bg-background-default-hover flex items-center justify-center text-s-16 font-semibold text-black"
                  @click="onAdd"
                >
                  {{ $t('multi_address.connect_another') }}
                </button>
              </div>
            </div>
          </div>

          <!-- Network panel: fills the same fixed height; content scrolls internally via ManageAccountsNetworkView -->
          <div
            ref="networkPanelRef"
            :inert="view !== 'network'"
            class="absolute inset-0 w-full h-full"
            :style="{
              transform:
                view === 'network'
                  ? 'translateX(0)'
                  : `translateX(calc(100% + ${GAP}px))`,
              opacity: view === 'network' ? 1 : 0,
              transition:
                'transform 400ms cubic-bezier(0.25, 0.1, 0, 1), opacity 250ms cubic-bezier(0.25, 0.1, 0, 1)',
            }"
          >
            <manage-accounts-network-view
              @back="view = 'accounts'"
              @selected="view = 'accounts'"
            />
          </div>

          <!-- Connect-address panel: slides in like the network view when a saved
               address is being connected but isn't active in the extension. -->
          <div
            :inert="view !== 'connect-address'"
            class="absolute inset-0 w-full h-full"
            :style="{
              transform:
                view === 'connect-address'
                  ? 'translateX(0)'
                  : `translateX(calc(100% + ${GAP}px))`,
              opacity: view === 'connect-address' ? 1 : 0,
              transition:
                'transform 400ms cubic-bezier(0.25, 0.1, 0, 1), opacity 250ms cubic-bezier(0.25, 0.1, 0, 1)',
            }"
          >
            <manage-accounts-connect-address-view @back="view = 'accounts'" />
          </div>
        </div>
      </div>
    </transition>

    <!-- Modals live outside the popup's v-if so they survive the popup closing
         (Paper wallet and Rename both close the popup before opening). -->
    <the-paper-wallet
      v-model:is-open="openPaperWallet"
      :address="paperTarget?.address"
    />
    <manage-accounts-rename-modal
      v-model:is-open="renameOpen"
      :current-name="renameTarget?.addressName"
      :name-taken="isRenameNameTaken"
      @save="onRenameSave"
    />
    <manage-accounts-delete-modal
      v-model:is-open="deleteOpen"
      :account-name="deleteTarget?.addressName"
      @confirm="onDeleteConfirm"
    />
    <the-deposit-dialog v-model:open-dialog="depositOpen" />
  </teleport>
</template>
<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  nextTick,
  onUnmounted,
  type CSSProperties,
} from 'vue'
import { onClickOutside, useWindowSize, useIntervalFn } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AddressTriggerPill from '@/components/core_layouts/wallet/AddressTriggerPill.vue'
import ManageAccountsRow from '@/components/core_layouts/wallet/ManageAccountsRow.vue'
import ManageAccountsCard from '@/components/core_layouts/wallet/ManageAccountsCard.vue'
import ManageAccountsNetworkView from '@/components/core_layouts/wallet/ManageAccountsNetworkView.vue'
import ManageAccountsConnectAddressView from '@/components/core_layouts/wallet/ManageAccountsConnectAddressView.vue'
import ThePaperWallet from '@/components/core_layouts/wallet/ThePaperWallet.vue'
import TheDepositDialog from '@/components/core_layouts/wallet/TheDepositDialog.vue'
import ManageAccountsFundActions from '@/components/core_layouts/wallet/ManageAccountsFundActions.vue'
import { usePrivyAccount } from '@/composables/usePrivyAccount'
import { exportNetworkOf } from '@/utils/walletExportLink'
import { fundActionsOffered } from '@/providers/privy/accountOffer'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useAppLayoutStore } from '@/stores/appLayoutStore'
import ManageAccountsRenameModal from '@/components/core_layouts/wallet/ManageAccountsRenameModal.vue'
import ManageAccountsDeleteModal from '@/components/core_layouts/wallet/ManageAccountsDeleteModal.vue'
import ExpandTransition from '@/components/transitions/ExpandTransition.vue'
import { useAuthStore } from '@/stores/authStore'
import { useWatchOnlyStore } from '@/stores/watchOnlyStore'
import { useDetectedAddress } from '@/composables/useDetectedAddress'
import { useAccountSwitch } from '@/composables/useAccountSwitch'
import { useAddAccount } from '@/composables/useAddAccount'
import {
  useAccountBalances,
  BALANCE_TTL_MS,
  type AccountBalance,
  type BalanceEntry,
} from '@/composables/useAccountBalances'
import { useWalletStore } from '@/stores/walletStore'
import { useProviderStore } from '@/stores/providerStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useAccessStore } from '@/stores/accessStore'
import { truncateAddress } from '@/utils/filters'
import { analytics } from '@/analytics'
import { MultiAddressEvent } from '@/analytics/events'
import {
  isNameUnique,
  type SavedAccount,
} from '@/stores/saved_accounts/savedAccountsLogic'
import type { Chain, ChainType } from '@/mew_api/types'
import AppIcon from '@/components/icon/AppIcon.vue'

const GAP = 24

const { t } = useI18n()
const openDialog = defineModel<boolean>('openDialog', { default: false })

const props = defineProps<{ anchor?: HTMLElement | null }>()

const view = ref<'accounts' | 'network' | 'connect-address'>('accounts')

const accountsPanelRef = ref<HTMLElement | null>(null)
const networkPanelRef = ref<HTMLElement | null>(null)
const popupRef = ref<HTMLElement | null>(null)

// getBoundingClientRect() is not reactive, so track the viewport size and let it
// invalidate these computeds — the clone and popup then re-anchor on resize
// instead of freezing at their open-time coordinates.
const { width: viewportWidth, height: viewportHeight } = useWindowSize()
// Bumped after the header layout changes (connect/disconnect toggles sibling
// elements like the notifications popup, shifting the trigger) so the clone and
// popup re-measure the anchor and stay aligned.
const posTick = ref(0)

// Responsive positioning: anchoring the popup to the trigger only works on wide
// screens. Below 640 the trigger sits too far left, so center the popup; below
// 480 let it grow to full width with small side gutters.
const isMobile = computed<boolean>(() => viewportWidth.value < 480)
const isNarrow = computed<boolean>(() => viewportWidth.value < 640)

const popupStyle = computed(() => {
  void viewportHeight.value
  void posTick.value
  const top = props.anchor
    ? props.anchor.getBoundingClientRect().bottom + 8
    : 76
  if (isMobile.value) {
    // Full width minus a small gutter on each side, so it never overflows.
    return { top: `${top}px`, left: '16px', right: '16px', width: 'auto' }
  }
  if (isNarrow.value) {
    // Centered horizontally, keeping the fixed popup width.
    const width = Math.min(384, viewportWidth.value - 32)
    const left = Math.max(16, (viewportWidth.value - width) / 2)
    return { top: `${top}px`, left: `${left}px` }
  }
  if (props.anchor) {
    const rect = props.anchor.getBoundingClientRect()
    return { top: `${top}px`, right: `${window.innerWidth - rect.right}px` }
  }
  return { top: '76px', right: '16px' }
})

const triggerCloneStyle = computed<CSSProperties | null>(() => {
  void viewportWidth.value
  void viewportHeight.value
  void posTick.value
  if (!props.anchor) return null
  const rect = props.anchor.getBoundingClientRect()
  // The Address selector is content-width (balance, name, loading), so the
  // clone sizes itself from the same content and pins the right edge, like
  // the real trigger in the right-aligned navbar group.
  return {
    position: 'fixed',
    top: `${rect.top}px`,
    right: `${window.innerWidth - rect.right}px`,
    zIndex: 2101,
  }
})

watch(openDialog, val => {
  // Re-measure on open: the trigger may have resized since the last one.
  if (val) posTick.value += 1
  if (val) void refreshDetectedAddress()
  if (!val) view.value = 'accounts'
})

const watchOnlyStore = useWatchOnlyStore()
const { refreshDetectedAddress } = useDetectedAddress()
const activeAccount = computed<SavedAccount | null>(
  () => watchOnlyStore.activeAccount,
)
// All saved addresses across chain types (insertion order preserved per bucket).
// The template splits them into collapsible per-chain-type groups; see `groups`.
const allAccounts = computed<SavedAccount[]>(() => watchOnlyStore.allAccounts)

const { switchTo, deleteAccount } = useAccountSwitch()
const { startAdd, connectSaved } = useAddAccount()
const { cached, loadingFor, fetchIfStale, refreshOne, set } =
  useAccountBalances()
const scrollContainer = ref<HTMLElement | null>(null)
const walletStore = useWalletStore()
const {
  walletAddress,
  detectedAddress,
  walletName,
  totalFiatPortfolioValueBN,
  tokens,
  isLoadingBalances,
} = storeToRefs(walletStore)

// Over the 20-address cap: a real (signing) connection whose address isn't in the
// saved list (addWallet dropped it). The card still shows it via the activeAccount
// fallback; this drives the "unsaved address" note fused under the card.
const isOverCap = computed<boolean>(() => {
  const addr = walletAddress.value?.toLowerCase()
  if (!addr || walletStore.isWatchOnly || !walletStore.isWalletConnected)
    return false
  return !allAccounts.value.some(a => a.address.toLowerCase() === addr)
})

// The detected address comes from the currently-connected extension wallet, so
// label it with that wallet's name/icon.
const providerStore = useProviderStore()
const detectedWalletName = computed<string>(() => walletName.value || 'wallet')
const detectedWalletIcon = computed<string>(
  () =>
    providerStore.providers.find(
      p => p.info.name.toLowerCase() === (walletName.value ?? '').toLowerCase(),
    )?.info.icon ?? '',
)

// The detected address is only worth prompting to save when we don't already
// have it — and this must stay reactive, not just a one-time check when it's
// detected. Switching the extension account fires both this popup's auto-retry
// (which connects + saves the new address) and the header's accountsChanged
// listener (which flags it as "detected"); the save can win the race, so the
// address ends up saved yet still flagged. Re-derive visibility from the saved
// list and drop the prompt once the address is saved.
const detectedIsSaved = computed<boolean>(() => {
  const d = detectedAddress.value?.toLowerCase()
  if (!d) return false
  return allAccounts.value.some(a => a.address.toLowerCase() === d)
})
watch(detectedIsSaved, saved => {
  if (saved) walletStore.clearDetectedAddress()
})

// Re-measure the clone/popup after the header reflows on connect/disconnect.
watch(walletAddress, async () => {
  await nextTick()
  posTick.value += 1
})
const chainsStore = useChainsStore()

// Two saved-address groups, one per chain type. EVM and Bitcoin balances can't be
// fetched cross-type, so the list is split: the active address's group is shown
// first and expanded by default, the other collapsed. Within a group, rows are
// ordered by CONNECTION RECENCY — the most-recently-connected address floats to the
// top and STAYS there (selecting/viewing or disconnecting never moves it); a NEW
// connection pushes it down like a stack. Never-connected addresses keep their
// saved (insertion) order below. TransitionGroup animates the move.
const CHAIN_LABEL: Record<string, string> = { EVM: 'EVM', BITCOIN: 'Bitcoin' }
const activeChainType = computed<ChainType | undefined>(
  () => chainsStore.selectedChain?.type as ChainType | undefined,
)
type AccountGroup = {
  type: string
  label: string
  accounts: SavedAccount[]
}
const groups = computed<AccountGroup[]>(() => {
  const activeType = activeChainType.value ?? 'EVM'
  const connOrder = watchOnlyStore.connectionOrder
  const rank = (acc: SavedAccount): number => {
    const i = connOrder.indexOf(acc.id)
    return i === -1 ? connOrder.length : i
  }
  const buckets = new Map<string, SavedAccount[]>()
  for (const acc of allAccounts.value) {
    const arr = buckets.get(acc.chainType) ?? []
    arr.push(acc)
    buckets.set(acc.chainType, arr)
  }
  const order =
    activeType === 'BITCOIN' ? ['BITCOIN', 'EVM'] : ['EVM', 'BITCOIN']
  return order
    .filter(type => (buckets.get(type)?.length ?? 0) > 0)
    .map(type => ({
      type,
      label: CHAIN_LABEL[type] ?? type,
      // Stable sort: connected addresses ranked by recency (index 0 = most recent
      // = top); never-connected share the trailing rank so they keep insertion order.
      accounts: [...buckets.get(type)!].sort((a, b) => rank(a) - rank(b)),
    }))
})

// Collapse state per group. Defaults are (re)applied whenever the popup opens or
// the active chain type changes: active group expanded, the other collapsed.
const collapsed = ref<Record<string, boolean>>({ EVM: false, BITCOIN: true })
watch(
  [openDialog, activeChainType],
  ([open]) => {
    if (!open) return
    const active = activeChainType.value ?? 'EVM'
    collapsed.value = { EVM: active !== 'EVM', BITCOIN: active !== 'BITCOIN' }
  },
  { immediate: true },
)
const toggleGroup = (type: string): void => {
  collapsed.value = { ...collapsed.value, [type]: !collapsed.value[type] }
}

// Experiment: show the "connect address" prompt as an in-popup slide panel
// (mirrors the ModuleAccessConnectAddress modal) instead of the dialog modal.
const accessStore = useAccessStore()
const { connectAddressInfo, isOpenAccessDialog } = storeToRefs(accessStore)
watch(connectAddressInfo, info => {
  if (info && openDialog.value) view.value = 'connect-address'
  else if (!info && view.value === 'connect-address') view.value = 'accounts'
})
// The access chooser and this popup are mutually exclusive modals: when the
// chooser opens (e.g. reconnecting a saved wallet whose injected provider isn't
// available), close the popup first — same as the "Connect another" button.
watch(isOpenAccessDialog, open => {
  if (open) openDialog.value = false
})

const isActive = (acc: SavedAccount): boolean =>
  acc.id === activeAccount.value?.id

// An account only has a balance on the selected network when their chain types
// match (an EVM /balances endpoint 400s on a Bitcoin address and vice versa).
const isCompatible = (acc: SavedAccount): boolean =>
  acc.chainType === chainsStore.selectedChain?.type

// The active account IS the connected wallet, so reuse walletStore's live total
// (identical to the top-bar trigger) instead of the per-address /balances fetch,
// which can lag or return 0 for the freshly-connected address. Other accounts
// use their own per-address fetch, keyed by id.
const activeBalance = computed<AccountBalance>(() => ({
  usdValue: Number(totalFiatPortfolioValueBN.value),
  tokenCount: tokens.value.length,
}))

const balanceFor = (acc: SavedAccount): AccountBalance | undefined => {
  if (isActive(acc)) return activeBalance.value
  return isCompatible(acc) ? cached(chainName(), acc.address) : undefined
}

// True from a network switch until its debounced refetch runs, so a visible
// non-active row with no cached balance for the new chain shows the skeleton
// immediately instead of flashing blank during the settle window.
const chainSwitchPending = ref(false)

// The active row/card follows walletStore's own loading flag; every other row
// follows its own per-address (viewport) fetch — plus the pending network switch.
const balanceLoadingFor = (acc: SavedAccount): boolean =>
  isActive(acc)
    ? isLoadingBalances.value
    : isCompatible(acc) &&
      (loadingFor(chainName(), acc.address) || chainSwitchPending.value)

const openPaperWallet = ref(false)
const paperTarget = ref<SavedAccount | null>(null)
const renameOpen = ref(false)
const renameTarget = ref<SavedAccount | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<SavedAccount | null>(null)
const hasBackfilled = ref(false)
const detectedMessage = ref('')

const chainName = (): string => chainsStore.selectedChain?.name ?? 'ETHEREUM'

// One saved-address balance request. Carries what the batch endpoint needs for
// the selected network (chain id for EVM, name for Bitcoin) and the chain's fiat
// price to value the native balance it returns.
const balanceEntry = (address: string): BalanceEntry => ({
  chainName: chainName(),
  address,
  nativePrice: chainsStore.selectedChain?.price ?? 0,
  chainId: chainsStore.selectedChain?.chainID,
  chainType: chainsStore.selectedChain?.type,
})

// Viewport-driven fetching: a saved address's balance is (re)fetched only while
// it is visible in the popup list AND missing/older than the TTL. Rows report
// their visibility; we debounce so a quick scroll-past doesn't fire a request,
// while dedupe + TTL live in the composable.
const VISIBLE_FETCH_DEBOUNCE_MS = 250
const visibleAddresses = ref<Set<string>>(new Set())
const fetchTimers = new Map<string, ReturnType<typeof setTimeout>>()

// Fetch one row's balance now (no debounce), TTL-gated in the composable. Used by
// the network-switch and while-open refresh so the loading state — and thus the row
// skeleton — appears immediately for a chain that has no cached balance yet.
const fetchVisibleNow = (acc: SavedAccount): void => {
  if (isActive(acc) || !isCompatible(acc)) return
  void fetchIfStale(balanceEntry(acc.address))
}

// Debounced variant for scroll: a quick scroll-past shouldn't fire a request.
const scheduleFetch = (acc: SavedAccount): void => {
  if (isActive(acc) || !isCompatible(acc)) return
  const addr = acc.address
  clearTimeout(fetchTimers.get(addr))
  fetchTimers.set(
    addr,
    setTimeout(() => {
      fetchTimers.delete(addr)
      if (!openDialog.value || !visibleAddresses.value.has(addr)) return
      fetchVisibleNow(acc)
    }, VISIBLE_FETCH_DEBOUNCE_MS),
  )
}

const onRowVisibility = (acc: SavedAccount, visible: boolean): void => {
  const addr = acc.address
  const next = new Set(visibleAddresses.value)
  if (visible) {
    next.add(addr)
    visibleAddresses.value = next
    scheduleFetch(acc)
  } else {
    next.delete(addr)
    visibleAddresses.value = next
    clearTimeout(fetchTimers.get(addr))
    fetchTimers.delete(addr)
  }
}

// Re-fetch every currently-visible, compatible, non-active row (TTL-gated in the
// composable, so fresh entries are skipped).
const refreshVisible = (): void => {
  if (!openDialog.value) return
  for (const acc of allAccounts.value)
    if (visibleAddresses.value.has(acc.address)) fetchVisibleNow(acc)
}

// On a network switch the IntersectionObserver won't re-fire (rows don't move), so
// re-fetch the visible rows for the newly-selected chain. Debounced: the visible
// rows become one batched balances call per network, so flipping quickly through
// several networks would otherwise burst (one call × M networks) — instead we only
// fetch the chain the user lands on. chainSwitchPending keeps the skeleton up during the settle, and
// the per-(chain, address) cache makes revisiting a network within the TTL free.
const NETWORK_SWITCH_DEBOUNCE_MS = 500
let switchTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => chainsStore.selectedChain?.name,
  () => {
    if (!openDialog.value) return
    chainSwitchPending.value = true
    clearTimeout(switchTimer)
    switchTimer = setTimeout(() => {
      refreshVisible()
      chainSwitchPending.value = false
    }, NETWORK_SWITCH_DEBOUNCE_MS)
  },
)

// Keep balances fresh while the popup is open: every TTL, refetch the visible rows
// whose cache has gone stale (fresh ones are skipped). Paused while the popup is
// closed so there's no background polling.
const { pause: pausePoll, resume: resumePoll } = useIntervalFn(
  refreshVisible,
  BALANCE_TTL_MS,
  { immediate: false },
)
watch(openDialog, open => (open ? resumePoll() : pausePoll()), {
  immediate: true,
})

onUnmounted(() => {
  for (const t of fetchTimers.values()) clearTimeout(t)
  fetchTimers.clear()
  clearTimeout(switchTimer)
})

// Keep the live active balance in the cache so that when the user switches away,
// that address still shows its last-known value without triggering a fetch.
watch(
  [
    () => activeAccount.value?.address,
    activeBalance,
    () => chainsStore.selectedChain?.name,
  ],
  ([address, balance, name]) => {
    if (address && name && !isLoadingBalances.value) set(name, address, balance)
  },
  { immediate: true },
)

watch(
  openDialog,
  isOpen => {
    if (!isOpen) return
    if (!hasBackfilled.value) {
      watchOnlyStore.backfill()
      hasBackfilled.value = true
    }
    void analytics.trackMultiAddressEvent(MultiAddressEvent.OPENED)
  },
  { immediate: true },
)

const onSelect = (acc: SavedAccount): void => {
  if (isActive(acc)) return
  void analytics.trackMultiAddressEvent(MultiAddressEvent.SWITCHED)
  // Show the skeleton immediately so the newly-selected card never flashes the
  // previously-active address's balance before walletStore refetches.
  walletStore.setIsLoadingBalances(true)
  // View the address (read-only; a Privy address still logged in comes back
  // as its signing wallet) and update the active card; keep the popup open.
  void switchTo(acc)
}
// Delete opens a confirmation modal (Figma 8304-7964): close the popup, then open
// the modal for the chosen account. Confirming removes the address.
const onDeleteRequest = (acc: SavedAccount): void => {
  deleteTarget.value = acc
  openDialog.value = false
  deleteOpen.value = true
}
const onDeleteConfirm = async (): Promise<void> => {
  const acc = deleteTarget.value
  if (!acc) return
  // Record the event only after the address is actually removed.
  await deleteAccount(acc)
  void analytics.trackMultiAddressEvent(MultiAddressEvent.DELETED)
}
// `acc` is the row asked to disconnect; the card is always the active account.
const onDisconnect = (acc?: SavedAccount): void => {
  // Keep the popup open so the user stays in the manage-accounts context.
  if (!acc || isActive(acc)) {
    walletStore.disconnectWallet()
    return
  }
  // A connected address that is not the one in view is a Privy address whose
  // login is still on: disconnecting it ends that login, and the wallet in
  // use stays as it is.
  void useAuthStore()
    .endLoginFor(acc.address)
    .catch(() => undefined)
}
// Rename opens a dedicated modal (Figma 7619-10566): close the popup, then open
// the modal for the chosen account. Saving applies the rename.
const onRenameRequest = (acc: SavedAccount): void => {
  renameTarget.value = acc
  openDialog.value = false
  renameOpen.value = true
}
const onRenameSave = (name: string): void => {
  const acc = renameTarget.value
  if (!acc) return
  const res = watchOnlyStore.renameAccount(acc.id, name)
  if (res.ok) void analytics.trackMultiAddressEvent(MultiAddressEvent.RENAMED)
}
// Surfaced by the modal on Save: true when another saved address already uses
// this name (the current account is excluded so a no-op rename is allowed).
const isRenameNameTaken = (name: string): boolean =>
  renameTarget.value
    ? !isNameUnique(
        watchOnlyStore.watchOnlyAddresses,
        name,
        renameTarget.value.id,
      )
    : false
// Fund actions: for a connected Privy wallet that holds nothing and is the
// only saved account. The zero rule is the Home hero's (dust with no price
// counts as nothing), and loading balances never count as zero, so the cards
// do not flash on a funded wallet. Each closes the popup before it opens its
// target, the way the paper wallet does.
const { isPrivyConnected, ethereumAddress } = usePrivyAccount()
const showFundActions = computed(
  () =>
    fundActionsOffered() &&
    isPrivyConnected.value &&
    allAccounts.value.length === 1 &&
    !isLoadingBalances.value &&
    !totalFiatPortfolioValueBN.value.isGreaterThan(0),
)
const depositOpen = ref(false)
const onFundBuy = (): void => {
  openDialog.value = false
  useWalletMenuStore().openPanel('purchase')
  void analytics.trackMultiAddressEvent(MultiAddressEvent.FUND_BUY)
}
const onFundDeposit = (): void => {
  openDialog.value = false
  depositOpen.value = true
  void analytics.trackMultiAddressEvent(MultiAddressEvent.FUND_DEPOSIT)
}
// Paper wallet opens a modal (same as the home wallet card) for the chosen
// account's address; close the popup first.
const onPaper = (acc: SavedAccount): void => {
  paperTarget.value = acc
  openDialog.value = false
  openPaperWallet.value = true
}
// "View Recovery Phrase" and "View Private Key" are offered where Settings
// offers its rows: to the connected Privy wallet, which is the wallet in use.
// Its row has them, and the card while it shows that address. Another address
// of the same login can still be connected without being in use (the Bitcoin
// wallet beside the Ethereum one): Settings opens for the wallet in use, so
// that row has neither.
const isPrivyInUse = (acc: SavedAccount): boolean =>
  isPrivyConnected.value && acc.id === activeAccount.value?.id
const isBitcoinAccount = (acc: SavedAccount): boolean =>
  exportNetworkOf(acc.address) === 'bitcoin'
// The phrase restores both wallets of the login. It is handed out through the
// Ethereum wallet, so a Bitcoin account has it once the login has that wallet.
const canViewPhrase = (acc: SavedAccount): boolean =>
  isPrivyInUse(acc) &&
  (!isBitcoinAccount(acc) || ethereumAddress.value !== null)
// The private key is the Bitcoin wallet's alone.
const canViewKey = (acc: SavedAccount): boolean =>
  isPrivyInUse(acc) && isBitcoinAccount(acc)
// Both run the flow Settings has: close the popup, then open Settings on its
// "Before you continue" screen, which leads to the wallet export page.
const onPhrase = (): void => {
  openDialog.value = false
  useAppLayoutStore().openRecoveryPhrase()
}
const onKey = (): void => {
  openDialog.value = false
  useAppLayoutStore().openPrivateKey()
}
// Both the footer "Connect another" button and the watch-only card's "Connect
// address" button open the existing connect flow. Close the popup first so the
// wallet/extension access dialog isn't hidden behind it; on a successful connect
// walletStore.setAddress makes that address active, so re-opening the popup shows
// it already selected (activeId tracks the connected wallet address).
const onAdd = (): void => {
  void analytics.trackMultiAddressEvent(MultiAddressEvent.ADD_STARTED)
  openDialog.value = false
  startAdd()
}
// Card "Connect address": we already know the wallet for this saved address, so
// connect directly without surfacing the access chooser dialog. While the
// extension responds we show a loader on the button (the popup stays put); on a
// mismatch the connect-address prompt slides into the popup.
const connecting = ref(false)
const onConnect = async (): Promise<void> => {
  const acc = activeAccount.value
  if (!acc || connecting.value) return
  void analytics.trackMultiAddressEvent(MultiAddressEvent.ADD_STARTED)
  connecting.value = true
  try {
    await connectSaved(acc)
  } finally {
    connecting.value = false
  }
}
const refresh = (acc: SavedAccount): void => {
  // The active account's balance comes from walletStore (like the home card),
  // so refresh it the same way; other rows use the per-address fetch.
  if (isActive(acc)) {
    void walletStore.refreshBalances()
    return
  }
  void refreshOne(balanceEntry(acc.address))
}
const openExplorer = (acc: SavedAccount): void => {
  const url = chainsStore.selectedChain?.blockExplorerAddr?.replace(
    '[[address]]',
    acc.address,
  )
  if (url) window.open(url, '_blank')
  openDialog.value = false
}
const copy = (address: string): void => {
  // Some mobile browsers (e.g. VivoBrowser on Android) reject clipboard writes
  // when permission is denied; swallow it so it doesn't escape as an unhandled
  // promise rejection. The row/card already shows optimistic copy feedback.
  void navigator.clipboard.writeText(address).catch(() => {
    /* clipboard permission denied — nothing to recover */
  })
}
const saveDetected = (): void => {
  if (!detectedAddress.value) return
  const chain = chainsStore.selectedChain as Chain
  // Associate the saved address with the real connected wallet (e.g. "MetaMask")
  // so it displays correctly and can be reconnected directly by name.
  const res = watchOnlyStore.tryAddAddress(
    detectedAddress.value,
    chain,
    'INJECTED',
    chain.type as ChainType,
    walletName.value || 'Detected',
  )
  if (!res.added) {
    detectedMessage.value =
      res.reason === 'cap'
        ? t('multi_address.cap_reached')
        : t('multi_address.duplicate_address')
    return
  }
  detectedMessage.value = ''
  // Pull + cache the newly-saved address once now, so it shows a balance right
  // away and isn't re-fetched on later opens (it's non-active → cache-served).
  void refreshOne(balanceEntry(detectedAddress.value))
  void analytics.trackMultiAddressEvent(MultiAddressEvent.DETECTED_SAVED)
  walletStore.clearDetectedAddress()
}

watch(detectedAddress, () => {
  detectedMessage.value = ''
})

const anchorRef = computed(() => props.anchor ?? null)
// Ignore the trigger anchor and any teleported account menu (rendered at body
// level, outside popupRef) — otherwise clicking a menu item counts as an outside
// click and closes the popup regardless of the item's own handler.
onClickOutside(
  popupRef,
  () => {
    openDialog.value = false
  },
  {
    ignore: [anchorRef, '.app-popup-menu-floating'],
  },
)
</script>

<style scoped>
/* FLIP move when the connected address floats to the top of its group, and a
   light fade when a row is added/removed (save / delete). */
.acct-row-move {
  transition: transform 300ms cubic-bezier(0.25, 0.1, 0, 1);
}
.acct-row-enter-active,
.acct-row-leave-active {
  transition:
    opacity 200ms ease,
    transform 200ms ease;
}
.acct-row-enter-from,
.acct-row-leave-to {
  opacity: 0;
}
</style>
