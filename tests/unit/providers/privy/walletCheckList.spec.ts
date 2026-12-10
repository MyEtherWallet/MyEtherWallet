import { describe, expect, it } from 'vitest'
import { walletChecksOf } from '@/providers/privy/walletCheckList'
import type { PrivyUser } from '@/providers/privy/user'

const userWith = (...types: string[]): PrivyUser =>
  ({
    mfa_methods: types.map(type => ({ type, verified_at: 1 })),
  }) as unknown as PrivyUser

describe('walletChecksOf', () => {
  it('has none for nobody', () => {
    expect(walletChecksOf(null)).toEqual([])
  })

  it('has none for an account without a check', () => {
    expect(walletChecksOf(userWith())).toEqual([])
  })

  it('lists the checks in one order, however Privy lists them', () => {
    expect(walletChecksOf(userWith('sms', 'passkey', 'totp'))).toEqual([
      'passkey',
      'totp',
      'sms',
    ])
  })

  it('leaves out a check the app has no way to answer', () => {
    expect(walletChecksOf(userWith('email', 'totp'))).toEqual(['totp'])
  })

  it('names a check once', () => {
    expect(walletChecksOf(userWith('sms', 'sms'))).toEqual(['sms'])
  })
})
