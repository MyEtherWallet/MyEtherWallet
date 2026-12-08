<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import type BigNumber from 'bignumber.js'
import { useI18n } from 'vue-i18n'
import AppTabBar from '@/components/AppTabBar.vue'
import AppDropdown from '@/components/dropdown/AppDropdown.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppTable from '@/components/table/AppTable.vue'
import AppTableRow from '@/components/table/AppTableRow.vue'
import AppTableCell from '@/components/table/AppTableCell.vue'
import {
  BTN_ICON_SIZE,
  BTN_ICON_VARIANT_CLASS,
} from '@/components/btnIconTypes'
import type { TableColumn, TableSort } from '@/components/table/types'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useCurrency } from '@/composables/useCurrency'
import { sortObjectArrayNumber, sortObjectArrayString } from '@/utils/sortArray'
import CustomAssets from './components/custom_assets/CustomAssets.vue'
import HoldingBalanceCell from './components/HoldingBalanceCell.vue'
import type { CustomAssetsView } from './components/custom_assets/types'
import { usePortfolioHoldings } from './composables/usePortfolioHoldings'
import { usePortfolioTableSize } from './composables/usePortfolioTableSize'
import { useTokenActions } from './composables/useTokenActions'
import { avatarTypeOf, tokenRouteOf, type Holding } from './helpers/holdings'
import { mockPnl } from './mocks/pnl'

const { t } = useI18n()
const { formatFiat, formatFiatChange } = useCurrency()
const { isLoadingBalances } = storeToRefs(useWalletStore())
const { currentChainhasSwapSupport } = storeToRefs(useChainsStore())
const { holdings, customAssetRows, hiddenCount } = usePortfolioHoldings()
const { onTokenLinkClick, swap, trade } = useTokenActions()
const size = usePortfolioTableSize()

const TABS = ['all', 'stocks', 'crypto'] as const
const tab = ref(0)
const tabLabels = computed(() => [
  t('portfolio.assets.all'),
  t('common.stocks'),
  t('common.crypto'),
])

const customView = ref<CustomAssetsView>(null)

const columns = computed<TableColumn[]>(() => [
  { key: 'symbol', label: t('portfolio.assets.asset_name'), sortable: true },
  {
    key: 'balance',
    label: t('portfolio.assets.balance'),
    sortable: true,
    primary: true,
  },
  { key: 'pnl', label: t('portfolio.assets.pnl'), sortable: true },
  { key: 'price', label: t('portfolio.assets.price'), sortable: true },
  {
    key: 'change',
    label: t('portfolio.assets.change_24h'),
    sortable: true,
    largeOnly: true,
  },
])
const DEFAULT_SORT: TableSort = { key: 'balance', direction: 'desc' }
const sort = ref<TableSort | null>(null)

interface AssetRow {
  holding: Holding
  route: ReturnType<typeof tokenRouteOf>
  symbol: string
  /** Sort values: NaN (no price) always sorts last. */
  balance: number
  pnl: number
  pnlFiat?: BigNumber
  pnlPercent?: number
  price: number
  change: number
}

const rows = computed<AssetRow[]>(() =>
  holdings.value
    .filter(
      holding =>
        TABS[tab.value] === 'all' ||
        (TABS[tab.value] === 'stocks') === Boolean(holding.ondo),
    )
    .map(holding => {
      const priced = Boolean(holding.price)
      const pnl = priced ? mockPnl(holding.symbol, holding.fiat) : undefined
      return {
        holding,
        route: tokenRouteOf(holding),
        symbol: holding.symbol,
        balance: priced ? holding.fiat.toNumber() : NaN,
        pnl: pnl ? pnl.fiat.toNumber() : NaN,
        pnlFiat: pnl?.fiat,
        pnlPercent: pnl?.percent,
        price: holding.price || NaN,
        change: holding.price_change_percentage_24h ?? NaN,
      }
    }),
)

const sorted = computed(() => {
  const { key, direction } = sort.value ?? DEFAULT_SORT
  // sortObjectArrayString's 'desc' is A→Z; flip it so the list follows the
  // header arrow (same as ModuleAllStock).
  return key === 'symbol'
    ? sortObjectArrayString(
        rows.value,
        'symbol',
        direction === 'asc' ? 'desc' : 'asc',
      )
    : sortObjectArrayNumber(rows.value, key as keyof AssetRow, direction)
})

const PAGE_SIZE = 10
const shownCount = ref(PAGE_SIZE)
watch(tab, () => (shownCount.value = PAGE_SIZE))
const shown = computed(() => sorted.value.slice(0, shownCount.value))
const remaining = computed(() => sorted.value.length - shown.value.length)

const EMPTY_KEY = {
  all: 'portfolio.assets.empty_all',
  stocks: 'portfolio.assets.empty_stocks',
  crypto: 'portfolio.assets.empty_crypto',
} as const

const canSwap = (holding: Holding) =>
  !holding.ondo && currentChainhasSwapSupport.value
</script>

<template>
  <section
    class="flex flex-col gap-6 rounded-16 bg-background-alternative"
    :class="size === 's' ? 'px-2 py-4' : 'p-6'"
    data-testid="portfolio-assets"
  >
    <header
      class="flex items-center justify-between gap-4"
      :class="{ 'px-2': size === 's' }"
    >
      <h2 class="text-heading-base text-text-default">
        {{ t('portfolio.assets.title') }}
      </h2>
      <AppDropdown
        :title="t('portfolio.assets.custom_assets_menu')"
        menu-role="menu"
        menu-align="end"
      >
        <template #trigger>
          <span
            class="flex items-center justify-center rounded-full text-icon-default"
            :class="[BTN_ICON_SIZE.s.box, BTN_ICON_VARIANT_CLASS.naked]"
          >
            <AppIcon name="ellipsis-vertical" size="xs" />
          </span>
        </template>
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.custom_assets.add_custom_asset')"
          @click="customView = 'add'"
        />
        <AppCell
          size="small"
          inset
          role="menuitem"
          :title="t('portfolio.assets.manage_custom_assets')"
          @click="customView = 'list'"
        />
      </AppDropdown>
    </header>

    <AppTabBar
      v-model="tab"
      :tabs="tabLabels"
      :class="{ 'mx-2': size === 's' }"
    />

    <AppTable
      v-if="isLoadingBalances || sorted.length"
      v-model:sort="sort"
      :columns="columns"
      :default-sort="DEFAULT_SORT"
      :size="size"
      :aria-label="t('portfolio.assets.title')"
      :loading="isLoadingBalances"
      :footer="remaining > 0 ? 'show-more' : undefined"
      :remaining="Math.min(remaining, PAGE_SIZE)"
      :actions="size !== 's'"
      @show-more="shownCount += PAGE_SIZE"
    >
      <AppTableRow
        v-for="{ holding, route, pnlFiat, pnlPercent } in shown"
        :key="holding.contract || holding.symbol"
        :title="holding.symbol"
        :description="holding.name"
        :to="route"
        v-on="route ? { click: () => onTokenLinkClick(holding) } : {}"
      >
        <template #avatar="{ size: avatarSize }">
          <AppAvatar
            :size="avatarSize"
            :type="avatarTypeOf(holding)"
            :url="holding.logo_url"
            :symbol="holding.symbol"
          />
        </template>
        <HoldingBalanceCell :holding="holding" />
        <AppTableCell
          column="pnl"
          :value="pnlFiat ? formatFiatChange(pnlFiat) : '-'"
          :change="pnlPercent"
        />
        <!-- At M the 24h change column drops: its % rides under the price. -->
        <AppTableCell
          column="price"
          :value="holding.price ? formatFiat(holding.price).display : '-'"
          :change="
            size === 'm'
              ? (holding.price_change_percentage_24h ?? undefined)
              : undefined
          "
        />
        <AppTableCell
          column="change"
          :value="holding.price_change_percentage_24h == null ? '-' : undefined"
          :change="holding.price_change_percentage_24h ?? undefined"
          :series="
            holding.sparkline_in_7d?.length
              ? holding.sparkline_in_7d
              : undefined
          "
        />
        <template #actions="{ size: rowSize }">
          <template v-if="rowSize === 'l'">
            <AppBaseButton
              v-if="holding.ondo"
              type="link"
              size="medium"
              @click="trade(holding)"
            >
              {{ t('common.trade') }}
            </AppBaseButton>
            <AppBaseButton
              v-else-if="canSwap(holding)"
              type="link"
              size="medium"
              @click="swap(holding)"
            >
              {{ t('common.swap') }}
            </AppBaseButton>
          </template>
          <AppIcon
            v-if="route"
            name="chevron-right"
            size="xxs"
            class="m-[3px] text-icon-default"
          />
        </template>
      </AppTableRow>
    </AppTable>
    <p
      v-else
      class="py-10 text-center text-text-sm text-text-subtle"
      data-testid="assets-empty"
    >
      {{ t(EMPTY_KEY[TABS[tab]]) }}
    </p>

    <p
      class="flex flex-wrap items-center gap-2 pt-2 text-text-sm text-text-subtle"
      :class="{ 'px-2': size === 's' }"
      data-testid="assets-manage-line"
    >
      <template v-if="hiddenCount">
        {{ t('portfolio.assets.hidden_tokens', hiddenCount) }} ·
      </template>
      <AppBaseButton type="link" size="medium" @click="customView = 'list'">
        {{ t('portfolio.assets.manage_custom_assets') }}
      </AppBaseButton>
    </p>

    <CustomAssets v-model:view="customView" :rows="customAssetRows" />
  </section>
</template>
