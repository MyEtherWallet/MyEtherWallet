<template>
  <div class="relative">
    <app-action-bar
      ref="actionBar"
      :items="actionItems"
      :active-id="isOpenSideMenu ? walletPanel : null"
      :class="[
        {
          'shadow-[0px_3px_12px_-6px_rgba(0,0,0,0.32)]':
            hasShadow && !isOpenSideMenu,
        },
        'fixed right-0 top-[77px] z-[50] h-[calc(100dvh-77px)] overflow-y-auto no-scrollbar scrollbar-hide',
      ]"
      @select="onSelect"
    />
    <the-deposit-dialog v-model:open-dialog="openDepositDialog" />
    <!-- Here, not on Home: a passkey added from Settings can finish anywhere. -->
    <passkey-added-card />
    <!-- Modules. data-covers-page: below xl the panel covers the page or dims
         it, so the page must not rubber-band behind it (see main.css). -->
    <transition
      enter-from-class="opacity-0 translate-x-full"
      enter-active-class="transform ease-out duration-300 transition "
      enter-to-class="-translate-x-0"
      leave-from-class="transform ease-out duration-300 -translate-x-0"
      leave-active-class=" translate-x-full"
      appear
    >
      <div
        v-if="isOpenSideMenu"
        :data-covers-page="!isXLAndUp || undefined"
        :class="[
          hasShadow && !isOpenSideMenu
            ? 'shadow-[0px_3px_12px_-6px_rgba(0,0,0,0.32)]'
            : 'border-border-default border-l-1',
        ]"
        class="fixed z-[51] sm:z-[49] bg-white right-0 sm:right-20 h-dvh sm:h-[calc(100dvh-77px)] top-0 sm:top-[77px] sm:max-w-[375px] px-5 pt-4 pb-5 sm:pt-6 w-full overflow-y-auto no-scrollbar scrollbar-hide flex flex-col"
      >
        <!-- Top right at every width, like the dialog's close button. Mobile
             (full-screen panel): its own row. From sm it floats on the module
             title's line, so the title isn't pushed down by a whole button
             row. z-10 keeps it above the module. -->
        <app-btn-icon-close
          :label="$t('common.close_side_menu')"
          class="relative z-10 flex-none self-end sm:absolute sm:top-6 sm:right-5"
          @close="closePanel"
        />
        <div class="flex-1 min-h-0">
          <transition name="fade" mode="out-in">
            <!-- out-in animates this keyed element, never a module root: a module
                 whose root isn't a single element (e.g. a root-level comment,
                 kept in dev) would wedge the transition and blank the panel. -->
            <div :key="walletPanel" class="h-full">
              <ModuleTrade v-if="walletPanel === 'trade'" />
              <ModuleSend v-else-if="walletPanel === 'send'" />
              <ModuleSwap v-else-if="walletPanel === 'swap'" />
              <ModuleSwap v-else-if="walletPanel === 'bridge'" />
              <ModulePerpsTrade v-else-if="walletPanel === 'perps'" />
              <ModulePurchase v-else-if="walletPanel === 'purchase'" />
              <div v-else class="mt-6 text-center font-medium">
                {{ comingSoon }}
              </div>
            </div>
          </transition>
        </div>
      </div>
    </transition>
    <!-- WeekendTradingTooltip is intentionally not mounted — the weekend
         trading tooltip is disabled. Re-render it here with
         `:anchor="tradeBtnRef"` to bring it back; the component and its
         `shouldShowTooltip` gate in weekendTradingAnnouncementStore are
         unchanged. The WeekendTradingDialog is unaffected. -->
    <marketing-tooltip :anchor="tradeBtnRef" />
    <rwa-reward-modal v-if="isCampaignListed" />
  </div>
</template>
<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { ref, onMounted, watch, computed, useTemplateRef } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { useWalletStore } from '@/stores/walletStore'
import { useWalletMenuStore, type WalletPanel } from '@/stores/walletMenuStore'
import { useAppBreakpoints } from '@/composables/useAppBreakpoints'
import {
  isTradeCampaignQuery,
  useTradeCampaignEntry,
} from '@/composables/useTradeCampaignEntry'
import ModuleSend from '@/modules/send/ModuleSend.vue'
import ModuleSwap from '@/modules/swap/ModuleSwap.vue'
import ModuleTrade from '@/modules/trade/ModuleTrade.vue'
import ModulePerpsTrade from '@/modules/perps/ModulePerpsTrade.vue'
import ModulePurchase from '@/modules/purchase/ModulePurchase.vue'
import AppBtnIconClose from '@/components/AppBtnIconClose.vue'
import AppActionBar from '@/components/action_bar/AppActionBar.vue'
import type { ActionBarItem } from '@/components/action_bar/types'
import {
  TOKEN_INFO_ROUTE_NAMES,
  STOCK_INFO_ROUTE_NAMES,
} from '@/router/routeNames'
import TheDepositDialog from '@/components/core_layouts/wallet/TheDepositDialog.vue'
import MarketingTooltip from '@/components/core_layouts/MarketingTooltip.vue'
import RwaRewardModal from '@/modules/rwa_rewards/RwaRewardModal.vue'
import PasskeyAddedCard from '@/modules/home/components/PasskeyAddedCard.vue'
import { useHoldingsStore } from '@/stores/holdingsStore'
import { useRoute } from 'vue-router'
import { pageRouteName } from '@/router/routeHierarchy'
import { useI18n } from 'vue-i18n'
import { analytics, ClickMainMenuEvent } from '@/analytics'

const { t } = useI18n()
const walletMenu = useWalletMenuStore()
const { isOpenSideMenu, walletPanel, hasShadow } = storeToRefs(walletMenu)

const breakpoints = useAppBreakpoints()
const { isXLAndUp, isMDAndUp } = breakpoints
const walletStore = useWalletStore()
const { isWalletConnected } = storeToRefs(walletStore)
// The hold campaign's modal exists while the home page lists the hold offer,
// which is what opens it for a visitor with no season rules: switched on and
// not before the season's start.
const { isCampaignListed } = storeToRefs(useHoldingsStore())
const route = useRoute()
// The connect/create overlays nest under the info routes, so compare against the
// deepest PAGE record rather than route.name (which would be e.g. the access route).
const page = computed(() => pageRouteName(route))

onMounted(() => {
  // A marketing deep link into Trade owns the panel on every breakpoint, so
  // the info-page default below must not close what useTradeCampaignEntry
  // opens (their relative order depends on when the route resolves).
  if (isTradeCampaignQuery(route.query)) return
  if (
    page.value === TOKEN_INFO_ROUTE_NAMES.crypto ||
    page.value === TOKEN_INFO_ROUTE_NAMES.home ||
    page.value === STOCK_INFO_ROUTE_NAMES.stocks ||
    page.value === STOCK_INFO_ROUTE_NAMES.home ||
    page.value === STOCK_INFO_ROUTE_NAMES.crypto
  ) {
    if (isXLAndUp.value) {
      walletMenu.setIsOpenSideMenu(true)
    } else {
      walletMenu.setIsOpenSideMenu(false)
    }
  }
})
// Registered after the onMounted above so a marketing deep link wins over the
// info-page default (which closes the panel below the XL breakpoint).
useTradeCampaignEntry()

watch(isMDAndUp, newVal => {
  if (
    page.value === TOKEN_INFO_ROUTE_NAMES.crypto ||
    page.value === TOKEN_INFO_ROUTE_NAMES.home
  ) {
    if (newVal) {
      walletMenu.setIsOpenSideMenu(true)
    } else {
      walletMenu.setIsOpenSideMenu(false)
    }
  }
})

watch(isXLAndUp, newVal => {
  if (
    page.value === TOKEN_INFO_ROUTE_NAMES.crypto ||
    page.value === TOKEN_INFO_ROUTE_NAMES.home
  ) {
    if (newVal) {
      walletMenu.setIsOpenSideMenu(true)
    } else {
      walletMenu.setIsOpenSideMenu(false)
    }
  }
})

const openPanel = (panel: WalletPanel) => {
  walletMenu.openPanel(panel)
  analytics.trackClickMainMenuEvent(ClickMainMenuEvent, {
    button: panel,
  })
}

const openDepositDialog = ref(false) //deposit dialog

// Deposit opens a dialog, not a side-menu panel, so it is never active.
type ActionId = WalletPanel | 'deposit'
const actionItems = computed(() => {
  const items: ActionBarItem<ActionId>[] = [
    { id: 'trade', icon: 'chart-bar', label: t('common.trade') },
    { id: 'swap', icon: 'arrow-path-rounded-square', label: t('common.swap') },
    { id: 'perps', icon: 'perpetuals', label: t('common.perps') },
    { id: 'bridge', icon: 'arrow-uturn-right', label: t('common.bridge') },
    { id: 'deposit', icon: 'arrow-down-tray', label: t('deposit') },
    { id: 'send', icon: 'paper-airplane', label: t('common.send') },
    { id: 'purchase', icon: 'currency-dollar', label: t('common.buy_sell') },
  ]
  return isWalletConnected.value
    ? items
    : items.filter(item => item.id !== 'deposit')
})

const onSelect = (id: ActionId) => {
  if (id === 'deposit') openDepositDialog.value = true
  else openPanel(id)
}

const actionBar = useTemplateRef<ComponentPublicInstance>('actionBar')
const actionButton = (id: ActionId): HTMLElement | null =>
  actionBar.value?.$el.querySelector(`[data-action-id="${id}"]`) ?? null

// MarketingTooltip anchors on the Trade button inside the rail.
const tradeBtnRef = computed(() => actionButton('trade'))

// The drawer's X leaves the DOM with the panel, so focus goes back to the
// rail button of the panel it closes rather than dropping to <body>.
const closePanel = () => {
  walletMenu.setIsOpenSideMenu(false)
  actionButton(walletPanel.value)?.focus()
}

const comingSoon = computed(() => t('common.coming_soon'))
</script>
