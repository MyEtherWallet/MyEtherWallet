import BigNumber from 'bignumber.js'
import type { TokenBalance } from '@/mew_api/types'
import { gainOrLossOver } from '@/utils/gainOrLoss'
import type { StoredCustomToken } from '@/stores/customTokenStore'
import type { TableSort } from '@/components/table/types'
import { sortObjectArrayNumber, sortObjectArrayString } from '@/utils/sortArray'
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

export const toHolding = (token: TokenBalance, isCustom = false): Holding => {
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

export const BREAKDOWN_DEFAULT_SORT: TableSort = {
  key: 'balance',
  direction: 'desc',
}

/**
 * Orders rows by `valueOf` with the table's sort utils: text ↓ reads A→Z,
 * numbers ↓ highest first, and a missing value (undefined) always goes last.
 */
const sortRows = <T>(
  rows: T[],
  valueOf: (row: T) => string | number | undefined,
  { key, direction }: TableSort,
): T[] => {
  const keyed = rows.map(row => ({ row, value: valueOf(row) ?? NaN }))
  const sorted =
    key === 'category'
      ? sortObjectArrayString(keyed, 'value', direction)
      : sortObjectArrayNumber(keyed, 'value', direction)
  return sorted.map(({ row }) => row)
}

const groupValue = (
  group: { label: string; fiat: BigNumber; change24hPercent?: number },
  key: string,
) =>
  key === 'category'
    ? group.label
    : key === 'change'
      ? group.change24hPercent
      : group.fiat.toNumber()

// Unpriced assets (—) have no balance to compare, so they go last too.
const holdingValue = (holding: Holding, key: string) =>
  key === 'category'
    ? holding.symbol
    : key === 'change'
      ? (holding.price_change_percentage_24h ?? undefined)
      : holding.price
        ? holding.fiat.toNumber()
        : undefined

/**
 * Breakdown rows: holdings grouped by `labelOf`, groups and the assets inside
 * them ordered by the table's sort (Balance ↓ by default). Each group's bar
 * slice starts where the previous row's ended (and each asset's where its
 * sibling's did), so the bars line up end to end down the table.
 */
export const groupByCategory = (
  holdings: Holding[],
  labelOf: (holding: Holding) => string,
  sort: TableSort = BREAKDOWN_DEFAULT_SORT,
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
      items: sortRows(items, holding => holdingValue(holding, sort.key), sort),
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

  let offset = 0
  return sortRows(groups, group => groupValue(group, sort.key), sort).map(
    ({ items, ...group }) => {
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
    },
  )
}
