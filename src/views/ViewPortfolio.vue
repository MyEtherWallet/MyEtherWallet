<template>
  <div class="flex flex-col gap-6">
    <div
      class="grid grid-cols-1 gap-6 xl:grid-cols-[416px_minmax(0,1fr)]"
      :class="{ 'sm:grid-cols-2': !isBlank }"
    >
      <div class="flex flex-col gap-6">
        <PortfolioBalanceCard class="flex-1" />
        <PortfolioPerpsCard v-if="isWalletConnected" />
      </div>
      <ConnectWallet v-if="!isWalletConnected" />
      <PortfolioEmptyCard v-else-if="isEmpty" />
      <PortfolioValueChart v-else />
    </div>

    <template v-if="isWalletConnected && isEmpty">
      <AppDivider />
      <PortfolioExplore />
    </template>
    <template v-else-if="isWalletConnected">
      <PortfolioAssets />
      <PortfolioBreakdown />
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PortfolioPerformance />
        <PortfolioActivity />
      </div>
      <RwaRewardsSection v-if="!isTradingRestrictedInRegion" />
    </template>

    <router-view />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useWalletStore } from '@/stores/walletStore'
import { useGlobalStore } from '@/stores/globalStore'
import AppDivider from '@/components/divider/AppDivider.vue'
import ConnectWallet from '@/modules/portfolio/components/ConnectWallet.vue'
import PortfolioEmptyCard from '@/modules/portfolio/components/PortfolioEmptyCard.vue'
import PortfolioExplore from '@/modules/portfolio/components/PortfolioExplore.vue'
import PortfolioBalanceCard from '@/modules/portfolio/PortfolioBalanceCard.vue'
import PortfolioPerpsCard from '@/modules/portfolio/PortfolioPerpsCard.vue'
import PortfolioValueChart from '@/modules/portfolio/PortfolioValueChart.vue'
import PortfolioAssets from '@/modules/portfolio/PortfolioAssets.vue'
import PortfolioBreakdown from '@/modules/portfolio/PortfolioBreakdown.vue'
import PortfolioPerformance from '@/modules/portfolio/PortfolioPerformance.vue'
import PortfolioActivity from '@/modules/portfolio/PortfolioActivity.vue'
import RwaRewardsSection from '@/modules/rwa_rewards/RwaRewardsSection.vue'
import { usePortfolioHoldings } from '@/modules/portfolio/composables/usePortfolioHoldings'

const { isWalletConnected } = storeToRefs(useWalletStore())
const { isTradingRestrictedInRegion } = storeToRefs(useGlobalStore())
const { isEmpty } = usePortfolioHoldings()

// No wallet or nothing in it: the cards stack until xl, and only the balance
// card plus a prompt show (Explore portfolios too once connected).
const isBlank = computed(() => !isWalletConnected.value || isEmpty.value)
</script>
