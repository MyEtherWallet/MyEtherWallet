import { describe, expect, it } from 'vitest'
import { phoneNumberOf } from '@/providers/privy/phoneNumber'

describe('phoneNumberOf', () => {
  it.each([
    ['+14155552671', '+14155552671'],
    ['+1 415 555 2671', '+14155552671'],
    ['+1 (415) 555-2671', '+14155552671'],
    ['  +44 20.7946.0958 ', '+442079460958'],
  ])('reads %s as %s', (typed, number) => {
    expect(phoneNumberOf(typed)).toBe(number)
  })

  it.each([
    ['nothing', ''],
    ['a number without its country code', '415 555 2671'],
    ['a country code that starts with zero', '+0 415 555 2671'],
    ['too few digits', '+1 4155'],
    // Sixteen digits: one more than any country's numbers have.
    ['too many digits', '+1 415 555 2671 00000'],
    ['letters', '+1 415 555 CALL'],
    ['a plus sign in the middle', '+1 415+555 2671'],
  ])('reads %s as no number', (_what, typed) => {
    expect(phoneNumberOf(typed)).toBeNull()
  })
})
