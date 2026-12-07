<script setup lang="ts">
import AppNoChainBalance from '@/components/AppNoChainBalance.vue'
import { ClickTokenTradeLocation } from '@/analytics/events'

/** Stands in for the chart and tables while the wallet holds nothing. */
</script>

<template>
  <section
    class="flex flex-col items-center justify-center gap-4 rounded-16 bg-background-alternative px-6 py-12 text-center"
    data-testid="portfolio-empty"
  >
    <h2 class="text-heading-lg text-text-default">
      {{ $t('portfolio.empty.title') }}
    </h2>
    <AppNoChainBalance
      :source="ClickTokenTradeLocation.PORTFOLIO_NO_BALANCE"
      class="max-w-[320px]"
    />
  </section>
</template>
