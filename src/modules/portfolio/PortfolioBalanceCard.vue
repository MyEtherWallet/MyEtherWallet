<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppDropdown from '@/components/dropdown/AppDropdown.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppDivider from '@/components/divider/AppDivider.vue'
import AppSkeleton from '@/components/skeleton/AppSkeleton.vue'
import AppTooltip from '@/components/tooltip/AppTooltip.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AvatarStatusDot from '@/components/avatar/AvatarStatusDot.vue'
import TheDepositDialog from '@/components/core_layouts/wallet/TheDepositDialog.vue'
import {
  BTN_ICON_SIZE,
  BTN_ICON_VARIANT_CLASS,
} from '@/components/btnIconTypes'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useGlobalStore } from '@/stores/globalStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useCurrency } from '@/composables/useCurrency'
import { truncateAddress } from '@/utils/filters'
import PortfolioLogoStack from './components/PortfolioLogoStack.vue'
import { usePortfolioHoldings } from './composables/usePortfolioHoldings'

const { t } = useI18n()
const { formatFiat } = useCurrency()
const {
  walletAddress,
  isWalletConnected,
  isWatchOnly,
  isLoadingBalances,
  totalFiatPortfolioValueBN,
  totalStockBalanceFiatBN,
} = storeToRefs(useWalletStore())
const { selectedChain } = storeToRefs(useChainsStore())
const { isTradingRestrictedInRegion } = storeToRefs(useGlobalStore())
const { openPanel, setSelectedPurchaseCoinId } = useWalletMenuStore()
const { holdings, isEmpty } = usePortfolioHoldings()

// No wallet or nothing in it: the wallet line sits in a grey pill and Stocks
// gets a hint instead of a value story.
const isBlank = computed(() => !isWalletConnected.value || isEmpty.value)
// Crypto but no stocks yet (e.g. right after the first ETH deposit).
const canStartTrading = computed(
  () =>
    !isBlank.value &&
    !isLoadingBalances.value &&
    !isWatchOnly.value &&
    !isTradingRestrictedInRegion.value &&
    totalFiatPortfolioValueBN.value.gt(0) &&
    totalStockBalanceFiatBN.value.isZero(),
)

const openDepositDialog = ref(false)

const byValue = computed(() =>
  [...holdings.value].sort((a, b) => b.fiat.comparedTo(a.fiat) ?? 0),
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
    // TBD(design): Figma has the (i) icon but no tooltip copy yet.
    hint: isBlank.value ? t('portfolio.balance.stocks_hint') : undefined,
    startTrading: canStartTrading.value,
  },
])

const buyCrypto = () => {
  setSelectedPurchaseCoinId(null)
  openPanel('purchase')
}
</script>

<template>
  <section
    class="flex flex-col gap-4 rounded-16 bg-background-alternative p-6"
    data-testid="portfolio-balance-card"
  >
    <p
      class="flex items-center gap-1 text-text-base text-text-subtle"
      :class="{ '-mx-4 -mt-4 rounded-12 bg-background-default p-3': isBlank }"
    >
      <span class="flex size-5 items-center justify-center">
        <span class="size-2">
          <AvatarStatusDot
            :type="isWalletConnected && !isWatchOnly ? 'success' : 'muted'"
          />
        </span>
      </span>
      <template v-if="isWalletConnected">
        <span>{{ truncateAddress(walletAddress ?? '') }}</span>
        <span aria-hidden="true">•</span>
        <span>{{ selectedChain?.nameLong }}</span>
      </template>
      <span v-else>{{ t('portfolio.balance.wallet_not_connected') }}</span>
    </p>
    <AppDivider v-if="!isBlank" />

    <div class="flex items-center justify-between gap-4">
      <AppSkeleton
        v-if="isLoadingBalances"
        shape="rectangle-rounded"
        class="h-12 w-48"
      />
      <p
        v-else
        class="min-w-0 truncate text-heading-3xl sm:text-heading-4xl"
        :class="isWalletConnected ? 'text-text-default' : 'text-text-disabled'"
        data-testid="portfolio-total"
      >
        {{ formatFiat(totalFiatPortfolioValueBN).display }}
      </p>
      <AppDropdown
        :title="t('portfolio.balance.add')"
        menu-role="menu"
        menu-align="end"
        :disabled="!isWalletConnected"
      >
        <template #trigger>
          <span
            class="flex items-center justify-center rounded-full"
            :class="[
              BTN_ICON_SIZE.l.box,
              isWalletConnected
                ? BTN_ICON_VARIANT_CLASS.brand
                : 'bg-background-default text-icon-disabled',
            ]"
          >
            <AppIcon name="plus-small" size="l" />
          </span>
        </template>
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.balance.trade_stocks')"
          @click="openPanel('trade')"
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

    <ul class="flex flex-1 flex-col gap-6">
      <li
        v-for="part in parts"
        :key="part.label"
        class="flex flex-col gap-3"
        :class="{
          '-mx-4 flex-1 rounded-16 bg-background-brand-subtle p-4':
            part.startTrading,
        }"
      >
        <div
          class="flex items-center gap-3 text-heading-base"
          :class="
            isWalletConnected ? 'text-text-default' : 'text-text-disabled'
          "
        >
          <PortfolioLogoStack :tokens="part.tokens" size="s" />
          <span class="min-w-0 flex-1 truncate">{{ part.label }}</span>
          <AppTooltip v-if="part.hint" :text="part.hint" />
          <AppSkeleton v-if="isLoadingBalances" class="h-5 w-20" />
          <span v-else>{{ formatFiat(part.value).display }}</span>
        </div>
        <!-- The box takes the card's spare height, the button centred in it. -->
        <div
          v-if="part.startTrading"
          class="flex flex-1 items-center justify-center"
        >
          <AppBaseButton
            size="medium"
            data-testid="start-trading"
            @click="openPanel('trade')"
          >
            {{ t('portfolio.balance.start_trading') }}
          </AppBaseButton>
        </div>
      </li>
    </ul>

    <TheDepositDialog v-model:open-dialog="openDepositDialog" />
  </section>
</template>
