<template>
  <div
    v-if="showBanner"
    data-testid="stocks-unlocked-banner"
    class="flex flex-wrap items-center gap-4 rounded-16 bg-background-alternative p-5"
  >
    <span
      class="flex size-[42px] shrink-0 items-center justify-center rounded-full bg-background-brand-subtle text-icon-brand"
    >
      <AppIcon name="chart-bar" variant="filled" />
    </span>
    <AppContentGroup
      class="min-w-0 flex-1 basis-60"
      :title="t('portfolio.stocks_unlocked.title')"
      :description="t('portfolio.stocks_unlocked.description')"
    />
    <div class="flex shrink-0 items-center gap-3">
      <AppBaseButton
        size="medium"
        data-testid="stocks-unlocked-banner-cta"
        @click="openPanel('trade')"
      >
        {{ t('portfolio.stocks_unlocked.start_trading') }}
        <template #trailing>
          <AppIcon name="arrow-small-right" />
        </template>
      </AppBaseButton>
      <!-- Not in Figma: the rules ask for a way to dismiss it for good. -->
      <AppBtnIconClose
        :label="t('portfolio.stocks_unlocked.dismiss')"
        data-testid="stocks-unlocked-banner-dismiss"
        @close="dismissBanner"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppBtnIconClose from '@/components/AppBtnIconClose.vue'
import AppContentGroup from '@/components/content_group/AppContentGroup.vue'
import { useStocksUnlockStore } from '@/stores/stocksUnlockStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

/**
 * Home, above the cards: the wallet holds crypto but no stocks yet. Shows from
 * the visit after the first deposit until the wallet gets stocks or the banner
 * is dismissed (for good).
 */
const { t } = useI18n()
const unlock = useStocksUnlockStore()
const { showBanner } = storeToRefs(unlock)
const { dismissBanner } = unlock
const { openPanel } = useWalletMenuStore()
</script>
