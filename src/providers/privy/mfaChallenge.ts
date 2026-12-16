import {
  errorIndicatesMfaVerificationFailed,
  PrivyClientError,
} from '@privy-io/js-sdk-core'
import i18n from '@/i18n'
import { privy } from './client'
import { passkeyAssertion, PasskeyCancelledError } from './passkey'
import type { CodeCheckMethod, WalletCheckMethod } from './walletCheckList'

/**
 * Answers Privy's wallet check.
 *
 * A user who has added a check (a passkey, an authenticator app, a phone
 * number) must pass it before the wallet signs or is exported. Privy's SDK
 * shows nothing itself: it holds the wallet request, emits `mfaRequired`, and
 * waits (five minutes per attempt, four attempts) for the app to hand it a
 * proof. One listener here serves every wallet request there is:
 * transactions, messages, the recovery phrase export, and changes to the
 * checks themselves.
 *
 * A passkey is asked for by the browser. A code has to be typed, so an
 * account with a code check is asked through the app's own prompt (see
 * `WalletCheckPrompt`), where a passkey is one of the choices.
 *
 * Reach this module through a dynamic `import()` only, like every module that
 * loads the Privy client.
 */

/** How one check ended, for whoever wants to count them. */
export type WalletCheckOutcome = 'passed' | 'failed' | 'cancelled'
/**
 * @param method what the check was answered with; null when it ended before
 *   the user answered with anything
 */
type OnOutcome = (
  outcome: WalletCheckOutcome,
  method: WalletCheckMethod | null,
) => void

/** What the user answers a check with: a passkey, or a code they typed. */
export type WalletCheckAnswer =
  { method: 'passkey' } | { method: CodeCheckMethod; code: string }

/** The app's prompt for a check that a code can answer. */
export type WalletCheckPrompt = {
  /** The checks the account has, as far as the app knows. */
  methods: () => WalletCheckMethod[]
  /**
   * Show the prompt, or keep showing it, and wait for the user's answer.
   * Rejects when the user closes the prompt instead of answering.
   *
   * @param request.refused Privy refused the answer before this one
   */
  ask: (request: {
    methods: WalletCheckMethod[]
    refused: boolean
  }) => Promise<WalletCheckAnswer>
  /** The check is over, however it ended: put the prompt away. */
  close: () => void
}

let listening = false

/**
 * The error a wallet request ends with when its passkey check could not be
 * made. Its message is the sentence the user reads: the request's own flow
 * (send, recovery phrase, removing a passkey) shows it as it is.
 */
const checkFailed = (cause: unknown): PrivyClientError =>
  new PrivyClientError({
    code: 'invalid_passkey_response',
    error: i18n.global.t('common.error.passkey_check_failed'),
    cause,
  })

/** The error a wallet request ends with when the user would not be checked. */
const checkCancelled = (): PrivyClientError =>
  new PrivyClientError({ code: 'mfa_canceled', error: 'Wallet check canceled' })

/**
 * Privy's verdict on the next answer handed to it. It also settles when
 * Privy stops waiting with no answer given (its own five minute timeout).
 */
const nextVerdict = (): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    privy.mfaPromises.submitPromise.current = {
      resolve: () => resolve(),
      reject,
    }
  })

/**
 * One check on an account whose only check is a passkey: ask for the
 * passkey, hand the proof to Privy, and ask again for as long as Privy
 * refuses the proof and is still waiting for another.
 */
const answerWithPasskey = async (onOutcome: OnOutcome): Promise<void> => {
  const { rootPromise } = privy.mfaPromises
  for (;;) {
    let proof
    try {
      proof = await passkeyAssertion()
    } catch (error) {
      // Fail the held request now: left alone, the SDK keeps the user waiting
      // out its five minutes. Only a dismissed prompt is the user saying no;
      // a check that could not be made at all (no challenge from Privy, a
      // passkey of another site, a browser that cannot ask) must not read as
      // one, or a fault here would pass for users changing their minds.
      const cancelled = error instanceof PasskeyCancelledError
      rootPromise.current?.reject(
        cancelled ? checkCancelled() : checkFailed(error),
      )
      onOutcome(cancelled ? 'cancelled' : 'failed', 'passkey')
      return
    }

    const verdict = nextVerdict()
    rootPromise.current?.resolve({
      mfaMethod: 'passkey',
      mfaCode: proof,
      relyingParty: window.location.origin,
    })
    try {
      await verdict
      onOutcome('passed', 'passkey')
      return
    } catch (error) {
      onOutcome('failed', 'passkey')
      // Anything but a refused proof means the SDK has given up on the
      // request (too many attempts, or its own timeout) and failed it.
      if (!errorIndicatesMfaVerificationFailed(error)) return
    }
  }
}

/**
 * One check on an account that a code can answer: the app's prompt asks the
 * user, their answer goes to Privy, and the prompt asks again for as long as
 * Privy refuses the answer and is still waiting for another.
 */
const answerWithPrompt = async (
  prompt: WalletCheckPrompt,
  methods: WalletCheckMethod[],
  onOutcome: OnOutcome,
): Promise<void> => {
  const { rootPromise } = privy.mfaPromises
  let refused = false
  try {
    for (;;) {
      // Listened to from before the user is asked: Privy stops waiting by
      // itself after five minutes, and the prompt must not outlive that.
      const verdict = nextVerdict()
      const gaveUp = verdict.then(
        () => 'gave-up' as const,
        () => 'gave-up' as const,
      )
      const asked = prompt.ask({ methods, refused }).then(
        answer => answer,
        () => 'closed' as const,
      )
      const answer = await Promise.race([asked, gaveUp])
      if (answer === 'gave-up') {
        onOutcome('failed', null)
        return
      }
      if (answer === 'closed') {
        // Fail the held request now, not after the SDK's five minutes.
        rootPromise.current?.reject(checkCancelled())
        onOutcome('cancelled', null)
        return
      }

      let mfaCode
      if (answer.method === 'passkey') {
        try {
          mfaCode = await passkeyAssertion()
        } catch (error) {
          // A dismissed browser prompt decides nothing here: the app's own
          // prompt is still open, and a code may answer the check instead.
          if (error instanceof PasskeyCancelledError) {
            refused = false
            continue
          }
          rootPromise.current?.reject(checkFailed(error))
          onOutcome('failed', 'passkey')
          return
        }
      } else {
        mfaCode = answer.code
      }

      rootPromise.current?.resolve({
        mfaMethod: answer.method,
        mfaCode,
        relyingParty: window.location.origin,
      })
      try {
        await verdict
        onOutcome('passed', answer.method)
        return
      } catch (error) {
        onOutcome('failed', answer.method)
        // Anything but a refused answer means the SDK has given up on the
        // request (too many attempts, or its own timeout) and failed it.
        if (!errorIndicatesMfaVerificationFailed(error)) return
        refused = true
      }
    }
  } finally {
    prompt.close()
  }
}

/**
 * Start answering Privy's wallet checks. Safe to call more than once: the
 * first call's arguments are the ones that stay.
 *
 * @param prompt the app's prompt for a code. Without one, or for an account
 *   whose only check is a passkey, the browser's passkey prompt is all the
 *   user sees.
 */
export const answerWalletChecks = (
  onOutcome: OnOutcome = () => {},
  prompt?: WalletCheckPrompt,
): void => {
  if (listening) return
  listening = true
  privy.mfaPromises.on('mfaRequired', () => {
    const methods = prompt?.methods() ?? []
    const takesCode = methods.some(method => method !== 'passkey')
    void (prompt && takesCode
      ? answerWithPrompt(prompt, methods, onOutcome)
      : answerWithPasskey(onOutcome))
  })
}
