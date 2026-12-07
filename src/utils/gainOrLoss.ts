import BigNumber from 'bignumber.js'

/**
 * Fiat gained (positive) or lost over a period by a holding worth `value` now,
 * whose price moved `percent` over it.
 */
export const gainOrLossOver = (value: BigNumber, percent: number): BigNumber =>
  value.minus(value.dividedBy(BigNumber(1).plus(BigNumber(percent).div(100))))
