import { SEARCH_VALUE_ADDRESS } from './events'

// A 0x address (even half typed), or an unbroken run too long to be a token
// name: Solana, Bitcoin, or EVM pasted without 0x. Also matches inside a link.
const ADDRESS_LIKE = /0x[0-9a-f]{8,}|[0-9a-z]{26,}/i

/** Search text as it may go to analytics: addresses are never sent. */
export const redactSearchAddress = (value: string): string =>
  ADDRESS_LIKE.test(value) ? SEARCH_VALUE_ADDRESS : value
