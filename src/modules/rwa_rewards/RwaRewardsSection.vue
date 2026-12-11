<template>
  <!-- Each rewards program has a switch in configs. A card shows only while
       its program is on (the hold card: while its campaign is listed, which
       does not wait for the season to start); with both off the fees offer
       would stand here alone, and the portfolio's top card already shows it,
       so the section goes. -->
  <div
    v-if="configs.MEW_REWARDS_API_ENABLED || configs.RWA_REWARDS_API_ENABLED"
  >
    <h3 class="text-s-16 font-semibold text-black pl-4 mb-5">
      {{ $t('rwaRewards.section_title') }}
    </h3>
    <div class="relative">
      <div
        ref="track"
        class="carousel-track flex gap-5 overflow-x-auto"
        @scroll="updateScroll"
      >
        <rwa-reward-card
          v-if="configs.MEW_REWARDS_API_ENABLED"
          class="flex-1 min-w-[440px] order-2"
          illustration="trade"
          campaign="trade"
          :title="$t('rwaRewards.trade_title')"
          :description="
            $t('rwaRewards.trade_description', { minSpendTrade: minSpendTrade })
          "
          :primary-label="tradeCardCta.label"
          :primary-cta="tradeCardCta.id"
          :primary-disabled="isClaimingTradeReward"
          :secondary-label="$t('rwaRewards.more_info')"
          @primary="onTradePrimary"
          @secondary="onTradeInfo"
        />
        <rwa-reward-card
          v-if="isCampaignListed"
          class="flex-1 min-w-[440px] order-1"
          illustration="hold"
          campaign="hold"
          :status="holdCardStatus"
          :title="$t('rwaRewards.hold_title')"
          :description="holdCardDescription"
          :status-text="holdCardStatusText"
          :primary-label="holdCardCta.label"
          :primary-cta="holdCardCta.id"
          :primary-disabled="holdPrimaryDisabled"
          :round="round"
          :secondary-label="$t('rwaRewards.more_info')"
          @primary="onHoldPrimary"
          @secondary="onMoreInfo"
        />
        <rwa-reward-card
          class="flex-1 min-w-[440px] order-3"
          campaign="buy_no_fees"
          illustration="fees"
          :title="$t('rwaRewards.fees_title')"
          :description="$t('rwaRewards.fees_description')"
          :footnote="$t('rwaRewards.fees_footnote')"
          :primary-label="$t('rwaRewards.buy_assets')"
          primary-cta="buy_assets"
          @primary="onBuy"
        />
      </div>

      <div
        v-show="canScrollLeft"
        aria-hidden="true"
        class="pointer-events-none absolute top-0 left-0 w-24 h-[220px] bg-[linear-gradient(90deg,#f5f5f7_0%,rgba(245,245,247,0)_100%)]"
      ></div>
      <button
        v-show="canScrollLeft"
        class="absolute flex items-center justify-center hoverOpacityHasBG top-[110px] left-2 -translate-y-1/2 w-8 h-8 rounded-24 border border-border-default bg-white z-[2]"
        :aria-label="$t('rwaRewards.previous')"
        @click="scrollPrev"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <path
            d="M12.5 5l-5 5 5 5"
            stroke="#000"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
      <div
        v-show="canScrollRight"
        aria-hidden="true"
        class="pointer-events-none absolute top-0 right-0 w-24 h-[220px] bg-[linear-gradient(270deg,#f5f5f7_0%,rgba(245,245,247,0)_100%)]"
      ></div>
      <button
        v-show="canScrollRight"
        class="absolute flex items-center justify-center hoverOpacityHasBG top-[110px] right-2 -translate-y-1/2 w-8 h-8 rounded-24 border border-border-default bg-white z-[2]"
        :aria-label="$t('rwaRewards.next')"
        @click="scrollNext"
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
          <path
            d="M7.5 5l5 5-5 5"
            stroke="#000"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </button>
    </div>

    <rwa-trade-info-modal v-model:is-open="isTradeInfoOpen" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { useResizeObserver } from '@vueuse/core'
import RwaRewardCard from '@/modules/rwa_rewards/RwaRewardCard.vue'
import RwaTradeInfoModal from '@/modules/rwa_rewards/RwaTradeInfoModal.vue'
import {
  DURATION_UNIT_KEYS,
  holdTimeLeft,
} from '@/modules/rwa_rewards/common/holdChip'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import { useRewardsStore } from '@/stores/rewardsStore'
import { useWalletStore } from '@/stores/walletStore'
import { useAccessStore } from '@/stores/accessStore'
import configs from '@/configs'

const { t } = useI18n()
const walletMenuStore = useWalletMenuStore()
const holdingsStore = useHoldingsStore()
const {
  status,
  activeReward,
  canRegisterTrade,
  canRetryTrade,
  canEarnReward,
  isCampaignEnded,
  isUnderReview,
  isClaiming,
  qualificationAmount,
  isRoundTwoActive,
  isCampaignVisible,
  isCampaignListed,
  activeHoldDuration,
  activeHoldDurationLabel,
  rewardAmountLabel,
  totalRewardAmountLabel,
} = storeToRefs(holdingsStore)

const round = computed<1 | 2>(() => (isRoundTwoActive.value ? 2 : 1))
// Server-driven when the season block has landed; the campaign's advertised
// round-1 copy otherwise.
const rewardLabel = computed(
  () => rewardAmountLabel.value ?? t('rwaRewards.reward_amount'),
)
const totalLabel = computed(
  () => totalRewardAmountLabel.value ?? rewardLabel.value,
)
const { isWatchOnly } = storeToRefs(useWalletStore())
const { openAccessDialog } = useAccessStore()

const rewardsStore = useRewardsStore()
const {
  minSpendTrade,
  rewardAmount,
  rewardAsset,
  hasClaimableTradeReward,
  isClaimingTradeReward,
} = storeToRefs(rewardsStore)

const track = ref<HTMLElement | null>(null)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)

const updateScroll = () => {
  const el = track.value
  if (!el) return
  canScrollLeft.value = el.scrollLeft > 1
  canScrollRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}

const scrollNext = () => {
  track.value?.scrollBy({ left: 460, behavior: 'smooth' })
}

const scrollPrev = () => {
  track.value?.scrollBy({ left: -460, behavior: 'smooth' })
}

onMounted(updateScroll)
useResizeObserver(track, updateScroll)
// The hold card joins or leaves the row with its campaign's listing. That
// changes what there is to scroll without resizing the row itself, so it is
// measured again once the card is in or out of the DOM.
watch(isCampaignListed, updateScroll, { flush: 'post' })

const isTradeInfoOpen = ref(false)

const onTradeCampaign = () => walletMenuStore.openPanel('trade')
const onBuy = () => walletMenuStore.openPanel('purchase')
const onMoreInfo = () => holdingsStore.openModal()
const onTradeInfo = () => {
  isTradeInfoOpen.value = true
}

// The trade card's button: "Trade", or "Claim 5 USDC" once a trade of this
// wallet's has a reward to ask for. `id` is what analytics gets.
const tradeCardCta = computed<{ label: string; id: string }>(() =>
  hasClaimableTradeReward.value
    ? {
        label: t('rwaRewards.claim_amount', {
          amount: `${rewardAmount.value} ${rewardAsset.value}`,
        }),
        id: 'claim',
      }
    : { label: t('rwaRewards.trade'), id: 'trade' },
)

const onTradePrimary = () => {
  if (!hasClaimableTradeReward.value) {
    onTradeCampaign()
    return
  }
  // No signature is asked for, so a watch-only address can claim too. The
  // store shows the outcome.
  void rewardsStore.claimTradeRewards()
}

// Null for a missing or unparseable date, so callers can drop the copy rather
// than render a countdown of "0 days".
const msUntil = (ts?: string | null) => {
  if (!ts) return null
  const ms = new Date(ts).getTime()
  return Number.isNaN(ms) ? null : ms - Date.now()
}

const holdCardStatus = computed<
  | 'ongoing'
  | 'holding'
  | 'claimed'
  | 'claimable'
  | 'lost'
  | 'expired'
  | 'paused'
  | 'full'
  | 'ended'
  | 'banned'
  | 'underReview'
  | 'notEligible'
>(() => {
  // Outranks the wallet's own progress in the badge: the review is what decides
  // whether any of that progress pays out.
  if (isUnderReview.value) return 'underReview'
  // Ahead of the closed-season states on purpose: a reward earned before the
  // budget ran out is still owed, so the claim path has to stay reachable.
  if (status.value === 'earned') return 'claimable'
  if (status.value === 'holding') return 'holding'
  if (status.value === 'claimed') return 'claimed'
  // A finished entry keeps its own badge in either round; whether it can be
  // retried is decided by the CTA (only a broken round-1 hold, and only while
  // the season still registers trades).
  if (status.value === 'lost') return 'lost'
  if (status.value === 'expired') return 'expired'
  if (status.value === 'temporarilyPaused') return 'paused'
  if (status.value === 'campaignFull') return 'full'
  if (status.value === 'campaignEnded') return 'ended'
  if (status.value === 'banned') return 'banned'
  if (status.value === 'notEligible') return 'notEligible'
  // Listed before the season has started, or before anything is known of it:
  // the plain offer, with no badge. Nothing has ended or filled up. No trade
  // can be registered yet, so `canEarnReward` keeps the trade button away.
  if (!isCampaignVisible.value) return 'ongoing'
  // The offer can be closed to new trades — surface why, rather than "ends in N days".
  if (!canRegisterTrade.value) return isCampaignEnded.value ? 'ended' : 'full'
  return 'ongoing'
})

// The title and the description are identical in every state.
const holdCardDescription = computed(() =>
  t('rwaRewards.hold_description', {
    amount: qualificationAmount.value,
    total: totalLabel.value,
  }),
)

// `id` is the stable value reported to analytics; the label is localized and
// would otherwise split one funnel across every locale. An empty label hides
// the button — the terminal states only keep "More info".
const holdCardCta = computed<{ label: string; id: string }>(() => {
  switch (holdCardStatus.value) {
    // Stays "Claim" even for an address that can't sign yet: the click routes
    // through the login it needs, so the offer never reads as unavailable.
    case 'claimable':
      return {
        label: t('rwaRewards.claim_amount', { amount: rewardLabel.value }),
        id: 'claim',
      }
    case 'holding':
      return { label: t('rwaRewards.check_progress'), id: 'check_progress' }
    case 'claimed':
      return { label: '', id: 'claimed' }
    // A broken round-1 hold can be started over. An expired entry still
    // counts as the wallet's one, and a finished round 2 is terminal.
    case 'lost':
    case 'expired':
      return canRetryTrade.value
        ? { label: t('rwaRewards.trade_again'), id: 'trade_again' }
        : { label: '', id: holdCardStatus.value }
    // The web budget is spent: nothing to do here but read more.
    case 'full':
      return { label: '', id: 'full' }
    // The offer, with the season open: no invitation for a wallet that has
    // used its one entry (it hid that entry, so the card is back here).
    case 'ongoing':
      return canEarnReward.value
        ? { label: t('rwaRewards.trade'), id: 'trade' }
        : { label: '', id: 'ongoing' }
    default:
      return { label: t('rwaRewards.trade'), id: 'trade' }
  }
})

// Only the states with something actionable keep a live button, and the claim
// is held closed while one is already in flight.
const holdPrimaryDisabled = computed(
  () =>
    !['ongoing', 'holding', 'claimable', 'lost', 'expired'].includes(
      holdCardStatus.value,
    ) ||
    (holdCardStatus.value === 'claimable' && isClaiming.value),
)

const onHoldPrimary = async () => {
  if (holdCardStatus.value === 'claimable') {
    // Same guards as the top card and the offer modal: a watch-only address is
    // sent to log in, and a claim already in flight is left alone.
    if (isWatchOnly.value) {
      openAccessDialog()
      return
    }
    const reward = activeReward.value
    if (!reward || isClaiming.value) return
    // Toasts (success/error) are emitted by holdingsStore.claim itself.
    await holdingsStore.claim(reward)
    return
  }
  if (holdCardStatus.value === 'holding') {
    onMoreInfo()
    return
  }
  onTradeCampaign()
}

// "3 weeks" when the hold is a whole number of weeks of days; otherwise the
// hold as the store states it: "10 days", or "5 minutes" on staging.
const heldForDuration = computed(() => {
  const { amount, unit } = activeHoldDuration.value
  if (unit === 'days' && amount % 7 === 0) {
    const weeks = amount / 7
    return `${weeks} ${t('rwaRewards.unit_week', weeks)}`
  }
  return activeHoldDurationLabel.value
})

const holdCardStatusText = computed(() => {
  switch (holdCardStatus.value) {
    case 'holding': {
      // Counted in the hold's own unit: days in production, and staging's
      // 5-minute hold in minutes rather than as "1 more day" throughout.
      const { amount: count, unit } = holdTimeLeft(
        msUntil(activeReward.value?.qualification_timestamp),
        activeHoldDuration.value,
      )
      if (unit !== 'days')
        return t('rwaRewards.hold_for_more_time', {
          time: `${count} ${t(DURATION_UNIT_KEYS[unit], count)}`,
          amount: rewardLabel.value,
        })
      return t(
        'rwaRewards.hold_for_more_days',
        { count, amount: rewardLabel.value },
        count,
      )
    }
    case 'claimable':
      return t('rwaRewards.held_for', { duration: heldForDuration.value })
    case 'claimed':
      return t('rwaRewards.reward_claimed')
    case 'lost':
      return t('rwaRewards.not_held_long_enough')
    case 'expired':
      return t('rwaRewards.reward_expired')
    case 'paused':
      return t('rwaRewards.temporarily_paused')
    // Per design, the maxed-out card carries the "Trading period ended" badge.
    case 'full':
    case 'ended':
      return t('rwaRewards.campaign_ended')
    case 'underReview':
      return t('rwaRewards.under_review')
    case 'banned':
      return t('rwaRewards.modal_banned_title')
    case 'notEligible':
      return t('rwaRewards.modal_not_eligible_title')
    // An open offer carries no badge: the card hides an empty one entirely.
    default:
      return ''
  }
})
</script>

<style scoped>
.carousel-track {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.carousel-track::-webkit-scrollbar {
  display: none;
}
</style>
