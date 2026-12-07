import { useRouter } from 'vue-router'
import type { TokenBalance } from '@/mew_api/types'
import {
  analytics,
  ClickTokenTradeEvent,
  ClickTokenTradeLocation,
} from '@/analytics'
import { useWalletMenuStore } from '@/stores/walletMenuStore'
import { useTokenInfoStore } from '@/stores/tokenInfoStore'
import { tokenRouteOf } from '../helpers/holdings'

/**
 * What a portfolio row does: open the token (or stock) page, and the Swap /
 * Trade shortcuts, which open the side panel next to that page.
 */
export function useTokenActions() {
  const router = useRouter()
  const { openPanel, setSelectedTradeTokenSymbol } = useWalletMenuStore()
  const { setTokenInfo } = useTokenInfoStore()

  // The token page reads a crypto token from the store until its own fetch lands.
  const onTokenLinkClick = (token: TokenBalance) => {
    if (!token.ondo) setTokenInfo(token)
  }

  // A token without a page keeps the user here; the side panel still opens.
  const goToTokenPage = (token: TokenBalance) => {
    const route = tokenRouteOf(token)
    if (!route) return
    onTokenLinkClick(token)
    router.push(route)
  }

  const swap = (token: TokenBalance) => {
    analytics.trackClickTokenTradeEvent(ClickTokenTradeEvent.SWAP, {
      location: ClickTokenTradeLocation.BALANCE_TABLE,
      token: token.symbol,
      isMobile: false,
    })
    openPanel('swap')
    goToTokenPage(token)
  }

  const trade = (token: TokenBalance) => {
    analytics.trackClickTokenTradeEvent(ClickTokenTradeEvent.TRADE, {
      location: ClickTokenTradeLocation.BALANCE_TABLE,
      token: token.symbol,
      isMobile: false,
      stock: token.ondo?.stockAlias || token.ondo?.underlyingMarket?.name,
    })
    setSelectedTradeTokenSymbol(token.symbol)
    openPanel('trade')
    goToTokenPage(token)
  }

  return { onTokenLinkClick, swap, trade }
}
