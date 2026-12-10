import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const fake = vi.hoisted(() => ({ sendSmsCheckCode: vi.fn() }))
vi.mock('@/providers/privy/codeChecks', () => ({
  sendSmsCheckCode: fake.sendSmsCheckCode,
}))
vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

import WalletCheckDialog from '@/components/core_layouts/WalletCheckDialog.vue'
import AppCodeInput from '@/components/code_input/AppCodeInput.vue'
import { useWalletCheckStore } from '@/stores/walletCheckStore'

enableAutoUnmount(afterEach)

/** Stands in for the modal: open or not, and a way to close it. */
const ModalStub = {
  name: 'AppModal',
  props: ['modelValue', 'title'],
  emits: ['update:modelValue'],
  template: '<div v-if="modelValue" data-testid="modal"><slot /></div>',
}
const render = () =>
  mount(WalletCheckDialog, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { AppModal: ModalStub },
    },
  })
type Dialog = ReturnType<typeof render>
const choice = (w: Dialog, method: string) =>
  w.find(`[data-testid="check-${method}"]`)

describe('WalletCheckDialog', () => {
  let store: ReturnType<typeof useWalletCheckStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    fake.sendSmsCheckCode.mockResolvedValue(undefined)
    store = useWalletCheckStore()
  })

  it('shows nothing until a check asks', () => {
    const w = render()

    expect(w.find('[data-testid="modal"]').exists()).toBe(false)
  })

  it("offers each of the account's checks to choose from", async () => {
    const w = render()

    void store.ask({ methods: ['passkey', 'totp', 'sms'], refused: false })
    await flushPromises()

    expect(choice(w, 'passkey').exists()).toBe(true)
    expect(choice(w, 'totp').exists()).toBe(true)
    expect(choice(w, 'sms').exists()).toBe(true)
    expect(w.findComponent(AppCodeInput).exists()).toBe(false)
  })

  it('answers the check with the code typed', async () => {
    const w = render()
    const asked = store.ask({ methods: ['passkey', 'totp'], refused: false })
    await flushPromises()

    await choice(w, 'totp').trigger('click')
    w.findComponent(AppCodeInput).vm.$emit('complete', '123456')

    await expect(asked).resolves.toEqual({ method: 'totp', code: '123456' })
  })

  it('goes straight to the code for an account with one check', async () => {
    const w = render()

    void store.ask({ methods: ['totp'], refused: false })
    await flushPromises()

    expect(w.findComponent(AppCodeInput).exists()).toBe(true)
    expect(w.text()).toContain('common.wallet_check.totp_description')
    expect(w.find('[data-testid="another-check"]').exists()).toBe(false)
  })

  it('keeps the code out of session replay', async () => {
    const w = render()
    void store.ask({ methods: ['totp'], refused: false })
    await flushPromises()

    expect(
      w.findComponent(AppCodeInput).element.closest('[data-private]'),
    ).not.toBeNull()
  })

  it('says the code was wrong, and takes another, when Privy refuses it', async () => {
    const w = render()
    void store.ask({ methods: ['totp'], refused: false })
    await flushPromises()
    w.findComponent(AppCodeInput).vm.$emit('update:modelValue', '000000')
    w.findComponent(AppCodeInput).vm.$emit('complete', '000000')
    await flushPromises()
    expect(w.findComponent(AppCodeInput).props('modelValue')).toBe('000000')
    expect(w.findComponent(AppCodeInput).props('disabled')).toBe(true)

    const askedAgain = store.ask({ methods: ['totp'], refused: true })
    await flushPromises()

    expect(w.text()).toContain('common.wallet_check.incorrect')
    expect(w.findComponent(AppCodeInput).props('disabled')).toBe(false)
    expect(w.findComponent(AppCodeInput).props('modelValue')).toBe('')

    w.findComponent(AppCodeInput).vm.$emit('complete', '123456')
    await expect(askedAgain).resolves.toEqual({
      method: 'totp',
      code: '123456',
    })
  })

  it('lets the user switch to another check', async () => {
    const w = render()
    void store.ask({ methods: ['totp', 'sms'], refused: false })
    await flushPromises()
    await choice(w, 'totp').trigger('click')

    await w.find('[data-testid="another-check"]').trigger('click')

    expect(choice(w, 'sms').exists()).toBe(true)
  })

  it('says to follow the browser once the passkey is chosen', async () => {
    const w = render()
    void store.ask({ methods: ['passkey', 'totp'], refused: false })
    await flushPromises()

    await choice(w, 'passkey').trigger('click')

    expect(w.text()).toContain('common.wallet_check.passkey_description')
  })

  it('fails the check when the user closes the dialog', async () => {
    const w = render()
    const asked = store.ask({ methods: ['totp'], refused: false })
    await flushPromises()

    w.findComponent(ModalStub).vm.$emit('update:modelValue', false)

    await expect(asked).rejects.toThrow()
  })

  describe('with a text message', () => {
    it('sends the code and can send another', async () => {
      const w = render()
      void store.ask({ methods: ['sms'], refused: false })
      await flushPromises()
      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(1)
      expect(w.text()).toContain('common.wallet_check.sms_description')

      await w.find('[data-testid="send-new-code"]').trigger('click')
      await flushPromises()

      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(2)
    })

    it('says so when the code could not be sent', async () => {
      fake.sendSmsCheckCode.mockRejectedValue(new Error('rate limited'))
      const w = render()

      void store.ask({ methods: ['sms'], refused: false })
      await flushPromises()

      expect(w.find('[role="alert"]').text()).toBe(
        'common.wallet_check.sms_not_sent',
      )
    })

    it('offers no new code for an authenticator app', async () => {
      const w = render()

      void store.ask({ methods: ['totp'], refused: false })
      await flushPromises()

      expect(w.find('[data-testid="send-new-code"]').exists()).toBe(false)
    })
  })
})
