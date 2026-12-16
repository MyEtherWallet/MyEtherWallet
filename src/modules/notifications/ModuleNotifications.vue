<template>
  <div>
    <div class="space-y-3 overflow-scroll max-h-[500px]">
      <!-- Category Filter -->
      <AppSegmentedControl
        v-model="selectedCategory"
        :items="categories"
        size="small"
        :label="$t('notifications_module.filter_label')"
        full-width
      >
        <template #label="{ item }">{{ $t(item.label) }}</template>
      </AppSegmentedControl>

      <div
        v-for="(item, index) in filteredNotifications"
        :key="item.hash"
        class="relative"
      >
        <!-- Transaction Notification -->
        <transaction-container
          v-if="isTransaction(item)"
          :transaction="item"
          :seen="item.seen"
          @remove="removeNotification"
        />

        <!-- Swap Notification -->
        <swap-container
          v-else-if="isSwap(item)"
          :swap="item"
          :seen="item.seen"
          @remove="removeNotification"
        />

        <!-- Bridge Notification -->
        <bridge-container
          v-else-if="isBridge(item)"
          :bridge="item"
          :seen="item.seen"
          @remove="removeNotification"
        />

        <!-- Trade Order Notification -->
        <trade-order-container
          v-else
          :order="item as SavedTradeOrder"
          :seen="item.seen"
          :remaining-time="
            getOrderWithRemainingTime(item as SavedTradeOrder).remainingTime
          "
          :recovering="recoveringHashes.has(item.hash)"
          @remove="removeNotification"
          @recover="recoverFunds"
        />
        <app-divider
          v-if="index < filteredNotifications.length - 1"
          class="mt-3 -mb-1"
        />
      </div>
      <empty-container v-if="!filteredNotifications.length" :text="emptyText" />
    </div>
    <div class="flex justify-center">
      <app-base-button
        type="link"
        size="small"
        v-if="notificationsCount > 1"
        @click="deleteAllNotifications"
        class="text-text-brand text-s-14"
      >
        {{ $t('common.delete_all') }}
      </app-base-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import AppBaseButton from '@/components/AppBaseButton.vue'
import { ref, onUnmounted, watch, computed } from 'vue'
import { useI18n } from 'vue-i18n'
//Components
import AppSegmentedControl from '@components/segmented_control/AppSegmentedControl.vue'
import TransactionContainer from './components/TransactionContainer.vue'
import TradeOrderContainer from './components/TradeOrderContainer.vue'
import SwapContainer from './components/SwapContainer.vue'
import BridgeContainer from './components/BridgeContainer.vue'
import EmptyContainer from './components/EmptyContainer.vue'
import AppDivider from '@/components/divider/AppDivider.vue'

//Helpers
import type { OrderStatusOutputType } from '@/modules/trade/providers/oneinch_fusion/oneInchTypes'
import { NativeDepositNotConfirmedError } from '@/modules/trade/providers/oneinch_fusion/nativeOrderError'
import { getTradeExplorerLink } from '@/utils/tradeExplorerLink'
import { formatUnits } from 'viem'
import { formatFloatingPointValue } from '@/utils/numberFormatHelper'
import { ToastType } from '@/types/notification'
import Configs from '@/configs'
import { captureException } from '@sentry/vue'
import { SENTRY_MODULE_TAGS } from '@/sentry/constants'

// Stores
import { storeToRefs } from 'pinia'
import {
  useTradeOrdersStore,
  type SavedTradeOrder,
  type NotificationItem,
  type SwapNotification,
  type BridgeNotification,
  type TransactionNotification,
  isTransactionNotification,
  isSwapNotification,
  isBridgeNotification,
} from '@/stores/tradeOrdersStore'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useToastStore } from '@/stores/toastStore'
import { useAppLayoutStore } from '@/stores/appLayoutStore'
import { useStocksStore } from '@/stores/stocksStore'
import { useRewardsStore } from '@/stores/rewardsStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import BigNumber from 'bignumber.js'
import useBalanceHandler from '@/utils/balanceHandler'
import type { TokenBalancesRaw } from '@/mew_api/types'
import {
  analytics,
  SwapEventStatus,
  SendEventStatus,
  TradeEventError,
  TradeEventStatus,
  type TradeEventStatusPayload,
} from '@/analytics'
import { isUserRejectionError } from '@/utils/walletUtils'
import { truncateAddress } from '@/utils/filters'

const appLayoutStore = useAppLayoutStore()
const stocksStore = useStocksStore()
const { isNotificationsOpen } = storeToRefs(appLayoutStore)
const { t } = useI18n()
// Extended TradeOrder with runtime-only remainingTime
interface TradeOrder extends SavedTradeOrder {
  remainingTime: number
}

// Category filter types
interface CategoryOption {
  value: 'all' | 'trade' | 'txs' | 'swap' | 'bridge'
  // i18n key resolved for display; kept stable so selection comparison is locale-independent
  label: string
}

const categories: CategoryOption[] = [
  { value: 'all', label: 'notifications_module.filter_all' },
  { value: 'trade', label: 'notifications_module.filter_trades' },
  { value: 'txs', label: 'notifications_module.filter_transactions' },
  { value: 'swap', label: 'notifications_module.filter_swaps' },
  { value: 'bridge', label: 'notifications_module.filter_bridge' },
]

const selectedCategory = ref<CategoryOption['value']>('all')

const emptyText = computed<string | undefined>(() => {
  const category = selectedCategory.value
  switch (category) {
    case 'trade':
      return t('notifications_module.empty_trade')
    case 'txs':
      return t('notifications_module.empty_txs')
    case 'bridge':
      return t('notifications_module.empty_bridge')
    case 'swap':
      return t('notifications_module.empty_swap')
    default:
      return undefined
  }
})

// Store and wallet
const tradeOrdersStore = useTradeOrdersStore()
const walletStore = useWalletStore()
const toastStore = useToastStore()

// Toast detail for a trade, swap or bridge: "0.1 ETH → 300 USDT", with each
// side's network for a bridge ("0.1 ETH (Ethereum) → 0.1 ETH (Arbitrum)").
type TradeSide = {
  amount: Parameters<typeof formatFloatingPointValue>[0]
  symbol: string
  chain?: string
}
const tradeSummary = (from: TradeSide, to: TradeSide) => {
  const side = ({ amount, symbol, chain }: TradeSide) =>
    `${formatFloatingPointValue(amount).value} ${symbol}${chain ? ` (${chain})` : ''}`
  return `${side(from)} → ${side(to)}`
}
const { walletAddress, wallet } = storeToRefs(walletStore)
const { setTokens, setIsLoadingBalances } = walletStore
const { selectedChain } = storeToRefs(useChainsStore())
const rewardsStore = useRewardsStore()
const {
  fetchUserRewards,
  fetchEligibility,
  setEarnedPotentialReward,
  checkRewards,
  claimUnclaimedFilledOrders,
} = rewardsStore
const { earnedPotentialReward } = storeToRefs(rewardsStore)
const holdingsStore = useHoldingsStore()

// Hold-campaign context attached to trade status events
const getRewardFields = () => {
  const reward = holdingsStore.activeReward
  const meta = reward
    ? holdingsStore.info?.metas?.find(m => m.id === reward.id)
    : undefined
  const decimals = meta?.crypto?.decimals?.[0] ?? 18
  return {
    holdCampaignStatus: holdingsStore.status,
    qualifyingTradeAmount: reward?.qualifying_amount
      ? new BigNumber(reward.qualifying_amount).shiftedBy(-decimals).toString()
      : undefined,
    qualifyingTradeToken: meta?.symbol,
    qualifiedSince: reward?.qualification_timestamp,
  }
}

// Get notifications count based on selected category
const notificationsCount = computed(() => {
  return filteredNotifications.value.length
})

// Clear all notifications via child component
const deleteAllNotifications = () => {
  if (!walletAddress.value) return
  switch (selectedCategory.value) {
    case 'trade':
      // Stop polling for trade orders
      Object.keys(pollIntervals).forEach(stopPolling)
      Object.keys(remainingTimes.value).forEach(hash => {
        delete remainingTimes.value[hash]
      })
      stopCountdown()
      tradeOrdersStore.clearOrdersForAddress(walletAddress.value)
      break
    case 'txs':
      // Stop polling for transactions
      tradeOrdersStore
        .getTransactionsByAddress(walletAddress.value)
        .forEach(tx => {
          stopStatusPolling(tx.hash)
        })
      tradeOrdersStore.clearTransactionsForAddress(walletAddress.value)
      break
    case 'swap':
      // Stop polling for swaps
      tradeOrdersStore.getSwapsByAddress(walletAddress.value).forEach(swap => {
        stopStatusPolling(swap.hash)
      })
      tradeOrdersStore.clearSwapsForAddress(walletAddress.value)
      break
    case 'bridge':
      // Stop polling for bridges
      tradeOrdersStore
        .getBridgesByAddress(walletAddress.value)
        .forEach(bridge => {
          stopStatusPolling(bridge.hash)
        })
      tradeOrdersStore.clearBridgesForAddress(walletAddress.value)
      break
    default:
      // Stop all polling
      Object.keys(pollIntervals).forEach(stopPolling)
      Object.keys(statusPollIntervals).forEach(stopStatusPolling)
      remainingTimes.value = {}
      stopCountdown()
      tradeOrdersStore.clearAllNotificationsForAddress(walletAddress.value)
  }
}
// Fetch balances after status changes. `silent` skips the shared loading
// flag so a background refetch does not flash skeletons across the app.
const fetchBalances = async ({ silent = false } = {}): Promise<void> => {
  if (!walletAddress.value) {
    if (!silent) setIsLoadingBalances(false)
    return
  }
  if (!silent) setIsLoadingBalances(true)
  try {
    const balances: TokenBalancesRaw | undefined =
      await wallet.value?.getBalance()
    if (balances) {
      await useBalanceHandler(
        balances,
        setTokens,
        silent ? () => {} : setIsLoadingBalances,
      )
    } else if (!silent) {
      setIsLoadingBalances(false)
    }
  } catch (error: unknown) {
    if (Configs.BUILD_MODE !== 'production')
      console.error('Balance fetch failed:', error)
    if (!silent) setIsLoadingBalances(false)
  }
}

// A filled order is reported by 1inch as soon as the fill tx lands, but the
// balance API is indexer-backed and can lag it by several seconds. A single
// refetch at that moment often returns the pre-trade balances, so the user
// sees the "trade completed" toast while their sell token is still unspent.
// Re-poll silently with backoff until either traded token's balance moves.
const FILL_BALANCE_RETRY_DELAYS_MS = [3_000, 6_000, 12_000, 24_000]
const fillRefreshTimers = new Set<number>()

const stopFillRefreshRetries = () => {
  fillRefreshTimers.forEach(timer => clearTimeout(timer))
  fillRefreshTimers.clear()
}

const wait = (ms: number) =>
  new Promise<void>(resolve => {
    const timer = window.setTimeout(() => {
      fillRefreshTimers.delete(timer)
      resolve()
    }, ms)
    fillRefreshTimers.add(timer)
  })

const tradedBalancesSnapshot = (order: SavedTradeOrder) => ({
  from: walletStore.getTokenBalance(order.fromTokenAddress || '')?.balanceWei,
  to: walletStore.getTokenBalance(order.toTokenAddress || '')?.balanceWei,
})

const refreshBalancesAfterFill = async (order: SavedTradeOrder) => {
  const before = tradedBalancesSnapshot(order)
  await fetchBalances()
  // Rewards depend on holdings; re-check them right after the first fetch, as
  // before, rather than behind a retry loop that may run for ~45s or be
  // cancelled on unmount.
  void refreshRewards()

  // The balance API serves the currently selected chain. If the user moved to
  // another chain while the order was pending, the snapshot is not comparable
  // and retrying would only burn requests — the switch back refetches anyway.
  const onOrderChain =
    parseInt(selectedChain.value?.chainID || '0') === order.chainId
  if (!onOrderChain) return

  const fillReflected = () => {
    const now = tradedBalancesSnapshot(order)
    return now.from !== before.from || now.to !== before.to
  }

  for (const delay of FILL_BALANCE_RETRY_DELAYS_MS) {
    if (fillReflected()) return
    await wait(delay)
    // Bail if the wallet changed or the component went away mid-wait.
    if (walletAddress.value?.toLowerCase() !== order.fromAddress.toLowerCase())
      return
    await fetchBalances({ silent: true })
  }
}

// Runtime state (not persisted)
const remainingTimes = ref<Record<string, number>>({})
const pollIntervals: Record<string, number> = {}
const statusPollIntervals: Record<string, number> = {}
let countdownInterval: number | null = null

// Get all notifications (trade orders + transactions) sorted by time
const notifications = computed<NotificationItem[]>(() => {
  if (!walletAddress.value) return []
  return tradeOrdersStore.getAllNotifications(walletAddress.value)
})

// Filter notifications based on selected category
const filteredNotifications = computed<NotificationItem[]>(() => {
  if (selectedCategory.value === 'all') {
    return notifications.value
  }
  if (selectedCategory.value === 'txs') {
    return notifications.value.filter(item => isTransactionNotification(item))
  }
  if (selectedCategory.value === 'trade') {
    return notifications.value.filter(
      item =>
        !isTransactionNotification(item) &&
        !isSwapNotification(item) &&
        !isBridgeNotification(item),
    )
  }
  if (selectedCategory.value === 'swap') {
    return notifications.value.filter(item => isSwapNotification(item))
  }
  if (selectedCategory.value === 'bridge') {
    return notifications.value.filter(item => isBridgeNotification(item))
  }
  return notifications.value
})

// Get orders for current wallet address with runtime remainingTime
const orders = computed<TradeOrder[]>(() => {
  if (!walletAddress.value) return []
  const savedOrders = tradeOrdersStore.getOrdersByAddress(walletAddress.value)
  return savedOrders.map(order => ({
    ...order,
    remainingTime: remainingTimes.value[order.hash] ?? order.duration,
  }))
})

// Helper to get order with remaining time
const getOrderWithRemainingTime = (order: SavedTradeOrder): TradeOrder => ({
  ...order,
  remainingTime: remainingTimes.value[order.hash] ?? order.duration,
})

// Type guards for notifications
const isTransaction = isTransactionNotification
const isSwap = isSwapNotification
const isBridge = isBridgeNotification

// Start countdown timer
const startCountdown = () => {
  if (countdownInterval) return
  countdownInterval = window.setInterval(() => {
    orders.value.forEach(order => {
      if (
        order.status === 'pending' &&
        (remainingTimes.value[order.hash] ?? order.duration) > 0
      ) {
        remainingTimes.value[order.hash] = Math.max(
          0,
          (remainingTimes.value[order.hash] ?? order.duration) - 1,
        )
      }
    })
  }, 1000)
}

// Stop countdown timer
const stopCountdown = () => {
  if (countdownInterval) {
    clearInterval(countdownInterval)
    countdownInterval = null
  }
}

// Update order status
const updateOrderStatus = (hash: string, status: OrderStatusOutputType) => {
  if (!walletAddress.value) return

  const order = orders.value.find(o => o.hash === hash)
  if (!order) return

  const updates: Partial<SavedTradeOrder> = {
    status: status.status,
    fills: status.fills,
  }
  // The order service's own creation time. The rewards claim goes by it and
  // not by the browser clock the order was saved with.
  if (Number.isFinite(status.createdAt) && status.createdAt > 0)
    updates.serverCreatedAt = status.createdAt
  const analyticsPayload: TradeEventStatusPayload = {
    orderHash: hash,
    fromAmount: order.fromAmount,
    fromAmountUSD: order.usdValue ?? '',
    toAmount: order.expectedToAmount,
    toAmountUSD: order.toUsdValue ?? '',
    fromToken: order.fromSymbol,
    toToken: order.toSymbol,
    network: order.chainName,
    tradePair: `${order.fromSymbol}-${order.toSymbol}`,
    expectedToAmount: order.expectedToAmount,
    txHash: status.fills.length > 0 ? status.fills[0].txHash : '',
    finalToAmount: order.finalToAmount,
    percentageDiff: order.percentageDiff,
    ...getRewardFields(),
  }

  if (status.status === 'filled' && status.finalToAmount) {
    analytics.trackTradeEventStatus(TradeEventStatus.SUCCESS, analyticsPayload)
    // Raw decimal string — display sites format it, and the diff below parses
    // it back. A grouped display string ("1,234.56") parses as 1 and produced
    // nonsense fill-vs-expected percentages.
    const finalAmount = formatUnits(status.finalToAmount, order.toDecimals)
    updates.finalToAmount = finalAmount

    // Orders persisted before the raw format may still hold display strings;
    // BigNumber reads those as NaN and the diff is skipped, not fabricated.
    const expected = BigNumber(order.expectedToAmount)
    const actual = BigNumber(finalAmount)
    if (expected.isGreaterThan(0) && !actual.isNaN()) {
      updates.percentageDiff = actual
        .minus(expected)
        .dividedBy(expected)
        .times(100)
        .toNumber()
    }

    // Mark as unseen when status changes to filled (important update)
    updates.seen = false

    // Trade-and-earn: a filled order is what the rewards API accepts a claim
    // for. Fire-and-forget — the store persists the outcome on the order and
    // handles its own toasts and follow-up polling.
    void rewardsStore.claimTradeReward({ ...order, ...updates })

    // Trade & Hold: the server registers a qualifying buy as the order fills.
    // Look again shortly, so the new entry (and its "Trade registered" toast,
    // which the store shows) does not wait for the next poll.
    holdingsStore.refreshAfterFill()

    // Stop polling for this order
    stopPolling(hash)
    toastStore.removeToastById(`trade-processing-${hash}`)
    if (
      !isNotificationsOpen.value &&
      tradeOrdersStore.activeModalOrderHash !== hash
    ) {
      toastStore.addToastMessage({
        id: `trade-completed-${hash}`,
        text: t('trade.toast.trade_completed'),
        textSecondary: t('trade.toast.received_total', {
          amount: `${formatFloatingPointValue(finalAmount).value} ${order.toSymbol}`,
        }),
        duration: 10000,
        tradeStatus: {
          kind: 'completed',
          toTokenIcon: order.toTokenIcon || '',
          toSymbol: order.toSymbol,
          toTokenIsStock: stocksStore.isStock(
            order.toTokenAddress || '',
            order.chainName,
          ),
        },
        link: status.fills?.length
          ? {
              title: t('view_in_block_explorer'),
              url: getTradeExplorerLink(order.chainId, status.fills[0].txHash),
            }
          : undefined,
      })
    }

    // Refresh balances after trade order is filled (with indexer-lag retries)
    void refreshBalancesAfterFill(order)
  }

  if (status.status === 'cancelled' || status.status === 'expired') {
    // Mark as unseen when status changes
    updates.seen = false
    stopPolling(hash)
    toastStore.removeToastById(`trade-processing-${hash}`)
    if (earnedPotentialReward) {
      setEarnedPotentialReward(false)
    }
    const event =
      status.status === 'cancelled'
        ? TradeEventStatus.CANCELLED
        : TradeEventStatus.EXPIRED
    analytics.trackTradeEventStatus(event, analyticsPayload)
    if (
      !isNotificationsOpen.value &&
      tradeOrdersStore.activeModalOrderHash !== hash
    ) {
      toastStore.addToastMessage({
        type: ToastType.Error,
        text:
          status.status === 'cancelled'
            ? t('notifications_module.toast_trade_cancelled')
            : t('notifications_module.toast_trade_expired'),
        textSecondary: tradeSummary(
          { amount: order.fromAmount, symbol: order.fromSymbol },
          { amount: order.expectedToAmount, symbol: order.toSymbol },
        ),
        duration: 10000,
      })
    }
  }

  tradeOrdersStore.updateOrder(walletAddress.value, hash, updates)
}

// Start polling for order status
const startPolling = async (hash: string, chainId: number) => {
  if (pollIntervals[hash]) return

  // Set a placeholder immediately to prevent duplicate calls during async operation
  pollIntervals[hash] = -1

  const pollStatus = async () => {
    try {
      const { default: OneInchFusion } =
        await import('@/modules/trade/providers/oneinch_fusion/oneInchFusion')
      const fusion = new OneInchFusion(null as any, chainId)
      const status = await fusion.getOrderStatus(hash)
      updateOrderStatus(hash, status)
    } catch (e) {
      captureException(e, SENTRY_MODULE_TAGS.NOTIFICATIONS)
    }
  }

  // Initial poll
  await pollStatus()

  // Poll every 5 seconds (replace placeholder with actual interval)
  // Only set interval if the order is still pending (might have been filled/expired during initial poll)
  if (pollIntervals[hash] === -1) {
    pollIntervals[hash] = window.setInterval(pollStatus, 5000)
  }
}

// Stop polling for a specific order
const stopPolling = (hash: string) => {
  if (pollIntervals[hash]) {
    clearInterval(pollIntervals[hash])
    delete pollIntervals[hash]
  }
}

// Remove a notification (order or transaction)
const removeNotification = (hash: string) => {
  if (!walletAddress.value) return

  stopPolling(hash)
  stopStatusPolling(hash)
  delete remainingTimes.value[hash]
  tradeOrdersStore.removeNotification(walletAddress.value, hash)

  if (orders.value.length === 0) {
    stopCountdown()
  }
}

// Reclaim the escrow deposit of a native order that 1inch never accepted
// (status `unsubmitted`): cancels the order on its proxy, which refunds the
// maker. One recovery per order at a time; the card disables its button.
const recoveringHashes = ref(new Set<string>())
const recoverFunds = async (order: SavedTradeOrder) => {
  const address = walletAddress.value
  if (!address || !wallet.value) return
  if (!order.proxyAddress || !order.nativeOrder) return
  if (recoveringHashes.value.has(order.hash)) return

  // The cancel must be signed by the order's maker on the order's chain. A
  // mismatched account or network would either be rejected by the proxy or,
  // for wallets that send on their connected chain, broadcast to the wrong
  // network — so tell the user what to switch instead of submitting.
  if (address.toLowerCase() !== order.fromAddress.toLowerCase()) {
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('notifications_module.toast_recover_wrong_account'),
      textSecondary: t(
        'notifications_module.toast_recover_wrong_account_hint',
        {
          address: truncateAddress(order.fromAddress),
        },
      ),
      duration: 10000,
    })
    return
  }
  if (Number(selectedChain.value?.chainID) !== order.chainId) {
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('notifications_module.toast_recover_wrong_network'),
      textSecondary: t(
        'notifications_module.toast_recover_wrong_network_hint',
        {
          network: order.chainName,
        },
      ),
      duration: 10000,
    })
    return
  }

  recoveringHashes.value = new Set([...recoveringHashes.value, order.hash])

  const analyticsPayload: TradeEventStatusPayload = {
    orderHash: order.hash,
    fromAmount: order.fromAmount,
    fromAmountUSD: order.usdValue ?? '',
    toAmount: order.expectedToAmount,
    toAmountUSD: order.toUsdValue ?? '',
    fromToken: order.fromSymbol,
    toToken: order.toSymbol,
    network: order.chainName,
    tradePair: `${order.fromSymbol}-${order.toSymbol}`,
  }

  try {
    const { default: OneInchFusion } =
      await import('@/modules/trade/providers/oneinch_fusion/oneInchFusion')
    const fusion = new OneInchFusion(wallet.value, order.chainId)
    const recoveryTxHash = await fusion.cancelNativeOrder({
      proxyAddress: order.proxyAddress,
      nativeOrder: order.nativeOrder,
      fromAddress: order.fromAddress,
      depositTxHash: order.depositTxHash,
    })
    tradeOrdersStore.updateOrder(address, order.hash, {
      status: 'recovered',
      recoveryTxHash,
      seen: false,
    })
    analytics.trackTradeEventStatus(TradeEventStatus.FUNDS_RECOVERED, {
      ...analyticsPayload,
      txHash: recoveryTxHash,
    })
    toastStore.addToastMessage({
      type: ToastType.Success,
      text: t('notifications_module.toast_trade_recovered'),
      duration: 10000,
    })
    fetchBalances()
  } catch (e) {
    if (isUserRejectionError(e)) {
      toastStore.addToastMessage({
        text: t('common.error.user_canceled_request'),
        type: ToastType.Info,
      })
      return
    }
    if (e instanceof NativeDepositNotConfirmedError) {
      if (e.reason === 'reverted') {
        // The proxy was never funded: nothing to recover, so stop offering it.
        tradeOrdersStore.updateOrder(address, order.hash, {
          status: 'failed',
          seen: false,
        })
      }
      toastStore.addToastMessage({
        type: e.reason === 'reverted' ? ToastType.Error : ToastType.Info,
        text: t(
          e.reason === 'reverted'
            ? 'notifications_module.toast_recover_deposit_failed'
            : 'notifications_module.toast_recover_deposit_pending',
        ),
        textSecondary: e.message,
        duration: 10000,
      })
      return
    }
    const errorMsg = e instanceof Error ? e.message : String(e)
    captureException(e, SENTRY_MODULE_TAGS.NOTIFICATIONS)
    analytics.trackTradeEventError(TradeEventError.RECOVER_ERROR, {
      ...analyticsPayload,
      errorMsg,
    })
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('notifications_module.toast_trade_recover_failed'),
      textSecondary: errorMsg,
      duration: 10000,
    })
  } finally {
    const next = new Set(recoveringHashes.value)
    next.delete(order.hash)
    recoveringHashes.value = next
  }
}

// Helper to start polling for all pending orders
const startPollingForPendingOrders = (address: string) => {
  const pendingOrders = tradeOrdersStore.getPendingOrders(address)
  if (pendingOrders.length > 0) {
    pendingOrders.forEach(order => {
      // Calculate remaining time based on creation time and duration
      const elapsed = Math.floor(Date.now() / 1000) - order.createdAt
      const remaining = Math.max(0, order.duration - elapsed)
      remainingTimes.value[order.hash] = remaining

      // Only start polling if not already polling this order
      if (!pollIntervals[order.hash]) {
        startPolling(order.hash, order.chainId)
      }
    })
    startCountdown()
  }
}

// Status polling API

// Notification type for status polling
type StatusNotificationType = 'transaction' | 'swap' | 'bridge'

// Update status based on notification type
const updateNotificationStatus = (
  hash: string,
  type: StatusNotificationType,
  apiStatus: { status?: string },
) => {
  if (!walletAddress.value) return
  // The status endpoint can return an error/edge payload without a string
  // `status` (fetch does not throw on non-2xx). Skip and keep polling instead
  // of crashing on `undefined.toLowerCase()`.
  if (typeof apiStatus?.status !== 'string') return
  const _status = apiStatus.status.toLowerCase()
  let newStatus: 'sent' | 'confirmed' | 'failed' = 'sent'

  if (_status === 'confirmed' || _status === 'success') {
    newStatus = 'confirmed'
  } else if (_status === 'fail') {
    newStatus = 'failed'
  }
  // Only refresh balances if status actually changed from 'sent'
  const shouldRefreshBalances = newStatus !== 'sent'
  if (!shouldRefreshBalances) return
  if (type === 'transaction') {
    const txs = tradeOrdersStore.getTransactionsByAddress(walletAddress.value)
    const tx = txs.find(t => t.hash === hash)
    if (!tx) return

    tradeOrdersStore.updateTransaction(walletAddress.value, hash, {
      status: newStatus,
      seen: false,
    })
    stopStatusPolling(hash)
    if (newStatus === 'confirmed' || newStatus === 'failed') {
      const event =
        newStatus === 'confirmed'
          ? SendEventStatus.SUCCESS
          : SendEventStatus.FAILED
      analytics.trackSendEventStatus(event, {
        hash: hash,
        token: tx.symbol,
      })
    }

    if (!isNotificationsOpen.value) {
      // Show toast for transaction status update
      toastStore.addToastMessage({
        type: newStatus === 'confirmed' ? ToastType.Success : ToastType.Error,
        text:
          newStatus === 'confirmed'
            ? t('notifications_module.toast_transaction_successful')
            : t('notifications_module.toast_transaction_failed'),
        duration: 10000,
      })
    }
  } else if (type === 'swap') {
    const swaps = tradeOrdersStore.getSwapsByAddress(walletAddress.value)
    const swap = swaps.find(s => s.hash === hash)
    if (!swap) return
    tradeOrdersStore.updateSwap(walletAddress.value, hash, {
      status: newStatus,
      seen: false,
    })
    stopStatusPolling(hash)
    if (newStatus !== 'confirmed') {
      if (earnedPotentialReward) {
        setEarnedPotentialReward(false)
      }
    }
    if (newStatus === 'confirmed' || newStatus === 'failed') {
      const event =
        newStatus === 'confirmed'
          ? SwapEventStatus.SUCCESS
          : SwapEventStatus.FAILED
      analytics.trackSwapEventStatus(event, {
        hash: hash,
        fromAmount: swap.fromAmount,
        toAmount: swap.toAmount,
        fromToken: swap.fromSymbol,
        toToken: swap.toSymbol,
        fromNetwork: swap.fromChainName,
        toNetwork: swap.fromChainName,
        isBridge: false,
        swapPair: `${swap.fromSymbol}-${swap.toSymbol}`,
      })
    }

    if (!isNotificationsOpen.value) {
      // Show toast for swap status update
      toastStore.addToastMessage({
        type: newStatus === 'confirmed' ? ToastType.Success : ToastType.Error,
        text:
          newStatus === 'confirmed'
            ? t('notifications_module.toast_swap_successful')
            : t('notifications_module.toast_swap_failed'),
        textSecondary: tradeSummary(
          { amount: swap.fromAmount, symbol: swap.fromSymbol },
          { amount: swap.toAmount, symbol: swap.toSymbol },
        ),
        duration: 10000,
        // A confirmed swap leads with the received asset, like a completed trade.
        tradeStatus:
          newStatus === 'confirmed'
            ? {
                kind: 'completed',
                toTokenIcon: swap.toTokenIcon || '',
                toSymbol: swap.toSymbol,
                toTokenIsStock: stocksStore.isStock(
                  swap.toTokenAddress || '',
                  swap.fromChainName,
                ),
              }
            : undefined,
      })
    }
  } else if (type === 'bridge') {
    const bridges = tradeOrdersStore.getBridgesByAddress(walletAddress.value)
    const bridge = bridges.find(b => b.hash === hash)
    if (!bridge) return

    tradeOrdersStore.updateBridge(walletAddress.value, hash, {
      status: newStatus,
      seen: false,
    })
    stopStatusPolling(hash)
    if (newStatus === 'confirmed' || newStatus === 'failed') {
      const event =
        newStatus === 'confirmed'
          ? SwapEventStatus.SUCCESS
          : SwapEventStatus.FAILED
      analytics.trackSwapEventStatus(event, {
        hash: hash,
        fromAmount: bridge.fromAmount,
        toAmount: bridge.toAmount,
        fromToken: bridge.fromSymbol,
        toToken: bridge.toSymbol,
        fromNetwork: bridge.fromChainName,
        toNetwork: bridge.toChainName,
        isBridge: true,
        swapPair: `${bridge.fromSymbol}-${bridge.toSymbol}`,
      })
    }
    if (!isNotificationsOpen.value) {
      // Show toast for bridge status update

      toastStore.addToastMessage({
        type: newStatus === 'confirmed' ? ToastType.Success : ToastType.Error,
        text:
          newStatus === 'confirmed'
            ? t('notifications_module.toast_bridge_successful')
            : t('notifications_module.toast_bridge_failed'),
        textSecondary: tradeSummary(
          {
            amount: bridge.fromAmount,
            symbol: bridge.fromSymbol,
            chain: bridge.fromChainName,
          },
          {
            amount: bridge.toAmount,
            symbol: bridge.toSymbol,
            chain: bridge.toChainName,
          },
        ),
        duration: 10000,
        tradeStatus:
          newStatus === 'confirmed'
            ? {
                kind: 'completed',
                toTokenIcon: bridge.toTokenIcon || '',
                toSymbol: bridge.toSymbol,
                toTokenIsStock: stocksStore.isStock(
                  bridge.toTokenAddress || '',
                  bridge.toChainName,
                ),
              }
            : undefined,
      })
    }
  }
  consolidatedCall()
}

const refreshRewards = async () => {
  await fetchUserRewards()
  await fetchEligibility()
  await checkRewards()
}

const consolidatedCall = async () => {
  await fetchBalances()
  await refreshRewards()
}

// Get the correct transaction status URL based on chain
const getTransactionStatusUrl = (
  hash: string,
  chainId: string,
  chainName: string,
): string => {
  if (chainName.toLowerCase() === 'bitcoin') {
    return `${Configs.MEW_API_URL}/v1/btc/${chainName.toLowerCase()}/transactions/${hash}/status`
  }
  return `${Configs.MEW_API_URL}/v1/evm/chains/${chainId}/transactions/${hash}/status`
}

// Start polling for notification status (works for transactions, swaps, and bridges)
const startStatusPolling = async (
  hash: string,
  chainId: string,
  chainName: string,
  type: StatusNotificationType,
) => {
  if (statusPollIntervals[hash]) return
  statusPollIntervals[hash] = -1

  const pollStatus = async () => {
    try {
      const response = await fetch(
        getTransactionStatusUrl(hash, chainId, chainName),
      )
      const data = await response.json()

      if (data) {
        updateNotificationStatus(hash, type, data)
      }
    } catch (e) {
      captureException(e, SENTRY_MODULE_TAGS.NOTIFICATIONS)
    }
  }

  await pollStatus()

  if (statusPollIntervals[hash] === -1) {
    statusPollIntervals[hash] = window.setInterval(pollStatus, 10000)
  }
}

// Stop polling for a specific notification
const stopStatusPolling = (hash: string) => {
  if (statusPollIntervals[hash]) {
    clearInterval(statusPollIntervals[hash])
    delete statusPollIntervals[hash]
  }
}

// Helper to start polling for all pending notifications (transactions, swaps, bridges)
const startPollingForPendingNotifications = (address: string) => {
  // Transactions
  const pendingTxs = tradeOrdersStore.getPendingTransactions(address)
  pendingTxs.forEach(tx => {
    if (!statusPollIntervals[tx.hash]) {
      startStatusPolling(tx.hash, tx.chainId, tx.chainName, 'transaction')
    }
  })

  // Swaps
  const pendingSwaps = tradeOrdersStore.getPendingSwaps(address)
  pendingSwaps.forEach(swap => {
    if (!statusPollIntervals[swap.hash]) {
      startStatusPolling(
        swap.hash,
        swap.fromChainId,
        swap.fromChainName,
        'swap',
      )
    }
  })

  // Bridges
  const pendingBridges = tradeOrdersStore.getPendingBridges(address)
  pendingBridges.forEach(bridge => {
    if (!statusPollIntervals[bridge.hash]) {
      startStatusPolling(
        bridge.hash,
        bridge.fromChainId,
        bridge.fromChainName,
        'bridge',
      )
    }
  })
}

// Cleanup on unmount
let unsubscribe: (() => void) | null = null

onUnmounted(() => {
  Object.keys(pollIntervals).forEach(stopPolling)
  Object.keys(statusPollIntervals).forEach(stopStatusPolling)
  stopFillRefreshRetries()
  stopCountdown()
  unsubscribe?.()
})

// Watch for empty orders to stop countdown
watch(
  () => orders.value.length,
  newLen => {
    if (newLen === 0) {
      stopCountdown()
    }
  },
)

// Watch for wallet address changes to resume polling
watch(
  walletAddress,
  newAddress => {
    // Stop all current polling
    Object.keys(pollIntervals).forEach(stopPolling)
    Object.keys(statusPollIntervals).forEach(stopStatusPolling)
    stopFillRefreshRetries()
    stopCountdown()
    remainingTimes.value = {}

    if (newAddress) {
      // Resume polling for pending orders
      startPollingForPendingOrders(newAddress)
      // Resume polling for pending notifications (transactions, swaps, bridges)
      startPollingForPendingNotifications(newAddress)
      // Orders that filled while the app was closed never had their reward
      // claimed; catch those up now.
      void claimUnclaimedFilledOrders(newAddress)
    }
  },
  { immediate: true },
)

defineExpose({ checkPendingNotifications: startPollingForPendingNotifications })

// Subscribe to new notifications from the store
unsubscribe = tradeOrdersStore.subscribe((item, type) => {
  if (!walletAddress.value) return

  if (type === 'order') {
    const order = item as SavedTradeOrder
    if (order.status === 'pending') {
      // Initialize remaining time
      const elapsed = Math.floor(Date.now() / 1000) - order.createdAt
      const remaining = Math.max(0, order.duration - elapsed)
      remainingTimes.value[order.hash] = remaining

      if (!pollIntervals[order.hash]) {
        startPolling(order.hash, order.chainId)
      }
      startCountdown()
    }
  } else if (type === 'transaction') {
    const tx = item as TransactionNotification
    if (tx.status === 'sent' && !statusPollIntervals[tx.hash]) {
      startStatusPolling(tx.hash, tx.chainId, tx.chainName, 'transaction')
    }
  } else if (type === 'swap') {
    const swap = item as SwapNotification
    if (swap.status === 'sent' && !statusPollIntervals[swap.hash]) {
      startStatusPolling(
        swap.hash,
        swap.fromChainId,
        swap.fromChainName,
        'swap',
      )
    }
  } else if (type === 'bridge') {
    const bridge = item as BridgeNotification
    if (bridge.status === 'sent' && !statusPollIntervals[bridge.hash]) {
      startStatusPolling(
        bridge.hash,
        bridge.fromChainId,
        bridge.fromChainName,
        'bridge',
      )
    }
  }
})
</script>
