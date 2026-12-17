import { beforeEach, describe, expect, it } from 'vitest'
import { exportPageMessages } from '../../../export_wallet/messages'

const LANGUAGES = ['en', 'es', 'zh']

describe('exportPageMessages', () => {
  beforeEach(() => localStorage.clear())

  it('speaks English to a visitor with no saved language', () => {
    expect(exportPageMessages().log_in).toBe('Log in')
  })

  it("speaks the language saved by the app's own setting", () => {
    localStorage.setItem('mew-locale', 'es')

    expect(exportPageMessages().log_in).toBe('Iniciar sesión')
  })

  it('falls back to English for a language it has no words for', () => {
    localStorage.setItem('mew-locale', 'xx')

    expect(exportPageMessages().log_in).toBe('Log in')
  })

  it('falls back to English for a saved value that only looks like a language', () => {
    localStorage.setItem('mew-locale', 'constructor')

    expect(exportPageMessages().log_in).toBe('Log in')
  })

  // The page has words of its own for each network's wallet.
  it('speaks of the recovery phrase unless told the network', () => {
    expect(exportPageMessages().title).toBe('Recovery Phrase')
    expect(exportPageMessages('ethereum').title).toBe('Recovery Phrase')
  })

  it('speaks of the private key for Bitcoin', () => {
    expect(exportPageMessages('bitcoin').title).toBe('Bitcoin Private Key')
  })

  it("speaks of Bitcoin in the app's saved language too", () => {
    localStorage.setItem('mew-locale', 'es')

    expect(exportPageMessages('bitcoin').log_in).toBe('Iniciar sesión')
    expect(exportPageMessages('bitcoin').title).not.toBe('Bitcoin Private Key')
  })

  it.each(LANGUAGES)('has every word for both networks in %s', language => {
    const words = (network: 'ethereum' | 'bitcoin', locale: string) =>
      Object.keys(exportPageMessages(network, locale)).sort()

    expect(words('ethereum', language)).toEqual(words('ethereum', 'en'))
    expect(words('bitcoin', language)).toEqual(words('ethereum', 'en'))
    Object.values(exportPageMessages('bitcoin', language)).forEach(text =>
      expect(text).not.toBe(''),
    )
  })

  it.each([
    ['en', 'Ethereum', 'Bitcoin'],
    ['es', 'Ethereum', 'Bitcoin'],
    ['zh', '以太坊', '比特币'],
  ])(
    'names the network of each wallet in %s',
    (language, ethereum, bitcoin) => {
      const named = (network: 'ethereum' | 'bitcoin') =>
        exportPageMessages(network, language).network

      expect(named('ethereum')).toContain(ethereum)
      expect(named('ethereum')).not.toContain(bitcoin)
      expect(named('bitcoin')).toContain(bitcoin)
      expect(named('bitcoin')).not.toContain(ethereum)
    },
  )

  // The Bitcoin wallet gives a private key in WIF and nothing else: said
  // before the login and again beside Privy's screen, in every language.
  it.each(LANGUAGES)('says the Bitcoin key comes in WIF in %s', language => {
    const { intro, showing } = exportPageMessages('bitcoin', language)

    expect(intro).toContain('WIF')
    expect(showing).toContain('WIF')
  })

  // Both wallets of an account come from one seed: the phrase restores the
  // Bitcoin wallet too, and no language may say that it does not.
  it.each([
    ['en', 'Bitcoin', 'not part of'],
    ['es', 'Bitcoin', 'no forma parte'],
    ['zh', '比特币', '不属于'],
  ])(
    'says the phrase restores the Bitcoin wallet too in %s',
    (language, bitcoin, denial) => {
      expect(exportPageMessages('ethereum', language).intro).toContain(bitcoin)
      expect(exportPageMessages('bitcoin', language).intro).not.toContain(
        denial,
      )
    },
  )
})
