import BigNumber from 'bignumber.js'
import type { TokenBalance } from '@/mew_api/types'
import { gainOrLossOver } from '@/utils/gainOrLoss'
import type { StoredCustomToken } from '@/stores/customTokenStore'
import {
  STOCK_INFO_ROUTE_NAMES,
  TOKEN_INFO_ROUTE_NAMES,
} from '@/router/routeNames'

/** Balance of a custom token the balances API doesn't list. */
export interface CustomTokenBalance {
  balance: string
  price?: number
}

export interface Holding extends TokenBalance {
  fiat: BigNumber
  /** Fiat moved over the last 24h; unset when the API has no 24h change. */
  change24h?: BigNumber
  isCustom: boolean
  /** Sector / category the balances API will tag tokens with (BE in progress). */
  category?: string
}

/** Where a slice of the allocation bar starts and how wide it is, in % of the portfolio. */
export interface AllocationSlice {
  offset: number
  share: number
}

export interface CategoryGroup extends AllocationSlice {
  label: string
  holdings: (Holding & AllocationSlice)[]
  fiat: BigNumber
  change24h?: BigNumber
  change24hPercent?: number
}

/** Avatar art a token row draws: the stock tile for Ondo stocks. */
export const avatarTypeOf = (token: TokenBalance) =>
  token.ondo ? ('stocks' as const) : ('cryptoAsset' as const)

/**
 * Token or stock page of a row. A token without a CoinGecko id (custom ones)
 * goes by its lower-cased symbol, like coin ids read: the token page builds it
 * from the token info store, which `useTokenActions().onTokenLinkClick` fills
 * before the navigation.
 */
export const tokenRouteOf = (token: TokenBalance) =>
  token.ondo
    ? {
        name: STOCK_INFO_ROUTE_NAMES.home,
        params: { symbol: token.ondo.primaryMarket.symbol },
      }
    : {
        name: TOKEN_INFO_ROUTE_NAMES.home,
        params: { tokenId: token.coinId || token.symbol.toLowerCase() },
      }

export const toHolding =(token: TokenBalance, isCustom = false): Holding => {
  const fiat = BigNumber(token.price || 0).times(token.balance || 0)
  const percent = token.price_change_percentage_24h
  return {
    ...token,
    fiat,
    change24h: percent == null ? undefined : gainOrLossOver(fiat, percent),
    isCustom,
  }
}

const sumFiat = (values: (BigNumber | undefined)[]) =>
  values.reduce<BigNumber>((sum, v) => sum.plus(v ?? 0), BigNumber(0))

/**
 * What Your assets and Breakdown list: the wallet's priced tokens plus the
 * custom tokens the user added (even unpriced), minus the custom ones hidden.
 */
export const mergeHoldings = (
  tokens: TokenBalance[],
  customTokens: StoredCustomToken[],
  customBalances: Record<string, CustomTokenBalance>,
): Holding[] => {
  const customByAddress = new Map(
    customTokens.map(token => [token.address.toLowerCase(), token]),
  )
  const listed = new Set(tokens.map(token => token.contract?.toLowerCase()))

  const holdings: Holding[] = []
  for (const token of tokens) {
    const custom = customByAddress.get(token.contract?.toLowerCase())
    if (custom?.hidden) continue
    const holding = toHolding(
      custom ? { ...token, symbol: custom.symbol } : token,
      Boolean(custom),
    )
    if (custom || holding.fiat.gt(0)) holdings.push(holding)
  }
  for (const custom of customTokens) {
    const address = custom.address.toLowerCase()
    if (custom.hidden || listed.has(address)) continue
    const extra = customBalances[address]
    holdings.push(
      toHolding(
        {
          name: custom.name,
          symbol: custom.symbol,
          contract: custom.address,
          decimals: custom.decimals,
          balanceWei: '0x0',
          balance: extra?.balance ?? '0',
          price: extra?.price,
        },
        true,
      ),
    )
  }
  return holdings
}

const shareOf = (fiat: BigNumber, total: BigNumber) =>
  total.isZero() ? 0 : fiat.div(total).times(100).toNumber()

/**
 * Breakdown rows: holdings grouped by `labelOf`, largest share first. Each
 * group's bar slice starts where the previous one ended (and each holding's
 * where its sibling's did), so the bars step down the table.
 */
export const groupByCategory = (
  holdings: Holding[],
  labelOf: (holding: Holding) => string,
): CategoryGroup[] => {
  const total = sumFiat(holdings.map(holding => holding.fiat))
  const byLabel = new Map<string, Holding[]>()
  for (const holding of holdings) {
    const label = labelOf(holding)
    byLabel.set(label, [...(byLabel.get(label) ?? []), holding])
  }

  const groups = [...byLabel].map(([label, items]) => {
    const fiat = sumFiat(items.map(holding => holding.fiat))
    const changes = items.filter(holding => holding.change24h)
    const change24h = changes.length
      ? sumFiat(changes.map(holding => holding.change24h))
      : undefined
    const before = change24h ? fiat.minus(change24h) : undefined
    return {
      label,
      items: [...items].sort((a, b) => b.fiat.comparedTo(a.fiat) ?? 0),
      fiat,
      change24h,
      change24hPercent: !change24h
        ? undefined
        : before?.gt(0)
          ? change24h.div(before).times(100).toNumber()
          : 0,
      share: shareOf(fiat, total),
    }
  })
  groups.sort((a, b) => b.share - a.share)

  let offset = 0
  return groups.map(({ items, ...group }) => {
    let inner = offset
    const slices = items.map(holding => {
      const share = shareOf(holding.fiat, total)
      const slice = { ...holding, offset: inner, share }
      inner += share
      return slice
    })
    const result = { ...group, holdings: slices, offset }
    offset += group.share
    return result
  })
}
