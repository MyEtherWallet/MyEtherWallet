import { describe, it, expect } from 'vitest'
import { redactSearchAddress } from '@/analytics/redactSearchAddress'
import { SEARCH_VALUE_ADDRESS } from '@/analytics/events'

describe('redactSearchAddress', () => {
  it.each([
    ['EVM', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'],
    ['EVM without 0x', 'A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'],
    ['partially typed EVM', '0xA0b86991c6'],
    ['Solana', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'],
    ['Bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    [
      'explorer link',
      'https://etherscan.io/token/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    ],
  ])('replaces an address: %s', (_, value) => {
    expect(redactSearchAddress(value)).toBe(SEARCH_VALUE_ADDRESS)
  })

  it.each([
    'usdc',
    '0x',
    '0x Protocol',
    'Wrapped liquid staked Ether 2.0',
    'HarryPotterObamaSonic10Inu',
  ])('keeps text: %s', value => {
    expect(redactSearchAddress(value)).toBe(value)
  })
})
