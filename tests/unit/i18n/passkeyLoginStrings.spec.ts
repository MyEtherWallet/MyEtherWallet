import { describe, expect, it } from 'vitest'
import accessEn from '@/i18n/locales/access_wallet/en.json'
import accessEs from '@/i18n/locales/access_wallet/es.json'
import accessZh from '@/i18n/locales/access_wallet/zh.json'
import homeEn from '@/i18n/locales/home/en.json'
import homeEs from '@/i18n/locales/home/es.json'
import homeZh from '@/i18n/locales/home/zh.json'

type Tree = { [key: string]: Tree | string }
const at = (tree: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>((node, key) => (node as Tree | undefined)?.[key], tree)

/** Every string the passkey login shows. */
const ACCESS_KEYS = [
  'access_wallet.sign_up.passkey',
  'access_wallet.social.passkey.verifying_title',
  'access_wallet.social.passkey.verifying_description',
  'access_wallet.social.passkey.connected_title',
  'access_wallet.social.passkey.connected_description',
  'access_wallet.social.error.passkey_title',
  'access_wallet.social.error.passkey_description',
]
const HOME_KEY = 'homePage.passkeyPrompt.benefit_login'

describe('the passkey login strings', () => {
  it.each([
    ['English', accessEn, homeEn],
    ['Spanish', accessEs, homeEs],
    ['Chinese', accessZh, homeZh],
  ])('are all there in %s', (_language, access, home) => {
    for (const key of ACCESS_KEYS) {
      expect(at(access, key), key).toEqual(expect.any(String))
      expect(at(access, key), key).not.toBe('')
    }
    expect(at(home, HOME_KEY), HOME_KEY).toEqual(expect.any(String))
  })

  // A passkey logs in to an account that has one. It cannot make an account.
  it('promise a login, never a sign-up', () => {
    expect(at(accessEn, 'access_wallet.sign_up.passkey')).toBe(
      'Log in with a passkey',
    )
    expect(at(homeEn, HOME_KEY)).toBe('Log in with your face or fingerprint')
  })
})
