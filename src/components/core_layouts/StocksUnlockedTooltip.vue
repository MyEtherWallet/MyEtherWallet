<template>
  <base-tooltip
    :anchor="anchor"
    :visible="showReminder && !isOpenSideMenu"
    tone="dark"
    @dismiss="dismissReminder"
  >
    <div
      class="flex items-start gap-3 pr-6"
      data-testid="stocks-unlocked-reminder"
    >
      <AppAvatar type="icon" size="s" tone="success" class="shrink-0">
        <template #icon>
          <AppIcon name="check" />
        </template>
      </AppAvatar>
      <AppContentGroup
        tone="inverse"
        :title="t('portfolio.stocks_unlocked.title')"
        :description="t('portfolio.stocks_unlocked.description')"
      />
    </div>
  </base-tooltip>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import BaseTooltip from '@/components/core_layouts/BaseTooltip.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppContentGroup from '@/components/content_group/AppContentGroup.vue'
import { useStocksUnlockStore } from '@/stores/stocksUnlockStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'

/**
 * Points at Trade in the action bar while the wallet holds crypto but no
 * stocks, until it's dismissed (for good) or the wallet gets stocks. Out of the
 * way while a panel is open. Takes priority over MarketingTooltip.
 */
defineProps<{ anchor: HTMLElement | null }>()

const { t } = useI18n()
const unlock = useStocksUnlockStore()
const { showReminder } = storeToRefs(unlock)
const { dismissReminder } = unlock
const { isOpenSideMenu } = storeToRefs(useWalletMenuStore())
</script>
