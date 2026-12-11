<template>
  <div>
    <button
      v-if="showBanner"
      class="w-full hoverNoBG rounded-16 flex items-center justify-between border border-solid p-4 gap-5"
      :class="qualifies ? 'border-border-success' : 'border-border-default'"
      @click="onClick"
    >
      <!-- Variation 1: Trade qualifies for rewards -->
      <div v-if="qualifies" class="flex items-center gap-3">
        <AppIcon
          name="check-circle"
          variant="filled"
          class="text-text-success shrink-0"
        />
        <p class="text-s-14 font-semibold">
          {{ t('rewards.trade_qualifies') }}
        </p>
      </div>

      <!-- Variations 2 & 3: Trade is not eligible for rewards -->
      <div v-else class="flex items-center gap-3 text-s-14">
        <AppIcon
          name="exclamation-circle"
          variant="filled"
          class="text-text-warning shrink-0"
        />
        <div class="text-left">
          <p class="font-semibold">{{ t('rewards.trade_not_eligible') }}</p>
          <!-- Variation 3: cash out transactions never qualify -->
          <p v-if="isCashout && canClaimHold" class="text-text-subtle mt-0.5">
            {{ t('rewards.cashout_not_qualify') }}
          </p>
          <!-- Variation 2: below the minimum spend threshold -->
          <p v-else class="text-text-subtle mt-0.5">
            {{ t('rewards.trade_more_to_qualify', { amount: amountNeeded }) }}
          </p>
        </div>
      </div>
      <AppIcon
        v-if="!qualifies"
        name="chevron-right"
        variant="filled"
        size="xxs"
      />
    </button>
    <rwa-trade-info-modal
      v-if="isTradeInfoOpen"
      v-model:is-open="isTradeInfoOpen"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
const { t } = useI18n()
import { useRewardsStore } from '@/stores/rewardsStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import AppIcon from '@/components/icon/AppIcon.vue'
import RwaTradeInfoModal from '@/modules/rwa_rewards/RwaTradeInfoModal.vue'
import {
  analytics,
  TradeConfirmationBannerEvent,
  RerwadsAndOffersEvent,
} from '@/analytics'

const props = defineProps<{
  // USD value of the trade (the amount being spent)
  tradeAmount: string
  // Whether the trade is a cash out (selling a tradable asset for a supporting asset)
  isCashout: boolean
}>()

const rewardsStore = useRewardsStore()
const { isBanned, canClaimTradeReward, ruleMinSpendUsd, isRewardsPaused } =
  storeToRefs(rewardsStore)

// The wallet's own verdict, and the program not switched off by the backend
// (by rule or by pool): a paused program is not promised here.
const canClaimTrade = computed(
  () =>
    canClaimTradeReward.value &&
    isBanned.value === false &&
    !isRewardsPaused.value,
)
const holdingsStore = useHoldingsStore()
const { status, canRetryTrade, canRegisterTrade, qualificationUsd } =
  storeToRefs(holdingsStore)

// Only surface the hold campaign while a new trade can still earn its reward —
// otherwise fall through to the trade campaign. `canRetryTrade` is false once
// the season is closed to new entries and once this wallet has used its one
// entry (holding, qualified or paid). It also keeps a terminal round 2
// (lost/expired) from re-offering: there's no retry after the second round.
const canClaimHold = computed(
  () =>
    canRetryTrade.value &&
    (status.value === 'default' ||
      status.value === 'expired' ||
      status.value === 'lost'),
)

// Which reward campaign this banner is surfacing
const campaign = computed<'hold' | 'trade'>(() =>
  canClaimHold.value ? 'hold' : 'trade',
)

// Which pop up the click opens follows the server's answer about the hold
// season, not our own switch: Trade & Hold while the season takes new entries
// (`canRegisterTrade`: started, not ended, budget left, not refused), the trade
// rewards info otherwise. That holds for either campaign's banner, so a wallet
// that has used its hold entry still lands on Trade & Hold while the season is
// open. With neither program on offer the banner is not shown at all.
const isTradeInfoOpen = ref(false)
const onClick = () => {
  analytics.trackRewardsAndOffersEvent(
    RerwadsAndOffersEvent.CLICKED_MORE_INFO,
    {
      campaign: campaign.value,
      cta: qualifies.value ? 'qualifies' : 'not_eligible',
      location: 'trade_confirmation',
    },
  )
  if (canRegisterTrade.value) {
    holdingsStore.openModal()
  } else {
    isTradeInfoOpen.value = true
  }
}

// Both thresholds come from the server, so this banner can't promise a reward the
// backend then declines: the hold amount is the campaign's `qualification_value`
// (the value the server checks a buy against when it registers it), and the trade
// amount is the served rule's `minTradeAmountUsd` — never the config fallback.
// 0 means "not known yet", which `qualifies` below treats as not qualifying.
const minSpend = computed(() =>
  canClaimHold.value
    ? (qualificationUsd.value ?? 0)
    : canClaimTrade.value
      ? (ruleMinSpendUsd.value ?? 0)
      : 0,
)

// Only render once the threshold is known: a trade banner with no served rule
// would either promise on a stale constant or tell the user to trade "$0 more".
const showBanner = computed(
  () =>
    canClaimHold.value ||
    (canClaimTrade.value && ruleMinSpendUsd.value !== null),
)

const toAmountNumber = computed(() => Number(props.tradeAmount))

const qualifies = computed(() => {
  const spendingThresholdReached =
    minSpend.value > 0 && toAmountNumber.value >= minSpend.value
  if (canClaimHold.value) return spendingThresholdReached && !props.isCashout
  return spendingThresholdReached && canClaimTrade.value
})

// How much more (USD) the user needs to trade to reach the threshold
const amountNeeded = computed(() => {
  const diff = minSpend.value - toAmountNumber.value
  return diff > 0 ? diff.toFixed(2) : '0.00'
})

// Report the banner impression once it becomes visible
watch(
  showBanner,
  visible => {
    if (visible) {
      analytics.trackTradeConfirmationBannerEvent(
        TradeConfirmationBannerEvent.SHOWN,
        {
          campaign: campaign.value,
          isQualified: qualifies.value,
        },
      )
    }
  },
  { immediate: true },
)
</script>
