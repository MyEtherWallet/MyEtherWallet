import { privy } from './client'
import type { CodeCheckMethod } from './walletCheckList'

/**
 * Code checks of a Privy account: a code sent by text message, or a code from
 * an authenticator app. Like a passkey, each is wallet MFA: once added, Privy
 * asks for it before the wallet signs or is exported. Neither logs in.
 *
 * An account that already has a check is asked for it before another is
 * added or one is removed; `mfaChallenge` answers that.
 *
 * Reach this module through a dynamic `import()` only, like every module that
 * loads the Privy client.
 */

/** What an authenticator app needs to start showing codes for the account. */
export type AuthenticatorSetup = {
  /** An `otpauth://` link, shown as a QR code for the app to scan. */
  authUrl: string
  /** The same key as text, for an app that cannot scan. A secret. */
  secret: string
}

/** Have Privy text a code to a number, as the first half of adding it. */
export const beginSmsCheck = async (phoneNumber: string): Promise<void> => {
  await privy.mfa.initEnrollMfa({ method: 'sms', phoneNumber })
}

/** Add the number as a check, with the code Privy sent to it. */
export const confirmSmsCheck = async (
  phoneNumber: string,
  code: string,
): Promise<void> => {
  await privy.mfa.submitEnrollMfa({ method: 'sms', phoneNumber, code })
}

/** Get a new key for an authenticator app, as the first half of adding it. */
export const beginAuthenticatorCheck =
  async (): Promise<AuthenticatorSetup> => {
    const { authUrl, secret } = await privy.mfa.initEnrollMfa({
      method: 'totp',
    })
    if (!authUrl || !secret) {
      throw new Error('Privy gave no key for the authenticator app')
    }
    return { authUrl, secret }
  }

/** Add the authenticator app as a check, with a code it shows for the key. */
export const confirmAuthenticatorCheck = async (
  code: string,
): Promise<void> => {
  await privy.mfa.submitEnrollMfa({ method: 'totp', code })
}

/** Remove a code check from the account. Privy asks for a check first. */
export const removeCodeCheck = async (
  method: CodeCheckMethod,
): Promise<void> => {
  await privy.mfa.unenrollMfa(method)
}

/** Have Privy text a code to the account's number, to answer a check with. */
export const sendSmsCheckCode = async (): Promise<void> => {
  await privy.mfa.sms.sendCode({ action: 'verify' })
}
