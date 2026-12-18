<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import { usePerpsAuth } from '@/modules/perps/composables/usePerpsAuth'
import { usePerpsPositions } from '@/modules/perps/composables/usePerpsPositions'
import { usePerpsRestriction } from '@/modules/perps/composables/usePerpsRestriction'
import { ROUTES_MAIN } from '@/router/routeNames'

/**
 * Perpetuals account row: open positions once signed in to perps, otherwise
 * "Sign up". Either way the row opens the perps page, where signing happens.
 */
const { t } = useI18n()
const router = useRouter()
const { token } = usePerpsAuth()
const { positions } = usePerpsPositions()
const { isPerpsRestricted } = usePerpsRestriction()

const description = computed(() =>
  token.value
    ? t('portfolio.perps.open_positions', positions.value.length)
    : t('portfolio.perps.sign_up'),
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
      @click="goToPerps"
    >
      <template #description>
        <span :class="token ? 'text-text-brand' : 'text-text-subtle'">
          {{ description }}
        </span>
      </template>
      <template #suffix>
        <AppIcon name="chevron-right" size="xs" class="text-icon-default" />
      </template>
    </AppCell>
  </section>
</template>
