import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const fake = vi.hoisted(() => ({ sendSmsCheckCode: vi.fn() }))
vi.mock('@/providers/privy/codeChecks', () => ({
  sendSmsCheckCode: fake.sendSmsCheckCode,
}))

import { useWalletCheckStore } from '@/stores/walletCheckStore'

const settled = () => new Promise(resolve => setTimeout(resolve, 0))

describe('walletCheckStore (the prompt for a wallet check)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    fake.sendSmsCheckCode.mockResolvedValue(undefined)
  })

  it('is closed until a check asks', () => {
    const store = useWalletCheckStore()

    expect(store.isOpen).toBe(false)
    expect(store.method).toBeNull()
  })

  it('opens on the choice of checks when the account has more than one', () => {
    const store = useWalletCheckStore()

    void store.ask({ methods: ['passkey', 'totp', 'sms'], refused: false })

    expect(store.isOpen).toBe(true)
    expect(store.methods).toEqual(['passkey', 'totp', 'sms'])
    expect(store.method).toBeNull()
    expect(fake.sendSmsCheckCode).not.toHaveBeenCalled()
  })

  it('opens on the code when the account has one check', () => {
    const store = useWalletCheckStore()

    void store.ask({ methods: ['totp'], refused: false })

    expect(store.method).toBe('totp')
  })

  it('answers with the code typed for the check chosen', async () => {
    const store = useWalletCheckStore()
    const asked = store.ask({ methods: ['passkey', 'totp'], refused: false })

    store.choose('totp')
    store.submitCode('123456')

    await expect(asked).resolves.toEqual({ method: 'totp', code: '123456' })
    expect(store.checking).toBe(true)
  })

  it('answers with the passkey as soon as it is chosen', async () => {
    const store = useWalletCheckStore()
    const asked = store.ask({ methods: ['passkey', 'totp'], refused: false })

    store.choose('passkey')

    await expect(asked).resolves.toEqual({ method: 'passkey' })
    expect(store.method).toBe('passkey')
    expect(store.checking).toBe(true)
  })

  it('stays on the code, marked refused, when asked again after a refused code', async () => {
    const store = useWalletCheckStore()
    void store.ask({ methods: ['passkey', 'totp'], refused: false })
    store.choose('totp')
    store.submitCode('000000')

    void store.ask({ methods: ['passkey', 'totp'], refused: true })

    expect(store.method).toBe('totp')
    expect(store.refused).toBe(true)
    expect(store.checking).toBe(false)
  })

  it('goes back to the choice when asked again after the passkey was not given', () => {
    const store = useWalletCheckStore()
    void store.ask({ methods: ['passkey', 'totp'], refused: false })
    store.choose('passkey')

    void store.ask({ methods: ['passkey', 'totp'], refused: false })

    expect(store.method).toBeNull()
    expect(store.checking).toBe(false)
  })

  it('goes back to the choice, marked refused, when the passkey was refused', () => {
    const store = useWalletCheckStore()
    void store.ask({ methods: ['passkey', 'totp'], refused: false })
    store.choose('passkey')

    void store.ask({ methods: ['passkey', 'totp'], refused: true })

    expect(store.method).toBeNull()
    expect(store.refused).toBe(true)
  })

  it('lets the user pick another check, forgetting the refused code', () => {
    const store = useWalletCheckStore()
    void store.ask({ methods: ['totp', 'sms'], refused: false })
    store.choose('totp')
    store.submitCode('000000')
    void store.ask({ methods: ['totp', 'sms'], refused: true })

    store.chooseAnother()

    expect(store.method).toBeNull()
    expect(store.refused).toBe(false)
  })

  it('fails the ask when the user dismisses the prompt', async () => {
    const store = useWalletCheckStore()
    const asked = store.ask({ methods: ['totp'], refused: false })

    store.dismiss()

    await expect(asked).rejects.toThrow()
  })

  it('cannot be dismissed while an answer is with Privy', async () => {
    const store = useWalletCheckStore()
    const asked = store.ask({ methods: ['totp'], refused: false })
    store.submitCode('123456')
    await asked

    store.dismiss()

    expect(store.isOpen).toBe(true)
    expect(store.checking).toBe(true)
  })

  it('closes, forgetting the check, when the check is over', () => {
    const store = useWalletCheckStore()
    void store.ask({ methods: ['totp'], refused: true })
    store.submitCode('123456')

    store.close()

    expect(store.isOpen).toBe(false)
    expect(store.method).toBeNull()
    expect(store.refused).toBe(false)
    expect(store.checking).toBe(false)
  })

  it('fails an ask that is still waiting when it is closed', async () => {
    const store = useWalletCheckStore()
    const asked = store.ask({ methods: ['totp'], refused: false })

    store.close()

    await expect(asked).rejects.toThrow()
  })

  describe('a text message code', () => {
    it('is sent when the text message check is chosen', async () => {
      const store = useWalletCheckStore()
      void store.ask({ methods: ['totp', 'sms'], refused: false })

      store.choose('sms')
      await settled()

      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(1)
      expect(store.smsCode).toBe('sent')
    })

    it('is sent at once when it is the only check', async () => {
      const store = useWalletCheckStore()

      void store.ask({ methods: ['sms'], refused: false })
      await settled()

      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(1)
    })

    it('is not sent again by itself after a refused code', async () => {
      const store = useWalletCheckStore()
      void store.ask({ methods: ['sms'], refused: false })
      await settled()
      store.submitCode('000000')

      void store.ask({ methods: ['sms'], refused: true })
      await settled()

      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(1)
    })

    it('is sent again when the user asks for another', async () => {
      const store = useWalletCheckStore()
      void store.ask({ methods: ['sms'], refused: false })
      await settled()

      await store.sendSmsCode()

      expect(fake.sendSmsCheckCode).toHaveBeenCalledTimes(2)
    })

    it('says so when it could not be sent, and can be tried again', async () => {
      fake.sendSmsCheckCode.mockRejectedValueOnce(new Error('rate limited'))
      const store = useWalletCheckStore()
      void store.ask({ methods: ['sms'], refused: false })
      await settled()
      expect(store.smsCode).toBe('failed')

      await store.sendSmsCode()

      expect(store.smsCode).toBe('sent')
    })

    it('is not marked as sent for a check that has since closed', async () => {
      let finish: () => void = () => undefined
      fake.sendSmsCheckCode.mockImplementation(
        () => new Promise<void>(resolve => (finish = resolve)),
      )
      const store = useWalletCheckStore()
      void store.ask({ methods: ['sms'], refused: false }).catch(() => {})
      await vi.waitFor(() => expect(fake.sendSmsCheckCode).toHaveBeenCalled())
      store.close()

      finish()
      await settled()

      expect(store.smsCode).toBe('idle')
    })
  })
})
