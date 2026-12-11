import { storeToRefs } from 'pinia'
import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseUnits, formatUnits } from 'viem'
import { isExpectedClientError } from '@/modules/trade/common/expectedTradeError'
import { useToastStore } from '@/stores/toastStore'
import {
  useTradeOrdersStore,
  type SavedTradeOrder,
} from '@/stores/tradeOrdersStore'
import { ToastType } from '@/types/notification'
import { SENTRY_MODULE_TAGS } from '@/sentry/constants'
import {
  analytics,
  TradeEvent,
  TradeEventError,
  TradeEventStatus,
  type TradePayloadShared,
} from '@/analytics'
import Configs from '@/configs'
import { useRewardsStore } from '@/stores/rewardsStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import {
  isInsufficientFundsError,
  isUserRejectionError,
} from '@/utils/walletUtils'
import { reportModuleError } from '@/utils/reportModuleError'
import { createSignSession } from '@/utils/signSession'
import BigNumber from 'bignumber.js'
import type { WalletInterface } from '@/providers/common/walletInterface'
import type { TradeForm } from './useTradeForm'
import { NATIVE_ADDRESS } from '@/modules/trade/providers/oneinch_fusion/configs'
import { NativeOrderUnsubmittedError } from '@/modules/trade/providers/oneinch_fusion/nativeOrderError'

const isDevMode = Configs.IS_DEV_MODE

export type TradeFlowStep =
  'idle' | 'approvalIntro' | 'approving' | 'review' | 'processing'

const getErrorMessage = (error: unknown, fallback: string): string => {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    if ('message' in error && typeof error.message === 'string')
      return error.message
    if ('details' in error && typeof error.details === 'string')
      return error.details
  }
  return fallback
}

interface QuoteData {
  startAmount: bigint
  endAmount?: bigint
  avgAmount?: bigint
}

interface UseTradeExecutionOptions {
  form: TradeForm
  walletAddress: Ref<string | null | undefined>
  wallet: Ref<WalletInterface | null>
  currentQuote: Ref<QuoteData | null>
  needsApproval: Ref<boolean>
  /**
   * Regional block. Guarded in each action as well as in the UI because the
   * store's flag starts `false` and is only corrected once the async geo check
   * resolves — until then the panel is live for a restricted user, and the
   * blocked styling that would stop the clicks is not applied yet.
   *
   * Only for gates with no on-chain consequence; anything that signs or submits
   * uses `isTradingAllowedInRegion`, since this flag reads "allowed" during that
   * same unresolved window.
   */
  isTradingRestrictedInRegion: Ref<boolean>
  /**
   * Regional eligibility resolved AND allowed — see the store. This is what
   * gates approvals and order submission, so an unresolved check blocks rather
   * than passes.
   */
  isTradingAllowedInRegion: Ref<boolean>
  /**
   * The trade sells a tradable asset for a supporting one (USDC and the like).
   * Every other trade here buys a tradable asset, which is what the hold
   * campaign counts.
   */
  isCashOut: Ref<boolean>
}

export function useTradeExecution(options: UseTradeExecutionOptions) {
  const {
    form,
    walletAddress,
    wallet,
    currentQuote,
    needsApproval,
    isTradingRestrictedInRegion,
    isTradingAllowedInRegion,
    isCashOut,
  } = options
  const { fromTokenSelected, toTokenSelected, fromAmount, selectedFromChain } =
    form

  const { t } = useI18n()
  const toastStore = useToastStore()
  const tradeOrdersStore = useTradeOrdersStore()
  const rewardsStore = useRewardsStore()
  const holdingsStore = useHoldingsStore()

  const { ruleMinSpendUsd } = storeToRefs(rewardsStore)

  const tradeFlowStep = ref<TradeFlowStep>('idle')
  const stepIs = (step: TradeFlowStep) => tradeFlowStep.value === step
  const isApproving = computed(() => tradeFlowStep.value === 'approving')
  const txProceeding = ref(false)
  const orderHash = ref<string>('')
  // True from the moment a native (ETH/BNB) order needs its escrow deposit
  // signed until that deposit is broadcast — the progress modal shows
  // "confirm in your wallet" copy instead of the generic processing state.
  const depositPending = ref(false)

  // USD value of the to-side quote (endAmount is in base units)
  const getToAmountUSD = (): number => {
    const endAmount = currentQuote.value?.endAmount
    if (!endAmount) return 0
    const toDecimals = toTokenSelected.value?.decimals || 18
    const toHuman = parseFloat(formatUnits(endAmount, toDecimals))
    return toHuman * (toTokenSelected.value?.price || 0)
  }

  const getAnalyticsPayload = (): TradePayloadShared => ({
    network: selectedFromChain.value?.name || 'N/A',
    fromToken: fromTokenSelected.value?.symbol || 'N/A',
    fromAmount: fromAmount.value,
    fromAmountUSD: (
      parseFloat(fromAmount.value || '0') *
      (fromTokenSelected.value?.price || 0)
    ).toString(),
    toToken: toTokenSelected.value?.symbol || 'N/A',
    toAmount: currentQuote.value?.endAmount?.toString() || '',
    toAmountUSD: getToAmountUSD().toString(),
    tradePair: `${fromTokenSelected.value?.symbol || 'N/A'}-${toTokenSelected.value?.symbol || 'N/A'}`,
  })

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
        ? new BigNumber(reward.qualifying_amount)
            .shiftedBy(-decimals)
            .toString()
        : undefined,
      qualifyingTradeToken: meta?.symbol,
      qualifiedSince: reward?.qualification_timestamp,
    }
  }
  // The approval the waiting modal is showing. Closing that modal while the
  // wallet still holds the request abandons it (MEW-2694): the next Approve
  // asks the wallet again, and whatever the wallet answers to the old one is
  // dropped. Once the approval is broadcast there is nothing left to abandon —
  // closing then only hides the wait for it to mine.
  const approvalSession = createSignSession()
  let approvalInFlight = false
  let approvalSent = false

  const addProcessingToast = (hash: string) => {
    toastStore.addToastMessage({
      id: `trade-processing-${hash}`,
      text: t('trade.toast.processing_trade'),
      textSecondary: t('trade.toast.processing_note'),
      isInfinite: true,
      tradeStatus: { kind: 'processing' },
    })
  }

  // The confirm the progress modal is showing. Closing that modal before the
  // order is in abandons it (MEW-2694): Review opens clean, and a signature the
  // wallet gives afterwards is dropped, so the order is never submitted. Only
  // an order already on its way when the modal closed (signed and at the
  // relayer, or a native deposit the wallet broadcast itself) is still saved
  // and toasted, without driving the modals.
  const confirmSession = createSignSession()

  // Closing the progress modal while the order is still pending leaves the user
  // with no in-flight indicator — hand over to the processing toast, which
  // ModuleNotifications removes by id when the order settles. Closed before
  // the order is in (no hash yet), it abandons that confirm instead.
  watch(tradeFlowStep, (step, prevStep) => {
    if (prevStep === 'approving' && step === 'idle') {
      if (approvalInFlight && !approvalSent) {
        approvalSession.abandon()
        approvalInFlight = false
      }
      return
    }
    if (prevStep !== 'processing' || step !== 'idle') return
    const hash = orderHash.value
    if (!hash) {
      if (txProceeding.value) {
        confirmSession.abandon()
        txProceeding.value = false
        depositPending.value = false
      }
      return
    }
    const order = tradeOrdersStore
      .getOrdersByAddress(walletAddress.value ?? '')
      .find(o => o.hash === hash)
    if (order?.status === 'pending') addProcessingToast(hash)
  })
  // Leaving Trade altogether abandons both the same way.
  onScopeDispose(() => {
    approvalSession.abandon()
    confirmSession.abandon()
  }, true)

  const approveFromToken = async (): Promise<boolean> => {
    // Resolved-and-allowed, not merely "not known to be restricted": this sends
    // an on-chain approval, so an unresolved geo check must block it. Close the
    // modal rather than leaving an Approve button that silently does nothing —
    // the panel behind it renders the restriction notice once the geo check
    // resolves (mirrors confirmTrade).
    if (!isTradingAllowedInRegion.value) {
      tradeFlowStep.value = 'idle'
      return false
    }
    if (!fromTokenSelected.value || !walletAddress.value || !wallet.value) {
      tradeFlowStep.value = 'idle'
      return false
    }
    if (approvalInFlight) {
      tradeFlowStep.value = 'approving'
      return false
    }
    const analyticsPayload = getAnalyticsPayload()
    analytics.trackTradeEvent(TradeEvent.CLICK_APPROVE, analyticsPayload)

    const isAbandoned = approvalSession.start()
    approvalInFlight = true
    approvalSent = false
    tradeFlowStep.value = 'approving'

    try {
      const { default: OneInchFusion } =
        await import('../providers/oneinch_fusion/oneInchFusion')
      // Closed while the provider loaded: don't prompt the wallet at all.
      if (isAbandoned()) return false

      const chainId = parseInt(selectedFromChain.value?.chainID || '1')
      const fusion = new OneInchFusion(wallet.value, chainId, { isAbandoned })

      await fusion.setApproval(
        walletAddress.value,
        fromTokenSelected.value.address,
        () => {
          if (!isAbandoned()) approvalSent = true
        },
      )
      if (isAbandoned()) return false

      needsApproval.value = false
      return true
    } catch (e) {
      // Closed while the wallet held the request: its answer is not ours to
      // act on, and it must not close a modal opened since.
      if (isAbandoned()) return false
      if (stepIs('approving')) tradeFlowStep.value = 'idle'
      if (isInsufficientFundsError(e)) {
        toastStore.addToastMessage({
          text: t('common.not_enough_balance_to_cover_fee', {
            symbol: selectedFromChain.value?.currencyName,
          }),
          type: ToastType.Error,
        })
        analytics.trackTradeEventError(TradeEventError.APPROVAL_ERROR, {
          ...getAnalyticsPayload(),
          errorMsg: 'insufficient_funds_for_gas',
        })
        return false
      }
      if (isUserRejectionError(e)) {
        toastStore.addToastMessage({
          text: t('common.error.user_canceled_request'),
          type: ToastType.Info,
        })
        analytics.trackTradeEventError(TradeEventError.APPROVAL_ERROR, {
          ...getAnalyticsPayload(),
          errorMsg: 'declined_by_user',
        })
        return false
      }

      const errorMessage = getErrorMessage(
        e,
        t('trade.error.approval-failed'),
      ).toLowerCase()

      analytics.trackTradeEventError(TradeEventError.APPROVAL_ERROR, {
        ...getAnalyticsPayload(),
        errorMsg: errorMessage,
      })
      reportModuleError({
        tag: SENTRY_MODULE_TAGS.TRADE,
        title: 'TRADE: Error approving token',
        error: e instanceof Error ? e : new Error(errorMessage),
        extra: { errorMessage },
      })

      toastStore.addToastMessage({
        text: t('trade.error.approval-failed'),
        textSecondary: errorMessage,
        type: ToastType.Error,
      })
      return false
    } finally {
      if (!isAbandoned()) approvalInFlight = false
    }
  }

  const startTradeFlow = async () => {
    if (tradeFlowStep.value !== 'idle') return
    if (isTradingRestrictedInRegion.value) return
    if (!currentQuote.value) {
      toastStore.addToastMessage({
        text: t('trade.toast.quote-loading'),
      })
      return
    }
    analytics.trackTradeEvent(TradeEvent.CLICK_TRADE, getAnalyticsPayload())

    if (needsApproval.value) {
      tradeFlowStep.value = 'approvalIntro'
      return
    }

    tradeFlowStep.value = 'review'
    analytics.trackTradeEvent(TradeEvent.OFFER_SHOWN, getAnalyticsPayload())
  }

  const confirmApproval = async () => {
    if (tradeFlowStep.value !== 'approvalIntro') return
    const approved = await approveFromToken()
    const dismissedWhileApproving = !isApproving.value
    if (!approved) return
    if (dismissedWhileApproving) {
      // The approval landed, but the user closed the waiting modal mid-flight,
      // so the review step is not forced back open. Without this toast that
      // path ends with no feedback at all for a successful on-chain approval.
      toastStore.addToastMessage({
        text: t('trade.toast.approval_success', {
          symbol: fromTokenSelected.value?.symbol,
        }),
        type: ToastType.Success,
      })
      return
    }

    tradeFlowStep.value = 'review'
    analytics.trackTradeEvent(TradeEvent.OFFER_SHOWN, getAnalyticsPayload())
  }

  /**
   * What the user actually confirmed, captured before the first await in
   * `confirmTrade`. The form is live while the order submits: dismissing the
   * progress modal walks the step processing → idle, and the module clears the
   * form on that transition (empty amount, null quote, default tokens), and
   * the balance-refresh / token-list watchers can reassign the tokens too. The
   * saved notification, the reward registration and the status analytics all
   * read from the saved order, so it must be built from this snapshot, never
   * from the refs.
   */
  interface TradeSnapshot {
    from: NonNullable<TradeForm['fromTokenSelected']['value']>
    to: NonNullable<TradeForm['toTokenSelected']['value']>
    amount: string
    quote: QuoteData | null
    chainId: number
    chainName: string
    /** Account that signs the order and owns the saved notification. */
    walletAddress: string
    /** Sells a tradable asset for a supporting one: nothing to register. */
    isCashOut: boolean
  }

  const snapshotTrade = (): TradeSnapshot | null => {
    if (!fromTokenSelected.value || !toTokenSelected.value) return null
    if (!walletAddress.value) return null
    return {
      from: fromTokenSelected.value,
      to: toTokenSelected.value,
      amount: fromAmount.value,
      quote: currentQuote.value,
      chainId: parseInt(selectedFromChain.value?.chainID || '1'),
      chainName: selectedFromChain.value?.name || 'ETHEREUM',
      walletAddress: walletAddress.value,
      isCashOut: isCashOut.value,
    }
  }

  // Builds the persisted notification entry for an order. Amounts are stored as
  // raw decimal strings — display sites format them, and the fill-vs-expected
  // math in ModuleNotifications parses them back (a grouped/abbreviated display
  // string breaks that math).
  const buildSavedOrder = (
    hash: string,
    snapshot: TradeSnapshot,
    extra: Partial<SavedTradeOrder> & { status: string },
  ): SavedTradeOrder => {
    const {
      from,
      to,
      amount: fromAmount,
      quote,
      chainId,
      chainName,
      walletAddress: fromAddress,
    } = snapshot
    const toDecimals = to.decimals || 18
    const expectedToAmount = formatUnits(
      quote?.avgAmount || quote?.startAmount || 0n,
      toDecimals,
    )
    return {
      hash,
      fromAmount,
      fromSymbol: from.symbol,
      fromDecimals: from.decimals || 18,
      fromTokenIcon: from.logoURI,
      expectedToAmount,
      toSymbol: to.symbol,
      toDecimals,
      toTokenIcon: to.logoURI,
      createdAt: Math.floor(Date.now() / 1000),
      duration: 180,
      fills: [],
      usdValue: from.price
        ? BigNumber(fromAmount || '0')
            .times(from.price)
            .toFixed(2)
        : undefined,
      toUsdValue: to.price
        ? BigNumber(expectedToAmount).times(to.price).toFixed(2)
        : undefined,
      chainId,
      fromAddress,
      seen: false,
      chainName,
      fromTokenAddress: from.address,
      toTokenAddress: to.address,
      ...extra,
    }
  }

  // The native deposit is on-chain (or in flight) but 1inch refused the order,
  // so the ETH sits in the order's proxy with nothing to fill it. Persist what
  // the recovery action needs and surface it; it is NOT stored as `pending`
  // since there is no order on 1inch to poll.
  const persistUnsubmittedOrder = (
    e: NativeOrderUnsubmittedError,
    snapshot: TradeSnapshot,
    analyticsPayload: TradePayloadShared,
  ) => {
    tradeOrdersStore.addOrder(
      buildSavedOrder(e.orderHash, snapshot, {
        status: 'unsubmitted',
        depositTxHash: e.depositTxHash,
        proxyAddress: e.proxyAddress,
        nativeOrder: e.nativeOrder,
        duration: 0,
      }),
    )

    const errorMessage = getErrorMessage(e.cause, e.message).toLowerCase()
    reportModuleError({
      tag: SENTRY_MODULE_TAGS.TRADE,
      title: 'TRADE: Relayer refused native order after deposit was sent',
      error: e.cause instanceof Error ? e.cause : new Error(errorMessage),
      extra: {
        errorMessage,
        orderHash: e.orderHash,
        depositTxHash: e.depositTxHash,
        proxyAddress: e.proxyAddress,
      },
    })
    analytics.trackTradeEventError(TradeEventError.RELAYER_ERROR, {
      ...analyticsPayload,
      orderHash: e.orderHash,
      errorMsg: errorMessage,
    })
    analytics.trackTradeEventStatus(TradeEventStatus.UNSUBMITTED, {
      ...analyticsPayload,
      orderHash: e.orderHash,
      txHash: e.depositTxHash,
      ...getRewardFields(),
    })
    toastStore.addToastMessage({
      text: t('trade.error.order-unsubmitted'),
      type: ToastType.Error,
    })
  }

  // Whether the order is over the campaign minimum for the trade reward. The
  // threshold is the served rule only: with no rule loaded there is nothing
  // trustworthy to gate on, so the order counts as over it.
  const meetsRewardMinimum = (snapshot: TradeSnapshot) => {
    const ruleMin = ruleMinSpendUsd.value
    if (ruleMin === null) return true
    return BigNumber(snapshot.amount || '0')
      .times(snapshot.from.price || 0)
      .gte(ruleMin)
  }

  // Asks the rewards service whether the order's maker can still earn, to
  // flag the badge. Only the badge hangs on the answer, so nothing waits for
  // it: a slow or unreachable rewards service must not hold the trade up.
  const refreshRewardAvailability = (maker: string) => {
    rewardsStore.checkAvailabilityAfterTransaction(maker).catch(e => {
      reportModuleError({
        tag: SENTRY_MODULE_TAGS.TRADE,
        title: 'TRADE: Error checking reward availability after an order',
        error: e instanceof Error ? e : new Error(String(e)),
      })
    })
  }

  const confirmTrade = async () => {
    // Last line of defence before an order is signed and submitted. Requires the
    // geo check to have resolved as allowed — an unresolved check is not consent.
    // Also closes the modal: if the check resolved against the user while it was
    // already open, leaving it up would give them a Confirm button that silently
    // does nothing.
    if (!isTradingAllowedInRegion.value) {
      tradeFlowStep.value = 'idle'
      return
    }
    if (!fromTokenSelected.value || !toTokenSelected.value || !wallet.value) {
      return
    }
    const snapshot = snapshotTrade()
    if (!snapshot) return

    const isAbandoned = confirmSession.start()
    // Tracked here, not read from `depositPending`: closing the progress modal
    // clears that flag while the deposit prompt may still be up.
    let awaitingDeposit = false
    // The native deposit is on-chain (or on its way). From here the order is
    // real whether or not the modal is still open, so it is seen through.
    let depositSent = false
    txProceeding.value = true
    const analyticsPayload = getAnalyticsPayload()
    analytics.trackTradeEvent(TradeEvent.OFFER_PROCEED, analyticsPayload)
    orderHash.value = ''
    tradeFlowStep.value = 'processing'

    try {
      const { default: OneInchFusion } =
        await import('../providers/oneinch_fusion/oneInchFusion')
      // Closed while the provider loaded: don't prompt the wallet at all.
      if (isAbandoned()) return

      const { chainId } = snapshot
      const fusion = new OneInchFusion(wallet.value, chainId, { isAbandoned })

      const decimals = snapshot.from.decimals || 18
      const amountInBaseUnits = parseUnits(snapshot.amount, decimals).toString()

      // Rechecked here because the guard above ran before an await (the dynamic
      // import), and the geo check can land against the user in that gap. This is
      // the last point at which nothing has been signed yet.
      if (!isTradingAllowedInRegion.value) {
        tradeFlowStep.value = 'idle'
        return
      }

      const isNativeOrder =
        snapshot.from.address.toLowerCase() === NATIVE_ADDRESS
      depositPending.value = isNativeOrder
      awaitingDeposit = isNativeOrder
      const result = await fusion.submitOrder(
        {
          fromTokenAddress: snapshot.from.address,
          toTokenAddress: snapshot.to.address,
          amount: amountInBaseUnits,
          fromAddress: snapshot.walletAddress,
          fromTokenDecimals: snapshot.from.decimals || 18,
          toTokenDecimals: snapshot.to.decimals || 18,
        },
        {
          onDepositSent: () => {
            awaitingDeposit = false
            depositSent = true
            if (!isAbandoned()) depositPending.value = false
          },
        },
      )
      if (!isAbandoned()) {
        depositPending.value = false
        orderHash.value = result.hash
      }

      // The relayer has the order: save it first, so its notification and
      // fill tracking start whatever happens next, and report it straight
      // after. Nothing is awaited in between, so no status that tracking
      // publishes can come ahead of this event. Its reward flag is what is
      // known now, for the wallet that made the order: the verdict already
      // held, not a new request.
      const { walletAddress: maker } = snapshot
      const isOverRewardMinimum = meetsRewardMinimum(snapshot)
      tradeOrdersStore.addOrder(
        buildSavedOrder(result.hash, snapshot, {
          status: 'pending',
          depositTxHash: result.depositTxHash,
        }),
      )
      // A buy enters the hold campaign now, not on its fill: the server gives
      // the order 15 minutes from this call. Not awaited, the order is
      // tracked whatever the answer.
      if (!snapshot.isCashOut) {
        void holdingsStore.registerBuy(result.hash, chainId)
      }
      analytics.trackTradeEventStatus(TradeEventStatus.INITIATED, {
        ...analyticsPayload,
        canEarnReward:
          (isOverRewardMinimum && rewardsStore.canClaimTradeRewardFor(maker)) ||
          undefined,
        orderHash: result.hash,
        ...getRewardFields(),
      })

      // The user dismissed the progress modal while the order was submitting —
      // the toast is now the only in-flight indicator. The normal flow (modal
      // kept open, closed later) gets its toast from the step watcher below.
      if (isAbandoned() || stepIs('idle')) {
        addProcessingToast(result.hash)
      }

      if (isOverRewardMinimum) refreshRewardAvailability(maker)
    } catch (e) {
      // A rejection while the deposit prompt was up is a distinct outcome from
      // declining the order signature.
      const rejectedDeposit = awaitingDeposit

      if (e instanceof NativeOrderUnsubmittedError) {
        // Keep the progress modal up: it renders the unsubmitted state with the
        // recovery instructions, which a bounce back to Review would hide.
        // An abandoned confirm still saves the order, but must not swap a
        // newer confirm's modal over to it.
        if (!isAbandoned()) orderHash.value = e.orderHash
        persistUnsubmittedOrder(e, snapshot, analyticsPayload)
        return
      }

      // Closed before anything was sent: that request is over, and whatever
      // the wallet answered (a late signature, a rejection) is dropped.
      if (isAbandoned() && !depositSent) return

      if (!isAbandoned() && stepIs('processing')) {
        tradeFlowStep.value = 'review'
      }
      if (isUserRejectionError(e)) {
        analytics.trackTradeEventError(TradeEventError.SIGN_ERROR, {
          ...analyticsPayload,
          errorMsg: rejectedDeposit ? 'declined_deposit' : 'declined_by_user',
        })
        toastStore.addToastMessage({
          text: t('common.error.user_canceled_request'),
          type: ToastType.Info,
        })
        return
      }

      const errorMessage = getErrorMessage(
        e,
        t('trade.error.submit-failed'),
      ).toLowerCase()

      reportModuleError({
        tag: SENTRY_MODULE_TAGS.TRADE,
        title: 'TRADE: Error submitting trade order',
        error: e instanceof Error ? e : new Error(errorMessage),
        expected: isExpectedClientError(e),
        extra: { errorMessage },
      })
      if (!isDevMode) {
        analytics.trackTradeEventError(TradeEventError.SIGN_ERROR, {
          ...analyticsPayload,
          errorMsg: errorMessage,
        })
      }

      toastStore.addToastMessage({
        text: t('trade.error.submit-failed'),
        textSecondary: errorMessage,
        type: ToastType.Error,
      })
    } finally {
      if (!isAbandoned()) {
        txProceeding.value = false
        depositPending.value = false
      }
    }
  }

  return {
    tradeFlowStep,
    isApproving,
    txProceeding,
    depositPending,
    orderHash,
    startTradeFlow,
    confirmApproval,
    confirmTrade,
  }
}
