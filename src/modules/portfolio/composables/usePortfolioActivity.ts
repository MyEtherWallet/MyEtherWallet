import { computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useNow } from '@vueuse/core'
import { useWalletStore } from '@/stores/walletStore'
import { useStocksStore } from '@/stores/stocksStore'
import {
  isBridgeNotification,
  isSwapNotification,
  isTransactionNotification,
  useTradeOrdersStore,
  type NotificationItem,
} from '@/stores/tradeOrdersStore'
import { useCurrency } from '@/composables/useCurrency'

export const MAX_ACTIVITY_ROWS = 4

export interface ActivityAvatar {
  type: 'stocks' | 'cryptoAsset'
  symbol: string
  url?: string
}

export interface ActivityRow {
  id: string
  /** "Bought AAPLon" */
  title: string
  /** "with ETH · 2 min ago", or "· 2 min ago" when there is no counterpart */
  detail: string
  /** From token first, so the to token overlaps it. */
  avatars: ActivityAvatar[]
  amount?: string
}

interface ActivityToken {
  symbol: string
  icon?: string
  isStock: boolean
}

const avatar = ({ symbol, icon, isStock }: ActivityToken): ActivityAvatar => ({
  type: isStock ? 'stocks' : 'cryptoAsset',
  symbol,
  url: icon,
})

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** "Now", "2 min. ago", "3 hr. ago", "Yesterday", then "Oct 28". */
export const formatActivityTime = (
  createdAtSec: number,
  locale: string,
  now: number,
): string => {
  const date = new Date(createdAtSec * 1000)
  const diffSec = Math.max(0, (now - date.getTime()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(locale, {
    numeric: 'auto',
    style: 'short',
  })
  if (diffSec < 60) return capitalize(rtf.format(0, 'second'))
  if (diffSec < 3600) return rtf.format(-Math.floor(diffSec / 60), 'minute')
  const today = new Date(now)
  today.setHours(0, 0, 0, 0)
  if (date >= today) return rtf.format(-Math.floor(diffSec / 3600), 'hour')
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date >= yesterday) return capitalize(rtf.format(-1, 'day'))
  const sameYear = date.getFullYear() === today.getFullYear()
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    year: sameYear ? undefined : 'numeric',
  }).format(date)
}

// Cancelled, expired, unsubmitted and recovered orders never executed.
const LIVE_ORDER_STATUSES = new Set(['pending', 'filled'])

const isLive = (item: NotificationItem) =>
  'type' in item
    ? item.status !== 'failed'
    : LIVE_ORDER_STATUSES.has(item.status)

/** Latest activity of the connected wallet, from the local notifications. */
export const usePortfolioActivity = () => {
  const { t, locale } = useI18n()
  const { formatFiat } = useCurrency()
  const { getAllNotifications } = useTradeOrdersStore()
  const { isStock } = useStocksStore()
  const { walletAddress } = storeToRefs(useWalletStore())
  const now = useNow({ interval: 60_000 })

  type Described = Omit<ActivityRow, 'id' | 'amount'> & { usd?: string }

  // Stock on the to side is a buy, on the from side a sell; else a swap.
  const pair = (from: ActivityToken, to: ActivityToken): Described => {
    const avatars = [avatar(from), avatar(to)]
    if (to.isStock)
      return {
        title: t('portfolio.activity.bought', { token: to.symbol }),
        detail: t('portfolio.activity.with', { token: from.symbol }),
        avatars,
      }
    return {
      title: from.isStock
        ? t('portfolio.activity.sold', { token: from.symbol })
        : t('portfolio.activity.swapped', { token: from.symbol }),
      detail: t('portfolio.activity.for', { token: to.symbol }),
      avatars,
    }
  }

  const describe = (item: NotificationItem): Described => {
    // A send carries no token address to look the stock up by.
    if (isTransactionNotification(item))
      return {
        title: t('portfolio.activity.sent', { token: item.symbol }),
        detail: '',
        avatars: [
          avatar({ symbol: item.symbol, icon: item.tokenIcon, isStock: false }),
        ],
        usd: item.usdValue,
      }
    if (isBridgeNotification(item))
      return {
        title: t('portfolio.activity.bridged', { token: item.fromSymbol }),
        detail: t('portfolio.activity.to', { chain: item.toChainName }),
        avatars: [
          avatar({
            symbol: item.fromSymbol,
            icon: item.fromTokenIcon,
            isStock: isStock(item.fromTokenAddress, item.fromChainName),
          }),
          avatar({
            symbol: item.toSymbol,
            icon: item.toTokenIcon,
            isStock: isStock(item.toTokenAddress, item.toChainName),
          }),
        ],
        usd: item.fromUsdValue,
      }
    // Swap or trade order: same token pair shape, different chain / usd field.
    const chain = isSwapNotification(item) ? item.fromChainName : item.chainName
    return {
      ...pair(
        {
          symbol: item.fromSymbol,
          icon: item.fromTokenIcon,
          isStock: isStock(item.fromTokenAddress, chain),
        },
        {
          symbol: item.toSymbol,
          icon: item.toTokenIcon,
          isStock: isStock(item.toTokenAddress, chain),
        },
      ),
      usd: isSwapNotification(item) ? item.fromUsdValue : item.usdValue,
    }
  }

  const toRow = (item: NotificationItem): ActivityRow => {
    const { usd, ...row } = describe(item)
    const time = formatActivityTime(
      item.createdAt,
      locale.value,
      now.value.getTime(),
    )
    return {
      ...row,
      id: item.hash,
      detail: row.detail ? `${row.detail} · ${time}` : `· ${time}`,
      amount: usd ? formatFiat(usd).display : undefined,
    }
  }

  const rows = computed<ActivityRow[]>(() => {
    if (!walletAddress.value) return []
    return getAllNotifications(walletAddress.value)
      .filter(isLive)
      .slice(0, MAX_ACTIVITY_ROWS)
      .map(toRow)
  })

  return { rows }
}
