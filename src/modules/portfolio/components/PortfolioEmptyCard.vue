<template>
  <section
    class="flex flex-col items-center justify-center gap-8 rounded-16 bg-background-alternative px-6 py-16 text-center lg:px-24"
    data-testid="portfolio-empty"
  >
    <div class="flex flex-col items-center gap-4">
      <AppAvatar
        type="cryptoAsset"
        :url="ethLogo"
        symbol="ETH"
        size="xl"
        badge-top-left
      >
        <template #badge>
          <AppAvatarBadge type="icon">
            <AppIcon name="plus-small" />
          </AppAvatarBadge>
        </template>
      </AppAvatar>
      <div class="flex max-w-[418px] flex-col gap-1">
        <h2 class="text-heading-base text-text-default">
          {{ t('portfolio.empty.title') }}
        </h2>
        <p class="text-text-base text-text-subtle">
          {{ t('portfolio.empty.description') }}
        </p>
      </div>
    </div>
    <div class="flex w-full max-w-[341px] gap-4">
      <AppBaseButton
        type="secondary"
        class="flex-1"
        data-testid="empty-deposit"
        @click="openDeposit = true"
      >
        {{ t('portfolio.empty.deposit') }}
      </AppBaseButton>
      <AppBaseButton class="flex-1" data-testid="empty-buy" @click="buyEth">
        {{ t('portfolio.empty.buy') }}
      </AppBaseButton>
    </div>

    <AppDivider class="w-full" />

    <div class="flex flex-col items-center gap-1">
      <div class="flex items-center" aria-hidden="true">
        <AppAvatar
          v-for="logo in stockLogos"
          :key="logo.symbol"
          type="stocks"
          :url="stockIconBySymbol(logo.symbol)"
          :symbol="logo.symbol"
          :size="logo.size"
          class="rounded-full ring-1 ring-background-alternative"
          :class="logo.class"
        />
      </div>
      <AppBaseButton
        type="link"
        data-testid="empty-discover-stocks"
        @click="router.push({ name: ROUTES_MAIN.STOCKS.NAME })"
      >
        {{ t('portfolio.empty.discover_stocks') }}
      </AppBaseButton>
    </div>

    <TheDepositDialog v-model:open-dialog="openDeposit" />
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppAvatarBadge from '@/components/avatar/AppAvatarBadge.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppDivider from '@/components/divider/AppDivider.vue'
import TheDepositDialog from '@/components/core_layouts/wallet/TheDepositDialog.vue'
import { useStocksStore } from '@/stores/stocksStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { ROUTES_MAIN } from '@/router/routeNames'
import {
  analytics,
  ClickTokenTradeEvent,
  ClickTokenTradeLocation,
} from '@/analytics'
import ethLogo from '@/assets/icons/tokens/eth.svg'

/**
 * Shown in place of the value chart while the account holds nothing. ETH comes
 * first since it pays network fees: Deposit it, Buy it, or browse stocks.
 */
const { t } = useI18n()
const router = useRouter()
const { stockIconBySymbol } = useStocksStore()
const { openPanel, setSelectedPurchaseCoinId } = useWalletMenuStore()

const openDeposit = ref(false)

const buyEth = () => {
  analytics.trackClickTokenTradeEvent(ClickTokenTradeEvent.BUY, {
    location: ClickTokenTradeLocation.PORTFOLIO_NO_BALANCE,
    token: 'ETH',
  })
  setSelectedPurchaseCoinId('ethereum')
  openPanel('purchase')
}

// Figma's cluster: the middle logo largest and on top, the sides tucked under.
const stockLogos = [
  { symbol: 'NVDA', size: 'xs', class: '' },
  { symbol: 'AAPL', size: 's', class: 'z-10 -ml-1.5' },
  { symbol: 'AMZN', size: 'm', class: 'z-20 -ml-2.5' },
  { symbol: 'COIN', size: 's', class: 'z-10 -ml-2.5' },
  { symbol: 'TSLA', size: 'xs', class: '-ml-1.5' },
] as const
</script>
