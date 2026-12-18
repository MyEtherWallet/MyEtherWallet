import { describe, expect, it } from 'vitest'
import type { TokenBalance } from '@/mew_api/types'
import {
  groupByCategory,
  mergeHoldings,
  toHolding,
  tokenRouteOf,
} from '@/modules/portfolio/helpers/holdings'
import {
  STOCK_INFO_ROUTE_NAMES,
  TOKEN_INFO_ROUTE_NAMES,
} from '@/router/routeNames'

const token = (over: Partial<TokenBalance>): TokenBalance => ({
  name: 'Token',
  symbol: 'TKN',
  contract: '0xa',
  balance: '1',
  balanceWei: '0x1',
  price: 1,
  ...over,
})

describe('mergeHoldings', () => {
  it('drops unpriced wallet tokens but keeps custom ones, minus the hidden', () => {
    const tokens = [
      token({ symbol: 'ETH', contract: '0xeth', price: 2 }),
      token({ symbol: 'SPAM', contract: '0xspam', price: 0 }),
      token({ symbol: 'pnda', contract: '0xPNDA', price: 0 }),
      token({ symbol: 'HID', contract: '0xhid', price: 5 }),
    ]
    const custom = [
      { name: 'Panda', symbol: 'PNDA', address: '0xpnda', decimals: 18 },
      {
        name: 'Hidden',
        symbol: 'HID',
        address: '0xHID',
        decimals: 18,
        hidden: true,
      },
      { name: 'Kite', symbol: 'KITE', address: '0xkite', decimals: 18 },
      {
        name: 'Frog',
        symbol: 'FROG',
        address: '0xfrog',
        decimals: 18,
        hidden: true,
      },
    ]
    const holdings = mergeHoldings(tokens, custom, {
      '0xkite': { balance: '10', price: 0.5 },
    })

    expect(holdings.map(h => h.symbol)).toEqual(['ETH', 'PNDA', 'KITE'])
    expect(holdings.map(h => h.isCustom)).toEqual([false, true, true])
    expect(holdings[2].fiat.toNumber()).toBe(5)
  })
})

describe('toHolding', () => {
  it('derives the 24h fiat change only when the API has one', () => {
    expect(
      toHolding(
        token({ price: 110, price_change_percentage_24h: 10 }),
      ).change24h?.toNumber(),
    ).toBe(10)
    expect(toHolding(token({})).change24h).toBeUndefined()
  })
})

describe('groupByCategory', () => {
  const holdings = [
    toHolding(
      token({
        symbol: 'A',
        contract: '0x1',
        price: 10,
        price_change_percentage_24h: 25,
      }),
    ),
    toHolding(token({ symbol: 'B', contract: '0x2', price: 60 })),
    toHolding(token({ symbol: 'C', contract: '0x3', price: 30 })),
  ]
  const labelOf = (h: { symbol: string }) =>
    h.symbol === 'B' ? 'Big' : 'Small'

  it('orders groups by share and stacks the bar slices', () => {
    const groups = groupByCategory(holdings, labelOf)

    expect(groups.map(g => [g.label, g.share, g.offset])).toEqual([
      ['Big', 60, 0],
      ['Small', 40, 60],
    ])
    // Inside a group, largest holding first, continuing from the group's offset.
    expect(groups[1].holdings.map(h => [h.symbol, h.offset, h.share])).toEqual([
      ['C', 60, 30],
      ['A', 90, 10],
    ])
  })

  it('sums the 24h change over the holdings that have one', () => {
    const [big, small] = groupByCategory(holdings, labelOf)

    expect(big.change24h).toBeUndefined()
    expect(big.change24hPercent).toBeUndefined()
    // A moved +2 (10 now, 8 before); C has no change: 2 over 38 before.
    expect(small.change24h?.toNumber()).toBe(2)
    expect(small.change24hPercent).toBeCloseTo((2 / 38) * 100)
  })

  it('sorts groups and their assets by the chosen column, bars in row order', () => {
    // Small has a 24h change, Big has none: missing values always go last.
    const byChange = groupByCategory(holdings, labelOf, {
      key: 'change',
      direction: 'desc',
    })
    expect(byChange.map(g => [g.label, g.offset])).toEqual([
      ['Small', 0],
      ['Big', 40],
    ])
    expect(byChange[0].holdings.map(h => [h.symbol, h.offset])).toEqual([
      ['A', 0],
      ['C', 10],
    ])

    // Text columns read A→Z on the ↓ arrow.
    const byName = groupByCategory(holdings, labelOf, {
      key: 'category',
      direction: 'desc',
    })
    expect(byName.map(g => g.label)).toEqual(['Big', 'Small'])
    expect(byName[1].holdings.map(h => h.symbol)).toEqual(['A', 'C'])
  })

  it('gives every group a 0 share on an empty portfolio value', () => {
    const groups = groupByCategory(
      [toHolding(token({ price: 0 }))],
      () => 'Other',
    )
    expect(groups[0].share).toBe(0)
  })
})

describe('tokenRouteOf', () => {
  it('routes by coin id, and stocks by their market symbol', () => {
    expect(tokenRouteOf(token({ coinId: 'ethereum' }))).toEqual({
      name: TOKEN_INFO_ROUTE_NAMES.home,
      params: { tokenId: 'ethereum' },
    })
    const ondo = { primaryMarket: { symbol: 'AAPL' } } as TokenBalance['ondo']
    expect(tokenRouteOf(token({ symbol: 'AAPLon', ondo }))).toEqual({
      name: STOCK_INFO_ROUTE_NAMES.home,
      params: { symbol: 'AAPL' },
    })
  })

  // The token page resolves it from the token info store, set on click.
  it('routes a custom token without a coin id by its lower-cased symbol', () => {
    expect(tokenRouteOf(token({ symbol: 'PNDA' }))).toEqual({
      name: TOKEN_INFO_ROUTE_NAMES.home,
      params: { tokenId: 'pnda' },
    })
  })
})
