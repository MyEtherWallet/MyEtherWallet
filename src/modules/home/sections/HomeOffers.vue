<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppRewardsCard from '@/components/AppRewardsCard.vue'
import RwaTradeInfoModal from '@/modules/rwa_rewards/RwaTradeInfoModal.vue'
import { useHomeOffers, type HomeOffer } from '../composables/useHomeOffers'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useHoldingsStore } from '@/stores/holdingsStore'
import { useRewardsStore } from '@/stores/rewardsStore'
import { storeToRefs } from 'pinia'
import configs from '@/configs'
import peggyAstronaut from '@/assets/images/home/offers/peggy-astronaut.svg'

const { t } = useI18n()
const { offers } = useHomeOffers()
const walletMenu = useWalletMenuStore()
const holdingsStore = useHoldingsStore()
// The trade offer's headline carries the campaign minimum and its highlight
// the reward amount; both come from the rewards store (the served rule, with
// the config fallback) so they move with the terms dialog and banner.
const { minSpendTrade, rewardAmount } = storeToRefs(useRewardsStore())

// The trade and hold offers promote the two rewards programs. The trade offer
// shows while its program is switched on in configs. The hold offer shows
// while the store lists the campaign: switched on and not before the season's
// start. It needs no season rules, the card states none, so it also shows to
// a visitor the season refuses; the modal it opens tells them why.
// Each of the two also has its own switch in configs, which hides the card
// alone and leaves its program running.
const { isCampaignListed } = storeToRefs(holdingsStore)
const isOfferOn = ({ id }: HomeOffer) =>
  (id !== 'trade' ||
    (configs.HOME_TRADE_OFFER_ENABLED && configs.MEW_REWARDS_API_ENABLED)) &&
  (id !== 'hold' || (configs.HOME_HOLD_OFFER_ENABLED && isCampaignListed.value))

// Reuse the Portfolio "Rewards & offers" popups: the trade offer opens the
// "Trade and get 5 USDC" learn-more modal (Portfolio's trade card), the hold
// offer opens the holdings rewards modal (Portfolio's hold card, store-driven
// and mounted app-wide). Buy keeps its wallet side-panel.
const isTradeInfoOpen = ref(false)
const onOfferClick = (offer: HomeOffer) => {
  if (offer.id === 'trade') isTradeInfoOpen.value = true
  else if (offer.id === 'hold') holdingsStore.openModal()
  else walletMenu.openPanel(offer.panel)
}
</script>

<template>
  <!-- Container-query layout so the cards reflow on the AVAILABLE width (which
       shrinks when the wallet side panel opens): stacked on mobile, then all
       three side-by-side from ~768 viewport (container ~624) up. -->
  <div class="@container">
    <div class="relative grid grid-cols-1 gap-6 @min-[624px]:grid-cols-3">
      <!-- peggy peeks out from behind the cards: it's the first (earliest-DOM)
           positioned child, so with no positive z-index the cards paint over its
           lower half, giving the "emerging from behind" look. Only shown in the
           multi-column layout, and only while the row is full: with an offer
           switched off there is no card on the right for it to peek from. -->
      <img
        v-if="offers.every(isOfferOn)"
        :src="peggyAstronaut"
        alt=""
        aria-hidden="true"
        class="pointer-events-none absolute -top-[116px] right-6 hidden h-[120px] w-auto -scale-x-100 @min-[624px]:block"
      />
      <template v-for="o in offers" :key="o.id">
        <AppRewardsCard
          v-if="isOfferOn(o)"
          :category="t(o.categoryKey)"
          :icon="o.icon"
          :title="t(o.titleKey, { min: minSpendTrade })"
          :highlight="t(o.highlightKey, { amount: rewardAmount })"
          :gradient="o.gradient"
          @click="onOfferClick(o)"
        />
      </template>
    </div>
  </div>
  <RwaTradeInfoModal v-if="isTradeInfoOpen" v-model:is-open="isTradeInfoOpen" />
</template>
