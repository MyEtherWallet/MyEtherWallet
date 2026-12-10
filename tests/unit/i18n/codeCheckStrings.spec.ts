import { describe, expect, it } from 'vitest'
import commonEn from '@/i18n/locales/common/en.json'
import commonEs from '@/i18n/locales/common/es.json'
import commonZh from '@/i18n/locales/common/zh.json'
import settingsEn from '@/i18n/locales/settings/en.json'
import settingsEs from '@/i18n/locales/settings/es.json'
import settingsZh from '@/i18n/locales/settings/zh.json'

type Tree = { [key: string]: Tree | string }
const at = (tree: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>((node, key) => (node as Tree | undefined)?.[key], tree)

/** Every string Settings shows for the code checks. */
const SETTINGS_KEYS = [
  'settings.code_checks',
  'settings.code_checks_about',
  'settings.code_check.totp',
  'settings.code_check.sms',
  'settings.code_check_on',
  'settings.code_check_off',
  'settings.set_up_code_check',
  'settings.remove_code_check',
  'settings.remove_last_check',
  'settings.code_check_error',
  'settings.code_check_not_started',
  'settings.authenticator_scan',
  'settings.authenticator_key',
  'settings.copy_authenticator_key',
  'settings.authenticator_enter_code',
  'settings.phone_number',
  'settings.phone_number_hint',
  'settings.send_code',
  'settings.send_new_code',
  'settings.sms_enter_code',
  'settings.sms_not_sent',
  'settings.verification_code',
  'settings.code_incorrect',
]
/** Every string the dialog that asks for a check shows. */
const DIALOG_KEYS = [
  'common.wallet_check.title',
  'common.wallet_check.choose',
  'common.wallet_check.method.passkey',
  'common.wallet_check.method.totp',
  'common.wallet_check.method.sms',
  'common.wallet_check.passkey_description',
  'common.wallet_check.totp_description',
  'common.wallet_check.sms_description',
  'common.wallet_check.sms_not_sent',
  'common.wallet_check.send_new_code',
  'common.wallet_check.incorrect',
  'common.wallet_check.refused',
  'common.wallet_check.another',
  'common.wallet_check.code_label',
]

describe('the code check strings', () => {
  it.each([
    ['English', settingsEn, commonEn],
    ['Spanish', settingsEs, commonEs],
    ['Chinese', settingsZh, commonZh],
  ])('are all there in %s', (_language, settings, common) => {
    for (const key of SETTINGS_KEYS) {
      expect(at(settings, key), key).toEqual(expect.any(String))
      expect(at(settings, key), key).not.toBe('')
    }
    for (const key of DIALOG_KEYS) {
      expect(at(common, key), key).toEqual(expect.any(String))
      expect(at(common, key), key).not.toBe('')
    }
  })

  it.each([
    ['English', settingsEn],
    ['Spanish', settingsEs],
    ['Chinese', settingsZh],
  ])(
    'name the number and the check they are about in %s',
    (_language, settings) => {
      expect(at(settings, 'settings.sms_enter_code')).toContain('{phone}')
      expect(at(settings, 'settings.remove_code_check')).toContain('{check}')
    },
  )
})
