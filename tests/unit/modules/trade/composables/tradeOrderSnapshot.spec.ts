import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ref, computed, nextTick } from 'vue'

// Partial: `useTradeExecution` transitively pulls in `@/i18n`, which needs the
// real `createI18n`. Only `useI18n` is stubbed, to keep `t()` outside a component.
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

const mockAddToast = vi.fn()
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: mockAddToast }),
}))

const mockAddOrder = vi.fn()
vi.mock('@/stores/tradeOrdersStore', () => ({
  useTradeOrdersStore: () => ({
    addOrder: mockAddOrder,
    getOrdersByAddress: () => [],
  }),
}))

const mockCheckAvailability = vi.fn<(maker: string) => Promise<boolean>>(
  async () => false,
)
const ruleMinSpendUsd = ref<number | null>(250)
// Wallets the rewards store already holds an "eligible" verdict for.
const knownEligible = new Set<string>()
const mockCanClaimFor = vi.fn((maker: string) => knownEligible.has(maker))
vi.mock('@/stores/rewardsStore', () => ({
  useRewardsStore: () => ({
    checkAvailabilityAfterTransaction: mockCheckAvailability,
    canClaimTradeRewardFor: mockCanClaimFor,
    minSpendTrade: ref('250'),
    ruleMinSpendUsd,
  }),
}))

const mockRegisterBuy = vi.fn<
  (orderHash: string, chainId: number) => Promise<boolean>
>(async () => true)
vi.mock('@/stores/holdingsStore', () => ({
  useHoldingsStore: () => ({
    activeReward: null,
    info: null,
    status: undefined,
    registerBuy: mockRegisterBuy,
  }),
}))

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }))

// `@/analytics` pulls in the hardware-wallet configs, which resolve a
// `@ledgerhq/hw-app-eth` path that does not exist in the installed version —
// without this mock the spec dies at import.
vi.mock('@/analytics', () => ({
  analytics: {
    trackTradeEvent: vi.fn(),
    trackTradeEventStatus: vi.fn(),
    trackTradeEventError: vi.fn(),
  },
  TradeEvent: { OFFER_PROCEED: 'Trade_Offer_Proceed' },
  TradeEventStatus: {
    INITIATED: 'Trade_Initiated',
    UNSUBMITTED: 'Trade_Unsubmitted',
  },
  TradeEventError: {
    SIGN_ERROR: 'Trade_Sign_Error',
    RELAYER_ERROR: 'Trade_Relayer_Error',
  },
}))

const mockSubmitOrder = vi.fn()
const mockSetApproval = vi.fn()
// The abandon check each provider instance was built with, newest last.
const fusionIsAbandoned: Array<() => boolean> = []
const latestIsAbandoned = () =>
  fusionIsAbandoned[fusionIsAbandoned.length - 1]()
vi.mock('@/modules/trade/providers/oneinch_fusion/oneInchFusion', () => ({
  default: class {
    constructor(
      _wallet: unknown,
      _chainId: number,
      options: { isAbandoned?: () => boolean } = {},
    ) {
      fusionIsAbandoned.push(options.isAbandoned ?? (() => false))
    }
    submitOrder = mockSubmitOrder
    setApproval = mockSetApproval
    isApprovalRequired = vi.fn(async () => false)
  },
}))

const USDC = {
  symbol: 'USDC',
  address: '0x0000000000000000000000000000000000000001',
  decimals: 6,
  price: 1,
  logoURI: 'usdc.png',
}
const AAPL = {
  symbol: 'AAPL',
  address: '0x0000000000000000000000000000000000000002',
  decimals: 18,
  price: 200,
  logoURI: 'aapl.png',
}
// What `clearValues` would default the form back to once the modal is dismissed.
const TSLA = {
  symbol: 'TSLA',
  address: '0x0000000000000000000000000000000000000003',
  decimals: 18,
  price: 300,
  logoURI: 'tsla.png',
}

const ORIGINAL_QUOTE = {
  startAmount: 500_000_000_000_000_000n,
  endAmount: 480_000_000_000_000_000n,
  avgAmount: 490_000_000_000_000_000n,
}

const makeHarness = async ({ needsApproval = false } = {}) => {
  const { useTradeForm } =
    await import('@/modules/trade/composables/useTradeForm')
  const { useTradeExecution } =
    await import('@/modules/trade/composables/useTradeExecution')
  const form = useTradeForm({ chainID: '1', name: 'ETHEREUM' } as never)
  form.fromTokenSelected.value = USDC as never
  form.toTokenSelected.value = AAPL as never
  form.fromAmount.value = '100'
  const currentQuote = ref<typeof ORIGINAL_QUOTE | null>({ ...ORIGINAL_QUOTE })
  const walletAddress = ref<string | null>('0xwallet')
  const needsApprovalRef = ref(needsApproval)
  const isCashOut = ref(false)
  const execution = useTradeExecution({
    form,
    walletAddress,
    wallet: ref({}) as never,
    currentQuote,
    needsApproval: needsApprovalRef,
    isTradingRestrictedInRegion: ref(false),
    isTradingAllowedInRegion: computed(() => true),
    isCashOut,
  })
  // Mirrors `clearValues` in useTradeModule, which the module runs when the
  // progress modal is dismissed (processing → idle) — possibly while the order
  // is still being signed or relayed.
  const clearForm = () => {
    form.fromAmount.value = ''
    form.toAmount.value = ''
    form.fromTokenSelected.value = USDC as never
    form.toTokenSelected.value = TSLA as never
    currentQuote.value = null
  }
  return {
    ...execution,
    form,
    currentQuote,
    walletAddress,
    clearForm,
    needsApproval: needsApprovalRef,
    isCashOut,
  }
}

describe('confirmTrade saves what the user confirmed (MEW trade notification)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ruleMinSpendUsd.value = 250
    knownEligible.clear()
  })

  it('keeps the confirmed amount, tokens and quote when the form is cleared mid-submit', async () => {
    const { confirmTrade, clearForm } = await makeHarness()
    // The relayer call is where the user has time to close the progress modal.
    mockSubmitOrder.mockImplementation(async () => {
      clearForm()
      return { hash: '0xorder' }
    })

    await confirmTrade()

    expect(mockAddOrder).toHaveBeenCalledTimes(1)
    const saved = mockAddOrder.mock.calls[0][0]
    expect(saved).toMatchObject({
      hash: '0xorder',
      status: 'pending',
      fromAmount: '100',
      fromSymbol: 'USDC',
      fromDecimals: 6,
      fromTokenIcon: 'usdc.png',
      fromTokenAddress: USDC.address,
      toSymbol: 'AAPL',
      toDecimals: 18,
      toTokenIcon: 'aapl.png',
      toTokenAddress: AAPL.address,
      // avgAmount of the quote the user reviewed, in AAPL units
      expectedToAmount: '0.49',
      usdValue: '100.00',
      toUsdValue: '98.00',
      chainId: 1,
      chainName: 'ETHEREUM',
      fromAddress: '0xwallet',
    })
  })

  it('keeps submission and the saved order on the account that confirmed', async () => {
    const { confirmTrade, walletAddress } = await makeHarness()
    mockSubmitOrder.mockImplementation(async () => {
      // Account switched in the wallet while the relayer call was in flight.
      walletAddress.value = '0xother'
      return { hash: '0xorder' }
    })

    await confirmTrade()

    expect(mockSubmitOrder).toHaveBeenCalledWith(
      expect.objectContaining({ fromAddress: '0xwallet' }),
      expect.anything(),
    )
    expect(mockAddOrder.mock.calls[0][0]).toMatchObject({
      fromAddress: '0xwallet',
    })
  })

  // The rewards check only feeds the badge: the order, its tracking and its
  // initiated event must not wait on that service.
  it.each([
    ['over the campaign minimum', 250, '300'],
    // $100 is under the $250 shown as a fallback: only the missing rule lets
    // the check run.
    ['with no minimum loaded', null, '100'],
  ])(
    'saves and reports the order without waiting for a rewards service that never answers: %s',
    async (_, ruleMin, amount) => {
      const { analytics } = await import('@/analytics')
      ruleMinSpendUsd.value = ruleMin
      mockCheckAvailability.mockImplementationOnce(() => new Promise(() => {}))
      const { confirmTrade, txProceeding, form } = await makeHarness()
      form.fromAmount.value = amount
      mockSubmitOrder.mockResolvedValue({ hash: '0xorder' })

      await confirmTrade()

      expect(mockCheckAvailability).toHaveBeenCalledTimes(1)
      expect(mockAddOrder).toHaveBeenCalledTimes(1)
      expect(mockAddOrder.mock.calls[0][0]).toMatchObject({
        hash: '0xorder',
        status: 'pending',
      })
      expect(analytics.trackTradeEventStatus).toHaveBeenCalledWith(
        'Trade_Initiated',
        expect.objectContaining({ orderHash: '0xorder' }),
      )
      expect(txProceeding.value).toBe(false)
    },
  )

  // Fill tracking starts from the saved order, so the initiated event has to
  // be out before anything is awaited after the save.
  it('reports the order before fill tracking can report anything', async () => {
    const { analytics } = await import('@/analytics')
    const reported: string[] = []
    mockAddOrder.mockImplementationOnce(() => {
      queueMicrotask(() => reported.push('fill tracking'))
    })
    vi.mocked(analytics.trackTradeEventStatus).mockImplementationOnce(
      async () => {
        reported.push('initiated')
      },
    )
    const { confirmTrade, form } = await makeHarness()
    form.fromAmount.value = '300'
    mockSubmitOrder.mockResolvedValue({ hash: '0xorder' })

    await confirmTrade()
    await vi.waitFor(() => expect(reported).toHaveLength(2))

    expect(reported).toEqual(['initiated', 'fill tracking'])
  })

  it('goes by the wallet that made the order for its reward, not the one selected since', async () => {
    const { analytics } = await import('@/analytics')
    knownEligible.add('0xwallet')
    const { confirmTrade, form, walletAddress } = await makeHarness()
    form.fromAmount.value = '300'
    mockSubmitOrder.mockImplementation(async () => {
      walletAddress.value = '0xother'
      return { hash: '0xorder' }
    })

    await confirmTrade()

    expect(analytics.trackTradeEventStatus).toHaveBeenCalledWith(
      'Trade_Initiated',
      expect.objectContaining({ orderHash: '0xorder', canEarnReward: true }),
    )
    expect(mockCheckAvailability).toHaveBeenCalledWith('0xwallet')
  })

  it('does not report an order as able to earn when its maker is not known to be eligible', async () => {
    const { analytics } = await import('@/analytics')
    knownEligible.add('0xother')
    const { confirmTrade, form } = await makeHarness()
    form.fromAmount.value = '300'
    mockSubmitOrder.mockResolvedValue({ hash: '0xorder' })

    await confirmTrade()

    const [, payload] = vi.mocked(analytics.trackTradeEventStatus).mock.calls[0]
    expect(payload).toMatchObject({ orderHash: '0xorder' })
    expect(payload?.canEarnReward).toBeUndefined()
  })

  it('does not report an order under the campaign minimum as able to earn', async () => {
    const { analytics } = await import('@/analytics')
    knownEligible.add('0xwallet')
    const { confirmTrade } = await makeHarness()
    mockSubmitOrder.mockResolvedValue({ hash: '0xorder' })

    await confirmTrade()

    const [, payload] = vi.mocked(analytics.trackTradeEventStatus).mock.calls[0]
    expect(payload).toMatchObject({ orderHash: '0xorder' })
    expect(payload?.canEarnReward).toBeUndefined()
    expect(mockCheckAvailability).not.toHaveBeenCalled()
  })

  it('does not submit without a connected address', async () => {
    const { confirmTrade, walletAddress } = await makeHarness()
    walletAddress.value = null

    await confirmTrade()

    expect(mockSubmitOrder).not.toHaveBeenCalled()
    expect(mockAddOrder).not.toHaveBeenCalled()
  })

  it('submits the order with the confirmed tokens and amount, not the live form', async () => {
    const { confirmTrade, form } = await makeHarness()
    mockSubmitOrder.mockImplementation(async (config: unknown) => {
      // Simulate a watcher swapping the token while the signature is pending:
      // the submit config must already be fixed by now.
      form.toTokenSelected.value = TSLA as never
      return { hash: '0xorder', config }
    })

    await confirmTrade()

    expect(mockSubmitOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        fromTokenAddress: USDC.address,
        toTokenAddress: AAPL.address,
        amount: '100000000', // 100 USDC in base units (6 decimals)
        fromTokenDecimals: 6,
        toTokenDecimals: 18,
      }),
      expect.anything(),
    )
  })
})

// The wallet (a phone over WalletConnect) holds the order signature until the
// user acts on it.
const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const userRejection = () =>
  Object.assign(new Error('User rejected'), { code: 4001 })

// The hold campaign's server watches a buy from the `/register` call and gives
// its order 15 minutes to fill, so the call goes out with the order still open.
describe('confirmTrade registers the buy for the hold campaign', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('registers the order hash and chain as soon as the order is submitted', async () => {
    const { confirmTrade } = await makeHarness()
    mockSubmitOrder.mockResolvedValue({ hash: '0xorder' })

    await confirmTrade()

    expect(mockRegisterBuy).toHaveBeenCalledTimes(1)
    expect(mockRegisterBuy).toHaveBeenCalledWith('0xorder', 1)
    // Still open: nothing waited for a fill.
    expect(mockAddOrder).toHaveBeenCalledWith(
      expect.objectContaining({ hash: '0xorder', status: 'pending' }),
    )
  })

  it("registers a buy of any size: the minimum is the server's to check", async () => {
    const { confirmTrade, form } = await makeHarness()
    form.fromAmount.value = '0.10'
    mockSubmitOrder.mockResolvedValue({ hash: '0xsmall' })

    await confirmTrade()

    expect(mockRegisterBuy).toHaveBeenCalledWith('0xsmall', 1)
  })

  it('does not register a cash out', async () => {
    const { confirmTrade, isCashOut } = await makeHarness()
    isCashOut.value = true
    mockSubmitOrder.mockResolvedValue({ hash: '0xcashout' })

    await confirmTrade()

    expect(mockAddOrder).toHaveBeenCalledTimes(1)
    expect(mockRegisterBuy).not.toHaveBeenCalled()
  })

  it('goes by the trade that was confirmed, not the form as it is when the order lands', async () => {
    const { confirmTrade, isCashOut } = await makeHarness()
    const submitting = deferred<{ hash: string }>()
    mockSubmitOrder.mockReturnValue(submitting.promise)

    const confirming = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalledTimes(1))
    isCashOut.value = true
    submitting.resolve({ hash: '0xorder' })
    await confirming

    expect(mockRegisterBuy).toHaveBeenCalledWith('0xorder', 1)
  })

  it('does not register an order the relayer refused', async () => {
    const { NativeOrderUnsubmittedError } =
      await import('@/modules/trade/providers/oneinch_fusion/nativeOrderError')
    const { confirmTrade } = await makeHarness()
    mockSubmitOrder.mockRejectedValue(
      new NativeOrderUnsubmittedError({
        orderHash: '0xstranded',
        depositTxHash: '0xdeposit',
        proxyAddress: '0xproxy',
        nativeOrder: {} as never,
        cause: new Error('relayer 500'),
      }),
    )

    await confirmTrade()

    expect(mockAddOrder).toHaveBeenCalledWith(
      expect.objectContaining({ hash: '0xstranded', status: 'unsubmitted' }),
    )
    expect(mockRegisterBuy).not.toHaveBeenCalled()
  })
})

describe('closing the progress modal while the wallet is pending (MEW-2694)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fusionIsAbandoned.length = 0
  })

  it('resets on close and tells the provider to drop a late signature', async () => {
    const { confirmTrade, tradeFlowStep, txProceeding, depositPending } =
      await makeHarness()
    const pending = deferred<{ hash: string }>()
    mockSubmitOrder.mockReturnValue(pending.promise)

    const confirming = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalled())
    expect(txProceeding.value).toBe(true)
    expect(latestIsAbandoned()).toBe(false)

    tradeFlowStep.value = 'idle'
    await nextTick()
    expect(txProceeding.value).toBe(false)
    expect(depositPending.value).toBe(false)
    // The provider reads this after the wallet signs and stops there.
    expect(latestIsAbandoned()).toBe(true)

    const { AbandonedSignError } = await import('@/utils/signSession')
    pending.reject(new AbandonedSignError())
    await confirming
    expect(mockAddOrder).not.toHaveBeenCalled()
    expect(mockAddToast).not.toHaveBeenCalled()
    expect(tradeFlowStep.value).toBe('idle')
  })

  it('says nothing when the wallet rejects after the modal was closed', async () => {
    const { confirmTrade, tradeFlowStep } = await makeHarness()
    const pending = deferred<{ hash: string }>()
    mockSubmitOrder.mockReturnValue(pending.promise)

    const confirming = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalled())
    tradeFlowStep.value = 'idle'
    await nextTick()

    pending.reject(userRejection())
    await confirming
    expect(mockAddToast).not.toHaveBeenCalled()
    expect(tradeFlowStep.value).toBe('idle')
  })

  it('still saves an order that was already on its way when the modal closed', async () => {
    // Signed before the close: the relayer call is in flight and the order is
    // real, so it has to be tracked.
    const { confirmTrade, tradeFlowStep } = await makeHarness()
    const pending = deferred<{ hash: string }>()
    mockSubmitOrder.mockReturnValue(pending.promise)

    const confirming = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalled())
    tradeFlowStep.value = 'idle'
    await nextTick()

    pending.resolve({ hash: '0xorder' })
    await confirming
    expect(mockAddOrder).toHaveBeenCalledOnce()
    expect(mockAddToast).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'trade-processing-0xorder' }),
    )
  })

  it('leaves a newer confirm alone when the abandoned one settles', async () => {
    const { confirmTrade, tradeFlowStep, txProceeding } = await makeHarness()
    const first = deferred<{ hash: string }>()
    mockSubmitOrder
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(deferred().promise)

    const firstConfirm = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalledTimes(1))
    tradeFlowStep.value = 'idle'
    await nextTick()

    tradeFlowStep.value = 'review'
    void confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalledTimes(2))
    // Each confirm has its own check: only the first is abandoned.
    expect(fusionIsAbandoned.map(check => check())).toEqual([true, false])

    first.reject(userRejection())
    await firstConfirm
    expect(tradeFlowStep.value).toBe('processing')
    expect(txProceeding.value).toBe(true)
    expect(mockAddToast).not.toHaveBeenCalled()
  })

  it('saves an abandoned unsubmitted native order without taking over the newer confirm', async () => {
    const { NativeOrderUnsubmittedError } =
      await import('@/modules/trade/providers/oneinch_fusion/nativeOrderError')
    const { confirmTrade, tradeFlowStep, orderHash } = await makeHarness()
    const first = deferred<{ hash: string }>()
    mockSubmitOrder
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(deferred().promise)

    const firstConfirm = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalledTimes(1))
    tradeFlowStep.value = 'idle'
    await nextTick()
    tradeFlowStep.value = 'review'
    void confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalledTimes(2))

    first.reject(
      new NativeOrderUnsubmittedError({
        orderHash: '0xstranded',
        depositTxHash: '0xdeposit',
        proxyAddress: '0xproxy',
        nativeOrder: {} as never,
        cause: new Error('relayer 500'),
      }),
    )
    await firstConfirm
    expect(mockAddOrder).toHaveBeenCalledWith(
      expect.objectContaining({ hash: '0xstranded', status: 'unsubmitted' }),
    )
    expect(orderHash.value).toBe('')
  })

  it('still reports a failure once the wallet has broadcast the native deposit', async () => {
    // A wallet that broadcasts by itself (extension, WalletConnect) cannot be
    // stopped: with the deposit out, the outcome is the user's to know.
    const { confirmTrade, tradeFlowStep } = await makeHarness()
    const pending = deferred<{ hash: string }>()
    mockSubmitOrder.mockImplementation(
      (_config: unknown, hooks: { onDepositSent?: (hash: string) => void }) =>
        pending.promise.catch(e => {
          hooks.onDepositSent?.('0xdeposit')
          throw e
        }),
    )

    const confirming = confirmTrade()
    await vi.waitFor(() => expect(mockSubmitOrder).toHaveBeenCalled())
    tradeFlowStep.value = 'idle'
    await nextTick()

    pending.reject(new Error('deposit reverted'))
    await confirming
    expect(mockAddToast).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'trade.error.submit-failed' }),
    )
    expect(tradeFlowStep.value).toBe('idle')
  })

  it('does not prompt the wallet when closed while the provider loads', async () => {
    const { confirmTrade, tradeFlowStep, depositPending, form } =
      await makeHarness()
    form.fromTokenSelected.value = {
      ...USDC,
      symbol: 'ETH',
      address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      decimals: 18,
    } as never

    const confirming = confirmTrade()
    await nextTick()
    tradeFlowStep.value = 'idle'
    await nextTick()

    await confirming
    expect(mockSubmitOrder).not.toHaveBeenCalled()
    expect(depositPending.value).toBe(false)
  })
})

describe('closing the waiting-approval modal while the wallet is pending (MEW-2694)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fusionIsAbandoned.length = 0
  })

  // Review trade → Approve, up to the wallet holding the approval.
  const startApproval = async () => {
    const harness = await makeHarness({ needsApproval: true })
    const pending = deferred<string>()
    mockSetApproval.mockReturnValueOnce(pending.promise)
    await harness.startTradeFlow()
    expect(harness.tradeFlowStep.value).toBe('approvalIntro')
    const approving = harness.confirmApproval()
    await vi.waitFor(() => expect(mockSetApproval).toHaveBeenCalledTimes(1))
    expect(harness.tradeFlowStep.value).toBe('approving')
    return { ...harness, pending, approving }
  }

  it('asks the wallet again on the next Approve instead of waiting on the old request', async () => {
    const { tradeFlowStep, startTradeFlow, confirmApproval } =
      await startApproval()

    tradeFlowStep.value = 'idle'
    await nextTick()
    expect(latestIsAbandoned()).toBe(true)

    mockSetApproval.mockReturnValueOnce(deferred<string>().promise)
    await startTradeFlow()
    void confirmApproval()
    await vi.waitFor(() => expect(mockSetApproval).toHaveBeenCalledTimes(2))
    expect(tradeFlowStep.value).toBe('approving')
    expect(latestIsAbandoned()).toBe(false)
  })

  it('ignores an approval the wallet gives after the modal was closed', async () => {
    const { tradeFlowStep, needsApproval, pending, approving } =
      await startApproval()

    tradeFlowStep.value = 'idle'
    await nextTick()

    pending.resolve('0xapproval')
    await approving
    expect(needsApproval.value).toBe(true)
    expect(tradeFlowStep.value).toBe('idle')
    expect(mockAddToast).not.toHaveBeenCalled()
  })

  it('keeps a late rejection off the modal opened since', async () => {
    const { tradeFlowStep, startTradeFlow, pending, approving } =
      await startApproval()

    tradeFlowStep.value = 'idle'
    await nextTick()
    await startTradeFlow()
    expect(tradeFlowStep.value).toBe('approvalIntro')

    pending.reject(userRejection())
    await approving
    expect(tradeFlowStep.value).toBe('approvalIntro')
    expect(mockAddToast).not.toHaveBeenCalled()
  })

  it('keeps tracking an approval that was already broadcast when the modal closed', async () => {
    const harness = await makeHarness({ needsApproval: true })
    const mined = deferred<string>()
    mockSetApproval.mockImplementationOnce(
      (_from: string, _token: string, onSent: () => void) => {
        // The wallet prompt is over; only mining is left.
        onSent()
        return mined.promise
      },
    )
    await harness.startTradeFlow()
    const approving = harness.confirmApproval()
    await vi.waitFor(() => expect(mockSetApproval).toHaveBeenCalled())

    harness.tradeFlowStep.value = 'idle'
    await nextTick()
    expect(latestIsAbandoned()).toBe(false)

    mined.resolve('0xapproval')
    await approving
    expect(harness.needsApproval.value).toBe(false)
    expect(mockAddToast).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'trade.toast.approval_success' }),
    )
    // Not forced back open.
    expect(harness.tradeFlowStep.value).toBe('idle')
  })
})
