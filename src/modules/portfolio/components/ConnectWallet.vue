<template>
  <section
    class="flex flex-col items-center gap-6 rounded-16 bg-background-alternative px-6 py-16 text-center"
    data-testid="portfolio-connect-wallet"
  >
    <div class="flex max-w-[480px] flex-col gap-2">
      <h1 class="text-heading-xl text-text-default">
        {{ t('portfolio.connect_wallet.title') }}
      </h1>
      <p class="text-text-base text-text-subtle">
        {{ t('portfolio.connect_wallet.description') }}
      </p>
    </div>
    <div class="flex flex-col items-center gap-3">
      <AppBaseButton class="min-w-[190px]" @click="connectWallet">
        {{ t('portfolio.connect_wallet.connect_button') }}
      </AppBaseButton>
      <p class="text-text-sm text-text-subtle">
        {{ t('portfolio.connect_wallet.or') }}
        <AppBaseButton type="link" size="small" @click="createWallet">
          {{ t('common.create_new_wallet') }}
        </AppBaseButton>
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppBaseButton from '@/components/AppBaseButton.vue'
import { useWalletFlowRoute } from '@/composables/useWalletFlowRoute'

const { t } = useI18n()
const router = useRouter()
// Host-scoped, so this empty state opens the flow over whichever page renders it.
const { accessRoute, createRoute } = useWalletFlowRoute()

const connectWallet = () => router.push(accessRoute.value)
const createWallet = () => router.push(createRoute.value)
</script>
