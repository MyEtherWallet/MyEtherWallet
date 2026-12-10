import { ref, computed, watch, onMounted } from 'vue'
import { BigNumber } from 'bignumber.js'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import {
  analytics,
  PerpsTradeOrderEvent,
  PerpsTpSlEvent,
  PerpsChangeLeverageEvent,
  PerpsClosePositionEvent,
} from '@/analytics'
import type {
  PerpsEventSource,
  PerpsTradeOrderPayload,
  PerpsTradeOrderFailPayload,
  PerpsTpSlSavePayload,
  PerpsChangeLeveragePayload,
  PerpsChangeLeverageFailPayload,
  PerpsClosePositionPayload,
  PerpsClosePositionFailPayload,
} from '@/analytics'
import type { MaxOrderSizeResult } from '../sdk/types'
import { perpsClient } from '../configs'
import { capturePerps } from '../sentry'
import { PERPS_FEATURE } from '@/sentry/constants'
import { ROUTES_MAIN } from '@/router/routeNames'
import { usePerpsAuth, usePerpsBalance } from './usePerpsAuth'
import { usePerpsMarkets, usePerpsContracts } from './usePerpsMarkets'
import { usePerpsPositions } from './usePerpsPositions'
import { usePerpsMarkPrices } from './usePerpsMarkPrices'
import { usePerpsToasts } from './usePerpsToasts'
import { formatUsd, hasInvalidPrecision, decimalPlaces } from '../utils/formatters'
import { getCategory, midPrice, resolveEffectivePrice } from '../utils/market'
import {
  takeProfitError,
  stopLossError,
  type TpSlError,
} from '../utils/tpSlValidation'

type OrderSide = 'buy' | 'sell'
type OrderType = 'market' | 'limit'
export type MarketSortValue = 'name' | 'volume' | 'price' | 'priceChange'
export type SortDirection = 'asc' | 'desc'
export interface MarketSortOption {
  value: MarketSortValue
  label: string
  numeric: boolean
}
interface OrderSideButton {
  label: string
  value: OrderSide
}

// Matches SDK error messages that specifically flag SL/TP as invalid, so
// generic "invalid signature" / "invalid nonce" errors don't mislabel as
// SL/TP validation failures. Revisit if/when the SDK exposes a structured
// error code.
const SL_TP_INVALID_PATTERN =
  /invalid\s+(stop[\s-]?loss|take[\s-]?profit|trigger)/i

// The Ondo backend rejects an order whose SL/TP trigger price sits on the wrong
// side of the (limit) order price, surfacing a raw sentence like "stop loss
// trigger price must be less than order price for buy orders". Map that family
// to a localized descriptor so non-English users don't see the backend string
// (MEW-2075). The comparison direction is implied by leg + side, so we classify
// on those two and let each locale phrase the full sentence. Anything that
// doesn't match a known leg/side combination falls through to the raw message.
const TRIGGER_ORDER_PRICE_PATTERN =
  /(stop[\s-]?loss|take[\s-]?profit)[\s\S]*?trigger\s+price[\s\S]*?order\s+price[\s\S]*?\b(buy|sell)\b/i

export function triggerOrderPriceErrorKey(msg: string): string | null {
  const match = msg.match(TRIGGER_ORDER_PRICE_PATTERN)
  if (!match) return null
  const leg = /stop/i.test(match[1]) ? 'sl' : 'tp'
  const side = match[2].toLowerCase() === 'buy' ? 'buy' : 'sell'
  return `perps.errors.${leg}-trigger-order-${side}`
}


const leverage = ref(20)
// Add-mode staged leverage: the value the user picks in the leverage dialog
// before it is persisted to the API (which only happens at submit time via
// confirmAndSubmitAndSetLeverage). It lives outside the `leverage` singleton
// because that singleton is routinely overwritten by fetchLeverage/position
// sync, which would silently discard the user's choice. `null` means "nothing
// staged — fall back to the saved singleton".
const stagedLeverage = ref<number | null>(null)
const isFetchingLeverage = ref(false)

export function usePerpsTradeForm() {
  const { t } = useI18n()
  const walletMenuStore = useWalletMenuStore()
  const router = useRouter()
  const route = useRoute()
  const { token, login, triggerRefresh, isWalletConnected } = usePerpsAuth()
  const { balance } = usePerpsBalance()
  const { markets, isLoading: marketsLoading } = usePerpsMarkets()
  const { contracts } = usePerpsContracts()
  const {
    positions,
    hasLoaded: positionsHasLoaded,
    closePosition,
  } = usePerpsPositions()
  const { markPriceData } = usePerpsMarkPrices()
  const perpsToasts = usePerpsToasts()

  // The Ondo backend rejects market orders whose expected fill would exceed a
  // price tolerance (~10% from fair price), surfacing a raw "Rejecting market
  // order because … reasonable price …" string. Replace it with a UX-friendly
  // slippage explanation; otherwise users see backend jargon ("Fair price",
  // "Max reasonable Price") without context.
  const SLIPPAGE_REJECTION_PATTERN =
    /rejecting\s+market\s+order.*reasonable\s+price/i
  const SLIPPAGE_REJECTION_MESSAGE =
    t('perps.errors.order-rejected-too-far')

  // ── State ──────────────────────────────────────────────────

  // `computed` (not a plain array) so the labels re-translate when the user
  // switches language after the trade form has mounted. A plain array froze
  // `t()` at setup and left Long/Short stuck in the initial locale (MEW-2112).
  const orderSideButtons = computed<OrderSideButton[]>(() => [
    { label: t('perps.trade.long'), value: 'buy' },
    { label: t('perps.trade.short'), value: 'sell' },
  ])

  const orderSide = ref<OrderSide>(
    walletMenuStore.selectedTradeOrderSide ?? 'buy',
  )

  const setOrderSide = (side: OrderSide) => {
    if (orderSide.value !== side) {
      // Switching side inverts the valid TP/SL direction (a long's take profit
      // sits above mark and stop loss below; a short is the reverse), so any
      // previously-set targets no longer apply — clear both the committed and
      // draft values along with their pill highlights.
      clearTakeProfit()
      clearStopLoss()
      clearTempTakeProfit()
      clearTempStopLoss()
    }
    orderSide.value = side
    walletMenuStore.setSelectedTradeOrderSide(side)
  }

  const orderType = ref<OrderType>('market')
  const limitPrice = ref('')
  const activeLimitPill = ref<number | null>(null)
  const inputAmount = ref('')
  const sliderValue = ref(0)

  const isSubmitting = ref(false)
  const maxOrderSize = ref<MaxOrderSizeResult | null>(null)
  const showLeverageModal = ref(false)
  const tempLeverage = ref(leverage.value)
  const isSavingLeverage = ref(false)
  const leverageError = ref('')
  const showConfirmModal = ref(false)
  const orderError = ref('')
  const showMarketModal = ref(false)
  const marketSearch = ref('')
  const marketFilter = ref('all')
  const marketSortValue = ref<MarketSortValue>('name')
  const marketSortDirection = ref<SortDirection>('asc')
  // Tracks whether the user has explicitly chosen a sort. While false, the
  // currently-selected market is pinned to the top of filteredMarketList so
  // the user lands on it when reopening the dialog. The first explicit sort
  // pick releases the pin.
  const marketSortIsUserSet = ref(false)
  const manageMode = computed({
    get: () => walletMenuStore.selectedTradeManageMode,
    set: (v) => walletMenuStore.setSelectedTradeManageMode(v),
  })
  const closeAmount = ref('')
  const closeSliderValue = ref(0)
  const isClosing = ref(false)
  const closeError = ref('')
  const showCloseConfirmModal = ref(false)

  // Auto Close
  const showAutoCloseModal = ref(false)
  const takeProfitPrice = ref<number | null>(null)
  const stopLossPrice = ref<number | null>(null)
  const tempTakeProfitPrice = ref<number | null>(null)
  const tempStopLossPrice = ref<number | null>(null)
  const activeTpPill = ref<number | null>(null)
  const activeSlPill = ref<number | null>(null)

  // ── Market / position lookups ──────────────────────────────
  // When opening perps without a selected market, pick the first available one
  watch(
    contracts,
    val => {
      if (!walletMenuStore.selectedTradeTokenSymbol && val.length > 0) {
        walletMenuStore.setSelectedTradeTokenSymbol(val[0].baseCurrency)
      }
    },
    { immediate: true },
  )

  // `selectedTradeTokenSymbol` is shared with the Trade panel, which can leave a
  // symbol there that has no perps market (any asset the perps venue doesn't
  // list). Only honour it when a contract exists for it; otherwise start from
  // the first contract, as an empty prefill does. The store is left untouched
  // so switching back to Trade still restores the user's pick there.
  const findContractForSymbol = (symbol: string | null) => {
    if (!symbol) return undefined
    const base = symbol.split('-')[0].toUpperCase()
    return contracts.value.find(c => c.baseCurrency.toUpperCase() === base)
  }

  const activeMarket = computed(() => {
    const stored = walletMenuStore.selectedTradeTokenSymbol
    // Before the contracts arrive there is nothing to validate against, so keep
    // the stored symbol rather than flashing the default for a valid market.
    if (stored && (!contracts.value.length || findContractForSymbol(stored))) {
      return stored
    }
    return contracts.value[0]?.baseCurrency ?? 'AAPL-USD'
  })
  const displaySymbol = computed(() => activeMarket.value.split('-')[0])
  const fullMarketName = computed(() => {
    const match = markets.value.find(m => m.pair.base === displaySymbol.value)
    return match?.market || activeMarket.value
  })
  // Before contracts load, fullMarketName can be a Trade symbol perps doesn't
  // list (e.g. `BITAon`), which the API 400s on, so the fetchers skip it.
  const isListedMarket = computed(() =>
    markets.value.some(m => m.market === fullMarketName.value),
  )

  const marketMaxLeverage = computed(() => {
    const match = markets.value.find(m => m.market === fullMarketName.value)
    const parsed = parseInt(match?.defaultLeverage ?? '')
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 20
  })

  const activePosition = computed(
    () => positions.value.find(p => p.market === fullMarketName.value) || null,
  )

  // Reset the singleton to match the current market synchronously on every
  // composable instantiation. The leverage singleton is module-scope and
  // persists across mounts; the activeMarket watcher only fires on subsequent
  // market changes, so mounting in a market the store was already pointed at
  // would otherwise render the leverage button with the previously-viewed
  // market's value until something else triggers a re-sync.
  {
    const initialPos = positions.value.find(
      p => p.market === fullMarketName.value,
    )
    const initialParsedPos = initialPos ? parseInt(initialPos.leverage) : NaN
    leverage.value =
      Number.isFinite(initialParsedPos) && initialParsedPos > 0
        ? Math.min(initialParsedPos, marketMaxLeverage.value)
        : marketMaxLeverage.value
    // Flag loading when fetchLeverage is expected to fire on mount so consumers
    // render a skeleton instead of the synced placeholder, avoiding a flash
    // between the synced value and the user's saved preference.
    if (token.value && markets.value.length) {
      isFetchingLeverage.value = true
    }
  }

  // Aggregate every async source that can mutate the leverage singleton:
  // - fetchLeverage (saved preference)
  // - markets list (drives marketMaxLeverage; can clamp leverage when it
  //   arrives)
  // - first positions load (activePosition watcher updates leverage)
  // Consumers render a skeleton off this until everything has settled so the
  // displayed value doesn't rotate as each source resolves.
  const isLoadingLeverage = computed(
    () =>
      isFetchingLeverage.value ||
      marketsLoading.value ||
      (!!token.value && !positionsHasLoaded.value),
  )

  const positionNotionalValue = computed(() => {
    if (!activePosition.value) return 0
    return parseFloat(String(activePosition.value.notionalValue || 0))
  })

  const positionPnl = computed(() => {
    if (!activePosition.value) return 0
    return parseFloat(String(activePosition.value.unrealizedPnl || 0))
  })

  const positionRoe = computed(() => {
    if (!activePosition.value) return 0
    return parseFloat(String(activePosition.value.returnOnEquity || 0))
  })

  const currentPrice = computed(() => {
    const contract = contracts.value.find(
      c => c.market === fullMarketName.value,
    )
    if (contract) return midPrice(contract)
    if (markPriceData.value?.[fullMarketName.value]) {
      return parseFloat(markPriceData.value[fullMarketName.value].price)
    }
    return 0
  })

  // null when the contract has no 24h change, so the panel can hide it
  // instead of showing 0.00%
  const priceChange = computed(() => {
    const contract = contracts.value.find(
      c => c.market === fullMarketName.value,
    )
    return contract?.priceChangePercent
      ? parseFloat(contract.priceChangePercent)
      : null
  })

  const availableMargin = computed(() =>
    parseFloat(balance.value?.availableMargin || '0'),
  )

  const marginBalance = computed(() =>
    parseFloat(balance.value?.marginBalance || '0'),
  )

  const maintenanceMarginOtherPositions = computed(() => {
    const reportedTotalMaintenanceMargin = parseFloat(
      balance.value?.totalMaintenanceMargin || '',
    )
    // For a new position every open position is "other". The balance
    // response provides this total from the same engine snapshot as
    // marginBalance, avoiding a mixed balance/positions refresh.
    if (!activePosition.value && Number.isFinite(reportedTotalMaintenanceMargin)) {
      return reportedTotalMaintenanceMargin
    }

    const positionsWithoutActive = positions.value.filter((item) => {
      return item.market !== activePosition.value?.market
    })
    const margin = positionsWithoutActive.reduce((acc, currentValue) => {
      const maintenanceMargin = parseFloat(currentValue.maintenanceMargin || '0')
      return acc + (Number.isFinite(maintenanceMargin) ? maintenanceMargin : 0)
    }, 0)
    return margin
  })

  // ── Order sizing ───────────────────────────────────────────
  // The leverage that sizing, liquidation, and the placed order all use. In
  // add mode it reflects the staged (not-yet-persisted) leverage so the panel,
  // confirm modal, and submitted order agree; otherwise it tracks the saved
  // singleton.
  const effectiveLeverage = computed(() =>
    stagedLeverage.value != null ? stagedLeverage.value : leverage.value,
  )

  function setStagedLeverage(val: number) {
    stagedLeverage.value = val
  }

  // Any authoritative change to the saved singleton (fetchLeverage, position
  // sync, saveLeverage, per-market clamp, market reset) supersedes a staged
  // pick, so drop it and fall back to the singleton. Mirrors the previous
  // localLeverage-follows-singleton behavior.
  watch(
    () => leverage.value,
    () => {
      stagedLeverage.value = null
    },
  )

  const positionSizeUsd = computed(() => {
    const amt = parseFloat(inputAmount.value) || 0
    return amt * effectiveLeverage.value
  })

  // The maintenance-margin tier for the market being priced — the open
  // position's market when there is one, otherwise the market about to be
  // traded, so the pre-trade estimate uses the same schedule the backend
  // applies once the position exists. `marginInfo` is a tiered list: each
  // entry's `positionBracketUsd` is the upper notional bound for that tier, and
  // each carries its own rate plus a flat `maintenanceAmount` credit. Pick the
  // narrowest tier whose bound covers this position's notional, falling back to
  // the widest tier when the notional exceeds every bound.
  const maintenanceBracket = computed(() => {
    const marketName = activePosition.value?.market ?? fullMarketName.value
    const market = markets.value.find(asset => asset.market === marketName)
    const brackets = market?.marginInfo
    if (!brackets?.length) return null
    const notional = activePosition.value
      ? positionNotionalValue.value
      : positionSizeUsd.value
    const sorted = [...brackets].sort(
      (a, b) =>
        parseFloat(a.positionBracketUsd) - parseFloat(b.positionBracketUsd),
    )
    return (
      sorted.find(b => notional <= parseFloat(b.positionBracketUsd)) ??
      sorted[sorted.length - 1]
    )
  })

  const maintenanceMarginRate = computed(() => {
    const rate = parseFloat(
      maintenanceBracket.value?.maintenanceMarginRate ?? '',
    )
    // 0.03 is a conservative fallback for markets that don't publish a
    // marginInfo schedule; the real rate flows through whenever one is present.
    return Number.isFinite(rate) && rate > 0 ? rate : 0.03
  })

  const maintenanceAmount = computed(() => {
    const amount = parseFloat(maintenanceBracket.value?.maintenanceAmount ?? '')
    return Number.isFinite(amount) ? amount : 0
  })

  const estimatedLiquidation = computed(() => {
    if (!activePosition.value) {
      const inputAmountNum = parseFloat(inputAmount.value) || 0
      const entryPrice = effectivePrice.value
      if (!inputAmountNum || !entryPrice || !positionSizeUsd.value) return 0

      const sideVal = orderSide.value === 'buy' ? 1 : -1
      const newQuantity = positionSizeUsd.value / entryPrice
      const sideNotionalValue = positionSizeUsd.value * sideVal
      const sideQuantity = newQuantity * sideVal
      // Cross margin: the whole account equity (net of maintenance already
      // reserved by other open positions) backs the new position, matching the
      // active-position branch below and the Ondo backend. Using only the typed
      // margin here (isolated) produced a liquidation price that jumped the
      // moment the position opened and switched to the cross formula.
      const numerator =
        marginBalance.value -
        maintenanceMarginOtherPositions.value -
        sideNotionalValue +
        maintenanceAmount.value
      const denominator = newQuantity * maintenanceMarginRate.value - sideQuantity
      if (denominator === 0) return 0

      const price = numerator / denominator
      return Number.isFinite(price) ? Math.max(price, 0) : 0
    }

    // Open position: prefer the backend's authoritative liquidationPrice. It
    // is validated to match the local cross-margin formula to the cent for
    // every open position, so this just uses the engine's own number as ground
    // truth and avoids any drift. Fall back to the local computation only when
    // the API omits it or reports 0 (e.g. deeply-collateralized positions the
    // backend treats as having no liquidation price).
    const apiLiq = parseFloat(activePosition.value.liquidationPrice ?? '')
    if (Number.isFinite(apiLiq) && apiLiq > 0) return apiLiq

    const { direction } = activePosition.value
    const netQuantity = parseFloat(activePosition.value.netQuantity)

    if (direction === 'neutral' || netQuantity === 0) return 0

    const sideVal = direction === 'short' ? -1 : 1
    const sideNotionalValue = positionNotionalValue.value * sideVal
    const sideQuantity = netQuantity * sideVal
    const numerator =
      marginBalance.value -
      maintenanceMarginOtherPositions.value -
      sideNotionalValue +
      maintenanceAmount.value
    const denominator = netQuantity * maintenanceMarginRate.value - sideQuantity
    if (denominator === 0) return 0

    const price = numerator / denominator
    return Number.isFinite(price) ? Math.max(price, 0) : 0
  })

  function floorToIncrement(value: number, increment: number): string {
    const floored = Math.floor(value / increment) * increment
    const decimals = Math.max(0, -Math.floor(Math.log10(increment)))
    return floored.toFixed(decimals)
  }

  function ceilToIncrement(value: number, increment: number): string {
    const ceiled = Math.ceil(value / increment) * increment
    const decimals = Math.max(0, -Math.floor(Math.log10(increment)))
    return ceiled.toFixed(decimals)
  }

  const activeMarketIncrement = computed(() => {
    const market = markets.value.find(m => m.market === fullMarketName.value)
    return parseFloat(market?.baseIncrement || '0.0001')
  })

  const activeMarketQuoteIncrement = computed(() => {
    const market = markets.value.find(m => m.market === fullMarketName.value)
    return parseFloat(market?.quoteIncrement || '0.01')
  })

  // Decimal-place caps derived from market increments. Used by input-precision
  // validators so values match what the API will accept.
  const quoteDecimals = computed(() => {
    const market = markets.value.find(m => m.market === fullMarketName.value)
    return decimalPlaces(market?.quoteIncrement || '0.01')
  })

  // USDC collateral is stored to 2 decimals across the perps surface (margin
  // and amount-to-close inputs).
  const COLLATERAL_DECIMALS = 2

  // API requires limit/trigger prices to align with quoteIncrement
  // (/v1/markets). Using a hardcoded 2-decimal rounding rejects on markets
  // with finer precision (e.g. quoteIncrement "0.0001").
  const formatQuotePrice = (value: number): string =>
    floorToIncrement(value, activeMarketQuoteIncrement.value)

  const effectivePrice = computed(() =>
    resolveEffectivePrice({
      orderType: orderType.value,
      orderSide: orderSide.value,
      limitPrice: limitPrice.value,
      currentPrice: currentPrice.value,
    }),
  )

  const orderSize = computed(() => {
    if (!effectivePrice.value) return '0'
    const rawSize = positionSizeUsd.value / effectivePrice.value
    return floorToIncrement(rawSize, activeMarketIncrement.value)
  })

  const minOrderAmount = computed(
    () => activeMarketIncrement.value * effectivePrice.value,
  )

  // ── Max-order-size helpers ─────────────────────────────────
  const maxBaseSizeForClose = computed(() => {
    if (!maxOrderSize.value || !activePosition.value) return null
    const side =
      activePosition.value.direction === 'long'
        ? 'maxAskBaseSize'
        : 'maxBidBaseSize'
    const leverageScale = leverage.value / 20
    return (
      (parseFloat(maxOrderSize.value.percent100[side]) || 0) * leverageScale
    )
  })

  const maxCloseSizeUsd = computed(() => {
    if (maxBaseSizeForClose.value == null || !currentPrice.value) return null
    return maxBaseSizeForClose.value * currentPrice.value
  })

  const maxBaseSizeForSubmit = computed(() => {
    if (!maxOrderSize.value) return null
    const side = orderSide.value === 'buy' ? 'maxBidBaseSize' : 'maxAskBaseSize'
    const leverageScale = effectiveLeverage.value / 20
    return (
      (parseFloat(maxOrderSize.value.percent100[side]) || 0) * leverageScale
    )
  })

  function isClosePillDisabled(pct: number) {
    if (pct === 0) return false
    if (maxCloseSizeUsd.value == null || positionNotionalValue.value <= 0)
      return false
    const amt = (positionNotionalValue.value * pct) / 100
    return amt > maxCloseSizeUsd.value
  }

  // ── Close-position helpers ─────────────────────────────────
  // The order side that closes the active position. A missing or 'neutral'
  // direction has no safe side, so closing is blocked instead of defaulting
  // to a buy order.
  const positionCloseSide = computed<'buy' | 'sell' | null>(() => {
    const direction = activePosition.value?.direction
    if (direction === 'long') return 'sell'
    if (direction === 'short') return 'buy'
    return null
  })

  const closeDisabled = computed(() => {
    if (closeSliderValue.value <= 0 || isClosing.value) return true
    if (!positionCloseSide.value) return true
    const amt = parseFloat(closeAmount.value) || 0
    if (amt > 0 && amt < minOrderAmount.value) return true
    if (maxCloseSizeUsd.value !== null && amt > maxCloseSizeUsd.value)
      return true
    if (closeAmountPrecisionError.value) return true
    if (limitPriceHasError.value) return true
    return false
  })

  const closeOrderSize = computed(() => {
    const amt = parseFloat(closeAmount.value) || 0
    if (!effectivePrice.value || amt <= 0) return '0'
    const rawSize = amt / effectivePrice.value
    return floorToIncrement(rawSize, activeMarketIncrement.value)
  })

  const closeButtonLabel = computed(() => {
    const amt = parseFloat(closeAmount.value) || 0
    if (amt > 0 && amt < minOrderAmount.value) {
      return t('perps.errors.min-amount', {
        amount: formatUsd(minOrderAmount.value),
      })
    }
    if (maxCloseSizeUsd.value !== null && amt > maxCloseSizeUsd.value) {
      return t('perps.errors.exceeds-max-order-size', {
        max: formatUsd(maxCloseSizeUsd.value),
      })
    }
    if (isClosing.value) return t('perps.trade.closing')
    const direction =
      activePosition.value?.direction === 'long'
        ? t('perps.trade.long')
        : t('perps.trade.short')
    return t('perps.trade.close-position', {
      symbol: displaySymbol.value,
      direction,
    })
  })

  function setClosePercentage(pct: number) {
    if (!activePosition.value || positionNotionalValue.value <= 0) return
    const amt = (positionNotionalValue.value * pct) / 100
    closeAmount.value = amt.toFixed(2)
    closeSliderValue.value = pct
  }

  function onCloseSliderInput() {
    if (!activePosition.value || positionNotionalValue.value <= 0) return
    const amt = (positionNotionalValue.value * closeSliderValue.value) / 100
    closeAmount.value = amt.toFixed(2)
  }

  function buildClosePositionPayload(
    placedSize: string,
    closeSide: 'buy' | 'sell',
    isLimit: boolean,
    closePct: number,
  ): PerpsClosePositionPayload {
    const oldSize = activePosition.value?.netQuantity ?? '0'
    const oldSizeNum = parseFloat(oldSize)
    const placedNum = parseFloat(placedSize)
    const newSize =
      closePct >= 100 ? 0 : Math.max(oldSizeNum - placedNum, 0)
    return {
      assetName: fullMarketName.value,
      orderDirection: closeSide,
      orderType: isLimit ? 'limit' : 'market',
      newPositionSize: newSize.toString(),
      oldPositionSize: oldSize,
      isClosedInFull: closePct >= 100,
      marketPrice: currentPrice.value,
      currentUPnL: positionPnl.value,
      amountToClose: closeAmount.value || '0',
    }
  }

  async function handleClosePosition() {
    if (!activePosition.value || isClosing.value) return
    const closeSide = positionCloseSide.value
    // The direction can vanish while the confirmation is open; report it so the
    // modal stays open instead of closing as if the order went through.
    if (!closeSide) {
      closeError.value = t('perps.errors.close-position-failed')
      return
    }
    isClosing.value = true
    closeError.value = ''
    const closePct = closeSliderValue.value
    const isLimit = orderType.value === 'limit'
    let placedSize: string = activePosition.value.netQuantity
    if (!(closePct >= 100)) {
      const closeUsd = parseFloat(closeAmount.value) || 0
      if (closeUsd > 0) {
        if (
          !Number.isFinite(effectivePrice.value) ||
          effectivePrice.value <= 0
        ) {
          closeError.value = t('perps.errors.invalid-market-price')
          isClosing.value = false
          return
        }
        const rawSize = closeUsd / effectivePrice.value
        placedSize = floorToIncrement(rawSize, activeMarketIncrement.value)
      }
    }
    const closePayload = buildClosePositionPayload(
      placedSize,
      closeSide,
      isLimit,
      closePct,
    )
    void analytics.trackPerpsClosePositionEvent(
      PerpsClosePositionEvent.CLICKED_SUBMIT,
      closePayload,
    )
    try {
      if (closePct >= 100 && !isLimit) {
        // Full close via market order
        await closePosition(activePosition.value)
      } else {
        if (closePct < 100) {
          const closeUsd = parseFloat(closeAmount.value) || 0
          if (closeUsd <= 0) {
            isClosing.value = false
            return
          }
        }

        const orderParams: Record<string, unknown> = {
          market: fullMarketName.value,
          side: closeSide,
          type: isLimit ? 'limit' : 'market',
          size: placedSize,
          postOnly: false,
          reduceOnly: true,
        }
        if (isLimit && limitPrice.value) {
          orderParams.price = limitPrice.value
          orderParams.timeInForce = 'GTC'
        }
        await perpsClient.createOrder(orderParams as any)
      }
      const closeMarketMatch = markets.value.find(
        m => m.market === fullMarketName.value,
      )
      const closeDisplayMarket =
        closeMarketMatch?.longName ??
        closeMarketMatch?.displayName ??
        fullMarketName.value
      perpsToasts.toastOrderPlaced({
        side: closeSide,
        size: placedSize,
        category: isLimit ? 'limit' : 'market',
        market: closeDisplayMarket,
        price: isLimit ? (limitPrice.value ?? undefined) : undefined,
      })
      void analytics.trackPerpsClosePositionEvent(
        PerpsClosePositionEvent.SUBMIT_SUCCESS,
        closePayload,
      )
      closeAmount.value = ''
      closeSliderValue.value = 0
      triggerRefresh()
    } catch (e: any) {
      const rawMsg = e?.message || e?.toString() || t('perps.errors.close-position-failed')
      closeError.value = SLIPPAGE_REJECTION_PATTERN.test(rawMsg)
        ? SLIPPAGE_REJECTION_MESSAGE
        : rawMsg
      const failPayload: PerpsClosePositionFailPayload = {
        ...closePayload,
        errorMessage: closeError.value,
      }
      void analytics.trackPerpsClosePositionFailEvent(
        PerpsClosePositionEvent.SUBMIT_FAIL,
        failPayload,
      )
      capturePerps(PERPS_FEATURE.POSITION, e, {
        title: 'PERPS: Close position failed',
        extra: { market: fullMarketName.value },
      })
    } finally {
      isClosing.value = false
    }
  }

  async function confirmAndClosePosition() {
    await handleClosePosition()
    if (!closeError.value) {
      showCloseConfirmModal.value = false
    }
  }

  // ── Margin ratio ────────────────────────────────────────────
  // Surface the engine's own account margin ratio from /v1/perps/balance
  // rather than re-deriving one on the client. The backend `marginRatio` is a
  // maintenance-based account-health fraction (0–1); the previous local
  // (usedMargin + additionalMargin) / marginBalance measured used-margin
  // utilization instead, which is a different metric and diverged from the
  // value Ondo's own UI shows. Returned as the raw fraction; the panel renders
  // it ×100 as a percentage.
  const newMarginRatio = computed<number | null>(() => {
    const ratio = parseFloat(balance.value?.marginRatio ?? '')
    return Number.isFinite(ratio) ? ratio : null
  })

  // ── Precision validation ───────────────────────────────────
  // Each input on the trade form must respect the precision the API enforces.
  // Quote-priced fields (limit price, take-profit, stop-loss) use the market's
  // quoteIncrement; collateral-denominated fields (margin, amount-to-close)
  // use the USDC convention of 2 decimals.
  const limitPricePrecisionError = computed(() => {
    if (orderType.value !== 'limit') return false
    return hasInvalidPrecision(limitPrice.value, quoteDecimals.value)
  })

  const marginPrecisionError = computed(() =>
    hasInvalidPrecision(inputAmount.value, COLLATERAL_DECIMALS),
  )

  const closeAmountPrecisionError = computed(() =>
    hasInvalidPrecision(closeAmount.value, COLLATERAL_DECIMALS),
  )

  // Take-profit / stop-loss direction: long → TP above mark, SL below; short
  // inverts both. Mirrors the isLong used by the +/-% pill helpers below.
  const isTpSlLong = computed(() =>
    activePosition.value
      ? activePosition.value.direction === 'long'
      : orderSide.value === 'buy',
  )

  // Resolve a TpSlError descriptor (or null) into a localized string. Empty
  // string means "valid" and keeps the falsy-check gating below working. The
  // plural is passed as the vue-i18n `count` param, matching how the limit
  // price input resolves perps.errors.price-precision-decimals.
  const resolveTpSlError = (e: TpSlError): string => {
    if (!e) return ''
    return e.plural !== undefined
      ? t(e.key, { ...(e.params ?? {}), count: e.plural })
      : t(e.key, e.params ?? {})
  }

  // Full validation messages for the Auto Close dialog (precision + positivity
  // + correct side of mark + max price). Empty string means valid. These also
  // gate submitDisabled so an invalid TP/SL can't be sent and rejected by the
  // backend after confirm.
  const takeProfitErrorMessage = computed(() =>
    resolveTpSlError(
      takeProfitError(
        tempTakeProfitPrice.value,
        currentPrice.value,
        isTpSlLong.value,
        quoteDecimals.value,
      ),
    ),
  )

  const stopLossErrorMessage = computed(() =>
    resolveTpSlError(
      stopLossError(
        tempStopLossPrice.value,
        currentPrice.value,
        isTpSlLong.value,
        quoteDecimals.value,
      ),
    ),
  )

  // ── Limit price validation ─────────────────────────────────
  // Backend rejects orders whose price drifts more than 10% from mid; mirror
  // that bound on the client so the order button disables before submit and
  // again at confirm time if the live price moves while the modal is open.
  const LIMIT_PRICE_TOLERANCE = 0.1

  const limitPriceOutOfTolerance = computed(() => {
    if (orderType.value !== 'limit' || !limitPrice.value) return false
    const price = parseFloat(limitPrice.value)
    if (isNaN(price) || price <= 0 || !currentPrice.value) return false
    return (
      Math.abs(price - currentPrice.value) / currentPrice.value >
      LIMIT_PRICE_TOLERANCE
    )
  })

  const limitPriceHasError = computed(() => {
    if (orderType.value !== 'limit') return false
    // A limit order requires a target price; treat empty as an error so the
    // input surfaces "Target price required" and the submit button disables.
    if (!limitPrice.value) return true
    const price = parseFloat(limitPrice.value)
    if (isNaN(price) || price <= 0 || price >= 10_000_000) return true
    if (limitPricePrecisionError.value) return true
    if (limitPriceOutOfTolerance.value) return true
    return false
  })

  // ── Submit validation ──────────────────────────────────────
  const submitDisabled = computed(() => {
    const amt = parseFloat(inputAmount.value)
    if (!amt || amt <= 0 || isSubmitting.value) return true
    // No price (e.g. a market with no quote) means no order size to send
    if (!(parseFloat(orderSize.value) > 0)) return true
    if (limitPriceHasError.value) return true
    if (marginPrecisionError.value) return true
    if (takeProfitErrorMessage.value || stopLossErrorMessage.value) return true
    if (availableMargin.value * effectiveLeverage.value < minOrderAmount.value)
      return true
    if (amt > availableMargin.value) return true
    if (positionSizeUsd.value < minOrderAmount.value) return true
    if (
      maxBaseSizeForSubmit.value &&
      parseFloat(orderSize.value) > maxBaseSizeForSubmit.value
    )
      return true
    return false
  })

  const submitButtonLabel = computed(() => {
    if (
      orderType.value === 'limit' &&
      (!limitPrice.value || parseFloat(limitPrice.value) <= 0)
    ) {
      return t('perps.trade.enter-target-price')
    }
    const amt = parseFloat(inputAmount.value)
    if (availableMargin.value * effectiveLeverage.value < minOrderAmount.value) {
      return t('perps.errors.min-margin-required', {
        amount: formatUsd(minOrderAmount.value),
      })
    }
    if (amt > 0 && positionSizeUsd.value < minOrderAmount.value) {
      return t('perps.errors.min-amount', {
        amount: formatUsd(minOrderAmount.value),
      })
    }
    if (amt > availableMargin.value) {
      return t('perps.errors.not-enough-margin', { amount: formatUsd(amt) })
    }
    if (
      maxBaseSizeForSubmit.value &&
      parseFloat(orderSize.value) > maxBaseSizeForSubmit.value
    ) {
      const maxUsd = maxBaseSizeForSubmit.value * currentPrice.value
      return t('perps.errors.exceeds-max-order-size', {
        max: formatUsd(maxUsd),
      })
    }
    if (activePosition.value) {
      const direction =
        activePosition.value.direction === 'long'
          ? t('perps.trade.long')
          : t('perps.trade.short')
      return t('perps.trade.add-to-position', {
        symbol: displaySymbol.value,
        direction,
      })
    }
    if (!(amt > 0)) return t('common.enter_amount')
    return orderSide.value === 'buy'
      ? t('perps.trade.review-long')
      : t('perps.trade.review-short')
  })

  // ── Slider / percentage helpers ────────────────────────────
  function getBaseSizeForPercent(pct: number): number | null {
    if (!maxOrderSize.value) return null
    const side = orderSide.value === 'buy' ? 'maxBidBaseSize' : 'maxAskBaseSize'
    const levels: Record<number, keyof MaxOrderSizeResult> = {
      25: 'percent25',
      50: 'percent50',
      75: 'percent75',
      100: 'percent100',
    }
    const leverageScale = effectiveLeverage.value / 20
    const levelKey = levels[pct]
    if (levelKey) {
      return (
        (parseFloat(maxOrderSize.value[levelKey][side]) || 0) * leverageScale
      )
    }
    const maxBase =
      (parseFloat(maxOrderSize.value.percent100[side]) || 0) * leverageScale
    return maxBase * (pct / 100)
  }

  function setPercentage(pct: number) {
    const baseSize = getBaseSizeForPercent(pct)
    if (baseSize !== null && baseSize > 0 && currentPrice.value > 0) {
      const margin = (baseSize * currentPrice.value) / effectiveLeverage.value
      inputAmount.value = margin.toFixed(2)
      const maxBase = getBaseSizeForPercent(100) || 1
      sliderValue.value = Math.min((baseSize / maxBase) * 100, 100)
    } else if (baseSize === null && availableMargin.value > 0) {
      // No max order size data yet: same fallback as the slider. A reported
      // max of 0 is not missing data, so it fills nothing.
      // Floored in decimal math so 100% never goes above the balance, and
      // 0.29 doesn't drift to 0.28 the way float division does
      inputAmount.value = new BigNumber(availableMargin.value)
        .times(pct)
        .div(100)
        .toFixed(2, BigNumber.ROUND_DOWN)
      sliderValue.value = pct
    }
  }

  function onSliderInput() {
    const maxBase = getBaseSizeForPercent(100)
    if (maxBase && maxBase > 0 && currentPrice.value > 0) {
      const baseSize = maxBase * (sliderValue.value / 100)
      const margin = (baseSize * currentPrice.value) / effectiveLeverage.value
      inputAmount.value = margin.toFixed(2)
    } else if (availableMargin.value > 0) {
      inputAmount.value = (
        (availableMargin.value * sliderValue.value) /
        100
      ).toFixed(2)
    }
  }

  function toggleOrderType() {
    orderType.value = orderType.value === 'market' ? 'limit' : 'market'
  }

  function setOrderType(type: OrderType) {
    orderType.value = type
    if (type === 'limit' && currentPrice.value) {
      limitPrice.value = formatQuotePrice(currentPrice.value)
      activeLimitPill.value = null
    }
  }

  function setLimitPricePct(pct: number) {
    if (!currentPrice.value) return
    activeLimitPill.value = pct
    const price = currentPrice.value * (1 + pct / 100)
    // Round toward currentPrice so the snapped value stays inside the
    // backend's +/-10% tolerance band: floor for non-negative pct, ceil for
    // negative pct. Flooring a -10% raw value lands just outside the band on
    // markets with non-trivial quoteIncrement.
    const increment = activeMarketQuoteIncrement.value
    limitPrice.value =
      pct < 0
        ? ceilToIncrement(price, increment)
        : floorToIncrement(price, increment)
  }

  // ── Market selector ────────────────────────────────────────
  const marketFilterTabs = [
    { value: 'all', label: t('perps.select-market.filter-tab-all') },
    { value: 'Equities', label: t('perps.select-market.filter-tab-equities') },
    {
      value: 'Commodities',
      label: t('perps.select-market.filter-tab-commodities'),
    },
    { value: 'Indices', label: t('perps.select-market.filter-tab-indices') },
  ]

  const marketSortOptions: MarketSortOption[] = [
    {
      value: 'name',
      label: t('perps.select-market.sort-name'),
      numeric: false,
    },
    {
      value: 'volume',
      label: t('perps.select-market.sort-volume'),
      numeric: true,
    },
    {
      value: 'price',
      label: t('perps.select-market.sort-price'),
      numeric: true,
    },
    {
      value: 'priceChange',
      label: t('perps.select-market.sort-price-change'),
      numeric: true,
    },
  ]

  // Re-clicking the active sort flips its direction; a different sort jumps
  // to the option's natural default (numeric → DESC, string → ASC). Mirrors
  // the AppSwapSelectedToken sort popup so behavior is consistent app-wide.
  function setMarketSort(value: MarketSortValue) {
    marketSortIsUserSet.value = true
    if (marketSortValue.value === value) {
      marketSortDirection.value =
        marketSortDirection.value === 'asc' ? 'desc' : 'asc'
      return
    }
    const option = marketSortOptions.find(o => o.value === value)
    marketSortValue.value = value
    marketSortDirection.value = option?.numeric ? 'desc' : 'asc'
  }

  const filteredMarketList = computed(() => {
    // Hide API-disabled contracts from the trade-module market selector
    // (MEW-2025). Filtered off the display list, not the shared `contracts`
    // ref, so the active-market lookups (find by market) keep resolving.
    let list = contracts.value.filter(c => !c.disabled)
    if (marketFilter.value !== 'all') {
      list = list.filter(c => getCategory(c) === marketFilter.value)
    }
    if (marketSearch.value) {
      const q = marketSearch.value.toLowerCase()
      list = list.filter(
        c =>
          c.baseCurrency.toLowerCase().includes(q) ||
          c.market.toLowerCase().includes(q),
      )
    }
    const dir = marketSortDirection.value === 'asc' ? 1 : -1
    const toSafeNumber = (value?: string | number) => {
      const n = typeof value === 'number' ? value : Number(value)
      return Number.isFinite(n) ? n : 0
    }
    list.sort((a, b) => {
      switch (marketSortValue.value) {
        case 'volume':
          return (toSafeNumber(a.usdVolume) - toSafeNumber(b.usdVolume)) * dir
        case 'price':
          return (toSafeNumber(midPrice(a)) - toSafeNumber(midPrice(b))) * dir
        case 'priceChange':
          return (
            (toSafeNumber(a.priceChangePercent) -
              toSafeNumber(b.priceChangePercent)) *
            dir
          )
        case 'name':
        default:
          return a.baseCurrency.localeCompare(b.baseCurrency) * dir
      }
    })
    // Pin the active market on top until the user explicitly picks a sort,
    // so the dialog opens on the row they just left.
    if (!marketSortIsUserSet.value && fullMarketName.value) {
      const idx = list.findIndex(c => c.market === fullMarketName.value)
      if (idx > 0) {
        const [selected] = list.splice(idx, 1)
        list.unshift(selected)
      }
    }
    return list
  })

  function getMarketDisplayName(contract: any): string {
    const match = markets.value.find(m => m.market === contract.market)
    return match?.longName ?? match?.displayName ?? contract.baseCurrency
  }

  function getMarketLeverage(contract: any): string {
    const match = markets.value.find(m => m.market === contract.market)
    return match?.defaultLeverage ?? ''
  }

  function openTokenSelect() {
    marketSearch.value = ''
    marketFilter.value = 'all'
    marketSortValue.value = 'volume'
    marketSortDirection.value = 'desc'
    marketSortIsUserSet.value = false
    showMarketModal.value = true
  }

  function selectMarket(contract: any) {
    walletMenuStore.setSelectedTradeTokenSymbol(contract.baseCurrency)
    showMarketModal.value = false
    router.push({ path: `/perps/perp/${contract.market}` })
  }

  // The side panel's sign-in CTA shows on every page, so take the user to the
  // perps page, where the sign-in progress and then their portfolio show up
  // (MEW-2470). Already inside perps (incl. the market drawer child route), we
  // stay put. Without a connected wallet login() bails out, so the page stays
  // as it is too.
  function signIn(source?: PerpsEventSource) {
    if (
      isWalletConnected.value &&
      !route.matched.some(r => r.name === ROUTES_MAIN.PERPS.NAME)
    ) {
      router.push({ name: ROUTES_MAIN.PERPS.NAME })
    }
    return login(source)
  }

  // ── Leverage modal ─────────────────────────────────────────
  function openLeverageModal() {
    tempLeverage.value = Math.min(leverage.value, marketMaxLeverage.value)
    leverageError.value = ''
    showLeverageModal.value = true
  }

  function closeLeverageModal() {
    showLeverageModal.value = false
  }

  async function saveLeverage() {
    isSavingLeverage.value = true
    leverageError.value = ''
    const payload: PerpsChangeLeveragePayload = {
      assetName: fullMarketName.value,
      oldLeverage: leverage.value,
      maxLeverage: marketMaxLeverage.value,
      newLeverage: tempLeverage.value,
    }
    void analytics.trackPerpsChangeLeverageEvent(
      PerpsChangeLeverageEvent.CLICKED_SUBMIT,
      payload,
    )
    try {
      if (token.value && markets.value.length) {
        await perpsClient.setLeverage(fullMarketName.value, tempLeverage.value)
      }
      leverage.value = tempLeverage.value
      showLeverageModal.value = false
      fetchMaxOrderSize()
      perpsToasts.toastLeverageUpdated(tempLeverage.value, fullMarketName.value)
      void analytics.trackPerpsChangeLeverageEvent(
        PerpsChangeLeverageEvent.SUBMIT_SUCCESS,
        payload,
      )
    } catch (e: any) {
      leverageError.value =
        e?.message ||
        e?.toString() ||
        t('perps.errors.save-leverage-failed')
      perpsToasts.toastFailedToSetLeverage()
      const failPayload: PerpsChangeLeverageFailPayload = {
        ...payload,
        errorMessage: leverageError.value,
      }
      void analytics.trackPerpsChangeLeverageFailEvent(
        PerpsChangeLeverageEvent.SUBMIT_FAIL,
        failPayload,
      )
      capturePerps(PERPS_FEATURE.LEVERAGE, e, {
        title: 'PERPS: Set leverage failed',
        extra: {
          market: fullMarketName.value,
          newLeverage: tempLeverage.value,
        },
      })
    } finally {
      isSavingLeverage.value = false
    }
  }

  // ── API fetchers ───────────────────────────────────────────
  async function fetchLeverage() {
    if (!token.value || !isListedMarket.value) {
      isFetchingLeverage.value = false
      return
    }
    isFetchingLeverage.value = true
    try {
      const res = await perpsClient.getLeverage(fullMarketName.value)

      if (res.success && res.result?.length) {
        const parsed = parseInt(res.result[0].leverage) || marketMaxLeverage.value
        leverage.value = Math.min(parsed, marketMaxLeverage.value)
      }
    } catch (e) {
      capturePerps(PERPS_FEATURE.LEVERAGE, e, {
        title: 'PERPS: Error fetching leverage',
        extra: { market: fullMarketName.value },
      })
    } finally {
      isFetchingLeverage.value = false
    }
  }

  async function fetchMaxOrderSize() {
    if (!token.value || !isListedMarket.value) return
    try {
      const res = await perpsClient.getMaxOrderSize(fullMarketName.value)
      if (res.success) {
        maxOrderSize.value = res.result
        setPercentage(10)
      }
    } catch (e) {
      capturePerps(PERPS_FEATURE.ORDER, e, {
        title: 'PERPS: Error fetching max order size',
        extra: { market: fullMarketName.value },
      })
    }
  }

  // ── Auto Close ─────────────────────────────────────────────

  const takeProfitPct = computed(() => {
    if (takeProfitPrice.value == null || !currentPrice.value) return null
    return (
      ((takeProfitPrice.value - currentPrice.value) / currentPrice.value) * 100
    )
  })

  const stopLossPct = computed(() => {
    if (stopLossPrice.value == null || !currentPrice.value) return null
    return (
      ((stopLossPrice.value - currentPrice.value) / currentPrice.value) * 100
    )
  })

  const projectedProfit = computed(() => {
    if (takeProfitPrice.value == null || !currentPrice.value) return null
    const posSize = activePosition.value
      ? positionNotionalValue.value
      : positionSizeUsd.value
    if (!posSize) return null
    const pctMove =
      (takeProfitPrice.value - currentPrice.value) / currentPrice.value
    return posSize * pctMove
  })

  const projectedLoss = computed(() => {
    if (stopLossPrice.value == null || !currentPrice.value) return null
    const posSize = activePosition.value
      ? positionNotionalValue.value
      : positionSizeUsd.value
    if (!posSize) return null
    const pctMove =
      (stopLossPrice.value - currentPrice.value) / currentPrice.value
    return posSize * pctMove
  })

  const tempProjectedProfit = computed(() => {
    if (tempTakeProfitPrice.value == null || !currentPrice.value) return null
    const posSize = activePosition.value
      ? positionNotionalValue.value
      : positionSizeUsd.value
    if (!posSize) return null
    const pctMove =
      (tempTakeProfitPrice.value - currentPrice.value) / currentPrice.value
    return posSize * pctMove
  })

  const tempProjectedLoss = computed(() => {
    if (tempStopLossPrice.value == null || !currentPrice.value) return null
    const posSize = activePosition.value
      ? positionNotionalValue.value
      : positionSizeUsd.value
    if (!posSize) return null
    const pctMove =
      (tempStopLossPrice.value - currentPrice.value) / currentPrice.value
    return posSize * pctMove
  })

  function openAutoCloseModal() {
    tempTakeProfitPrice.value = takeProfitPrice.value
    tempStopLossPrice.value = stopLossPrice.value
    activeTpPill.value = null
    activeSlPill.value = null

    // Default to +30% TP and -3% SL if nothing is set yet

    showAutoCloseModal.value = true
    void analytics.trackPerpsTpSlEvent(PerpsTpSlEvent.CLICKED)
  }

  // The lowest a short's take profit can target is one quoteIncrement above 0 —
  // the backend rejects a non-positive trigger, and formatQuotePrice floors to
  // the increment, so anything below one increment rounds down to 0. Expressed
  // as a percentage drop from the mark it becomes the largest short take-profit
  // pill (replacing a hardcoded 99%, which would round to 0 on low-priced
  // markets). Floored to 2 decimals so the label stays readable and the
  // resulting price can never round back to 0.
  const maxShortTakeProfitPct = computed(() => {
    const price = currentPrice.value
    const increment = activeMarketQuoteIncrement.value
    if (!price || price <= increment) return 0
    return Math.floor((1 - increment / price) * 100 * 100) / 100
  })

  function setTakeProfitPct(pct: number) {
    if (!currentPrice.value) return
    // Snap to the market's quoteIncrement (as the submit path does) rather than
    // a hardcoded 2 decimals, so the displayed price matches what's sent and
    // whole-number-increment markets (e.g. BTC) don't reject it with "Price
    // must be a whole number".
    const raw = isTpSlLong.value
      ? currentPrice.value * (1 + pct / 100)
      : currentPrice.value * (1 - pct / 100)
    tempTakeProfitPrice.value = Number(formatQuotePrice(raw))

    activeTpPill.value = pct
  }

  function setStopLossPct(pct: number) {
    if (!currentPrice.value) return
    const raw = isTpSlLong.value
      ? currentPrice.value * (1 - pct / 100)
      : currentPrice.value * (1 + pct / 100)
    tempStopLossPrice.value = Number(formatQuotePrice(raw))
    activeSlPill.value = pct
  }

  function clearTempTakeProfit() {
    tempTakeProfitPrice.value = null
    activeTpPill.value = null
  }

  function clearTempStopLoss() {
    tempStopLossPrice.value = null
    activeSlPill.value = null
  }

  // Reset pill highlight when user manually edits the price input.
  // flush:'sync' ensures the reset fires before setTakeProfitPct/setStopLossPct
  // re-applies the pill value on the very next line after setting the price.
  watch(
    tempTakeProfitPrice,
    () => {
      activeTpPill.value = null
    },
    { flush: 'sync' },
  )
  watch(
    tempStopLossPrice,
    () => {
      activeSlPill.value = null
    },
    { flush: 'sync' },
  )

  let justSavedAutoClose = false

  function confirmAutoClose() {
    const tp = tempTakeProfitPrice.value
    const sl = tempStopLossPrice.value
    const pricePct = (target: number) => {
      if (!currentPrice.value) return undefined
      const diff = ((target - currentPrice.value) / currentPrice.value) * 100
      return diff.toFixed(2)
    }
    const savePayload: PerpsTpSlSavePayload = {
      tpAmount: tp !== null ? String(tp) : undefined,
      tpPercentageDiffFromCurrent: tp !== null ? pricePct(tp) : undefined,
      slAmount: sl !== null ? String(sl) : undefined,
      slPercentageDiffFromCurrent: sl !== null ? pricePct(sl) : undefined,
    }
    void analytics.trackPerpsTpSlEvent(
      PerpsTpSlEvent.CLICKED_SAVE,
      savePayload,
    )
    takeProfitPrice.value = tp
    stopLossPrice.value = sl
    justSavedAutoClose = true
    showAutoCloseModal.value = false
  }

  watch(showAutoCloseModal, (open, prev) => {
    if (prev && !open) {
      if (justSavedAutoClose) {
        justSavedAutoClose = false
        return
      }
      // Discard the unsaved draft on dismiss. submitDisabled keys off the
      // temp TP/SL, so an invalid draft left behind would otherwise keep the
      // main Long/Short button disabled even though the committed TP/SL is fine.
      tempTakeProfitPrice.value = takeProfitPrice.value
      tempStopLossPrice.value = stopLossPrice.value
      activeTpPill.value = null
      activeSlPill.value = null
      void analytics.trackPerpsTpSlEvent(PerpsTpSlEvent.CLICKED_CANCEL)
    }
  })

  const hasAutoCloseEdits = computed(
    () =>
      tempTakeProfitPrice.value !== takeProfitPrice.value ||
      tempStopLossPrice.value !== stopLossPrice.value,
  )

  function clearTakeProfit() {
    takeProfitPrice.value = null
  }

  function clearStopLoss() {
    stopLossPrice.value = null
  }

  // ── Confirm / submit ──────────────────────────────────────
  const activeContract = computed(() =>
    contracts.value.find(c => c.market === fullMarketName.value),
  )

  const isMakerOrder = computed(() => {
    if (orderType.value !== 'limit') return false
    const limit = parseFloat(limitPrice.value || '')
    if (!Number.isFinite(limit) || !currentPrice.value) return false
    return orderSide.value === 'buy'
      ? limit < currentPrice.value
      : limit > currentPrice.value
  })

  function buildTradeOrderPayload(): PerpsTradeOrderPayload {
    const priorLeverage = activePosition.value?.leverage
      ? parseInt(activePosition.value.leverage)
      : undefined
    const feeRate = isMakerOrder.value
      ? activeContract.value?.makerFee
      : activeContract.value?.takerFee
    return {
      market: fullMarketName.value,
      currentPrice: currentPrice.value,
      orderSide: orderSide.value,
      orderType: orderType.value,
      leverage: effectiveLeverage.value,
      previousLeverage: priorLeverage,
      maxLeverage: marketMaxLeverage.value,
      margin: inputAmount.value,
      estimatedLiquidation: estimatedLiquidation.value || null,
      takeProfit: takeProfitPrice.value,
      stopLoss: stopLossPrice.value,
      marginRatio: newMarginRatio.value,
      feeRate,
    }
  }

  let justSubmittedOrder = false

  function showConfirmation() {
    if (submitDisabled.value) return
    orderError.value = ''
    showConfirmModal.value = true
    void analytics.trackPerpsTradeOrderEvent(
      PerpsTradeOrderEvent.CLICKED_PREVIEW,
      buildTradeOrderPayload(),
    )
  }

  function showCloseConfirmation() {
    if (closeDisabled.value) return
    closeError.value = ''
    showCloseConfirmModal.value = true
    const closeSide = positionCloseSide.value
    if (activePosition.value && closeSide) {
      const closePct = closeSliderValue.value
      const isLimit = orderType.value === 'limit'
      let placedSize: string = activePosition.value.netQuantity
      if (!(closePct >= 100)) {
        const closeUsd = parseFloat(closeAmount.value) || 0
        if (closeUsd > 0 && effectivePrice.value > 0) {
          const rawSize = closeUsd / effectivePrice.value
          placedSize = floorToIncrement(rawSize, activeMarketIncrement.value)
        }
      }
      void analytics.trackPerpsClosePositionEvent(
        PerpsClosePositionEvent.CLICKED,
        buildClosePositionPayload(placedSize, closeSide, isLimit, closePct),
      )
    }
  }

  async function confirmAndSubmitOrder() {
    if (submitDisabled.value) return
    const tradePayload = buildTradeOrderPayload()
    void analytics.trackPerpsTradeOrderEvent(
      PerpsTradeOrderEvent.CLICKED_SUBMIT,
      tradePayload,
    )
    isSubmitting.value = true
    // Snapshot prior SL/TP state BEFORE the SDK call so "prior" reflects what
    // the user was about to change. Reading it afterward would see the new
    // values once positions re-poll.
    const priorPosition = activePosition.value
    const hadPriorStopLoss = !!priorPosition?.stopLossTriggerPrice
    const hadPriorTakeProfit = !!priorPosition?.takeProfitTriggerPrice
    // Capture numeric SL/TP values once up front: used for the API payload,
    // the formatted toast price, and as the null-guard for both branches.
    const slPrice = stopLossPrice.value
    const tpPrice = takeProfitPrice.value
    // Direction describes the POSITION side (LONG/SHORT), not the order side —
    // "LONG 0.5 PERPS: …" matches the position, including when placing a
    // reduce-only counter-order to modify an existing long.
    const positionDirection =
      priorPosition?.direction ?? (orderSide.value === 'buy' ? 'long' : 'short')
    const slTpBase = displaySymbol.value
    const slTpQuote = fullMarketName.value.includes('-')
      ? (fullMarketName.value.split('-')[1] ?? '')
      : ''
    const slTpNetQuantity = priorPosition?.netQuantity ?? orderSize.value
    const buildSlTpArgs = (triggerPrice: number) => ({
      direction: positionDirection,
      netQuantity: slTpNetQuantity,
      base: slTpBase,
      quote: slTpQuote,
      triggerPrice: formatQuotePrice(triggerPrice),
    })
    try {
      const orderParams: Record<string, unknown> = {
        market: fullMarketName.value,
        side: orderSide.value,
        type: orderType.value,
        size: orderSize.value,
        postOnly: false,
        reduceOnly: false,
      }
      if (orderType.value === 'limit') {
        orderParams.timeInForce = 'GTC'
        if (limitPrice.value) {
          orderParams.price = limitPrice.value
        }
      }
      if (tpPrice !== null) {
        orderParams.takeProfit = {
          triggerPrice: formatQuotePrice(tpPrice),
        }
      }
      if (slPrice !== null) {
        orderParams.stopLoss = {
          triggerPrice: formatQuotePrice(slPrice),
        }
      }
      await perpsClient.createOrder(orderParams as any)
      void analytics.trackPerpsTradeOrderEvent(
        PerpsTradeOrderEvent.SUBMIT_SUCCESS,
        tradePayload,
      )
      // Fire Order Placed + SL/TP toasts only after the SDK call succeeded.
      const marketMatch = markets.value.find(
        m => m.market === fullMarketName.value,
      )
      const displayMarket =
        marketMatch?.longName ??
        marketMatch?.displayName ??
        fullMarketName.value
      perpsToasts.toastOrderPlaced({
        side: orderSide.value,
        size: orderSize.value,
        category: orderType.value,
        market: displayMarket,
        price: orderType.value === 'limit' ? (limitPrice.value ?? undefined) : undefined,
      })
      if (slPrice !== null) {
        const args = buildSlTpArgs(slPrice)
        if (hadPriorStopLoss) perpsToasts.toastStopLossModified(args)
        else perpsToasts.toastStopLossAdded(args)
      }
      if (tpPrice !== null) {
        const args = buildSlTpArgs(tpPrice)
        if (hadPriorTakeProfit) perpsToasts.toastTakeProfitModified(args)
        else perpsToasts.toastTakeProfitAdded(args)
      }
      justSubmittedOrder = true
      showConfirmModal.value = false
      inputAmount.value = ''
      sliderValue.value = 0
      triggerRefresh()
    } catch (error: any) {
      // If SL/TP were part of the request and the API rejected them as
      // invalid, surface dedicated Invalid toasts. These branches are
      // mutually exclusive with the success toasts above (which only run
      // after createOrder resolves). The regex targets SL/TP-scoped messages
      // so generic "invalid signature" / "invalid nonce" errors don't
      // mislabel as SL/TP validation failures.
      const msg = error?.message || error?.toString() || ''
      const match = msg.match(SL_TP_INVALID_PATTERN)
      if (match) {
        // The capture group is one of stop-loss / take-profit / trigger.
        // "trigger" doesn't disambiguate, so fall back to firing both toasts
        // (when both legs are present) to stay safe.
        const kind = match[1].toLowerCase()
        const mentionsSl = /stop/.test(kind)
        const mentionsTp = /take/.test(kind)
        const ambiguous = !mentionsSl && !mentionsTp
        if (slPrice !== null && (mentionsSl || ambiguous)) {
          perpsToasts.toastStopLossInvalid()
        }
        if (tpPrice !== null && (mentionsTp || ambiguous)) {
          perpsToasts.toastTakeProfitInvalid()
        }
      }
      const triggerOrderPriceKey = triggerOrderPriceErrorKey(msg)
      const errorMessage = triggerOrderPriceKey
        ? t(triggerOrderPriceKey)
        : SLIPPAGE_REJECTION_PATTERN.test(msg)
          ? SLIPPAGE_REJECTION_MESSAGE
          : error?.message || error?.toString() || t('perps.errors.order-failed')
      orderError.value = errorMessage
      const failPayload: PerpsTradeOrderFailPayload = {
        ...tradePayload,
        errorMessage: orderError.value,
        higherThanReasonablePrice: limitPriceOutOfTolerance.value,
      }
      void analytics.trackPerpsTradeOrderFailEvent(
        PerpsTradeOrderEvent.SUBMIT_FAIL,
        failPayload,
      )
      capturePerps(PERPS_FEATURE.ORDER, error, {
        title: 'PERPS: Order creation failed',
        extra: {
          market: fullMarketName.value,
          orderType: orderType.value,
          side: orderSide.value,
        },
      })
    } finally {
      isSubmitting.value = false
    }
  }

  // Track CANCEL when the confirm modal closes without a successful submit
  // (e.g. user hit Cancel or closed the dialog).
  watch(showConfirmModal, (open, prev) => {
    if (prev && !open) {
      if (justSubmittedOrder) {
        justSubmittedOrder = false
        return
      }
      void analytics.trackPerpsTradeOrderEvent(
        PerpsTradeOrderEvent.CLICKED_CANCEL,
        buildTradeOrderPayload(),
      )
    }
  })

  // NOTE(perps-toasts): Dedicated remove-stop-loss / remove-take-profit flows
  // are not yet wired in this composable. The SDK client today exposes
  // createOrder / cancelOrder / setLeverage only — SL/TP are created inline
  // via createOrder. When a remove-SL/TP endpoint is added, wire
  // toastStopLossRemoved / toastTakeProfitRemoved / toastFailedToRemoveSlTp
  // into those paths.

  // ── Lifecycle & watchers ───────────────────────────────────
  onMounted(() => {
    fetchLeverage()
    fetchMaxOrderSize()
  })

  watch(
    activePosition,
    pos => {
      if (pos) {
        orderSide.value = pos.direction === 'long' ? 'buy' : 'sell'
      }
    },
    { immediate: true },
  )

  // Sync the singleton to the position's leverage when the position appears
  // or its leverage changes. The activeMarket watcher already covers market
  // switches, but positions can arrive after that watcher runs, leaving the
  // singleton on its default. Comparing prev/current leverage prevents
  // routine positions polling from clobbering a leverage the user has staged
  // (e.g., via Change Leverage) but not yet applied through an add order.
  watch(
    () => activePosition.value,
    (pos, prev) => {
      if (pos && pos.leverage !== prev?.leverage) {
        const parsed = parseInt(pos.leverage)
        if (Number.isFinite(parsed) && parsed > 0) {
          leverage.value = Math.min(parsed, marketMaxLeverage.value)
        }
      }
    },
    { immediate: true },
  )

  watch(
    () => walletMenuStore.selectedTradeOrderSide,
    side => {
      if (side) {
        orderSide.value = side
        walletMenuStore.setSelectedTradeOrderSide(null)
      }
    },
  )

  watch(
    () => activeMarket.value,
    () => {
      inputAmount.value = ''
      sliderValue.value = 0
      maxOrderSize.value = null
      closeAmount.value = ''
      closeSliderValue.value = 0
      closeError.value = ''
      takeProfitPrice.value = null
      stopLossPrice.value = null
      // Reset the target price + re-apply the previously-selected pill against
      // the new market's currentPrice. Without this the absolute USD value
      // computed from the prior market (e.g. +10% of AAPL ~ $264) carried over
      // to the new token, even though the label reads "Target <new symbol>".
      const previousLimitPill = activeLimitPill.value
      limitPrice.value = ''
      activeLimitPill.value = null
      if (previousLimitPill !== null) {
        setLimitPricePct(previousLimitPill)
      }
      // Reset leverage to the new market's open-position leverage if there is
      // one, otherwise to its per-token max. Prevents callsites reading the
      // singleton (sidepanel / order modal / leverage dialog) from showing a
      // stale value carried over from the previous market until the async
      // fetchLeverage resolves.
      const pos = positions.value.find(p => p.market === fullMarketName.value)
      const parsedPos = pos ? parseInt(pos.leverage) : NaN
      leverage.value =
        Number.isFinite(parsedPos) && parsedPos > 0
          ? Math.min(parsedPos, marketMaxLeverage.value)
          : marketMaxLeverage.value
      fetchLeverage()
      fetchMaxOrderSize()
    },
  )

  // When markets list arrives, clamp the singleton to the active market's
  // per-token max so the default 20 doesn't exceed a 10x-capped market.
  watch(
    () => marketMaxLeverage.value,
    max => {
      if (leverage.value > max) leverage.value = max
    },
  )

  // Keep tempLeverage tracking the saved leverage while the modal is closed
  // so the order confirmation dialog displays the same value as the info
  // drawer when the user opens it without ever interacting with the modal.
  watch(
    () => leverage.value,
    val => {
      if (!showLeverageModal.value) tempLeverage.value = val
    },
  )

  // Close orders are market-only — switching into close mode forces market so
  // the (now hidden) order-type selector can't leave a stale 'limit' selection
  // that would route handleClosePosition() down the limit branch.
  watch(
    () => manageMode.value,
    mode => {
      if (mode === 'close' && orderType.value !== 'market') {
        orderType.value = 'market'
      }
    },
  )

  // When the active position disappears (full close) the close form has nothing
  // to act on; flip back to 'add' so reopening a position doesn't land in a
  // close UI that referenced the now-gone position.
  watch(
    () => activePosition.value,
    (pos, prev) => {
      if (prev && !pos && manageMode.value === 'close') {
        manageMode.value = 'add'
        closeAmount.value = ''
        closeSliderValue.value = 0
        closeError.value = ''
      }
    },
  )

  watch(
    () => token.value,
    () => {
      if (token.value) {
        fetchLeverage()
        fetchMaxOrderSize()
      }
    },
  )

  watch(
    () => markets.value,
    () => {
      if (markets.value.length && token.value) {
        fetchLeverage()
        fetchMaxOrderSize()
      }
    },
  )

  return {
    // Auth
    token,
    signIn,
    // Market info
    displaySymbol,
    currentPrice,
    priceChange,
    contracts,
    // Order form
    orderSide,
    orderSideButtons,
    orderType,
    inputAmount,
    leverage,
    effectiveLeverage,
    setStagedLeverage,
    sliderValue,
    positionSizeUsd,
    minOrderAmount,
    estimatedLiquidation,
    orderSize,
    availableMargin,
    setOrderSide,
    // Position
    activePosition,
    positionNotionalValue,
    positionPnl,
    positionRoe,
    manageMode,
    // Close
    closeAmount,
    closeSliderValue,
    closeDisabled,
    closeOrderSize,
    closeButtonLabel,
    closeError,
    isClosing,
    showCloseConfirmModal,
    isClosePillDisabled,
    setClosePercentage,
    onCloseSliderInput,
    confirmAndClosePosition,
    showCloseConfirmation,
    // Auto Close
    showAutoCloseModal,

    takeProfitPrice,
    stopLossPrice,
    takeProfitPct,
    stopLossPct,
    projectedProfit,
    projectedLoss,
    tempProjectedProfit,
    tempProjectedLoss,
    tempTakeProfitPrice,
    tempStopLossPrice,
    activeTpPill,
    activeSlPill,
    isTpSlLong,
    maxShortTakeProfitPct,
    openAutoCloseModal,
    setTakeProfitPct,
    setStopLossPct,
    clearTempTakeProfit,
    clearTempStopLoss,
    confirmAutoClose,
    hasAutoCloseEdits,
    clearTakeProfit,
    clearStopLoss,
    // Submit
    isSubmitting,
    submitDisabled,
    submitButtonLabel,
    limitPriceHasError,
    limitPriceOutOfTolerance,
    limitPricePrecisionError,
    marginPrecisionError,
    closeAmountPrecisionError,
    takeProfitErrorMessage,
    stopLossErrorMessage,
    quoteDecimals,
    newMarginRatio,
    orderError,
    showConfirmModal,
    showConfirmation,
    confirmAndSubmitOrder,
    // Slider
    setPercentage,
    onSliderInput,
    toggleOrderType,
    setOrderType,
    limitPrice,
    activeLimitPill,
    setLimitPricePct,
    // Market selector
    showMarketModal,
    marketSearch,
    marketFilter,
    marketSortValue,
    marketSortDirection,
    marketSortOptions,
    setMarketSort,
    marketFilterTabs,
    filteredMarketList,
    fullMarketName,
    getMarketDisplayName,
    getMarketLeverage,
    openTokenSelect,
    selectMarket,
    // Leverage
    showLeverageModal,
    tempLeverage,
    isSavingLeverage,
    isLoadingLeverage,
    leverageError,
    openLeverageModal,
    closeLeverageModal,
    saveLeverage,
    marketMaxLeverage,
  }
}
