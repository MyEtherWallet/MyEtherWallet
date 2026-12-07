<script setup lang="ts">
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import { usePortfolioActivity } from './composables/usePortfolioActivity'

const { rows } = usePortfolioActivity()
</script>

<template>
  <section
    class="flex flex-col gap-5 rounded-16 bg-background-alternative p-6"
    data-testid="portfolio-activity"
  >
    <header class="flex flex-col gap-1">
      <h2 class="text-heading-base text-text-default">
        {{ $t('portfolio.activity.title') }}
      </h2>
      <p class="text-text-base text-text-subtle">
        {{ $t('portfolio.activity.description') }}
      </p>
    </header>

    <ul v-if="rows.length" class="flex flex-col gap-5">
      <li
        v-for="row in rows"
        :key="row.id"
        class="flex items-center gap-3"
        data-testid="activity-row"
      >
        <div class="flex shrink-0 items-center">
          <AppAvatar
            v-for="(item, index) in row.avatars"
            :key="index"
            :type="item.type"
            :symbol="item.symbol"
            :url="item.url"
            size="m"
            :class="{ '-mr-3': index < row.avatars.length - 1 }"
          />
        </div>
        <p class="min-w-0 flex-1 truncate">
          <span class="text-label-base text-text-default">{{ row.title }}</span>
          <span class="text-text-xs text-text-subtle">{{
            ` ${row.detail}`
          }}</span>
        </p>
        <span
          v-if="row.amount"
          class="shrink-0 text-label-base text-text-default"
        >
          {{ row.amount }}
        </span>
      </li>
    </ul>
    <p
      v-else
      class="text-text-sm text-text-subtle"
      data-testid="activity-empty"
    >
      {{ $t('portfolio.activity.empty') }}
    </p>
  </section>
</template>
