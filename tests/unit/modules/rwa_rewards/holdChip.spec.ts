import { describe, it, expect } from 'vitest'
import {
  MAX_HOLD_CHIPS,
  holdChipAt,
  holdChipCount,
  holdTimeLeft,
} from '@/modules/rwa_rewards/common/holdChip'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('holdChipCount', () => {
  it.each([
    ['production', { amount: 21, unit: 'days' }, 21],
    ['staging', { amount: 5, unit: 'minutes' }, 5],
    ['a hold of one unit', { amount: 1, unit: 'hours' }, 1],
  ] as const)('is one chip per unit for %s', (_label, hold, chips) => {
    expect(holdChipCount(hold)).toBe(chips)
  })

  // The tracker repeats a chip this many times, and Vue takes only a whole
  // number for that.
  it('counts a part unit as one more chip', () => {
    expect(holdChipCount({ amount: 2.5, unit: 'hours' })).toBe(3)
    expect(holdChipCount({ amount: 0.5, unit: 'days' })).toBe(1)
  })

  it('stops at the cap for a hold stated in a great many units', () => {
    expect(holdChipCount({ amount: 10_080, unit: 'minutes' })).toBe(
      MAX_HOLD_CHIPS,
    )
  })
})

describe('holdChipAt', () => {
  describe('a 21-day hold (production)', () => {
    const hold = { amount: 21, unit: 'days' } as const

    it.each([
      ['the whole hold is ahead', 21 * DAY, 1],
      ['the hold has just begun', 21 * DAY - 1000, 1],
      ['one day is behind', 20 * DAY - 1000, 2],
      ['half the hold is behind', 10.5 * DAY, 11],
      ['the last day is running', 12 * HOUR, 21],
      ['nothing is left', 0, 21],
    ])('is on the right chip when %s', (_label, remainingMs, chip) => {
      expect(holdChipAt(remainingMs, hold)).toBe(chip)
    })

    // The browser clock can be behind the server's.
    it('stays on the first chip when more than the hold is left', () => {
      expect(holdChipAt(30 * DAY, hold)).toBe(1)
    })
  })

  describe('a 5-minute hold (staging)', () => {
    const hold = { amount: 5, unit: 'minutes' } as const

    it.each([
      ['4.5 minutes are left', 4.5 * MINUTE, 1],
      ['2.5 minutes are left', 2.5 * MINUTE, 3],
      ['30 seconds are left', 30_000, 5],
    ])('counts in minutes when %s', (_label, remainingMs, chip) => {
      expect(holdChipAt(remainingMs, hold)).toBe(chip)
    })
  })

  // Three chips for 2.5 hours: each stands for 50 minutes.
  describe('a hold with a part unit', () => {
    const hold = { amount: 2.5, unit: 'hours' } as const

    it.each([
      ['the whole hold is ahead', 2.5 * HOUR, 1],
      ['one chip is behind', 100 * MINUTE - 1000, 2],
      ['the last chip is running', 10 * MINUTE, 3],
      ['nothing is left', 0, 3],
    ])('is on the right chip when %s', (_label, remainingMs, chip) => {
      expect(holdChipAt(remainingMs, hold)).toBe(chip)
    })
  })

  // Twice the cap in minutes: each chip stands for two of them.
  describe('a hold over the cap', () => {
    const hold = { amount: 2 * MAX_HOLD_CHIPS, unit: 'minutes' } as const

    it.each([
      ['the whole hold is ahead', 2 * MAX_HOLD_CHIPS * MINUTE, 1],
      ['half the hold is behind', MAX_HOLD_CHIPS * MINUTE, 32],
      ['nothing is left', 0, MAX_HOLD_CHIPS],
    ])('stays on the chips drawn when %s', (_label, remainingMs, chip) => {
      expect(holdChipAt(remainingMs, hold)).toBe(chip)
    })
  })

  it('counts in hours for a hold stated in hours', () => {
    expect(holdChipAt(3.5 * HOUR, { amount: 6, unit: 'hours' })).toBe(3)
  })

  it('is on the first chip for an entry with no deadline', () => {
    expect(holdChipAt(null, { amount: 21, unit: 'days' })).toBe(1)
  })
})

describe('holdTimeLeft', () => {
  it.each([
    [
      '9.5 days of a 21-day hold as 10 days',
      9.5 * DAY,
      { amount: 21, unit: 'days' },
      { amount: 10, unit: 'days' },
    ],
    [
      'the last hours of a hold in days as 1 day',
      3 * HOUR,
      { amount: 21, unit: 'days' },
      { amount: 1, unit: 'days' },
    ],
    [
      '2.5 minutes of a 5-minute hold as 3 minutes',
      2.5 * MINUTE,
      { amount: 5, unit: 'minutes' },
      { amount: 3, unit: 'minutes' },
    ],
    [
      '90 minutes of a hold in hours as 2 hours',
      90 * MINUTE,
      { amount: 6, unit: 'hours' },
      { amount: 2, unit: 'hours' },
    ],
  ] as const)('reads %s', (_label, remainingMs, hold, left) => {
    expect(holdTimeLeft(remainingMs, hold)).toEqual(left)
  })

  it('is zero once the hold is over, and with no deadline', () => {
    const hold = { amount: 5, unit: 'minutes' } as const

    expect(holdTimeLeft(-1000, hold).amount).toBe(0)
    expect(holdTimeLeft(null, hold).amount).toBe(0)
  })
})
