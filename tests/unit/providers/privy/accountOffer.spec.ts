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
// accident. Passkeys were turned on on 2026-12-10; the fund cards are still
// off by design's call of 2026-11-19.
describe('what the Privy account offers', () => {
  it('offers adding a passkey', () => {
    expect(passkeysOffered()).toBe(true)
  })

  it('shows Login methods in Settings, where the passkeys are kept', () => {
    expect(loginMethodsOffered()).toBe(true)
  })

  it('offers logging in with a passkey', () => {
    expect(passkeyLoginOffered()).toBe(true)
  })

  it('offers an authenticator app as a check on the wallet', () => {
    expect(authenticatorCheckOffered()).toBe(true)
  })

  it('offers a text message code as a check on the wallet', () => {
    expect(smsCheckOffered()).toBe(true)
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
