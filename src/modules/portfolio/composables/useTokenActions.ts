import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import type { TokenBalance } from '@/mew_api/types'
import {
  STOCK_INFO_ROUTE_NAMES,
  TOKEN_INFO_ROUTE_NAMES,
} from '@/router/routeNames'
import {
  analytics,
  ClickTokenTradeEvent,
  ClickTokenTradeLocation,
} from '@/analytics'
import { useWalletMenuStore, type WalletPanel } from '@/stores/walletMenuStore'
import { useTokenInfoStore } from '@/stores/tokenInfoStore'

/**
 * What a portfolio row does: open the token (or stock) page, and the Swap /
 * Trade shortcuts, which open the side panel next to that page.
 */
export function useTokenActions() {
  const router = useRouter()
  const walletMenu = useWalletMenuStore()
  const { isOpenSideMenu } = storeToRefs(walletMenu)
  const { setTokenInfo } = useTokenInfoStore()

  const getTokenRoute = (token: TokenBalance) =>
    token.ondo
      ? {
          name: STOCK_INFO_ROUTE_NAMES.home,
          params: { symbol: token.ondo.primaryMarket.symbol },
        }
      : {
          name: TOKEN_INFO_ROUTE_NAMES.home,
          params: { tokenId: token.coinId || token.symbol },
        }

  // The token page reads a crypto token from the store until its own fetch lands.
  const onTokenLinkClick = (token: TokenBalance) => {
    if (!token.ondo) setTokenInfo(token)
  }

  const goToTokenPage = (token: TokenBalance) => {
    onTokenLinkClick(token)
    router.push(getTokenRoute(token))
  }

  const openSidePanel = (panel: WalletPanel) => {
    walletMenu.setWalletPanel(panel)
    if (!isOpenSideMenu.value) walletMenu.setIsOpenSideMenu(true)
  }

  const swap = (token: TokenBalance) => {
    analytics.trackClickTokenTradeEvent(ClickTokenTradeEvent.SWAP, {
      location: ClickTokenTradeLocation.BALANCE_TABLE,
      token: token.symbol,
      isMobile: false,
    })
    openSidePanel('swap')
    goToTokenPage(token)
  }

  const trade = (token: TokenBalance) => {
    analytics.trackClickTokenTradeEvent(ClickTokenTradeEvent.TRADE, {
      location: ClickTokenTradeLocation.BALANCE_TABLE,
      token: token.symbol,
      isMobile: false,
      stock: token.ondo?.stockAlias || token.ondo?.underlyingMarket?.name,
    })
    walletMenu.setSelectedTradeTokenSymbol(token.symbol)
    openSidePanel('trade')
    goToTokenPage(token)
  }

  return { getTokenRoute, onTokenLinkClick, goToTokenPage, swap, trade }
}
