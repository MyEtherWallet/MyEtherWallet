<template>
  <section
    class="flex flex-col gap-4 rounded-16 bg-background-alternative p-6 md:flex-row md:items-center md:justify-between"
    data-testid="portfolio-explore"
  >
    <AppContentGroup
      :title="t('portfolio.explore.title')"
      :description="t('portfolio.explore.description')"
    />
    <!-- TBD: chips have nowhere to go until "someone else's portfolio" exists. -->
    <ul class="flex flex-wrap gap-3">
      <li v-for="name in MOCK_EXPLORE_PORTFOLIOS" :key="name">
        <AppChip :label="name">
          <template #avatar="{ size }">
            <AppAvatar type="initial" :initial="name" :size="size" />
          </template>
        </AppChip>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppChip from '@/components/chip/AppChip.vue'
import AppContentGroup from '@components/content_group/AppContentGroup.vue'
import { MOCK_EXPLORE_PORTFOLIOS } from '../mocks/explorePortfolios'

const { t } = useI18n()
</script>
