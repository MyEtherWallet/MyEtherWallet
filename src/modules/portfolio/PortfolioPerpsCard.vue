<script setup lang="ts">
import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import PerpsSigningPrompt from '@/modules/perps/components/PerpsSigningPrompt.vue'
import { usePerpsAuth } from '@/modules/perps/composables/usePerpsAuth'
import { usePerpsPositions } from '@/modules/perps/composables/usePerpsPositions'
import { usePerpsRestriction } from '@/modules/perps/composables/usePerpsRestriction'
import { usePerpsStatus } from '@/modules/perps/composables/usePerpsStatus'
import { useWalletStore } from '@/stores/walletStore'
import { useGlobalStore } from '@/stores/globalStore'
import { ROUTES_MAIN } from '@/router/routeNames'
import { PerpsEventSource } from '@/analytics/events'

/**
 * Perpetuals account: open positions once signed in to perps, otherwise
 * "Not connected" with a Sign in right here when this wallet can sign.
 */
const { t } = useI18n()
const router = useRouter()
const { isWatchOnly } = storeToRefs(useWalletStore())
const { selectedNetwork } = storeToRefs(useGlobalStore())
const {
  token,
  login,
  isAuthenticating,
  showSigningPrompt,
  signingMessage,
  isHardwareWalletSigning,
  isWaitingForConfirm,
  confirmSign,
  cancelSign,
} = usePerpsAuth()
const { positions } = usePerpsPositions()
const { isPerpsRestricted } = usePerpsRestriction()
const { isServiceUnavailable } = usePerpsStatus()

// Perps signs on Ethereum only; the perps page walks other wallets through it.
const canSignIn = computed(
  () => !isWatchOnly.value && selectedNetwork.value === 'ETHEREUM',
)
const showSignIn = computed(() => !token.value && canSignIn.value)

const description = computed(() =>
  token.value
    ? t('portfolio.perps.open_positions', positions.value.length)
    : t('portfolio.perps.not_connected'),
)

const goToPerps = () => router.push({ name: ROUTES_MAIN.PERPS.NAME })
</script>

<template>
  <section
    v-if="!isPerpsRestricted"
    class="rounded-16 bg-background-alternative p-2"
    data-testid="portfolio-perps-card"
  >
    <AppCell
      :title="t('portfolio.perps.title')"
      :description="description"
      :interactive="!showSignIn"
      @click="goToPerps"
    >
      <template #description>
        <span :class="token ? 'text-text-brand' : 'text-text-subtle'">
          {{ description }}
        </span>
      </template>
      <template v-if="showSignIn" #action>
        <AppBaseButton
          size="small"
          :is-loading="isAuthenticating"
          :disabled="isServiceUnavailable"
          @click="login(PerpsEventSource.PORTFOLIO_PAGE)"
        >
          {{ t('perps.banner.sign-in-button') }}
        </AppBaseButton>
      </template>
      <template v-else #suffix>
        <AppIcon name="chevron-right" size="xs" class="text-icon-default" />
      </template>
    </AppCell>
    <PerpsSigningPrompt
      :show="showSigningPrompt"
      :message="signingMessage"
      :is-hardware-wallet="isHardwareWalletSigning"
      :is-waiting-for-confirm="isWaitingForConfirm"
      @confirm="confirmSign"
      @cancel="cancelSign"
    />
  </section>
</template>
