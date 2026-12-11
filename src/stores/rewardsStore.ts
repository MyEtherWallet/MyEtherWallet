import { ref, computed, watch } from 'vue'
import { defineStore, storeToRefs } from 'pinia'
import { mainnet, bsc } from 'viem/chains'
import BigNumber from 'bignumber.js'
import type { components } from '@/mew_api/schemaRewards'
import Configs from '@/configs'
import i18n from '@/i18n'
import { ToastType } from '@/types/notification'
import { useWalletStore } from './walletStore'
import { useChainsStore } from './chainsStore'
import { useToastStore } from './toastStore'
import {
  useTradeOrdersStore,
  type SavedTradeOrder,
  type TradeRewardClaimState,
} from './tradeOrdersStore'
import { analytics, RewardsEvent } from '@/analytics'

type RewardsPool = components['schemas']['RewardsPool']
type Eligibility = components['schemas']['Eligibility']
type IneligibilityReason = components['schemas']['IneligibilityReason']
type Reward = components['schemas']['Reward']
type RewardStatus = components['schemas']['RewardStatus']
type RewardsNetwork = components['schemas']['Network']
type ClaimFailReason = components['schemas']['ClaimFailReason']
type ClaimError = components['schemas']['ClaimError']
type ApiError = components['schemas']['Error']
type GetAddressRewardsResponse =
  components['schemas']['GetAddressRewardsResponse']
type Rules = components['schemas']['Rules']
type Rule = components['schemas']['Rule']
type HoldAndTradeRule = components['schemas']['HoldAndTrade']

export type {
  Reward,
  RewardStatus,
  IneligibilityReason,
  ClaimFailReason,
  Rule,
  HoldAndTradeRule,
}

/**
 * Why a claim did not go through. Backend reasons come straight from
 * `ClaimFailReason`; the rest are client-side outcomes.
 */
export type TradeRewardClaimResult =
  | { ok: true; duplicate?: boolean }
  | {
      ok: false
      reason:
        | ClaimFailReason
        | 'UNSUPPORTED_NETWORK'
        | 'REQUEST_FAILED'
        | 'BEFORE_CAMPAIGN'
      /** True when the claim may be retried later (transport / 5xx, or held back on our own estimate). */
      retryable: boolean
    }

const REWARDS_BASE_URL = Configs.MEW_REWARDS_API_URL
const FALLBACK_RULES = Configs.MEW_REWARDS_FALLBACK_RULES
/**
 * Our own switch for the program (Configs.MEW_REWARDS_API_ENABLED). While it
 * is off nothing below reaches the rewards API: no rules, pool, eligibility
 * or reward lookups and no claims. Read on every call, not once at load.
 */
const isRewardsApiOn = () => Configs.MEW_REWARDS_API_ENABLED
const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
/** Units the hold duration is shown in, largest first. */
const HOLD_DURATION_UNITS = [
  ['rwaRewards.unit_week', 7 * DAY_MS],
  ['rwaRewards.unit_day', DAY_MS],
  ['rwaRewards.unit_hour', HOUR_MS],
] as const

/** Chains the rewards API pays out on, keyed by chain id. */
const REWARDS_NETWORK_BY_CHAIN_ID: Record<number, RewardsNetwork> = {
  [mainnet.id]: 'ETH',
  [bsc.id]: 'BSC',
}

export const rewardsNetworkForChain = (
  chainId: number | string,
): RewardsNetwork | null => REWARDS_NETWORK_BY_CHAIN_ID[Number(chainId)] ?? null

/** Reward statuses the backend will not move out of. */
const TERMINAL_REWARD_STATUSES: readonly RewardStatus[] = [
  'REWARDED',
  'REJECTED',
  'ERRORED',
  'EXPIRED',
  'FAILED',
  'REVOKED',
]
const isTerminalStatus = (status: RewardStatus) =>
  TERMINAL_REWARD_STATUSES.includes(status)

/** Claim rejections with their own copy; any other reason falls back to the backend's message. */
const TRANSLATED_CLAIM_REASONS: readonly ClaimFailReason[] = [
  'REWARD_EXPIRED',
  'MAKER_INELIGIBLE',
  'SPEND_TOO_LOW',
  'REWARDS_DEACTIVATED',
]

/**
 * `MAKER_INELIGIBLE` carries the address's eligibility reason in its message
 * ("... ineligible to receive rewards: NO_SNAPSHOTS"). These two mean the
 * wallet simply hasn't been indexed yet, so the claim is retried once it has.
 */
const TRANSIENT_INELIGIBILITY: readonly IneligibilityReason[] = [
  'NO_SNAPSHOTS',
  'SYNCING',
]

/**
 * Claim rejections that are the backend's own trouble (its order lookup
 * answered 5xx), not a verdict on the order: the claim stays retryable.
 */
const TRANSIENT_CLAIM_REASONS: readonly ClaimFailReason[] = [
  'ORDER_FUSION_5XX_ERROR',
]

/** `usdValue` on a saved order is rounded to the cent, so the exact spend can be this much above it. */
const SAVED_USD_ROUNDING = 0.005
/** A saved order's time is cut to the second, so the order can be this much newer. */
const SAVED_CREATED_AT_ROUNDING_MS = 1000
/** Rules fetched this recently are current enough to hold a claim back on. */
const RULES_FRESH_MS = MINUTE_MS

const CLAIM_RETRY_INTERVAL_MS = 60_000
/** ~15 minutes of automatic retries per order (wallet not indexed yet, API unreachable) before giving up. */
const CLAIM_RETRY_MAX_ATTEMPTS = 15
/** A retry gives up on its eligibility request well before the next retry is due. */
const CLAIM_RETRY_REQUEST_DEADLINE_MS = 30_000

/** Only a recently filled order is worth a late claim — anything older is expired server-side anyway. */
const LATE_CLAIM_WINDOW_MS = 3 * 24 * 60 * 60 * 1000

const POOL_POLL_INTERVAL_MS = 60_000
const REWARD_STATUS_POLL_INTERVAL_MS = 15_000
/** ~10 minutes of status polling after a claim; `fetchUserRewards` reconciles anything slower. */
const REWARD_STATUS_POLL_MAX_ATTEMPTS = 40

export class RewardsApiError extends Error {
  readonly status: number
  readonly body: unknown
  constructor(status: number, body: unknown, message: string) {
    super(message)
    this.name = 'RewardsApiError'
    this.status = status
    this.body = body
  }
}

const apiErrorMessage = (body: unknown): string | null => {
  const err = (body as Partial<ApiError> | null)?.error
  return err && typeof err.message === 'string' ? err.message : null
}

const claimFailReason = (body: unknown): ClaimFailReason | null => {
  const err = (body as Partial<ClaimError> | null)?.error
  return err && typeof err.reason === 'string' ? err.reason : null
}

/** The ineligibility reason a `MAKER_INELIGIBLE` claim error names, if any. */
const makerIneligibilityReason = (
  body: unknown,
): IneligibilityReason | null => {
  const message = apiErrorMessage(body) ?? ''
  const match = message.match(/:\s*([A-Z_]+)\s*$/)
  return (match?.[1] as IneligibilityReason | undefined) ?? null
}

const fetchRewards = async <T>(
  path: string,
  init: RequestInit = {},
): Promise<T> => {
  const url = path.startsWith('http') ? path : `${REWARDS_BASE_URL}${path}`
  const response = await fetch(url, {
    mode: 'cors',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init.headers ?? {}),
    },
  })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    throw new RewardsApiError(
      response.status,
      body,
      apiErrorMessage(body) ??
        `Rewards API request failed (${response.status})`,
    )
  }
  return body as T
}

export const useRewardsStore = defineStore('rewardsStore', () => {
  const walletStore = useWalletStore()
  const { walletAddress } = storeToRefs(walletStore)
  const chainsStore = useChainsStore()
  const { isBitcoinChain } = storeToRefs(chainsStore)
  const toastStore = useToastStore()
  const tradeOrdersStore = useTradeOrdersStore()

  const t = (key: string, params?: Record<string, unknown>) =>
    i18n.global.t(key, params ?? {})

  /** Whether this address is the wallet selected right now. */
  const isSelectedWallet = (address: string) =>
    walletAddress.value?.toLowerCase() === address.toLowerCase()

  /** ------------------------------------------------------------------
   * "Earned potential reward" badge
   *
   * Tracks addresses that just placed a qualifying trade so the badge shows
   * immediately, without waiting for the backend to process the claim.
   * ------------------------------------------------------------------ */
  const earnedPotentialRewardAddresses = ref<string[]>([])

  const earnedPotentialReward = computed(() => {
    if (isBitcoinChain.value) return false
    if (!walletAddress.value) return false
    return earnedPotentialRewardAddresses.value.includes(walletAddress.value)
  })

  const setEarnedPotentialReward = (earned: boolean) => {
    if (earned && walletAddress.value) {
      if (!earnedPotentialRewardAddresses.value.includes(walletAddress.value)) {
        earnedPotentialRewardAddresses.value.push(walletAddress.value)
      }
    } else {
      earnedPotentialRewardAddresses.value =
        earnedPotentialRewardAddresses.value.filter(
          a => a !== walletAddress.value,
        )
    }
  }

  const pool = ref<RewardsPool | null>(null)
  const rules = ref<Rules | null>(null)
  const eligibility = ref<Eligibility | null>(null)
  const rewards = ref<Reward[]>([])
  const isLoadingPool = ref(false)
  const isLoadingRules = ref(false)
  const isLoadingEligibility = ref(false)
  const isLoadingRewards = ref(false)
  const hadInitialLoad = ref(false)

  /** ------------------------------------------------------------------
   * Rules — the campaign parameters (minimum trade, maintained balance,
   * reward). Served by the backend; the config fallbacks only cover the
   * first paint and a failed fetch.
   * ------------------------------------------------------------------ */
  const activeRule = computed<Rule | null>(() => rules.value?.active ?? null)
  const holdAndTradeRule = computed<HoldAndTradeRule | null>(() =>
    activeRule.value?.type === 'HOLD_AND_TRADE' ? activeRule.value : null,
  )
  const campaignStartedAt = computed(() => activeRule.value?.startedAt ?? null)
  /** The same moment as a timestamp; null while no rule is loaded, or if it cannot be read. */
  const campaignStartedAtMs = computed(() => {
    const ms = Date.parse(campaignStartedAt.value ?? '')
    return Number.isNaN(ms) ? null : ms
  })

  /**
   * Minimum trade (USD) straight from the active rule, null until the rules
   * have loaded. Every gate uses this one: the fallback below is for copy only,
   * so a stale constant can never decide what gets claimed or checked.
   */
  const ruleMinSpendUsd = computed<number | null>(() => {
    const min = holdAndTradeRule.value?.minTradeAmountUsd
    return typeof min === 'number' && Number.isFinite(min) ? min : null
  })
  /** Minimum trade for display, with the config fallback until the rule lands. */
  const minSpendUsd = computed(
    () => ruleMinSpendUsd.value ?? FALLBACK_RULES.MIN_SPEND_USD,
  )
  /** Display form of the minimum trade, whole dollars. */
  const minSpendTrade = computed(() => Math.ceil(minSpendUsd.value).toString())
  const rewardAmount = computed(
    () =>
      holdAndTradeRule.value?.rewardAmountMain ?? FALLBACK_RULES.REWARD_AMOUNT,
  )
  const rewardAsset = computed(
    () => holdAndTradeRule.value?.rewardAsset ?? FALLBACK_RULES.REWARD_ASSET,
  )
  const minRwaBalanceUsd = computed(
    () =>
      holdAndTradeRule.value?.minMaintainedBalanceUsd ??
      FALLBACK_RULES.MIN_RWA_BALANCE_USD,
  )
  /** How long the balance must be held: the rule's, or the fallback when it has none that is a positive number. */
  const holdDurationMs = computed(() => {
    const ms = holdAndTradeRule.value?.minMaintainedBalanceDurationMs
    return ms != null && Number.isFinite(ms) && ms > 0
      ? ms
      : FALLBACK_RULES.HOLD_DURATION_DAYS * DAY_MS
  })
  /**
   * The hold in the largest unit it is a whole number of: "2 weeks",
   * "10 days", "36 hours", "90 minutes". A day and a half is never shown as
   * two days; only what is finer than a minute gets rounded.
   */
  const holdDurationLabel = computed(() => {
    const ms = holdDurationMs.value
    for (const [unit, size] of HOLD_DURATION_UNITS) {
      if (ms % size === 0) {
        const count = ms / size
        return `${count} ${i18n.global.t(unit, count)}`
      }
    }
    const minutes = Math.max(1, Math.round(ms / MINUTE_MS))
    return `${minutes} ${i18n.global.t('rwaRewards.unit_minute', minutes)}`
  })

  let rulesFetchedAt = 0

  /** Resolves true when the rules were fetched just now, false when they could not be. */
  const fetchRules = async (): Promise<boolean> => {
    if (!isRewardsApiOn()) return false
    isLoadingRules.value = true
    try {
      rules.value = await fetchRewards<Rules>(Configs.MEW_REWARDS_RULES_URL)
      rulesFetchedAt = Date.now()
      return true
    } catch (error) {
      console.error('Failed to fetch reward rules:', error)
      return false
    } finally {
      isLoadingRules.value = false
    }
  }

  /**
   * True when the rules in memory are the backend's current ones, fetching
   * them first unless that was done a moment ago. A pass over several orders
   * asks once, not once per order.
   */
  const hasFreshRules = async () =>
    Date.now() - rulesFetchedAt < RULES_FRESH_MS || (await fetchRules())

  /** ------------------------------------------------------------------
   * Pool — one global counter for the campaign (`total` / `remaining`).
   * ------------------------------------------------------------------ */
  const toCount = (value: string | number | undefined): number | null => {
    if (value == null) return null
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }

  const tradeTotal = computed(() => toCount(pool.value?.total))
  const tradeRemainingCount = computed(() => toCount(pool.value?.remaining))
  const tradeRemainingPct = computed(() => {
    const total = tradeTotal.value
    const remaining = tradeRemainingCount.value
    if (!total || remaining == null) return 100
    return Math.round((remaining / total) * 100)
  })
  const isPoolOpen = computed(() => (tradeRemainingCount.value ?? 0) > 0)

  const fetchPool = async () => {
    if (!isRewardsApiOn()) return
    if (isBitcoinChain.value) return
    isLoadingPool.value = true
    try {
      pool.value = await fetchRewards<RewardsPool>('/v1/rewards/pool')
    } catch (error) {
      console.error('Failed to fetch reward pool status:', error)
    } finally {
      isLoadingPool.value = false
    }
  }

  /** Keep the "rewards left" counter fresh while there is anything left to show. */
  let poolPollInterval: ReturnType<typeof setInterval> | null = null

  const stopPoolPoll = () => {
    if (poolPollInterval) {
      clearInterval(poolPollInterval)
      poolPollInterval = null
    }
  }

  const startPoolPoll = () => {
    stopPoolPoll()
    if (!isPoolOpen.value) return
    poolPollInterval = setInterval(async () => {
      await fetchPool()
      if (!isPoolOpen.value) {
        stopPoolPoll()
        fetchEligibility()
      }
    }, POOL_POLL_INTERVAL_MS)
  }

  /** ------------------------------------------------------------------
   * Eligibility — a single verdict for the address plus reason codes.
   * ------------------------------------------------------------------ */
  const eligibilityReasons = computed<IneligibilityReason[]>(
    () => eligibility.value?.reasons ?? [],
  )
  const hasReason = (reason: IneligibilityReason) =>
    eligibilityReasons.value.includes(reason)

  const isEligible = computed(() => eligibility.value?.eligible ?? false)
  /** This wallet already got its one reward for the campaign. */
  const tradeClaimed = computed(() => hasReason('ALREADY_GRANTED'))
  /** The campaign budget is spent. */
  const tradeNoRewards = computed(
    () =>
      hasReason('ALL_REWARDS_GRANTED') ||
      (pool.value !== null && !isPoolOpen.value),
  )
  /**
   * Rewards are off: switched off on our side (there is then no backend to
   * ask), or by the backend — by rule, by pool, or per address.
   */
  const isRewardsPaused = computed(
    () =>
      !isRewardsApiOn() ||
      hasReason('DEACTIVATED') ||
      activeRule.value?.type === 'DEACTIVATED' ||
      pool.value?.type === 'DEACTIVATED',
  )
  /** The address's balance history is still being indexed; eligibility is not known yet. */
  const isSyncing = computed(
    () => hasReason('NO_SNAPSHOTS') || hasReason('SYNCING'),
  )
  /** Below the minimum holding the campaign requires. */
  const isBalanceTooLow = computed(
    () => hasReason('NO_BALANCE') || hasReason('BALANCE_TOO_LOW'),
  )
  const isBanned = computed(() => hasReason('BLOCKLISTED'))

  /**
   * Eligibility and the rewards list belong to the selected wallet. Each
   * request takes a number; only the latest one may write its answer to what
   * is shown or lower the loading flag, so a response for a wallet that is no
   * longer selected (or one overtaken by a later refresh) never shows.
   */
  let eligibilityRequest = 0
  let rewardsRequest = 0

  /**
   * Resolves with the answer to its own request, for the wallet selected when
   * it was called: null only when that request failed or ran past
   * `deadlineMs`. Another request starting meanwhile takes over what is
   * shown, never this answer, so a caller that acts on it checks for itself
   * that the wallet it asked about is still the selected one.
   */
  const fetchEligibility = async (
    deadlineMs?: number,
  ): Promise<Eligibility | null> => {
    if (!isRewardsApiOn()) return null
    const address = walletAddress.value
    if (!address || isBitcoinChain.value) return null
    const request = ++eligibilityRequest
    isLoadingEligibility.value = true
    const controller = new AbortController()
    const deadline = deadlineMs
      ? setTimeout(() => controller.abort(), deadlineMs)
      : undefined
    try {
      const result = await fetchRewards<Eligibility>(
        `/v1/addresses/${address}/eligibility`,
        { signal: controller.signal },
      )
      if (request === eligibilityRequest) {
        eligibility.value = result
        analytics.setUserProperties({
          canClaimRewards: result.eligible,
          canClaimTrade: result.eligible,
        })
      }
      return result
    } catch (error) {
      console.error('Failed to fetch reward eligibility:', error)
      return null
    } finally {
      clearTimeout(deadline)
      if (request === eligibilityRequest) isLoadingEligibility.value = false
    }
  }

  const canClaimTradeReward = computed(() => {
    if (isBitcoinChain.value) return false
    return isEligible.value
  })
  const canClaimReward = canClaimTradeReward

  /**
   * Whether a trade by this maker can earn, going by the verdict already
   * held: nothing is requested. Only the selected wallet has one, so for any
   * other address the answer is no.
   */
  const canClaimTradeRewardFor = (maker: string) =>
    isSelectedWallet(maker) && canClaimTradeReward.value

  /**
   * Called right after a trade order is submitted, with the wallet that made
   * it: refresh eligibility and, if that wallet can still earn, flag the badge
   * straight away rather than waiting for the claim to be processed.
   *
   * The verdict and the badge are the selected wallet's. A maker that is no
   * longer selected (the wallet changed while the order was being signed) has
   * nothing to refresh or flag, and the wallet selected now did not make this
   * trade.
   */
  const checkAvailabilityAfterTransaction = async (maker: string) => {
    if (!isSelectedWallet(maker)) return false
    const verdict = await fetchEligibility()
    if (!verdict?.eligible) return false
    if (!isSelectedWallet(maker) || isBitcoinChain.value) return false
    setEarnedPotentialReward(true)
    return true
  }

  /** ------------------------------------------------------------------
   * User rewards
   * ------------------------------------------------------------------ */
  const hasRewards = computed(() => rewards.value.length > 0)
  const pendingRewards = computed(() =>
    rewards.value.filter(r => !isTerminalStatus(r.status)),
  )
  const rewardedRewards = computed(() =>
    rewards.value.filter(r => r.status === 'REWARDED'),
  )

  const fetchUserRewards = async () => {
    if (!isRewardsApiOn()) return
    const address = walletAddress.value
    if (!address || isBitcoinChain.value) return
    const request = ++rewardsRequest
    isLoadingRewards.value = true
    try {
      const result = await fetchRewards<GetAddressRewardsResponse>(
        `/v1/addresses/${address}/rewards?limit=10`,
      )
      if (request !== rewardsRequest) return
      rewards.value = result.items
      // The list is this wallet's and fresh: settle the claims it shows as
      // paid or refused. A claim is saved as settled before its payout is
      // announced or anything is refetched, so the refresh that follows finds
      // nothing left to announce.
      checkRewards()
    } catch (error) {
      console.error('Failed to fetch user rewards:', error)
    } finally {
      if (request === rewardsRequest) isLoadingRewards.value = false
    }
  }

  const fetchRewardByOrder = async (
    orderHash: string,
  ): Promise<Reward | null> => {
    if (!isRewardsApiOn()) return null
    try {
      return await fetchRewards<Reward>(`/v1/rewards/orders/${orderHash}`)
    } catch (error) {
      if (error instanceof RewardsApiError && error.status === 404) return null
      console.error('Failed to fetch reward for order:', error)
      return null
    }
  }

  /** ------------------------------------------------------------------
   * Claims
   *
   * A reward is requested per filled 1inch order. The backend validates the
   * order, the spend and the maker, then pays out asynchronously; the claim
   * state is persisted on the saved order so it survives reloads.
   * ------------------------------------------------------------------ */
  type ClaimedOrder = Pick<SavedTradeOrder, 'hash' | 'fromAddress'>

  /**
   * Toasts, the badge, eligibility and the polls all speak for the selected
   * wallet. A claim can outlive that selection (its POST was in flight when
   * the user switched), so every such step asks this first. What is saved on
   * the order does not: it goes by the order's own maker.
   */
  const isMakerActive = (order: Pick<SavedTradeOrder, 'fromAddress'>) =>
    isSelectedWallet(order.fromAddress)

  /** The order as saved now; a caller's copy may predate a claim made since. */
  const savedOrder = (order: ClaimedOrder) =>
    tradeOrdersStore
      .getOrdersByAddress(order.fromAddress)
      .find(o => o.hash === order.hash)

  /**
   * Saves the claim on the order. `rewarded` and `rejected` are final: an
   * answer that lands later (a second POST's 409, a poll already in flight)
   * never rewrites them. Returns false when nothing was written.
   */
  const setClaimState = (
    order: ClaimedOrder,
    state: Omit<TradeRewardClaimState, 'updatedAt'>,
  ): boolean => {
    const saved = savedOrder(order)?.tradeRewardClaim?.status
    if (saved === 'rewarded' || saved === 'rejected') return false
    tradeOrdersStore.updateOrder(order.fromAddress, order.hash, {
      tradeRewardClaim: { ...state, updatedAt: Date.now() },
    })
    return true
  }

  const claimReasonText = (reason: ClaimFailReason, fallback: string | null) =>
    TRANSLATED_CLAIM_REASONS.includes(reason)
      ? t(`rewards.claim_reason.${reason}`)
      : (fallback ?? undefined)

  /**
   * Re-attempt a claim that failed for a reason that passes: the wallet not
   * indexed yet, or the rewards API (or the order lookup behind it) not
   * answering. Each minute the maker's eligibility is asked for again; an
   * answer shows the API is back and says whether the wallet is still
   * syncing, and once it is not the claim is posted again from the order's
   * saved state.
   *
   * Bounded per order, across re-schedules: when the attempts are used up the
   * claim stays `failed`, and the user can ask for it again.
   * An attempt is counted, and the count checked, before its request goes
   * out; a request has a deadline, and the next one waits for it to end.
   */
  const claimRetryTimers = new Map<string, ReturnType<typeof setInterval>>()
  const claimRetryAttempts = new Map<string, number>()

  const stopClaimRetry = (orderHash: string) => {
    const timer = claimRetryTimers.get(orderHash)
    if (timer) {
      clearInterval(timer)
      claimRetryTimers.delete(orderHash)
    }
  }

  const scheduleClaimRetry = (order: ClaimedOrder) => {
    if (claimRetryTimers.has(order.hash)) return
    const attemptsMade = () => claimRetryAttempts.get(order.hash) ?? 0
    if (attemptsMade() >= CLAIM_RETRY_MAX_ATTEMPTS) return
    // Eligibility is only fetched for the active wallet, so the retry is only
    // meaningful while that wallet is the order's maker. Once the address
    // changes the failed claim stays on the order, claimable again when the
    // maker is selected.
    let isAsking = false
    const timer = setInterval(async () => {
      if (isAsking) return
      if (!isMakerActive(order) || attemptsMade() >= CLAIM_RETRY_MAX_ATTEMPTS) {
        stopClaimRetry(order.hash)
        return
      }
      const attempts = attemptsMade() + 1
      claimRetryAttempts.set(order.hash, attempts)
      isAsking = true
      const verdict = await fetchEligibility(CLAIM_RETRY_REQUEST_DEADLINE_MS)
      isAsking = false
      // The wallet may have switched while the fetch was in flight: the timer
      // is gone, and nothing fetched since describes this maker.
      if (claimRetryTimers.get(order.hash) !== timer || !isMakerActive(order))
        return
      // Goes by the answer to its own request only. Without one (the request
      // failed) there is nothing to act on, the same as a wallet still syncing.
      const mustWait =
        !verdict ||
        verdict.reasons.some(r => TRANSIENT_INELIGIBILITY.includes(r))
      if (mustWait && attempts < CLAIM_RETRY_MAX_ATTEMPTS) return
      stopClaimRetry(order.hash)
      if (mustWait) return
      const current = savedOrder(order)
      if (current) await claimTradeReward(current)
    }, CLAIM_RETRY_INTERVAL_MS)
    claimRetryTimers.set(order.hash, timer)
  }

  const onRewarded = (order: ClaimedOrder) => {
    // Settled once: a list refresh and a status poll can both report the same
    // payout, and only the first one announces it.
    if (!setClaimState(order, { status: 'rewarded' })) return
    toastStore.addToastMessage({
      text: t('rewards.congratulations'),
      textSecondary: t('rewards.you_received_reward'),
      type: ToastType.Success,
    })
    analytics.trackRewardsEvent(RewardsEvent.REWARD_EARNED, { type: 'trade' })
    analytics.setUserProperties({
      canClaimRewards: false,
      canClaimTrade: false,
    })
    setEarnedPotentialReward(false)
    fetchEligibility()
    fetchUserRewards()
  }

  const onClaimSettled = (order: ClaimedOrder, status: RewardStatus) => {
    if (status === 'REWARDED') {
      onRewarded(order)
      return
    }
    if (!setClaimState(order, { status: 'rejected', reason: status })) return
    setEarnedPotentialReward(false)
    fetchEligibility()
  }

  /**
   * When the order service says the order was created, in seconds: saved from
   * a status answer, so a browser clock that was off cannot misdate the order.
   * Null for an order saved without one, or with one that cannot be read.
   */
  const serverCreatedAt = (order: Pick<SavedTradeOrder, 'serverCreatedAt'>) => {
    const { serverCreatedAt: seconds } = order
    return typeof seconds === 'number' &&
      Number.isFinite(seconds) &&
      seconds > 0
      ? seconds
      : null
  }

  /**
   * Two kinds of trade are not expected to earn: one placed before the
   * campaign started, and one under the campaign minimum. Both checks go by
   * what we saved on the order (when it was placed, and the amount at the
   * price shown then) against the rule in memory, and answer false while no
   * rule is loaded:
   * - the start is compared with the order service's creation time when a
   *   status answer brought one, so a browser clock that is off cannot keep a
   *   real claim back. An order saved as filled before that time was kept has
   *   only our own.
   * - the saved amount must be short even at the top of its rounding. An
   *   order saved without a USD value is never short.
   */
  const isBeforeCampaign = (
    order: Pick<SavedTradeOrder, 'createdAt' | 'serverCreatedAt'>,
  ) => {
    const start = campaignStartedAtMs.value
    if (start === null) return false
    const placedAt = serverCreatedAt(order) ?? order.createdAt
    return placedAt * 1000 + SAVED_CREATED_AT_ROUNDING_MS <= start
  }
  const isUnderRuleMin = (order: Pick<SavedTradeOrder, 'usdValue'>) => {
    const min = ruleMinSpendUsd.value
    if (min === null || order.usdValue == null) return false
    return BigNumber(order.usdValue).plus(SAVED_USD_ROUNDING).lte(min)
  }

  /** Follow a requested claim until the backend settles it. */
  const rewardStatusPolls = new Map<string, ReturnType<typeof setInterval>>()

  const stopRewardStatusPoll = (orderHash: string) => {
    const timer = rewardStatusPolls.get(orderHash)
    if (timer) {
      clearInterval(timer)
      rewardStatusPolls.delete(orderHash)
    }
  }

  const startRewardStatusPoll = (order: ClaimedOrder) => {
    if (rewardStatusPolls.has(order.hash)) return
    let attempts = 0
    const timer = setInterval(async () => {
      attempts += 1
      const reward = await fetchRewardByOrder(order.hash)
      // While that was in flight the poll may have been stopped (the wallet
      // changed, or a list refresh settled the claim): its answer is then no
      // longer this poll's to act on.
      if (rewardStatusPolls.get(order.hash) !== timer) return
      if (
        !isMakerActive(order) ||
        savedOrder(order)?.tradeRewardClaim?.status !== 'requested'
      ) {
        stopRewardStatusPoll(order.hash)
        return
      }
      if (reward && isTerminalStatus(reward.status)) {
        stopRewardStatusPoll(order.hash)
        onClaimSettled(order, reward.status)
        return
      }
      if (attempts >= REWARD_STATUS_POLL_MAX_ATTEMPTS) {
        stopRewardStatusPoll(order.hash)
      }
    }, REWARD_STATUS_POLL_INTERVAL_MS)
    rewardStatusPolls.set(order.hash, timer)
  }

  const claimTradeReward = async (
    order: SavedTradeOrder,
  ): Promise<TradeRewardClaimResult> => {
    // Switched off on our side: nothing is posted and the order keeps no
    // verdict, so it can still be claimed (inside the late-claim window)
    // once the switch is back on.
    if (!isRewardsApiOn())
      return { ok: false, reason: 'REWARDS_DEACTIVATED', retryable: true }
    const existing =
      savedOrder(order)?.tradeRewardClaim ?? order.tradeRewardClaim
    if (existing && existing.status !== 'failed') {
      if (existing.status === 'requested' && isMakerActive(order))
        startRewardStatusPoll(order)
      return existing.status === 'rejected'
        ? {
            ok: false,
            reason: (existing.reason as ClaimFailReason) ?? 'REQUEST_FAILED',
            retryable: false,
          }
        : { ok: true, duplicate: true }
    }

    // A trade placed before the campaign started, or under its minimum, is
    // not expected to earn, so the backend is not asked about it. The figures
    // behind both checks are ours, not the backend's, so they only hold the
    // claim back: no verdict is saved on the order, nothing is shown, and a
    // later look at the order decides again. A claim is held back only
    // against the served rule, never the config fallback, and against current
    // rules: the ones in memory may be hours old. If they cannot be fetched
    // the order is sent and the backend decides.
    if (
      campaignStartedAtMs.value === null ||
      ruleMinSpendUsd.value === null ||
      isBeforeCampaign(order) ||
      isUnderRuleMin(order)
    ) {
      if (await hasFreshRules()) {
        if (isBeforeCampaign(order))
          return { ok: false, reason: 'BEFORE_CAMPAIGN', retryable: false }
        if (isUnderRuleMin(order))
          return { ok: false, reason: 'SPEND_TOO_LOW', retryable: true }
      }
    }

    const network = rewardsNetworkForChain(order.chainId)
    if (!network) {
      setClaimState(order, {
        status: 'rejected',
        reason: 'UNSUPPORTED_NETWORK',
      })
      return { ok: false, reason: 'UNSUPPORTED_NETWORK', retryable: false }
    }

    try {
      await fetchRewards(
        `/v1/rewards/networks/${network}/orders/${order.hash}`,
        {
          method: 'POST',
        },
      )
    } catch (error) {
      // Another POST for this order was accepted while this one was out (a
      // retry and a click can both ask, and so can another tab). The
      // claim is in, and from here only its reward status settles it: this
      // refusal or failure changes nothing.
      if (savedOrder(order)?.tradeRewardClaim?.status === 'requested') {
        if (isMakerActive(order)) startRewardStatusPoll(order)
        return { ok: true, duplicate: true }
      }
      if (error instanceof RewardsApiError) {
        // Already claimed (another tab or device): treat as ours and follow
        // it, unless it has settled in the meantime.
        if (error.status === 409) {
          if (
            setClaimState(order, { status: 'requested' }) &&
            isMakerActive(order)
          )
            startRewardStatusPoll(order)
          return { ok: true, duplicate: true }
        }
        if (error.status === 422) {
          const reason = claimFailReason(error.body) ?? 'ORDER_INVALID_DATA'
          const ineligibility =
            reason === 'MAKER_INELIGIBLE'
              ? makerIneligibilityReason(error.body)
              : null
          const isWalletSyncing =
            !!ineligibility && TRANSIENT_INELIGIBILITY.includes(ineligibility)

          // Not a verdict yet: the wallet's balance history is still being
          // indexed, or the backend could not look the order up. Keep the
          // claim retryable and come back to it.
          if (isWalletSyncing || TRANSIENT_CLAIM_REASONS.includes(reason)) {
            setClaimState(order, {
              status: 'failed',
              reason: ineligibility ? `${reason}:${ineligibility}` : reason,
            })
            if (isMakerActive(order)) {
              if (isWalletSyncing) {
                toastStore.addToastMessage({
                  text: t('rewards.claim_pending_sync'),
                  textSecondary: t('rewards.claim_reason.MAKER_SYNCING'),
                  type: ToastType.Info,
                })
                fetchEligibility()
              }
              scheduleClaimRetry(order)
            }
            return { ok: false, reason, retryable: true }
          }

          setClaimState(order, {
            status: 'rejected',
            reason: ineligibility ? `${reason}:${ineligibility}` : reason,
          })
          if (isMakerActive(order)) {
            setEarnedPotentialReward(false)
            toastStore.addToastMessage({
              text: t('rewards.claim_rejected'),
              textSecondary: claimReasonText(
                reason,
                apiErrorMessage(error.body),
              ),
              type: ToastType.Info,
            })
            fetchEligibility()
          }
          return { ok: false, reason, retryable: false }
        }
      }
      console.error('Failed to claim trade reward:', error)
      setClaimState(order, { status: 'failed' })
      // No answer at all, or the server's own failure: that passes, so come
      // back to it while this wallet stays selected. After any other refusal
      // the claim waits for the user to ask again.
      const mayPass =
        !(error instanceof RewardsApiError) ||
        error.status >= 500 ||
        error.status === 429
      if (mayPass && isMakerActive(order)) scheduleClaimRetry(order)
      return { ok: false, reason: 'REQUEST_FAILED', retryable: true }
    }

    // The claim is in. If it settled while this POST was in flight (another
    // claim for the same order got there first) there is nothing to add.
    if (!setClaimState(order, { status: 'requested' }))
      return { ok: true, duplicate: true }
    if (isMakerActive(order)) {
      toastStore.addToastMessage({
        text: t('rewards.claim_requested'),
        type: ToastType.Success,
      })
      startRewardStatusPoll(order)
    }
    fetchPool()
    return { ok: true }
  }

  /**
   * The address's filled orders recent enough for a claim; anything older is
   * expired server-side anyway.
   *
   * An order is recent when either of its times is: the order service's, or
   * the one this browser saved. The cutoff is this browser's clock, so the
   * saved time is the like-for-like one while that clock is steadily off; the
   * order service's keeps an order in that was saved under a clock which has
   * been put right since.
   */
  const recentFilledOrders = (address: string) => {
    const cutoff = Date.now() - LATE_CLAIM_WINDOW_MS
    return tradeOrdersStore
      .getOrdersByAddress(address)
      .filter(
        o =>
          o.status === 'filled' &&
          Math.max(o.createdAt, serverCreatedAt(o) ?? 0) * 1000 >= cutoff,
      )
  }

  /**
   * The selected wallet's trades a reward can be asked for now, newest first.
   * Nothing is ever asked for on the user's behalf: a filled trade waits here
   * until `claimTradeRewards` is called for it, from a Claim button.
   *
   * A trade is listed when it filled recently, has no claim yet (or one that
   * failed for now), is on a chain rewards are paid on, and is not held back
   * by the rule in memory (see `isBeforeCampaign`). The wallet has to be
   * eligible, with rewards running and some left. While one of its claims is
   * waiting for the backend nothing is listed: a wallet earns once, so the
   * next claim waits for that answer.
   *
   * The age of an order is read when the list is worked out, which happens
   * again whenever an order, the wallet, its verdict or the rules change.
   */
  const claimableTradeOrders = computed<SavedTradeOrder[]>(() => {
    const address = walletAddress.value
    if (!isRewardsApiOn() || !address) return []
    if (!canClaimTradeReward.value) return []
    if (isRewardsPaused.value || tradeNoRewards.value) return []
    const recent = recentFilledOrders(address)
    if (recent.some(o => o.tradeRewardClaim?.status === 'requested')) return []
    return recent
      .filter(
        o =>
          (!o.tradeRewardClaim || o.tradeRewardClaim.status === 'failed') &&
          rewardsNetworkForChain(o.chainId) !== null &&
          !isBeforeCampaign(o) &&
          !isUnderRuleMin(o),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
  })
  const hasClaimableTradeReward = computed(
    () => claimableTradeOrders.value.length > 0,
  )

  /** The wallet a click's claims are being posted for, while they are. */
  const claimingFor = ref<string | null>(null)
  const isClaimingTradeReward = computed(
    () => claimingFor.value !== null && isSelectedWallet(claimingFor.value),
  )

  /**
   * The Claim button: asks for the selected wallet's reward. Resolves true
   * once a claim is in.
   *
   * The claimable trades are tried newest first and the pass ends with the
   * first claim the backend takes, since a wallet earns once. A refusal that
   * is about the one order moves on to the next; one that the next order
   * would meet as well (no answer, the wallet, the program) ends the pass.
   * `claimTradeReward` says what happened in every case but one: when the
   * backend could not be reached or could not look the order up, which is
   * said here, because the user asked and would otherwise see nothing.
   */
  const claimTradeRewards = async (): Promise<boolean> => {
    const address = walletAddress.value
    if (!address || isClaimingTradeReward.value) return false
    const orders = claimableTradeOrders.value
    if (orders.length === 0) return false
    claimingFor.value = address
    try {
      for (const order of orders) {
        const result = await claimTradeReward(order)
        if (result.ok) return true
        if (!isMakerActive(order)) return false
        const { reason } = result
        if (
          reason === 'REQUEST_FAILED' ||
          TRANSIENT_CLAIM_REASONS.some(transient => transient === reason)
        ) {
          toastStore.addToastMessage({
            text: t('rwaRewards.claim_errors.generic'),
            type: ToastType.Error,
          })
          return false
        }
        if (reason === 'MAKER_INELIGIBLE' || reason === 'REWARDS_DEACTIVATED')
          return false
      }
      return false
    } finally {
      if (claimingFor.value === address) claimingFor.value = null
    }
  }

  /**
   * Picks the selected wallet's claims that are waiting for the backend back
   * up: switching wallets (or a reload) stops their status polls, and this
   * restarts them, so the payout is still noticed. Nothing is posted.
   */
  const followRequestedClaims = (address: string) => {
    if (!isRewardsApiOn() || isBitcoinChain.value) return
    if (!isSelectedWallet(address)) return
    recentFilledOrders(address)
      .filter(o => o.tradeRewardClaim?.status === 'requested')
      .forEach(startRewardStatusPoll)
  }

  /**
   * Reconcile the backend's reward list with the claims we hold: a payout that
   * landed while the status poll was not running still gets its toast and
   * analytics once, and anything the backend settled against us is recorded.
   */
  const checkRewards = () => {
    if (!walletAddress.value) return
    const byHash = new Map(rewards.value.map(r => [r.orderHash, r]))
    tradeOrdersStore
      .getOrdersByAddress(walletAddress.value)
      .filter(o => o.tradeRewardClaim?.status === 'requested')
      .forEach(order => {
        const reward = byHash.get(order.hash.toLowerCase())
        if (!reward || !isTerminalStatus(reward.status)) return
        stopRewardStatusPoll(order.hash)
        onClaimSettled(order, reward.status)
      })

    if (tradeClaimed.value) {
      analytics.setUserProperties({ canClaimRewards: false })
    }
  }

  /** Watch wallet address changes and refetch */
  watch(walletAddress, newAddress => {
    rewardStatusPolls.forEach((_, hash) => stopRewardStatusPoll(hash))
    claimRetryTimers.forEach((_, hash) => stopClaimRetry(hash))
    // Eligibility and the rewards list were the previous wallet's: drop them,
    // and disown whatever is still in flight for it, so the wallet selected
    // now is never shown, or gated by, another wallet's answers.
    eligibilityRequest++
    rewardsRequest++
    eligibility.value = null
    rewards.value = []
    isLoadingEligibility.value = false
    isLoadingRewards.value = false
    if (newAddress && !isBitcoinChain.value) {
      fetchEligibility()
      fetchUserRewards()
      followRequestedClaims(newAddress)
    }
  })

  // A verdict against the wallet clears its badge. No verdict (nothing loaded
  // yet, or just dropped for a newly selected wallet) says nothing about it.
  watch(eligibility, verdict => {
    if (verdict && !verdict.eligible) setEarnedPotentialReward(false)
  })

  const fetchAll = async () => {
    await Promise.all([
      fetchRules(),
      fetchPool(),
      fetchEligibility(),
      fetchUserRewards(),
    ])
    hadInitialLoad.value = true
    checkRewards()
    startPoolPoll()
  }

  const isLoading = computed(
    () =>
      isLoadingEligibility.value ||
      isLoadingRewards.value ||
      isLoadingPool.value ||
      isLoadingRules.value,
  )

  return {
    // Rules
    rules,
    activeRule,
    holdAndTradeRule,
    campaignStartedAt,
    ruleMinSpendUsd,
    minSpendUsd,
    minSpendTrade,
    rewardAmount,
    rewardAsset,
    minRwaBalanceUsd,
    holdDurationMs,
    holdDurationLabel,
    isLoadingRules,
    fetchRules,
    // Pool
    pool,
    isPoolOpen,
    tradeTotal,
    tradeRemainingCount,
    tradeRemainingPct,
    isLoadingPool,
    fetchPool,
    // Eligibility
    eligibility,
    eligibilityReasons,
    isEligible,
    tradeClaimed,
    tradeNoRewards,
    isRewardsPaused,
    isSyncing,
    isBalanceTooLow,
    isBanned,
    isLoadingEligibility,
    fetchEligibility,
    checkAvailabilityAfterTransaction,
    canClaimReward,
    canClaimTradeReward,
    canClaimTradeRewardFor,
    // User rewards
    rewards,
    hasRewards,
    pendingRewards,
    rewardedRewards,
    isLoadingRewards,
    fetchUserRewards,
    fetchRewardByOrder,
    checkRewards,
    // Claims
    claimTradeReward,
    claimableTradeOrders,
    hasClaimableTradeReward,
    isClaimingTradeReward,
    claimTradeRewards,
    followRequestedClaims,
    // Earned Potential Reward badge
    earnedPotentialRewardAddresses,
    earnedPotentialReward,
    setEarnedPotentialReward,
    // Other
    fetchAll,
    isLoading,
    hadInitialLoad,
  }
})
