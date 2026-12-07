<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppDropdown from '@/components/dropdown/AppDropdown.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppDivider from '@/components/divider/AppDivider.vue'
import AppSkeleton from '@/components/skeleton/AppSkeleton.vue'
import AvatarStatusDot from '@/components/avatar/AvatarStatusDot.vue'
import TheDepositDialog from '@/components/core_layouts/wallet/TheDepositDialog.vue'
import {
  BTN_ICON_SIZE,
  BTN_ICON_VARIANT_CLASS,
} from '@/components/btnIconTypes'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useCurrency } from '@/composables/useCurrency'
import { truncateAddress } from '@/utils/filters'
import PortfolioLogoStack from './components/PortfolioLogoStack.vue'
import { usePortfolioHoldings } from './composables/usePortfolioHoldings'

const { t } = useI18n()
const { formatFiat } = useCurrency()
const {
  walletAddress,
  isWatchOnly,
  isLoadingBalances,
  totalFiatPortfolioValueBN,
  totalStockBalanceFiatBN,
} = storeToRefs(useWalletStore())
const { selectedChain } = storeToRefs(useChainsStore())
const walletMenu = useWalletMenuStore()
const { holdings } = usePortfolioHoldings()

const openDepositDialog = ref(false)

const byValue = computed(() =>
  [...holdings.value].sort((a, b) => b.fiatBalance - a.fiatBalance),
)
const parts = computed(() => [
  {
    label: t('common.crypto'),
    value: totalFiatPortfolioValueBN.value.minus(totalStockBalanceFiatBN.value),
    tokens: byValue.value.filter(holding => !holding.ondo),
  },
  {
    label: t('common.stocks'),
    value: totalStockBalanceFiatBN.value,
    tokens: byValue.value.filter(holding => holding.ondo),
  },
])

const buyCrypto = () => {
  walletMenu.setSelectedPurchaseCoinId(null)
  walletMenu.openPanel('purchase')
}
</script>

<template>
  <section
    class="flex flex-col gap-4 rounded-16 bg-background-alternative p-6"
    data-testid="portfolio-balance-card"
  >
    <p class="flex items-center gap-1 text-text-base text-text-subtle">
      <span class="flex size-5 items-center justify-center">
        <span class="size-2">
          <AvatarStatusDot :type="isWatchOnly ? 'muted' : 'success'" />
        </span>
      </span>
      <span>{{ truncateAddress(walletAddress ?? '') }}</span>
      <span aria-hidden="true">•</span>
      <span>{{ selectedChain?.nameLong }}</span>
    </p>
    <AppDivider />

    <div class="flex items-center justify-between gap-4">
      <AppSkeleton
        v-if="isLoadingBalances"
        shape="rectangle-rounded"
        class="h-12 w-48"
      />
      <p
        v-else
        class="min-w-0 truncate text-heading-3xl text-text-default sm:text-heading-4xl"
        data-testid="portfolio-total"
      >
        {{ formatFiat(totalFiatPortfolioValueBN).display }}
      </p>
      <AppDropdown
        :title="t('portfolio.balance.add')"
        menu-role="menu"
        menu-align="end"
      >
        <template #trigger>
          <span
            class="flex items-center justify-center rounded-full"
            :class="[BTN_ICON_SIZE.l.box, BTN_ICON_VARIANT_CLASS.brand]"
          >
            <AppIcon name="plus-small" size="l" />
          </span>
        </template>
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.balance.trade_stocks')"
          @click="walletMenu.openPanel('trade')"
        />
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.balance.buy_crypto')"
          @click="buyCrypto"
        />
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.balance.deposit_assets')"
          @click="openDepositDialog = true"
        />
      </AppDropdown>
    </div>

    <ul class="flex flex-col gap-6">
      <li
        v-for="part in parts"
        :key="part.label"
        class="flex items-center gap-3 text-heading-base text-text-default"
      >
        <PortfolioLogoStack :tokens="part.tokens" size="s" />
        <span class="min-w-0 flex-1 truncate">{{ part.label }}</span>
        <AppSkeleton v-if="isLoadingBalances" class="h-5 w-20" />
        <span v-else>{{ formatFiat(part.value).display }}</span>
      </li>
    </ul>

    <TheDepositDialog v-model:open-dialog="openDepositDialog" />
  </section>
</template>
