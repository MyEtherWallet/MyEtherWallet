<template>
  <div class="flex flex-col gap-6">
    <ConnectWallet v-if="!isWalletConnected" />

    <template v-else>
      <div
        class="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-[416px_minmax(0,1fr)]"
      >
        <div class="flex flex-col gap-6">
          <PortfolioBalanceCard class="flex-1" />
          <PortfolioPerpsCard />
        </div>
        <PortfolioValueChart v-if="!isEmpty" />
        <PortfolioEmptyCard v-else />
      </div>

      <!-- Kept on an empty wallet: its menu is where custom assets get added. -->
      <PortfolioAssets />
      <PortfolioBreakdown />
      <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <PortfolioPerformance v-if="!isEmpty" />
        <PortfolioActivity :class="{ 'lg:col-span-2': isEmpty }" />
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
import ConnectWallet from '@/modules/portfolio/components/ConnectWallet.vue'
import PortfolioEmptyCard from '@/modules/portfolio/components/PortfolioEmptyCard.vue'
import PortfolioBalanceCard from '@/modules/portfolio/PortfolioBalanceCard.vue'
import PortfolioPerpsCard from '@/modules/portfolio/PortfolioPerpsCard.vue'
import PortfolioValueChart from '@/modules/portfolio/PortfolioValueChart.vue'
import PortfolioAssets from '@/modules/portfolio/PortfolioAssets.vue'
import PortfolioBreakdown from '@/modules/portfolio/PortfolioBreakdown.vue'
import PortfolioPerformance from '@/modules/portfolio/PortfolioPerformance.vue'
import PortfolioActivity from '@/modules/portfolio/PortfolioActivity.vue'
import RwaRewardsSection from '@/modules/rwa_rewards/RwaRewardsSection.vue'
import { usePortfolioHoldings } from '@/modules/portfolio/composables/usePortfolioHoldings'

const { hasBalances, isLoadingBalances, isWalletConnected } =
  storeToRefs(useWalletStore())
const { isTradingRestrictedInRegion } = storeToRefs(useGlobalStore())
const { holdings } = usePortfolioHoldings()

// Custom tokens count: a wallet holding only those is not empty.
const isEmpty = computed(
  () =>
    !isLoadingBalances.value && !hasBalances.value && !holdings.value.length,
)
</script>
