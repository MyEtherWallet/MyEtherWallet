import { computed, ref, watch } from 'vue'
import { defineStore, storeToRefs } from 'pinia'
import { useIntervalFn, useStorage } from '@vueuse/core'
import i18n from '@/i18n'
import { useWalletStore } from '@/stores/walletStore'
import { useGlobalStore } from '@/stores/globalStore'
import { useToastStore } from '@/stores/toastStore'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useRefreshBalances } from '@/composables/useRefreshBalances'
import { safeLocalStorage } from '@/utils/safeStorage'
import { ToastType } from '@/types/notification'

// An empty wallet is waiting for its first deposit: check for it this often
// (same pace as the Home hero card's balance poll).
const EMPTY_WALLET_POLL_MS = 120_000

/**
 * "Stocks trading unlocked": the wallet holds crypto (ETH pays the fees) but no
 * stocks yet. Drives the balance card's Start trading, the Home banner, the
 * reminder pointing at Trade, and the toast when the first deposit lands.
 *
 * The banner and the reminder are independent: each ends for good when it's
 * dismissed, and both end once the wallet has held stocks.
 */
export const useStocksUnlockStore = defineStore('stocksUnlock', () => {
  const {
    walletAddress,
    isWalletConnected,
    isWatchOnly,
    isLoadingBalances,
    totalFiatPortfolioValueBN,
    totalStockBalanceFiatBN,
  } = storeToRefs(useWalletStore())
  const { isTradingRestrictedInRegion } = storeToRefs(useGlobalStore())
  const { addToastMessage } = useToastStore()
  const { openPanel } = useWalletMenuStore()
  const { refreshBalances } = useRefreshBalances()

  const bannerDismissed = useStorage(
    'mew-stocks-unlocked-banner-dismissed',
    false,
    safeLocalStorage,
  )
  const reminderDismissed = useStorage(
    'mew-stocks-unlocked-reminder-dismissed',
    false,
    safeLocalStorage,
  )
  // Wallets that have held stocks: the offer is over even if they sell out.
  const walletsWithStocks = useStorage<string[]>(
    'mew-stocks-unlocked-wallets-with-stocks',
    [],
    safeLocalStorage,
  )

  const address = computed(() => walletAddress.value?.toLowerCase() ?? '')
  const cryptoFiat = computed(() =>
    totalFiatPortfolioValueBN.value.minus(totalStockBalanceFiatBN.value),
  )
  const hasStocks = computed(() => totalStockBalanceFiatBN.value.gt(0))

  watch(
    [hasStocks, address],
    () => {
      if (hasStocks.value && !walletsWithStocks.value.includes(address.value))
        walletsWithStocks.value = [...walletsWithStocks.value, address.value]
    },
    { immediate: true },
  )

  /** Crypto to pay fees with, no stocks, and nothing in the way of a trade. */
  const canStartTrading = computed(
    () =>
      isWalletConnected.value &&
      !isWatchOnly.value &&
      !isTradingRestrictedInRegion.value &&
      !isLoadingBalances.value &&
      cryptoFiat.value.gt(0) &&
      !hasStocks.value,
  )
  const isOfferOpen = computed(
    () =>
      canStartTrading.value && !walletsWithStocks.value.includes(address.value),
  )

  // The deposit's own visit gets the toast; the banner waits for the next one.
  const fundedThisSession = ref(false)

  const showBanner = computed(
    () =>
      isOfferOpen.value && !bannerDismissed.value && !fundedThisSession.value,
  )
  const showReminder = computed(
    () => isOfferOpen.value && !reminderDismissed.value,
  )

  const dismissBanner = () => (bannerDismissed.value = true)
  const dismissReminder = () => (reminderDismissed.value = true)

  // The first deposit: the same wallet went from $0 of crypto to some, with no
  // stocks. A wallet switch or a later deposit doesn't count.
  let lastSettled: { address: string; isEmpty: boolean } | null = null
  watch(
    [isLoadingBalances, address, cryptoFiat],
    () => {
      if (isLoadingBalances.value || !isWalletConnected.value) return
      const previous = lastSettled
      lastSettled = {
        address: address.value,
        isEmpty: cryptoFiat.value.isZero(),
      }
      if (
        previous?.address !== address.value ||
        !previous.isEmpty ||
        !canStartTrading.value
      )
        return
      fundedThisSession.value = true
      addToastMessage({
        type: ToastType.Info,
        icon: 'star',
        text: i18n.global.t('portfolio.stocks_unlocked.title'),
        textSecondary: i18n.global.t('portfolio.stocks_unlocked.description'),
        action: {
          title: i18n.global.t('portfolio.stocks_unlocked.start_trading'),
          onClick: () => openPanel('trade'),
        },
      })
    },
    { immediate: true },
  )

  // No push for incoming funds, so an empty wallet is re-read until one lands.
  // Watch-only wallets never get the toast, so they aren't polled.
  const isWaitingForDeposit = computed(
    () =>
      isWalletConnected.value &&
      !isWatchOnly.value &&
      !isLoadingBalances.value &&
      cryptoFiat.value.isZero() &&
      !hasStocks.value,
  )
  const { pause, resume } = useIntervalFn(
    () => refreshBalances({ silent: true }),
    EMPTY_WALLET_POLL_MS,
    { immediate: false },
  )
  watch(isWaitingForDeposit, waiting => (waiting ? resume() : pause()), {
    immediate: true,
  })

  return {
    canStartTrading,
    showBanner,
    showReminder,
    dismissBanner,
    dismissReminder,
  }
})
