import { describe, it, expect } from 'vitest'
import { parseRwaDuration } from '@/mew_api/schemaRwaRewards'

describe('parseRwaDuration', () => {
  it.each([
    [{ amount: 21, unit: 'days' }],
    [{ amount: 5, unit: 'minutes' }],
    [{ amount: 36, unit: 'hours' }],
  ])('reads a valid duration: %o', value => {
    expect(parseRwaDuration(value)).toEqual(value)
  })

  it('keeps only the two fields it checked', () => {
    expect(parseRwaDuration({ amount: 21, unit: 'days', extra: true })).toEqual(
      { amount: 21, unit: 'days' },
    )
  })

  it.each([[undefined], [null], ['21 days'], [21], [{}], [{ amount: 21 }]])(
    'is null for a missing value: %o',
    value => {
      expect(parseRwaDuration(value)).toBeNull()
    },
  )

  it.each([
    [{ amount: 21, unit: 'weeks' }],
    [{ amount: 21, unit: 'Days' }],
    [{ amount: 21, unit: 3 }],
  ])('is null for a wrong unit: %o', value => {
    expect(parseRwaDuration(value)).toBeNull()
  })

  it.each([
    [{ amount: 0, unit: 'days' }],
    [{ amount: -1, unit: 'days' }],
    [{ amount: Number.NaN, unit: 'days' }],
    [{ amount: Number.POSITIVE_INFINITY, unit: 'days' }],
    [{ amount: '21', unit: 'days' }],
  ])(
    'is null for an amount that is not a positive finite number: %o',
    value => {
      expect(parseRwaDuration(value)).toBeNull()
    },
  )
})
