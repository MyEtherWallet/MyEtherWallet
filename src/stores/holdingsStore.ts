import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useStorage } from '@vueuse/core'
import { safeLocalStorage } from '@/utils/safeStorage'
import BigNumber from 'bignumber.js'
import configs from '@/configs'
import i18n from '@/i18n'
import { analytics, HoldRewardsClaimEvent } from '@/analytics'
import { ToastType } from '@/types/notification'
import { reportModuleError } from '@/utils/reportModuleError'
import { SENTRY_MODULE_TAGS } from '@/sentry/constants'
import {
  parseRwaDuration,
  type RwaAccessBlock,
  type RwaBuckets,
  type RwaClaimErrorKey,
  type RwaClaimPayload,
  type RwaClaimResponse,
  type RwaClaimResult,
  type RwaDuration,
  type RwaInfoResponse,
  type RwaRewardDenomination,
  type RwaRewardItem,
  type RwaRound2State,
  type RwaRound2Summary,
  type RwaSeasonInfo,
  type RwaStatus,
} from '@/mew_api/schemaRwaRewards'
import {
  DURATION_UNIT_KEYS,
  UNIT_MS,
  holdChipCount,
} from '@/modules/rwa_rewards/common/holdChip'
import { useWalletStore } from './walletStore'
import { useToastStore } from './toastStore'
import { useTradeOrdersStore } from './tradeOrdersStore'

const BASE = configs.RWA_REWARDS_API
const POLL_INTERVAL = 30_000

// A registered buy shows up in `pending` roughly this long after its order
// fills. The regular poll covers anything slower.
const FILL_REFRESH_DELAY_MS = 10_000

// Waits before `/register` is asked again when it did not answer. The server
// gives an order 15 minutes from the call to fill, so a call that lands a few
// seconds late still counts.
const REGISTER_RETRY_DELAYS_MS = [2_000, 5_000, 15_000]
// How long one `/register` request may stay unanswered before it counts as a
// failure. Four of them and the waits above come to 54 seconds, so a buy that
// cannot be registered is still given up on, and reported, inside a minute.
const REGISTER_REQUEST_DEADLINE_MS = 8_000

// The web wallet always claims from the `web` platform (no device-integrity gating).
const PLATFORM = 'web'

/**
 * Placeholder for the qualification threshold shown before `/info` resolves. The
 * server's `qualification_value` is authoritative the moment it arrives; this only
 * keeps the offer copy from rendering a bare '$'. Keep it in step with the campaign.
 */
const DEFAULT_QUALIFICATION_USD = '250'

/**
 * Season rules shown before `/info` resolves, or when the season block carries
 * no usable `hold` or `claim_window`. The server's values replace them the
 * moment they arrive; these only keep the first paint from reading "undefined".
 * Countdowns always use the entry's own timestamps instead.
 */
const DEFAULT_HOLD: RwaDuration = { amount: 21, unit: 'days' }
const DEFAULT_CLAIM_WINDOW: RwaDuration = { amount: 14, unit: 'days' }

/** "21 days", "5 minutes": the amount and its unit, pluralised per locale. */
const formatDuration = ({ amount, unit }: RwaDuration) =>
  `${amount} ${i18n.global.t(DURATION_UNIT_KEYS[unit], amount)}`

// `setTimeout` takes a signed 32-bit delay; anything longer fires at once.
const MAX_TIMER_MS = 2 ** 31 - 1
// Floor for the start re-read, so a server a moment behind our estimate of its
// clock is not asked in a tight loop.
const MIN_START_RECHECK_MS = 1_000

// base64-encode a UTF-8 string (see src/utils/crypto.ts for the codebase convention).
const toBase64 = (value: string) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(value)))

// `/info` does not know the season in our URL. That is our configuration, not
// the user's doing, and it will not fix itself.
const UNKNOWN_SEASON_STATUS = 422

/**
 * Why `/info` refused. Anything else — network failure, 5xx — is transient and
 * must not be read as the season being closed.
 */
const mapAccessBlock = (status: number): RwaAccessBlock | null => {
  switch (status) {
    case 403:
      return 'notEligible'
    case 404:
      return 'campaignFull'
    case UNKNOWN_SEASON_STATUS:
    case 423:
      return 'temporarilyPaused'
    default:
      return null
  }
}

/**
 * Refusals of the address route that say nothing about the season itself: the
 * wallet has no entries (404), is refused (403), or the route is paused (423).
 * Only for these is the season-wide route worth asking.
 */
const SEASON_FALLBACK_STATUSES = [403, 404, 423]

/**
 * The one refusal of the address route that says what the wallet holds:
 * nothing. A 403 or a 423 turns the wallet away without saying, and whatever
 * it holds is still there once the refusal lifts.
 */
const NO_ENTRIES_STATUS = 404

/**
 * Whether a 403 refused the whole region rather than this wallet. `/info`
 * answers a bare `Forbidden` when the region is blocked; a verdict on the
 * wallet itself (a ban) names itself in `msg`. Only a bare `Forbidden` may be
 * explained to the user as a jurisdiction problem.
 */
const isForbiddenByRegion = async (res: Response): Promise<boolean> => {
  if (res.status !== 403) return false
  try {
    const { msg } = (await res.json()) as { msg?: string }
    return typeof msg === 'string' && msg.trim().toLowerCase() === 'forbidden'
  } catch {
    // No body, or not JSON: nothing more specific than the status, and a
    // jurisdiction claim we can't back up is worse than a vague one.
    return false
  }
}

/**
 * The four per-wallet buckets, emptied. `/info` with no address answers with the
 * season block alone, so the buckets have to be filled in locally to keep the
 * payload one shape everywhere
 */
const emptyBuckets = (): RwaBuckets => ({
  qualified: [],
  disqualified: [],
  claimed: [],
  pending: [],
})

// Map the claim endpoint's HTTP status to a translatable error key.
const mapClaimError = (status: number): RwaClaimErrorKey => {
  switch (status) {
    case 403:
      return 'restricted'
    case 404:
      return 'notClaimable'
    case 406:
      return 'platformMismatch'
    case 409:
      return 'alreadyClaimed'
    case 410:
      return 'windowClosed'
    case 422:
      return 'invalidRequest'
    case 423:
      return 'locked'
    default:
      return 'generic'
  }
}

/**
 * A 409 from the claim route is one of three refusals, told apart only by the
 * message: the payload could not be read, the signature is not the entry
 * owner's, or the reward is already claimed. Each has its own season 2 copy.
 * Anything unreadable is taken as "already claimed", as every 409 used to be.
 */
const mapClaimConflict = async (res: Response): Promise<RwaClaimErrorKey> => {
  try {
    const body: unknown = await res.json()
    const msg =
      typeof body === 'object' &&
      body !== null &&
      'msg' in body &&
      typeof body.msg === 'string'
        ? body.msg.toLowerCase()
        : ''
    if (msg.includes('invalid signature')) return 'wrongAddress'
    if (msg.includes('invalid payload')) return 'invalidRequest'
  } catch {
    // No body, or not JSON: nothing more specific than the status.
  }
  return 'alreadyClaimed'
}

export const useHoldingsStore = defineStore('holdingsStore', () => {
  const info = ref<RwaInfoResponse | null>(null)
  const isLoading = ref(false)
  const hadInitialLoad = ref(false)
  const error = ref<string | null>(null)
  const isModalOpen = ref(false)
  const isClaiming = ref(false)
  // Persisted so "Hide this offer" stays hidden across reloads. Stored as a
  // plain array (JSON-serializable) and exposed as a Set for O(1) lookups.
  const dismissedIds = useStorage<string[]>(
    'mew-rwa-dismissed',
    [],
    safeLocalStorage,
  )
  const dismissed = computed(() => new Set(dismissedIds.value))

  let pollTimer: ReturnType<typeof setInterval> | null = null
  let currentAddress = ''
  // Whether what is held answers for `currentAddress`. False from the moment
  // another wallet is asked about until the server answers about it (a refusal
  // is an answer): until then the buckets and the refusal held are the last
  // wallet's, or nobody's. True with no wallet, where only the season counts.
  const hasWalletAnswer = ref(true)

  // Why the season is closed to us, per the last `/info` answer. Null means
  // open (or only a transient failure, which is not the same thing). With the
  // API switched off on our side (configs.RWA_REWARDS_API_ENABLED) nothing
  // below ever asks, so the season starts out, and stays, paused: no surface
  // may invite a trade for a reward the app could never show or claim.
  const accessBlock = ref<RwaAccessBlock | null>(
    configs.RWA_REWARDS_API_ENABLED ? null : 'temporarilyPaused',
  )

  // True when the refusal above was a bare `Forbidden` — the region is blocked,
  // not this wallet. The status stays `notEligible` either way; only the copy
  // shown to the user differs.
  const isRegionBlocked = ref(false)

  /**
   * The season block, once one is held. It describes the campaign, not the
   * wallet: dates, rules, availability. Null until a response carries one —
   * and nothing about the campaign may be shown before then.
   */
  const seasonBlock = computed<RwaSeasonInfo | null>(() => {
    const block = info.value?.info
    return block && Object.keys(block).length > 0 ? block : null
  })

  /**------------------------
   * Server clock. Every deadline (season start and end, an entry's claim
   * window) is the server's, and a browser clock can be hours off. So the
   * offset between `info.now` and the browser clock is kept from each response,
   * and deadlines are compared with the corrected time.
   *
   * `clockTick` is only there so a timer can re-run the time checks at a known
   * moment (the season start) even if no response lands then.
   -------------------------*/
  const clockOffsetMs = ref(0)
  const clockTick = ref(0)
  const serverNow = () => {
    void clockTick.value
    return Date.now() + clockOffsetMs.value
  }
  const toMs = (timestamp: string | undefined | null): number | null => {
    if (!timestamp) return null
    const ms = new Date(timestamp).getTime()
    return Number.isNaN(ms) ? null : ms
  }

  let startTimer: ReturnType<typeof setTimeout> | null = null
  // How long to wait before asking again when the read at the start fails.
  let startRetryMs = MIN_START_RECHECK_MS

  /**
   * One re-read of `/info` for the moment the season starts, so the campaign
   * appears without a reload. Set again by whatever that read returns, for as
   * long as the start is still ahead.
   */
  const scheduleStartCheck = () => {
    if (startTimer) {
      clearTimeout(startTimer)
      startTimer = null
    }
    startRetryMs = MIN_START_RECHECK_MS
    const start = toMs(seasonBlock.value?.start)
    if (start === null) return
    const wait = start - serverNow()
    if (wait <= 0) return
    startTimer = setTimeout(
      readAtStart,
      Math.min(Math.max(wait, MIN_START_RECHECK_MS), MAX_TIMER_MS),
    )
  }

  /**
   * The read `scheduleStartCheck` sets a timer for. One that fails in passing
   * is asked again, each wait double the last up to the poll's own interval,
   * until the server answers: a visitor with no wallet has no poll to fall
   * back on, and the block held from before the start says the season takes
   * no entries. Any answer with a season block ends the retries, this read's
   * or the poll's, through `scheduleStartCheck`.
   */
  const readAtStart = async () => {
    startTimer = null
    const retryMs = startRetryMs
    const answered = currentAddress
      ? await fetchInfo(currentAddress)
      : await fetchCampaignInfo()
    // The read may have failed, or not have been allowed to land. The
    // start has passed by our own estimate either way.
    clockTick.value++
    scheduleStartCheck()
    // A timer set just now means the start is still ahead: that one reads.
    if (answered || startTimer) return
    startTimer = setTimeout(readAtStart, retryMs)
    startRetryMs = Math.min(retryMs * 2, POLL_INTERVAL)
  }

  /** Bookkeeping for every response that carries a season block. */
  const onSeasonBlock = (block: RwaSeasonInfo | undefined) => {
    const now = toMs(block?.now)
    if (now !== null) clockOffsetMs.value = now - Date.now()
    scheduleStartCheck()
  }

  // A wrong season in the URL answers 422 on every poll; one report is enough.
  let reportedUnknownSeason = false
  const reportUnknownSeason = (status: number) => {
    if (status !== UNKNOWN_SEASON_STATUS || reportedUnknownSeason) return
    reportedUnknownSeason = true
    reportModuleError({
      tag: SENTRY_MODULE_TAGS.TRADE,
      title: 'RWA REWARDS: /info does not know the configured season',
      error: new Error(`RWA info request failed: ${status}`),
      extra: { api: BASE },
    })
  }

  // The wallet whose refusal already sent us to the season-wide route.
  let seasonFallbackAddress = ''

  /**
   * The season block alone, for a wallet the address route refused before any
   * block was held. `fetchCampaignInfo` stands down once an address owns the
   * state, so this is its own path: it keeps the wallet's refusal as it is and
   * only adds what the campaign-wide answer knows — above all `start`, which is
   * what tells "not started yet" from "budget spent" behind the same 404.
   *
   * Asked once per wallet. A refusal is final; a failure that will pass (the
   * network, a 5xx) lets the wallet's next refusal ask again.
   */
  const fetchSeasonBlock = async (address: string) => {
    if (seasonFallbackAddress === address) return
    seasonFallbackAddress = address
    const askAgainNextTime = () => {
      if (seasonFallbackAddress === address) seasonFallbackAddress = ''
    }
    try {
      const res = await fetch(`${BASE}/info`)
      if (!res.ok) {
        if (mapAccessBlock(res.status) === null) askAgainNextTime()
        return
      }
      const data = (await res.json()) as RwaInfoResponse
      if (address !== currentAddress || seasonBlock.value || !data.info) return
      info.value = { ...emptyBuckets(), info: data.info }
      onSeasonBlock(data.info)
    } catch {
      askAgainNextTime()
    }
  }

  /**------------------------
   * Registering a buy. Every buy of a tradable asset is sent to `/register`
   * the moment its order is submitted, not when it fills: the server watches
   * the order from that call and gives it 15 minutes to fill. Which buys count
   * (the minimum, one entry per wallet, the budget) is the server's decision,
   * so nothing is held back here.
   -------------------------*/
  /**
   * Resolves true when the server took the order. A refusal is its answer and
   * is not asked again; only a failure to answer (the network, a 5xx) is.
   */
  const registerBuy = async (
    orderHash: string,
    chainId: number,
  ): Promise<boolean> => {
    if (!configs.RWA_REWARDS_API_ENABLED) return false
    const url = `${BASE}/register?hash=${orderHash}&chainId=${chainId}`
    let failure = 'network'
    for (const wait of [0, ...REGISTER_RETRY_DELAYS_MS]) {
      if (wait) await new Promise(resolve => setTimeout(resolve, wait))
      // A request the server never answers would otherwise wait for good, with
      // no retry and no report.
      const controller = new AbortController()
      const deadline = setTimeout(
        () => controller.abort(),
        REGISTER_REQUEST_DEADLINE_MS,
      )
      try {
        const res = await fetch(url, { signal: controller.signal })
        if (res.ok) return true
        if (res.status < 500) return false
        failure = String(res.status)
      } catch {
        failure = controller.signal.aborted ? 'timeout' : 'network'
      } finally {
        clearTimeout(deadline)
      }
    }
    reportModuleError({
      tag: SENTRY_MODULE_TAGS.TRADE,
      title: 'RWA REWARDS: /register did not answer for a submitted buy',
      error: new Error(`RWA register request failed: ${failure}`),
      extra: { api: BASE, orderHash, chainId },
    })
    return false
  }

  /**------------------------
   * Entries the server holds. A registered buy becomes an entry once its order
   * fills, and shows up in `pending` a few seconds later. An entry does not
   * name its order, so "your trade was registered" is something the client
   * notices, by an entry appearing that was not there the last time it looked.
   -------------------------*/
  // The wallet whose entries are known, and the uuids seen for it so far.
  let entriesKnownFor = ''
  const knownEntries = new Set<string>()

  const announceRegisteredEntry = (entry: RwaRewardItem) => {
    useToastStore().addToastMessage({
      text: i18n.global.t('rwaRewards.register_success', {
        duration: holdDurationLabel.value,
      }),
      type: ToastType.Success,
    })
    // The order that bought it: a filled one with the same wallet, chain and
    // token. An entry does not name its order, so with two such orders either
    // could be the one, and marking the newest would be a guess: both are left
    // unmarked. An order still pending has bought nothing yet.
    // Both sides are outside data (a response, and orders read back from
    // storage), so a missing field means no match, not a crash.
    const token = entry.contract_address?.toLowerCase()
    if (!token || !entry.address) return
    const tradeOrdersStore = useTradeOrdersStore()
    const candidates = tradeOrdersStore
      .getOrdersByAddress(entry.address)
      .filter(
        o =>
          o.status === 'filled' &&
          !o.rewardRegistered &&
          o.chainId === entry.chain_id &&
          o.toTokenAddress?.toLowerCase() === token,
      )
    const [order] = candidates
    if (!order || candidates.length > 1) return
    tradeOrdersStore.updateOrder(order.fromAddress, order.hash, {
      rewardRegistered: true,
    })
  }

  /**
   * Called with every answer about a wallet's entries. The first answer for a
   * wallet (on load, or after a switch) is the baseline: what it already holds
   * is not news. After that, a first-round uuid that turns up in `pending`
   * without having been seen before is a buy the server just registered.
   */
  const noteEntries = (address: string, buckets: RwaBuckets) => {
    const all = [
      ...buckets.pending,
      ...buckets.qualified,
      ...buckets.claimed,
      ...buckets.disqualified,
    ]
    const wallet = address.toLowerCase()
    const isBaseline = entriesKnownFor !== wallet
    if (isBaseline) {
      entriesKnownFor = wallet
      knownEntries.clear()
    }
    const fresh = isBaseline
      ? []
      : buckets.pending.filter(
          r => !knownEntries.has(r.uuid) && !isRoundTwoEntry(r),
        )
    all.forEach(r => knownEntries.add(r.uuid))
    fresh.forEach(announceRegisteredEntry)
  }

  // Reads of the address route, numbered as they are issued. Two can be in
  // flight for one wallet (the poll, the read after a fill, the re-read after
  // a refused claim) and be answered out of order, so an answer is taken only
  // while no read issued after it has been answered first. A disconnect makes
  // every read issued so far stale.
  let infoReadsIssued = 0
  let oldestLiveInfoRead = 0

  /**
   * Resolves false only for a read that failed in passing (the network, a
   * 5xx) while its answer was still wanted, so the caller may ask again. An
   * answer from the server, a refusal included, resolves true.
   */
  const fetchInfo = async (address: string): Promise<boolean> => {
    if (!configs.RWA_REWARDS_API_ENABLED) return true
    if (!address) return true
    if (address !== currentAddress) hasWalletAnswer.value = false
    currentAddress = address
    const read = ++infoReadsIssued
    const isStale = () =>
      read < oldestLiveInfoRead || address !== currentAddress
    let answered = false
    isLoading.value = true
    try {
      const res = await fetch(`${BASE}/info?address=${address}`)
      if (!res.ok) {
        const block = mapAccessBlock(res.status)
        const regionBlocked = await isForbiddenByRegion(res)
        reportUnknownSeason(res.status)
        answered = block !== null
        if (block && !isStale()) {
          oldestLiveInfoRead = read
          hasWalletAnswer.value = true
          accessBlock.value = block
          isRegionBlocked.value = regionBlocked
          // Drop this wallet's buckets — keeping them would leave the offer
          // looking live and joinable after the season closed to it. The season
          // block survives: it describes the campaign, not the wallet, and is
          // what the countdown and rules copy read. Nulling it here blanked the
          // "Expires in" text as soon as a wallet with no entries connected.
          const season = seasonBlock.value
          info.value = season ? { ...emptyBuckets(), info: season } : null
          // This refusal is an answer about the wallet too: it holds nothing.
          if (res.status === NO_ENTRIES_STATUS)
            noteEntries(address, emptyBuckets())
          if (!season && SEASON_FALLBACK_STATUSES.includes(res.status))
            await fetchSeasonBlock(address)
        }
        throw new Error(`RWA info request failed: ${res.status}`)
      }
      const data = (await res.json()) as RwaInfoResponse
      answered = true
      if (isStale()) return true
      oldestLiveInfoRead = read
      hasWalletAnswer.value = true
      // Merge the season block rather than replacing it (same reason the claim
      // response is merged below): the address-scoped route answers about the
      // wallet, and a response that omits or thins the season block must not
      // erase what the campaign-wide load already established.
      info.value = {
        ...emptyBuckets(),
        ...data,
        info: { ...info.value?.info, ...data.info },
      }
      onSeasonBlock(data.info)
      accessBlock.value = null
      isRegionBlocked.value = false
      error.value = null
      // Last, once the state above is settled: this one only tells the user.
      noteEntries(address, info.value)
    } catch {
      if (!isStale()) error.value = 'Failed to fetch RWA rewards'
    } finally {
      if (address === currentAddress) {
        isLoading.value = false
        hadInitialLoad.value = true
      }
    }
    return answered || isStale()
  }

  /**
   * First-load `/info` with no address. The season block it returns — dates,
   * qualification value, availability — is campaign-wide, so the countdown and
   * threshold can be shown before a wallet is connected.
   *
   * Every guard here is against `currentAddress`: the moment an address-scoped
   * fetch takes over it owns the state, because its response carries the same
   * season block *plus* the wallet's own buckets. This one must never overwrite
   * it, however the two responses interleave.
   *
   * Resolves as `fetchInfo` does: false only for a failure that will pass,
   * with no wallet connected in the meantime.
   */
  const fetchCampaignInfo = async (): Promise<boolean> => {
    if (!configs.RWA_REWARDS_API_ENABLED) return true
    if (currentAddress) return true
    let answered = false
    isLoading.value = true
    try {
      const res = await fetch(`${BASE}/info`)
      if (!res.ok) {
        // With no address in the request, a refusal is season- or region-wide
        // rather than a verdict on any one wallet.
        const block = mapAccessBlock(res.status)
        const regionBlocked = await isForbiddenByRegion(res)
        reportUnknownSeason(res.status)
        answered = block !== null
        if (block && !currentAddress) {
          accessBlock.value = block
          isRegionBlocked.value = regionBlocked
          info.value = null
        }
        throw new Error(`RWA campaign info request failed: ${res.status}`)
      }
      const data = (await res.json()) as RwaInfoResponse
      answered = true
      if (currentAddress) return true
      // This route answers with the season block only — no buckets, since there
      // is no wallet to scope them to.
      info.value = { ...emptyBuckets(), ...data }
      onSeasonBlock(data.info)
      accessBlock.value = null
      isRegionBlocked.value = false
      error.value = null
    } catch {
      if (!currentAddress) error.value = 'Failed to fetch RWA rewards'
    } finally {
      if (!currentAddress) {
        isLoading.value = false
        hadInitialLoad.value = true
      }
    }
    return answered || currentAddress !== ''
  }

  const performClaim = async (
    reward: RwaRewardItem,
  ): Promise<RwaClaimResult> => {
    // Before the wallet is asked for a signature that would go nowhere.
    if (!configs.RWA_REWARDS_API_ENABLED)
      return { success: false, errorKey: 'locked' }
    const walletStore = useWalletStore()
    const wallet = walletStore.wallet
    if (!wallet) return { success: false, errorKey: 'walletMissing' }

    // One claim per round: with that round's claim already on the books, a
    // second one can only ever answer 409 — refuse it locally so no surface
    // can ask the user to sign for a reward that will never pay.
    const roundAlreadyClaimed =
      reward.round === 2 ? hasClaimedRoundTwo.value : hasClaimedRoundOne.value
    if (roundAlreadyClaimed) {
      return { success: false, errorKey: 'alreadyClaimed' }
    }

    isClaiming.value = true
    error.value = null
    try {
      // The recovered signer must be the exact address that earned the entry.
      const signer = await wallet.getAddress()
      if (signer.toLowerCase() !== reward.address.toLowerCase()) {
        return { success: false, errorKey: 'wrongAddress' }
      }

      // Build → base64 → sign. The signature is over the base64 `transaction`
      // string itself (the server recovers the signer from it).
      const payload: RwaClaimPayload = { uuid: reward.uuid, platform: PLATFORM }
      const transaction = toBase64(JSON.stringify(payload))

      let signature: string
      try {
        signature = await wallet.SignMessage({ message: transaction })
      } catch {
        // User rejected the signature or the signer errored.
        return { success: false, errorKey: 'signatureFailed' }
      }

      const res = await fetch(`${BASE}/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          version: configs.APP_VERSION,
        },
        // `address` is the signer checked against the entry above. The server
        // matches it against the one it recovers from the signature.
        body: JSON.stringify({ address: signer, transaction, signature }),
      })

      if (!res.ok) {
        const errorKey =
          res.status === 409
            ? await mapClaimConflict(res)
            : mapClaimError(res.status)
        // These refusals mean our snapshot is stale — already claimed, no
        // longer claimable, the window closed, or claiming was locked — so
        // re-read `/info` rather than leave the card arguing with the server.
        if ([404, 409, 410, 423].includes(res.status)) fetchInfo(currentAddress)
        error.value = 'Failed to claim RWA reward'
        return { success: false, errorKey }
      }

      const data = (await res.json()) as RwaClaimResponse
      // Response carries the recomputed buckets — refresh state so the entry
      // moves into `claimed` and the modal reflects the new status.
      info.value = {
        // Merged, not replaced: `is_available` and `under_review` are added by
        // the info routes only, so a claim response omitting them would drop a
        // known-closed season back to looking open until the next poll.
        info: { ...info.value?.info, ...data.info },
        metas: data.metas ?? info.value?.metas,
        qualified: data.qualified,
        disqualified: data.disqualified,
        claimed: data.claimed,
        pending: data.pending,
        // The round-1 claim is exactly what spawns the round-2 entry, so this
        // is the response that first carries the summary — dropping it would
        // hide the new round until the next poll.
        round2: data.round2 ?? info.value?.round2,
      }
      onSeasonBlock(data.info)
      return { success: true, response: data }
    } catch {
      error.value = 'Failed to claim RWA reward'
      return { success: false, errorKey: 'generic' }
    } finally {
      isClaiming.value = false
    }
  }

  const claim = async (reward: RwaRewardItem): Promise<RwaClaimResult> => {
    // Ignore re-entry while a claim is already in flight — no toast for that.
    if (isClaiming.value) return { success: false, errorKey: 'generic' }

    const result = await performClaim(reward)
    const { addToastMessage } = useToastStore()
    if (result.success) {
      const amount =
        (reward.round === 2
          ? round2RewardAmountLabel.value
          : round1RewardAmountLabel.value) ??
        i18n.global.t('rwaRewards.reward_amount')
      addToastMessage({
        text: i18n.global.t('rwaRewards.claim_success', { amount }),
        type: ToastType.Success,
      })
    } else {
      addToastMessage({
        text: i18n.global.t(`rwaRewards.claim_errors.${result.errorKey}`),
        type: ToastType.Error,
      })
    }
    return result
  }

  const openModal = () => {
    isModalOpen.value = true
  }
  const closeModal = () => {
    isModalOpen.value = false
  }
  const dismiss = (uuid: string) => {
    if (!dismissedIds.value.includes(uuid)) {
      dismissedIds.value = [...dismissedIds.value, uuid]
    }
  }

  const startPolling = (address: string) => {
    stopPolling()
    if (!configs.RWA_REWARDS_API_ENABLED) return
    fetchInfo(address)
    pollTimer = setInterval(() => fetchInfo(currentAddress), POLL_INTERVAL)
  }

  let fillRefreshTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * Called before every new poll, and by `clearWallet` on a disconnect.
   * Nothing may land for the wallet that left after this: the read waiting on
   * a fill is dropped with the poll, and a read already in flight is no
   * longer taken.
   */
  const stopPolling = () => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (fillRefreshTimer) {
      clearTimeout(fillRefreshTimer)
      fillRefreshTimer = null
    }
    oldestLiveInfoRead = infoReadsIssued + 1
  }

  /**
   * Called when the wallet is disconnected. `stopPolling` alone leaves the
   * store answering for the wallet that left: its entries, its refusal and
   * its review, or, if it left before its answer came, a wait that nothing
   * would end. This hands the state back to a visitor with no wallet: the
   * season block is kept, everything about the wallet goes, and the season is
   * read again without an address. A no-op while no wallet has been asked
   * about, so it costs nothing at startup.
   */
  const clearWallet = () => {
    stopPolling()
    if (!currentAddress) return
    currentAddress = ''
    hasWalletAnswer.value = true
    // A read for the wallet may still be out. It is stale now and will not
    // lower this itself.
    isLoading.value = false
    error.value = null
    accessBlock.value = null
    isRegionBlocked.value = false
    const season = seasonBlock.value
    info.value = season
      ? { ...emptyBuckets(), info: { ...season, under_review: false } }
      : null
    void fetchCampaignInfo()
  }

  /**
   * Call when one of the wallet's orders fills. A registered buy that
   * qualifies becomes an entry at that moment, so one early read of `/info`
   * shows it without waiting for the next poll. Fills close together share
   * one read, timed off the last of them.
   */
  const refreshAfterFill = () => {
    if (!configs.RWA_REWARDS_API_ENABLED) return
    if (!currentAddress) return
    if (fillRefreshTimer) clearTimeout(fillRefreshTimer)
    fillRefreshTimer = setTimeout(() => {
      fillRefreshTimer = null
      if (currentAddress) fetchInfo(currentAddress)
    }, FILL_REFRESH_DELAY_MS)
  }

  const notDismissed = (arr: RwaRewardItem[]) =>
    arr.filter(r => !dismissed.value.has(r.uuid))
  const pending = computed<RwaRewardItem[]>(() =>
    notDismissed(info.value?.pending ?? []),
  )
  const qualified = computed<RwaRewardItem[]>(() =>
    notDismissed(info.value?.qualified ?? []),
  )
  const claimed = computed<RwaRewardItem[]>(() =>
    notDismissed(info.value?.claimed ?? []),
  )
  const disqualified = computed<RwaRewardItem[]>(() =>
    notDismissed(info.value?.disqualified ?? []),
  )

  const hasReward = computed(
    () =>
      pending.value.length +
        qualified.value.length +
        claimed.value.length +
        disqualified.value.length >
      0,
  )

  // Still inside its claim window, by the server clock. An expired entry stays
  // in `qualified` with no flag of its own: the deadline is all there is.
  const isClaimable = (r: RwaRewardItem) => {
    const exp = toMs(r.expiration_timestamp)
    return exp === null || serverNow() < exp
  }

  /**------------------------
   * Rounds. A wallet can hold entries from both rounds at once (the claimed
   * round-1 entry stays in `claimed` while round 2 runs), so the round-1 flow
   * reads round-filtered buckets, and everything after the round-1 claim is
   * driven by the response's top-level `round2` summary — the API doc is
   * explicit that the second round's state must not be derived from buckets.
   * `round` is missing on season-1 entries: treat as round 1.
   -------------------------*/
  const isRoundTwoEntry = (r: RwaRewardItem) => r.round === 2
  const roundOne = (arr: RwaRewardItem[]) =>
    arr.filter(r => !isRoundTwoEntry(r))

  const pendingR1 = computed(() => roundOne(pending.value))
  const qualifiedR1 = computed(() => roundOne(qualified.value))
  const claimedR1 = computed(() => roundOne(claimed.value))
  const disqualifiedR1 = computed(() => roundOne(disqualified.value))

  /**
   * Whether the wallet has claimed its one reward for a round — read from the
   * RAW bucket, dismissal ignored. One claim per round: a claimed entry spends
   * that round's budget whatever else the buckets hold, so no other entry of
   * the same round may ever offer a Claim (dismissal is a display preference;
   * it must never resurrect a dead claim).
   */
  const hasClaimedRoundOne = computed(
    () => roundOne(info.value?.claimed ?? []).length > 0,
  )
  const hasClaimedRoundTwo = computed(() =>
    (info.value?.claimed ?? []).some(isRoundTwoEntry),
  )

  const claimableRewardR1 = computed<RwaRewardItem | null>(
    () => qualifiedR1.value.find(isClaimable) ?? null,
  )
  const expiredRewardR1 = computed<RwaRewardItem | null>(
    () => qualifiedR1.value.find(r => !isClaimable(r)) ?? null,
  )

  /** Raw round-2 state, for notices (UNAVAILABLE / ELIGIBLE copy). */
  const round2Status = computed<RwaRound2State | null>(
    () => info.value?.round2?.status ?? null,
  )

  // The live summary — only once the wallet is actually in the second round,
  // and not after the user hid the offer (dismissal is by entry uuid, same as
  // round 1).
  const round2Summary = computed<RwaRound2Summary | null>(() => {
    const summary = info.value?.round2
    if (!summary?.eligible) return null
    if (summary.uuid && dismissed.value.has(summary.uuid)) return null
    return summary
  })

  /** The round-2 entry, in whichever bucket currently holds it. */
  const round2Entry = computed<RwaRewardItem | null>(() => {
    const uuid = round2Summary.value?.uuid
    if (!uuid) return null
    return (
      [
        ...pending.value,
        ...qualified.value,
        ...claimed.value,
        ...disqualified.value,
      ].find(r => r.uuid === uuid) ?? null
    )
  })

  // QUALIFIED per the server, and still inside the claim window by our clock —
  // the summary can lag a few minutes behind a deadline between polls.
  const round2Claimable = computed(() => {
    const summary = round2Summary.value
    if (summary?.status !== 'QUALIFIED') return false
    const exp =
      round2Entry.value?.expiration_timestamp ?? summary.expiration_timestamp
    return !exp || Date.now() < new Date(exp).getTime()
  })

  const isCampaignEnded = computed(() => {
    const end = toMs(seasonBlock.value?.end)
    return end !== null && serverNow() >= end
  })

  /**
   * Registration has not opened: a season block is held and its `start` is
   * still ahead of the server clock. A block with no `start` counts as started.
   */
  const isNotStarted = computed(() => {
    const start = toMs(seasonBlock.value?.start)
    return start !== null && serverNow() < start
  })

  /**
   * Whether any hold campaign surface may show. Three things have to be true:
   * the switch is on, a season block is held (so the rules on screen are the
   * server's), and the season has started. Before that the app looks as it
   * does with the switch off, but for the home page's offer card (see
   * `isCampaignListed`). Stays true after the season ends, because entries are
   * still claimable then.
   */
  const isCampaignVisible = computed(
    () =>
      configs.RWA_REWARDS_API_ENABLED &&
      seasonBlock.value !== null &&
      !isNotStarted.value,
  )

  /**
   * Whether the campaign is listed among the home page's offers, and the modal
   * that offer opens is mounted. It follows the switch alone. The offer card
   * is static ("Trade & Hold") and states no rule of the season, so unlike
   * `isCampaignVisible` this needs no season block and no start: a visitor the
   * season refuses, one whose `info` failed, and everyone before the season
   * starts still see the offer. The modal says where they stand; before the
   * start it shows the steps and offers no trade.
   */
  const isCampaignListed = computed(() => configs.RWA_REWARDS_API_ENABLED)

  // The season's payout budget is spent. A wallet that already has an entry
  // learns this from `is_available`; one that doesn't gets a 404 instead.
  // Neither means "spent" before the start: both read the same then.
  const isCampaignFull = computed(
    () =>
      !isNotStarted.value &&
      (accessBlock.value === 'campaignFull' ||
        info.value?.info?.is_available === false),
  )

  // Banned but holding entries: the backend answers 200 and flags it rather than
  // hiding the program, so the wallet can be told its status is under review.
  const isUnderReview = computed(() => info.value?.info?.under_review === true)

  /**
   * Whether the season still takes new entries. Every CTA that invites one —
   * "Trade now", "Trade again", "Start again", the announcement, the trade
   * confirmation banner — has to check this, not just `status === 'default'`,
   * because a wallet with a finished entry keeps a bucket status after the
   * season closes to new entries.
   */
  const canRegisterTrade = computed(
    () =>
      isCampaignVisible.value &&
      !isCampaignFull.value &&
      !isCampaignEnded.value &&
      !isUnderReview.value &&
      accessBlock.value === null,
  )

  /**
   * The one state + entry pair the card presents — `status` and `activeReward`
   * are two views of it. Computed together, because with two rounds — and
   * possibly several round-1 entries on different assets — the buckets hold
   * entries the card must NOT talk about: "first pending entry" would show
   * round-2 data under round-1 copy, and a leftover qualified sibling would
   * keep a dead Claim button alive.
   *
   * The wallet's own progress outranks the season-closed states: an entry that
   * is already holding or owed a reward is unaffected by the season closing to
   * new entries, and a wallet under review is deliberately still shown its
   * entries (the review is surfaced separately, via `isUnderReview`).
   *
   * One reward per customer: the moment any round-1 entry is claimed, that
   * entry and its second round own the card — every other round-1 entry
   * (still qualified, pending, expired or lost on another asset) can never
   * pay and must not surface, least of all as a claimable button the server
   * would refuse with 409.
   */
  const presentation = computed<{
    status: RwaStatus
    reward: RwaRewardItem | null
  }>(() => {
    if (hasClaimedRoundOne.value) {
      // The user hid the offer (with legacy single-uuid dismissals this can
      // hide just the claimed entry): the offer is spent, nothing resurfaces —
      // least of all another entry's Claim button.
      if (!claimedR1.value.length) return { status: 'default', reward: null }
      const claimedFirst = claimedR1.value[0]
      // One claim per round, round 2 included: a claimed round-2 entry ends
      // the season for this wallet, whatever the summary says about any other
      // round-2 entry still pending or qualifying on another track. Without
      // this, that other entry would eventually surface a Claim button the
      // server could only refuse.
      if (hasClaimedRoundTwo.value) {
        return {
          status: 'claimed',
          reward: claimed.value.find(isRoundTwoEntry) ?? claimedFirst,
        }
      }
      // A terminal round 2 never touches the round-1 claim, but it is what
      // the user still needs to hear about (a quietly vanished bonus reads as
      // a bug). Reuses the round-1 statuses; `isRoundTwoActive` tells the UI
      // which round's copy to show.
      switch (round2Summary.value?.status) {
        case 'PENDING':
          return { status: 'holding', reward: round2Entry.value }
        case 'QUALIFIED':
          return {
            status: round2Claimable.value ? 'earned' : 'expired',
            reward: round2Entry.value,
          }
        case 'CLAIMED':
          return {
            status: 'claimed',
            reward: round2Entry.value ?? claimedFirst,
          }
        case 'EXPIRED':
          return {
            status: 'expired',
            reward: round2Entry.value ?? claimedFirst,
          }
        case 'DISQUALIFIED':
          return { status: 'lost', reward: round2Entry.value ?? claimedFirst }
        // NOT_ELIGIBLE can't coexist with a claim; ELIGIBLE and UNAVAILABLE
        // have nothing actionable (surfaced as notices via `round2Status`);
        // season 1 and a dismissed round 2 have no summary at all.
        default:
          return { status: 'claimed', reward: claimedFirst }
      }
    }
    if (claimableRewardR1.value)
      return { status: 'earned', reward: claimableRewardR1.value }
    if (pendingR1.value.length)
      return { status: 'holding', reward: pendingR1.value[0] }
    if (expiredRewardR1.value)
      return { status: 'expired', reward: expiredRewardR1.value }
    if (disqualifiedR1.value.length)
      return { status: 'lost', reward: disqualifiedR1.value[0] }
    // Ahead of every season-closed state: before the start the address route
    // answers 404 and `is_available` is false, exactly as for a spent budget.
    if (isNotStarted.value) return { status: 'notStarted', reward: null }
    if (isUnderReview.value) return { status: 'underReview', reward: null }
    if (isCampaignEnded.value) return { status: 'campaignEnded', reward: null }
    if (isCampaignFull.value) return { status: 'campaignFull', reward: null }
    if (accessBlock.value) return { status: accessBlock.value, reward: null }
    return { status: 'default', reward: null }
  })

  const status = computed<RwaStatus>(() => presentation.value.status)
  const activeReward = computed<RwaRewardItem | null>(
    () => presentation.value.reward,
  )

  /**
   * Whether the state the card is showing belongs to the second round. The
   * components keep branching on the shared `status`; this picks the copy.
   */
  const isRoundTwoActive = computed(() => activeReward.value?.round === 2)

  /**
   * One reward per wallet. An entry that is holding, has qualified (claimed in
   * time or not) or has been paid is the wallet's only entry for the season:
   * the server registers no second buy for it. A disqualified entry is the
   * exception; that wallet may buy again. Read from the RAW buckets, because
   * hiding an entry changes what the card shows, not what the server holds.
   */
  const isEntryUsed = computed(() => {
    const { pending = [], qualified = [], claimed = [] } = info.value ?? {}
    return pending.length + qualified.length + claimed.length > 0
  })

  /**
   * Whether a new buy from this wallet can still earn the hold reward: the
   * season takes entries and the wallet has not used its own. Every surface
   * that invites a trade for the reward checks this.
   *
   * Both halves are read from the server's answer about this wallet, so a
   * wallet that was just connected or switched to is offered nothing until
   * that answer is in: what is held until then describes the wallet before
   * it. A visitor with no wallet is offered the season as it stands.
   */
  const canEarnReward = computed(
    () => hasWalletAnswer.value && canRegisterTrade.value && !isEntryUsed.value,
  )

  /**
   * Whether a "try again" CTA may invite a new trade. A finished second round
   * is terminal — no retry, no round 3 — so a lost or expired round 2 must not
   * re-offer even while the season still registers new wallets.
   */
  const canRetryTrade = computed(
    () => canEarnReward.value && !isRoundTwoActive.value,
  )

  // The "Hide this offer" button only appears in the terminal claimed/expired
  // states. Once the user hides that reward it is filtered out and `status`
  // falls back to 'default'. Rather than re-showing the generic hold promo,
  // the hero card should move on to the next eligible offer (defaulting to the
  // Zero MEW Fees variant). This flag tells the hero card the hold offer is
  // spent so it can hand the slot over.
  const dismissedTerminal = computed(() => {
    if (!dismissed.value.size || !info.value) return false
    return [
      ...(info.value.claimed ?? []),
      ...(info.value.qualified ?? []),
      ...(info.value.disqualified ?? []),
    ].some(r => dismissed.value.has(r.uuid))
  })
  const isHoldOfferDismissed = computed(
    () => status.value === 'default' && dismissedTerminal.value,
  )

  // Mirror the hold campaign status onto the analytics user profile
  watch(
    status,
    newStatus => {
      analytics.setHoldCampaignStatus(newStatus)
    },
    { immediate: true },
  )

  // A claim, as an event: the entry the card offered to claim turning up among
  // the claimed ones. The status it lands on would not do. After a round-1
  // claim that opens a second round the card reads "holding", not "claimed";
  // a wallet that had claimed before the page loaded arrives at "claimed" from
  // "default"; and a switch from a wallet with a reward to claim to one that
  // has claimed is no claim either, which the entry's own uuid rules out.
  // Read from the raw bucket: hiding an entry does not undo its claim.
  watch(presentation, (_now, before) => {
    if (before.status !== 'earned' || !before.reward) return
    const { uuid, round } = before.reward
    if (!(info.value?.claimed ?? []).some(r => r.uuid === uuid)) return
    analytics.trackHoldRewardsClaimEvent(HoldRewardsClaimEvent.CLAIMED, {
      round: round === 2 ? 2 : 1,
    })
  })

  const seasonEnd = computed(() => info.value?.info?.end ?? null)
  const qualificationValue = computed(
    () => info.value?.info?.qualification_value ?? null,
  )

  /**
   * Campaign qualification threshold in USD, parsed for comparisons. Null until `/info`
   * lands or when the value is unusable — callers must not promise a reward on null.
   */
  const qualificationUsd = computed<number | null>(() => {
    const parsed = new BigNumber(qualificationValue.value ?? '')
    return parsed.isNaN() || parsed.lte(0) ? null : parsed.toNumber()
  })

  /**
   * Display-ready threshold for offer copy, e.g. '250' — the `amount` in `${amount}`.
   * BigNumber normalises the server's string, so '250.00' renders as '250'. A
   * threshold with cents keeps two decimals ('0.10', as on staging), rounded up
   * so the copy never names less than the server asks for.
   *
   * `/info` is campaign-wide and fetched on app load, but the offer surfaces render on
   * status (which has a pre-load default), so the copy can paint one frame before the
   * value arrives. It falls back to the campaign's advertised amount rather than an
   * empty '$' — the only place this number is still written by hand.
   */
  const qualificationAmount = computed<string>(() => {
    const usd = qualificationUsd.value
    if (usd === null) return DEFAULT_QUALIFICATION_USD
    const amount = new BigNumber(usd)
    return amount.isInteger()
      ? amount.toString()
      : amount.toFixed(2, BigNumber.ROUND_UP)
  })

  /**
   * How long a buy has to be held, and how long it then stays claimable — both
   * as the season block states them. Staging runs the same season on minutes,
   * so nothing may assume the unit is days.
   */
  const holdDuration = computed<RwaDuration>(
    () => parseRwaDuration(seasonBlock.value?.hold) ?? DEFAULT_HOLD,
  )
  const claimWindow = computed<RwaDuration>(
    () =>
      parseRwaDuration(seasonBlock.value?.claim_window) ?? DEFAULT_CLAIM_WINDOW,
  )
  /** The full hold as copy, e.g. "21 days" or "5 minutes". */
  const holdDurationLabel = computed(() => formatDuration(holdDuration.value))
  /** The claim window as copy, e.g. "14 days". */
  const claimWindowLabel = computed(() => formatDuration(claimWindow.value))

  /**
   * The hold of the round the card is on: the season's `hold` in round 1, the
   * server's `days_to_hold` in round 2 (always days). The tracker draws one
   * chip per unit of it. Countdown copy must keep using
   * `qualification_timestamp`.
   */
  const activeHoldDuration = computed<RwaDuration>(() => {
    const roundTwoDays = info.value?.info?.round2?.days_to_hold
    if (isRoundTwoActive.value && roundTwoDays)
      return { amount: roundTwoDays, unit: 'days' }
    return holdDuration.value
  })
  /** That hold as copy, e.g. "21 days" or "5 minutes". */
  const activeHoldDurationLabel = computed(() =>
    formatDuration(activeHoldDuration.value),
  )
  /** Chip count for the hold tracker; in the hold's own unit, days or not. */
  const holdTotalDays = computed(() => holdChipCount(activeHoldDuration.value))

  /** Round-2 season configuration; absent on single-round seasons. */
  const round2Config = computed(() => info.value?.info?.round2 ?? null)
  const hasRoundTwo = computed(() => round2Config.value !== null)

  /** Round-1 hold length: the amount of `hold`, in the season's own unit. */
  const round1HoldDays = computed(() => holdDuration.value.amount)
  /** Round-2 hold length from the server; null on single-round seasons. */
  const round2HoldDays = computed<number | null>(
    () => round2Config.value?.days_to_hold ?? null,
  )
  /**
   * Both holds back to back, for "you held N days total". Round 2 is always
   * stated in days; a round-1 hold in another unit is turned into days first,
   * so staging's 5 minutes do not count as 5 days.
   */
  const totalHoldDays = computed(() => {
    const { amount, unit } = holdDuration.value
    const roundOneDays = (amount * UNIT_MS[unit]) / UNIT_MS.days
    return Math.max(1, Math.round(roundOneDays + (round2HoldDays.value ?? 0)))
  })

  /**
   * Resolve one denomination list to a display amount. The payout lands on the
   * entry's chain; with no entry yet, the first denomination is shown (the
   * amounts only differ by chain decimals). Decimals come from the meta entry
   * for the reward's own chain — multi-chain metas keep `ids`/`decimals` as
   * parallel arrays. Null until the season block and metas land.
   */
  const resolveReward = (
    rewards: RwaRewardDenomination[] | undefined,
  ): { amount: BigNumber; symbol: string } | null => {
    if (!rewards?.length) return null
    const chainId = activeReward.value?.chain_id
    const reward =
      (chainId != null &&
        rewards.find(r => r.id.split(':')[1] === String(chainId))) ||
      rewards[0]!
    const meta = info.value?.metas?.find(m => m.id === reward.id)
    if (!meta) return null
    const rewardChain = reward.id.split(':')[1]
    const chainIndex =
      meta.crypto?.ids?.findIndex(id => id.startsWith(`${rewardChain}:`)) ?? -1
    const decimals =
      meta.crypto?.decimals?.[chainIndex === -1 ? 0 : chainIndex] ?? 6
    const amount = new BigNumber(reward.amount).shiftedBy(-decimals)
    if (amount.isNaN()) return null
    return { amount, symbol: meta.symbol ?? '' }
  }
  const formatReward = (r: { amount: BigNumber; symbol: string } | null) =>
    r ? `${r.amount.toFormat()} ${r.symbol}`.trim() : null

  const round1Reward = computed(() => resolveReward(info.value?.info?.rewards))
  const round2Reward = computed(() =>
    resolveReward(round2Config.value?.rewards),
  )

  /** Round-1 reward, e.g. "10 USDC" — from `info.rewards`. */
  const round1RewardAmountLabel = computed(() =>
    formatReward(round1Reward.value),
  )
  /**
   * Round-2 reward — from `info.round2.rewards`. Not final and may differ from
   * round 1, so it is never assumed equal and never hardcoded.
   */
  const round2RewardAmountLabel = computed(() =>
    formatReward(round2Reward.value),
  )
  /**
   * Both rounds added up, e.g. "25 USDC", for "Hold and get up to …" copy.
   * Only when both pay the same token; a single-round season yields round 1.
   */
  const totalRewardAmountLabel = computed<string | null>(() => {
    const r1 = round1Reward.value
    const r2 = round2Reward.value
    if (!r1) return null
    if (!r2 || !hasRoundTwo.value) return formatReward(r1)
    if (r1.symbol !== r2.symbol) return null
    return formatReward({
      amount: r1.amount.plus(r2.amount),
      symbol: r1.symbol,
    })
  })

  /**
   * Display label for the active round's reward. Round 1 reads `info.rewards`,
   * round 2 `info.round2.rewards`. Null until the season block and metas land;
   * callers fall back to the round-1 campaign copy.
   */
  const rewardAmountLabel = computed<string | null>(() =>
    isRoundTwoActive.value
      ? round2RewardAmountLabel.value
      : round1RewardAmountLabel.value,
  )

  /**
   * Hide the whole hold offer — every entry the wallet has, not just the
   * visible one. An offer can span both rounds and, with several qualifying
   * trades, several round-1 entries; hiding a single uuid would just hand the
   * card to whichever sibling ranks next.
   */
  const dismissOffer = () => {
    if (!info.value) return
    for (const reward of [
      ...(info.value.qualified ?? []),
      ...(info.value.disqualified ?? []),
      ...(info.value.claimed ?? []),
      ...(info.value.pending ?? []),
    ]) {
      dismiss(reward.uuid)
    }
    const summaryUuid = info.value.round2?.uuid
    if (summaryUuid) dismiss(summaryUuid)
  }

  return {
    info,
    isLoading,
    hadInitialLoad,
    error,
    isModalOpen,
    isClaiming,
    fetchInfo,
    fetchCampaignInfo,
    refreshAfterFill,
    registerBuy,
    claim,
    openModal,
    closeModal,
    dismiss,
    startPolling,
    stopPolling,
    clearWallet,
    pending,
    qualified,
    claimed,
    disqualified,
    hasReward,
    activeReward,
    status,
    round2Status,
    round2Summary,
    isRoundTwoActive,
    canRetryTrade,
    holdDuration,
    holdDurationLabel,
    claimWindowLabel,
    activeHoldDuration,
    activeHoldDurationLabel,
    holdTotalDays,
    hasRoundTwo,
    round1HoldDays,
    round2HoldDays,
    totalHoldDays,
    rewardAmountLabel,
    round1RewardAmountLabel,
    round2RewardAmountLabel,
    totalRewardAmountLabel,
    dismissOffer,
    isCampaignFull,
    isCampaignEnded,
    isNotStarted,
    isCampaignVisible,
    isCampaignListed,
    isUnderReview,
    isRegionBlocked,
    canRegisterTrade,
    isEntryUsed,
    canEarnReward,
    isHoldOfferDismissed,
    seasonEnd,
    qualificationValue,
    qualificationUsd,
    qualificationAmount,
  }
})
