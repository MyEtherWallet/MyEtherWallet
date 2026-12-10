import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  privy: {
    mfa: {
      initEnrollMfa: vi.fn(),
      submitEnrollMfa: vi.fn(),
      unenrollMfa: vi.fn(),
      sms: { sendCode: vi.fn() },
    },
  },
}))
vi.mock('@/providers/privy/client', () => ({ privy: fake.privy }))

import {
  beginAuthenticatorCheck,
  beginSmsCheck,
  confirmAuthenticatorCheck,
  confirmSmsCheck,
  removeCodeCheck,
  sendSmsCheckCode,
} from '@/providers/privy/codeChecks'

const { mfa } = fake.privy

describe('code checks of a Privy account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mfa.initEnrollMfa.mockResolvedValue({ method: 'sms' })
    mfa.submitEnrollMfa.mockResolvedValue({})
    mfa.unenrollMfa.mockResolvedValue({})
    mfa.sms.sendCode.mockResolvedValue({ success: true })
  })

  it('has Privy text a code to the number being added', async () => {
    await beginSmsCheck('+14155552671')

    expect(mfa.initEnrollMfa).toHaveBeenCalledWith({
      method: 'sms',
      phoneNumber: '+14155552671',
    })
  })

  it('adds the number with the code that was sent to it', async () => {
    await confirmSmsCheck('+14155552671', '123456')

    expect(mfa.submitEnrollMfa).toHaveBeenCalledWith({
      method: 'sms',
      phoneNumber: '+14155552671',
      code: '123456',
    })
  })

  it('gets what an authenticator app needs to be set up', async () => {
    mfa.initEnrollMfa.mockResolvedValue({
      method: 'totp',
      authUrl: 'otpauth://totp/MEW?secret=ABC',
      secret: 'ABC',
    })

    await expect(beginAuthenticatorCheck()).resolves.toEqual({
      authUrl: 'otpauth://totp/MEW?secret=ABC',
      secret: 'ABC',
    })
    expect(mfa.initEnrollMfa).toHaveBeenCalledWith({ method: 'totp' })
  })

  it('fails when Privy answers without the key for the authenticator app', async () => {
    mfa.initEnrollMfa.mockResolvedValue({ method: 'totp' })

    await expect(beginAuthenticatorCheck()).rejects.toThrow()
  })

  it('adds the authenticator app with a code it shows', async () => {
    await confirmAuthenticatorCheck('654321')

    expect(mfa.submitEnrollMfa).toHaveBeenCalledWith({
      method: 'totp',
      code: '654321',
    })
  })

  it.each(['sms', 'totp'] as const)('removes the %s check', async method => {
    await removeCodeCheck(method)

    expect(mfa.unenrollMfa).toHaveBeenCalledWith(method)
  })

  it('has Privy text a code for a check, to the number on the account', async () => {
    await sendSmsCheckCode()

    expect(mfa.sms.sendCode).toHaveBeenCalledWith({ action: 'verify' })
  })
})
