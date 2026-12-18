<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppTable from '@/components/table/AppTable.vue'
import AppTableRow from '@/components/table/AppTableRow.vue'
import AppTableCell from '@/components/table/AppTableCell.vue'
import type { TableColumn, TableSort } from '@/components/table/types'
import { useWalletStore } from '@/stores/walletStore'
import { useCurrency } from '@/composables/useCurrency'
import { getTokenCategory, type TokenCategory } from '@/utils/tokenCategories'
import AllocationBar from './components/AllocationBar.vue'
import FiatChangeCell from './components/FiatChangeCell.vue'
import HoldingBalanceCell from './components/HoldingBalanceCell.vue'
import PortfolioLogoStack from './components/PortfolioLogoStack.vue'
import { usePortfolioHoldings } from './composables/usePortfolioHoldings'
import { usePortfolioTableSize } from './composables/usePortfolioTableSize'
import { useTokenActions } from './composables/useTokenActions'
import {
  avatarTypeOf,
  BREAKDOWN_DEFAULT_SORT,
  groupByCategory,
  tokenRouteOf,
  type Holding,
} from './helpers/holdings'

/**
 * Holdings grouped by category, Balance ↓ until a column title re-sorts them.
 * The allocation bars follow row order, so they line up end to end. Each
 * category expands into its assets.
 */
const { t } = useI18n()
const { formatFiat } = useCurrency()
const { isLoadingBalances } = storeToRefs(useWalletStore())
const { holdings } = usePortfolioHoldings()
const { onTokenLinkClick } = useTokenActions()
const size = usePortfolioTableSize()

// TODO(BE): the balances API is adding a `category` per token; until it
// ships, tokens fall back to the portfolio's own buckets.
const FALLBACK_KEY: Record<TokenCategory, string> = {
  stocks: 'portfolio.breakdown.category.stocks',
  stables: 'portfolio.breakdown.category.stables',
  largeCap: 'portfolio.breakdown.category.large_cap',
  altcoins: 'portfolio.breakdown.category.altcoins',
}
const labelOf = (holding: Holding) =>
  holding.category || t(FALLBACK_KEY[getTokenCategory(holding)])

const sort = ref<TableSort | null>(null)
const groups = computed(() =>
  groupByCategory(
    holdings.value,
    labelOf,
    sort.value ?? BREAKDOWN_DEFAULT_SORT,
  ),
)

const columns = computed<TableColumn[]>(() => [
  {
    key: 'category',
    label: t('portfolio.breakdown.category_column'),
    sortable: true,
  },
  {
    key: 'balance',
    label: t('portfolio.assets.balance'),
    sortable: true,
    primary: true,
  },
  {
    key: 'change',
    label: t('portfolio.assets.change_24h'),
    sortable: true,
    largeOnly: true,
  },
  {
    key: 'allocation',
    label: t('portfolio.breakdown.allocation'),
    sortable: true,
    wide: true,
  },
])

const expanded = ref(new Set<string>())
const toggle = (label: string) => {
  const next = new Set(expanded.value)
  if (!next.delete(label)) next.add(label)
  expanded.value = next
}
</script>

<template>
  <section
    v-if="isLoadingBalances || groups.length"
    class="flex flex-col gap-6 rounded-16 bg-background-alternative"
    :class="size === 's' ? 'px-2 py-4' : 'p-6'"
    data-testid="portfolio-breakdown"
  >
    <h2
      class="text-heading-base text-text-default"
      :class="{ 'px-2': size === 's' }"
    >
      {{ t('portfolio.breakdown.title') }}
    </h2>
    <AppTable
      v-model:sort="sort"
      :columns="columns"
      :default-sort="BREAKDOWN_DEFAULT_SORT"
      :size="size"
      :aria-label="t('portfolio.breakdown.title')"
      :loading="isLoadingBalances"
      :loading-rows="4"
      actions
    >
      <template v-for="group in groups" :key="group.label">
        <AppTableRow
          :title="group.label"
          :description="t('portfolio.breakdown.assets', group.holdings.length)"
          :aria-expanded="expanded.has(group.label)"
          data-testid="breakdown-category"
          @click="toggle(group.label)"
        >
          <template #avatar="{ size: avatarSize }">
            <PortfolioLogoStack :tokens="group.holdings" :size="avatarSize" />
          </template>
          <AppTableCell
            column="balance"
            :value="formatFiat(group.fiat).display"
          />
          <FiatChangeCell
            column="change"
            :percent="group.change24hPercent"
            :fiat="group.change24h"
          />
          <AllocationBar :offset="group.offset" :share="group.share" />
          <template #actions>
            <AppIcon
              name="chevron-down"
              size="xxs"
              class="m-[3px] text-icon-default transition-transform"
              :class="{ 'rotate-180': expanded.has(group.label) }"
            />
          </template>
        </AppTableRow>
        <template v-if="expanded.has(group.label)">
          <AppTableRow
            v-for="holding in group.holdings"
            :key="holding.contract || holding.symbol"
            :title="holding.symbol"
            :description="holding.name"
            :to="tokenRouteOf(holding)"
            data-testid="breakdown-asset"
            @click="onTokenLinkClick(holding)"
          >
            <template #avatar="{ size: avatarSize }">
              <AppAvatar
                :size="avatarSize"
                :type="avatarTypeOf(holding)"
                :url="holding.logo_url"
                :symbol="holding.symbol"
                :class="size === 's' ? 'ml-2' : 'ml-4'"
              />
            </template>
            <HoldingBalanceCell :holding="holding" />
            <FiatChangeCell
              column="change"
              :percent="holding.price_change_percentage_24h ?? undefined"
              :fiat="holding.change24h"
            />
            <AllocationBar :offset="holding.offset" :share="holding.share" />
            <template #actions>
              <AppIcon
                name="chevron-right"
                size="xxs"
                class="m-[3px] text-icon-default"
              />
            </template>
          </AppTableRow>
        </template>
      </template>
    </AppTable>
  </section>
</template>
