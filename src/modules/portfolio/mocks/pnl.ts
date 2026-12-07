import type BigNumber from 'bignumber.js'
import { gainOrLossOver } from '@/utils/gainOrLoss'

// TODO(BE): P/L needs each holding's cost basis, which no endpoint serves yet.
// Replace this with the real value once the balances API (or a P/L endpoint)
// returns it. Deterministic per symbol so the table doesn't flicker.
export const mockPnl = (
  symbol: string,
  value: BigNumber,
): { fiat: BigNumber; percent: number } => {
  const seed = [...symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  const percent = (seed % 40) - 12
  return { fiat: gainOrLossOver(value, percent), percent }
}
