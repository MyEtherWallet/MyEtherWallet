/** What people put between the digits of a phone number. */
const SEPARATORS = /[\s().-]/g
/** A number with its country code, as Privy takes it (E.164). */
const INTERNATIONAL = /^\+[1-9]\d{6,14}$/

/**
 * The phone number typed, with its country code and nothing but digits after
 * the plus sign, or null when what was typed is not such a number. Whether
 * the number exists is Privy's to say, when it sends the code.
 */
export const phoneNumberOf = (typed: string): string | null => {
  const number = typed.replace(SEPARATORS, '')
  return INTERNATIONAL.test(number) ? number : null
}
