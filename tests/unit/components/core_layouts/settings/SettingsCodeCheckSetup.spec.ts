import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const h = vi.hoisted(() => ({
  beginSmsCheck: vi.fn(),
  beginAuthenticatorCheck: vi.fn(),
  confirmCodeCheck: vi.fn(),
}))

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({
    beginSmsCheck: h.beginSmsCheck,
    beginAuthenticatorCheck: h.beginAuthenticatorCheck,
    confirmCodeCheck: h.confirmCodeCheck,
  }),
}))
vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import SettingsCodeCheckSetup from '@/components/core_layouts/settings/SettingsCodeCheckSetup.vue'
import AppCodeInput from '@/components/code_input/AppCodeInput.vue'

enableAutoUnmount(afterEach)

const SETUP = {
  authUrl: 'otpauth://totp/MEW?secret=JBSWY3DP',
  secret: 'JBSWY3DP',
}
/** Stands in for the QR code: what it encodes is all that matters here. */
const QrStub = { name: 'QrcodeVue', props: ['value'], template: '<svg />' }

const render = (method: 'totp' | 'sms') =>
  mount(SettingsCodeCheckSetup, {
    props: { method },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { QrcodeVue: QrStub },
    },
  })
type Panel = ReturnType<typeof render>
const typeCode = async (w: Panel, code: string) => {
  w.findComponent(AppCodeInput).vm.$emit('complete', code)
  await flushPromises()
}
const button = (w: Panel, testId: string) => w.find(`[data-testid="${testId}"]`)

describe('SettingsCodeCheckSetup', () => {
  beforeEach(() => {
    // The copy button answers with a toast, which is a store.
    setActivePinia(createPinia())
    vi.clearAllMocks()
    h.beginSmsCheck.mockResolvedValue(undefined)
    h.beginAuthenticatorCheck.mockResolvedValue(SETUP)
    h.confirmCodeCheck.mockResolvedValue(undefined)
  })

  describe('of an authenticator app', () => {
    it('shows the key as a QR code and as text, both kept out of session replay', async () => {
      const w = render('totp')
      await flushPromises()

      expect(w.findComponent(QrStub).props('value')).toBe(SETUP.authUrl)
      const key = w.find('[data-testid="authenticator-key"]')
      expect(key.text()).toBe('JBSWY3DP')
      expect(key.element.closest('[data-private]')).not.toBeNull()
      expect(
        w.findComponent(QrStub).element.closest('[data-private]'),
      ).not.toBeNull()
    })

    it('never puts the key in an attribute', async () => {
      const w = render('totp')
      await flushPromises()

      const attributes = Array.from(w.element.querySelectorAll('*')).flatMap(
        element => Array.from(element.attributes).map(a => a.value),
      )
      expect(attributes.join(' ')).not.toContain('JBSWY3DP')
    })

    it('adds the app with the code typed and says it is done', async () => {
      const w = render('totp')
      await flushPromises()

      await typeCode(w, '654321')

      expect(h.confirmCodeCheck).toHaveBeenCalledWith({
        method: 'totp',
        code: '654321',
      })
      expect(w.emitted('done')).toHaveLength(1)
    })

    it('stays open and says the code was wrong when Privy refuses it', async () => {
      h.confirmCodeCheck.mockRejectedValue(new Error('wrong'))
      const w = render('totp')
      await flushPromises()

      await typeCode(w, '000000')

      expect(w.emitted('done')).toBeUndefined()
      expect(w.text()).toContain('settings.code_incorrect')
      // The same key is still the one to type a code for.
      expect(h.beginAuthenticatorCheck).toHaveBeenCalledTimes(1)
    })

    it('says so when the setup could not be started', async () => {
      h.beginAuthenticatorCheck.mockRejectedValue(new Error('offline'))
      const w = render('totp')
      await flushPromises()

      expect(w.find('[role="alert"]').text()).toBe(
        'settings.code_check_not_started',
      )
      expect(w.findComponent(AppCodeInput).exists()).toBe(false)
    })

    it('closes without a word when the user would not pass the check asked first', async () => {
      h.beginAuthenticatorCheck.mockRejectedValue(
        Object.assign(new Error('Wallet check canceled'), {
          code: 'mfa_canceled',
        }),
      )
      const w = render('totp')
      await flushPromises()

      expect(w.emitted('cancel')).toHaveLength(1)
    })

    it('can be cancelled', async () => {
      const w = render('totp')
      await flushPromises()

      await button(w, 'cancel-setup').trigger('click')

      expect(w.emitted('cancel')).toHaveLength(1)
      expect(h.confirmCodeCheck).not.toHaveBeenCalled()
    })
  })

  describe('of a phone number', () => {
    const typeNumber = async (w: Panel, number: string) => {
      await w.find('input').setValue(number)
    }

    it('asks for the number first, and sends nothing by itself', () => {
      const w = render('sms')

      expect(w.find('input').exists()).toBe(true)
      expect(w.findComponent(AppCodeInput).exists()).toBe(false)
      expect(h.beginSmsCheck).not.toHaveBeenCalled()
    })

    it('keeps the number out of session replay', () => {
      const w = render('sms')

      expect(w.find('input').element.closest('[data-private]')).not.toBeNull()
    })

    it('will not send a code to what is not a number with a country code', async () => {
      const w = render('sms')

      await typeNumber(w, '415 555 2671')

      expect(button(w, 'send-code').attributes('disabled')).toBeDefined()
    })

    it('has a code sent to the number typed, then asks for the code', async () => {
      const w = render('sms')
      await typeNumber(w, '+1 415 555 2671')

      await button(w, 'send-code').trigger('click')
      await flushPromises()

      expect(h.beginSmsCheck).toHaveBeenCalledWith('+1 415 555 2671')
      expect(w.findComponent(AppCodeInput).exists()).toBe(true)
    })

    it('adds the number with the code typed and says it is done', async () => {
      const w = render('sms')
      await typeNumber(w, '+1 415 555 2671')
      await button(w, 'send-code').trigger('click')
      await flushPromises()

      await typeCode(w, '123456')

      expect(h.confirmCodeCheck).toHaveBeenCalledWith({
        method: 'sms',
        phoneNumber: '+1 415 555 2671',
        code: '123456',
      })
      expect(w.emitted('done')).toHaveLength(1)
    })

    it('stays on the number and says so when the code could not be sent', async () => {
      h.beginSmsCheck.mockRejectedValue(new Error('invalid number'))
      const w = render('sms')
      await typeNumber(w, '+1 415 555 2671')

      await button(w, 'send-code').trigger('click')
      await flushPromises()

      expect(w.find('[role="alert"]').text()).toBe('settings.sms_not_sent')
      expect(w.findComponent(AppCodeInput).exists()).toBe(false)
    })

    it('says the code was wrong when Privy refuses it, and can send another', async () => {
      h.confirmCodeCheck.mockRejectedValue(new Error('wrong'))
      const w = render('sms')
      await typeNumber(w, '+1 415 555 2671')
      await button(w, 'send-code').trigger('click')
      await flushPromises()

      await typeCode(w, '000000')
      expect(w.text()).toContain('settings.code_incorrect')

      await button(w, 'send-new-code').trigger('click')
      await flushPromises()
      expect(h.beginSmsCheck).toHaveBeenCalledTimes(2)
    })
  })
})
