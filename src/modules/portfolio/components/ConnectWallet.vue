<template>
  <section
    class="flex flex-col items-center justify-center gap-8 rounded-16 bg-background-alternative px-6 py-16 text-center lg:px-24"
    data-testid="portfolio-connect-wallet"
  >
    <div class="flex" aria-hidden="true">
      <AppAvatar
        v-for="logo in logos"
        :key="logo.symbol"
        :type="logo.type"
        :url="logo.url"
        :symbol="logo.symbol"
        size="m"
        class="rounded-full ring-1 ring-background-alternative not-first:-ml-2"
      />
    </div>
    <div class="flex max-w-[456px] flex-col gap-1">
      <h2 class="text-heading-base text-text-default">
        {{ t('portfolio.connect_wallet.title') }}
      </h2>
      <p class="text-text-base text-text-subtle">
        {{ t('portfolio.connect_wallet.description') }}
      </p>
    </div>
    <div class="flex flex-col items-center gap-4">
      <AppBaseButton @click="connectWallet">
        {{ t('portfolio.connect_wallet.connect_button') }}
      </AppBaseButton>
      <AppBaseButton type="link" @click="createWallet">
        {{ t('portfolio.connect_wallet.create_button') }}
      </AppBaseButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import { useWalletFlowRoute } from '@/composables/useWalletFlowRoute'
import { useStocksStore } from '@/stores/stocksStore'
import ethLogo from '@/assets/icons/tokens/eth.svg'
import usdcLogo from '@/assets/images/rwa-rewards/usdc-icon.png'

/** Shown in place of the value chart until a wallet is connected. */
const { t } = useI18n()
const router = useRouter()
const { stockIconBySymbol } = useStocksStore()
// Host-scoped, so this empty state opens the flow over whichever page renders it.
const { accessRoute, createRoute } = useWalletFlowRoute()

// Stock logos come from the stocks API, never bundled.
const stock = (symbol: string) => ({
  type: 'stocks' as const,
  symbol,
  url: stockIconBySymbol(symbol),
})
const logos = computed(() => [
  { type: 'cryptoAsset' as const, symbol: 'USDC', url: usdcLogo },
  stock('AAPL'),
  stock('NVDA'),
  stock('AMZN'),
  stock('COIN'),
  { type: 'cryptoAsset' as const, symbol: 'ETH', url: ethLogo },
])

const connectWallet = () => router.push(accessRoute.value)
const createWallet = () => router.push(createRoute.value)
</script>
