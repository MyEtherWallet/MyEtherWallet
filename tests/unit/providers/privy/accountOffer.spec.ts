import { describe, expect, it } from 'vitest'
import {
  authenticatorCheckOffered,
  fundActionsOffered,
  loginMethodsOffered,
  passkeyLoginOffered,
  passkeysOffered,
  privyWalletOffered,
  smsCheckOffered,
} from '@/providers/privy/accountOffer'

// Whoever turns one on or off changes it here, in the open, and not by
// accident. Passkeys and the wallet checks were on for one day, 2026-12-10,
// and hidden again on 2026-12-11; the fund cards are still off by design's
// call of 2026-11-19.
describe('what the Privy account offers', () => {
  it('does not offer adding a passkey', () => {
    expect(passkeysOffered()).toBe(false)
  })

  it('does not show Login methods in Settings', () => {
    expect(loginMethodsOffered()).toBe(false)
  })

  it('does not offer logging in with a passkey', () => {
    expect(passkeyLoginOffered()).toBe(false)
  })

  it('does not offer an authenticator app as a check on the wallet', () => {
    expect(authenticatorCheckOffered()).toBe(false)
  })

  it('does not offer a text message code as a check on the wallet', () => {
    expect(smsCheckOffered()).toBe(false)
  })

  it('does not offer the fund cards in the account menu', () => {
    expect(fundActionsOffered()).toBe(false)
  })
})

describe('the networks the Privy wallet is offered on', () => {
  it.each([
    ['Ethereum', { type: 'EVM', name: 'ETHEREUM' }],
    ['any other EVM network', { type: 'EVM', name: 'POLYGON' }],
    ['Bitcoin', { type: 'BITCOIN', name: 'BITCOIN' }],
  ])('is offered on %s', (_network, chain) => {
    expect(privyWalletOffered(chain)).toBe(true)
  })

  // Privy's Bitcoin wallet is a Bitcoin mainnet one: its key is not offered
  // as a wallet of the other networks that merely work like Bitcoin.
  it.each([
    ['Litecoin', { type: 'BITCOIN', name: 'LITECOIN' }],
    ['Dogecoin', { type: 'BITCOIN', name: 'DOGECOIN' }],
    ['the Bitcoin test network', { type: 'BITCOIN', name: 'BITCOIN_TEST' }],
    ['Solana', { type: 'SOLANA', name: 'SOLANA' }],
  ])('is not offered on %s', (_network, chain) => {
    expect(privyWalletOffered(chain)).toBe(false)
  })

  it('is not offered when there is no network', () => {
    expect(privyWalletOffered(null)).toBe(false)
    expect(privyWalletOffered(undefined)).toBe(false)
  })
})
