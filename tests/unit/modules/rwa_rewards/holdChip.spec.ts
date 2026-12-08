import { describe, it, expect } from 'vitest'
import { holdChipAt } from '@/modules/rwa_rewards/common/holdChip'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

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

  it('counts in hours for a hold stated in hours', () => {
    expect(holdChipAt(3.5 * HOUR, { amount: 6, unit: 'hours' })).toBe(3)
  })

  it('is on the first chip for an entry with no deadline', () => {
    expect(holdChipAt(null, { amount: 21, unit: 'days' })).toBe(1)
  })
})
