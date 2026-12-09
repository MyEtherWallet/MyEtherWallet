<template>
  <app-modal
    v-model="isOpen"
    :show-close-button="false"
    :aria-label="$t('rwaRewards.announcement_title')"
  >
    <div class="flex flex-col overflow-hidden">
      <img
        :src="overlayImg"
        alt=""
        class="w-full select-none pointer-events-none"
      />
      <div class="flex flex-col p-6 gap-10">
        <div class="flex flex-col gap-4">
          <h1 class="text-heading-xl text-black text-center">
            {{ $t('rwaRewards.announcement_title') }}
          </h1>
          <p
            class="text-text-base text-text-subtle text-center whitespace-pre-line"
          >
            {{
              $t('rwaRewards.announcement_desc', {
                amount: announcementAmount,
                tradeAmount: rewardAmount,
              })
            }}
          </p>
        </div>
        <app-base-button
          type="secondary"
          class="w-full text-s-16 font-semibold tracking-[-0.32px]"
          @click="onGoToOffer"
        >
          {{ $t('rwaRewards.go_to_offer') }}
        </app-base-button>
      </div>
    </div>
  </app-modal>
</template>

<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRouter, useRoute } from 'vue-router'
import AppModal from '@/components/modal/AppModal.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import { useWalletStore } from '@/stores/walletStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import { useRewardsStore } from '@/stores/rewardsStore'
import { useRwaAnnouncementStore } from '@/stores/rwaAnnouncementStore'
import { useGlobalStore } from '@/stores/globalStore'
import overlayImg from '@/assets/images/rwa-rewards/tradeAndHoldFullscreenOverlayImg.png'
import {
  analytics,
  HoldRewardsBannerEvent,
  RerwadsAndOffersEvent,
} from '@/analytics'

const { t } = useI18n()
const walletStore = useWalletStore()
const { isWalletUnlocked } = storeToRefs(walletStore)
const holdingsStore = useHoldingsStore()
const { info, canEarnReward, isCampaignVisible, round1RewardAmountLabel } =
  storeToRefs(holdingsStore)
// The hold reward, e.g. "10 USDC".
const announcementAmount = computed(
  () => round1RewardAmountLabel.value ?? t('rwaRewards.reward_amount'),
)
// The weekly trade reward, a bare number: "5".
const { rewardAmount } = storeToRefs(useRewardsStore())
const announcement = useRwaAnnouncementStore()
const { seenSeason } = storeToRefs(announcement)
const globalStore = useGlobalStore()
const { isTradingAllowedInRegion } = storeToRefs(globalStore)
const { fetchTradingRestriction } = globalStore

const isOpen = ref(false)
// One announcement per page load, whatever changes afterwards.
let hasOpened = false
// The announcement is held back behind a wallet-flow overlay until the unlock.
let isWaitingForUnlock = false
// Tracks whether the modal was closed by taking the CTA, so the close watcher
// doesn't also report a dismissal for the same interaction.
let wentToOffer = false
let openDialogTimeout: ReturnType<typeof setTimeout> | null = null

const router = useRouter()
const route = useRoute()
// `route.meta` is not the page's until the first navigation has resolved.
const isRouterReady = ref(false)

// The season being announced, e.g. "web-season3"; empty until its block is in.
const seasonId = computed(() => info.value?.info?.season ?? '')

/**
 * Whether this browser is owed the announcement right now. None of it is known
 * at mount — the region check, the season block and the wallet's entries each
 * arrive on their own time, and the season starts at a set hour — so this is
 * watched, not read once:
 *
 * - the region check has answered, and trading is allowed here;
 * - the campaign shows at all (switched on, season block in, season started);
 * - a trade from this wallet can still earn the reward (the season takes
 *   entries, and the wallet has not used its one entry);
 * - the season has an id, and this browser was not shown it yet.
 */
const isDue = computed(
  () =>
    isTradingAllowedInRegion.value &&
    isCampaignVisible.value &&
    canEarnReward.value &&
    seasonId.value !== '' &&
    seenSeason.value !== seasonId.value,
)

const openDialog = () => {
  if (hasOpened || !isDue.value) return
  hasOpened = true
  isOpen.value = true
  announcement.markModalSeen(seasonId.value)
  analytics.trackHoldRewardsBannerEvent(HoldRewardsBannerEvent.MODAL_SHOWN)
}

const scheduleOpenDialog = () => {
  if (openDialogTimeout) clearTimeout(openDialogTimeout)
  openDialogTimeout = setTimeout(openDialog, 2000)
}

watch([isDue, isRouterReady], ([due, ready]) => {
  if (!due || !ready || hasOpened || isWaitingForUnlock) return
  // Only overlay records carry `meta.walletFlow`, and there is one per host
  // page. An access or create overlay is up for a wallet that is not unlocked
  // yet: the announcement waits for the unlock rather than cover it.
  if (!isWalletUnlocked.value && route.meta.walletFlow) {
    isWaitingForUnlock = true
    return
  }
  openDialog()
})

watch(isWalletUnlocked, unlocked => {
  if (!unlocked || !isWaitingForUnlock) return
  isWaitingForUnlock = false
  // Two seconds for the overlay to close. `openDialog` checks again then, by
  // which time the wallet's own entries have usually arrived.
  scheduleOpenDialog()
})

onMounted(async () => {
  // Shared and answered once per session, so asking here costs nothing.
  void fetchTradingRestriction()
  await router.isReady()
  isRouterReady.value = true
})

onBeforeUnmount(() => {
  if (openDialogTimeout) clearTimeout(openDialogTimeout)
})

// Record when the announcement is closed (any path) so the 24/7 weekend-trading
// dialog can surface 3 days later.
watch(isOpen, (open, wasOpen) => {
  if (wasOpen && !open) {
    announcement.markModalClosed()
    if (!wentToOffer) {
      analytics.trackHoldRewardsBannerEvent(
        HoldRewardsBannerEvent.MODAL_DISMISSED,
      )
    }
  }
})

const onGoToOffer = () => {
  wentToOffer = true
  analytics.trackRewardsAndOffersEvent(
    RerwadsAndOffersEvent.CLICKED_MORE_INFO,
    {
      campaign: 'hold',
      cta: 'go_to_offer',
      location: 'main-banner',
    },
  )
  isOpen.value = false
  holdingsStore.openModal()
}
</script>
