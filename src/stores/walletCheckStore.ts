import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { WalletCheckAnswer } from '@/providers/privy/mfaChallenge'
import type { WalletCheckMethod } from '@/providers/privy/walletCheckList'

/** Where the text message for a check is: not asked for, on its way, sent, or not sent. */
export type SmsCodeState = 'idle' | 'sending' | 'sent' | 'failed'

/**
 * The prompt for a wallet check that a code can answer.
 *
 * Privy asks for the check from inside a wallet request (a send, a signature,
 * a change to the checks). `mfaChallenge` turns that into `ask()` here, the
 * dialog (`WalletCheckDialog`) shows this state, and the user's answer goes
 * back as what `ask()` resolves with. Privy's verdict comes as the next
 * `ask()` (the answer was refused) or as `close()` (the check is over).
 *
 * No code is kept here: it passes straight through to Privy.
 */
export const useWalletCheckStore = defineStore('walletCheckStore', () => {
  const isOpen = ref(false)
  /** The checks the account has. */
  const methods = ref<WalletCheckMethod[]>([])
  /** The check being answered; null while the user is choosing one. */
  const method = ref<WalletCheckMethod | null>(null)
  /** Privy refused the last answer. */
  const refused = ref(false)
  /** An answer is with Privy: there is nothing to type or close meanwhile. */
  const checking = ref(false)
  const smsCode = ref<SmsCodeState>('idle')

  /** The `ask()` the user has not answered yet. */
  let waiting: {
    resolve: (answer: WalletCheckAnswer) => void
    reject: (error: Error) => void
  } | null = null
  /** Counts the checks, so a text message sent for one is not shown on the next. */
  let check = 0

  const answer = (given: WalletCheckAnswer): void => {
    if (!waiting) return
    checking.value = true
    waiting.resolve(given)
    waiting = null
  }

  /** Have Privy text a code to the account's number. */
  const sendSmsCode = async (): Promise<void> => {
    const sentFor = check
    smsCode.value = 'sending'
    let state: SmsCodeState = 'sent'
    try {
      const { sendSmsCheckCode } = await import('@/providers/privy/codeChecks')
      await sendSmsCheckCode()
    } catch {
      state = 'failed'
    }
    if (sentFor === check && isOpen.value) smsCode.value = state
  }

  /** Pick the check to answer. A passkey is its own answer; a code is typed next. */
  const choose = (chosen: WalletCheckMethod): void => {
    method.value = chosen
    refused.value = false
    if (chosen === 'passkey') answer({ method: 'passkey' })
    if (chosen === 'sms') void sendSmsCode()
  }

  /** Go back to the choice of checks. */
  const chooseAnother = (): void => {
    method.value = null
    refused.value = false
  }

  const submitCode = (code: string): void => {
    if (method.value === 'totp' || method.value === 'sms') {
      answer({ method: method.value, code })
    }
  }

  /** The user closes the prompt without answering: the wallet request fails. */
  const dismiss = (): void => {
    waiting?.reject(new Error('The wallet check was dismissed'))
    waiting = null
  }

  /** Show the prompt, or keep it showing, and wait for the user's answer. */
  const ask = (request: {
    methods: WalletCheckMethod[]
    refused: boolean
  }): Promise<WalletCheckAnswer> =>
    new Promise<WalletCheckAnswer>((resolve, reject) => {
      if (!isOpen.value) check += 1
      isOpen.value = true
      methods.value = request.methods
      checking.value = false
      waiting = { resolve, reject }
      // A refused code is typed again on the same screen.
      const retyped =
        request.refused && method.value && method.value !== 'passkey'
      if (!retyped) {
        method.value = null
        if (request.methods.length === 1) choose(request.methods[0])
      }
      refused.value = request.refused
    })

  /** The check is over, however it ended. */
  const close = (): void => {
    dismiss()
    isOpen.value = false
    methods.value = []
    method.value = null
    refused.value = false
    checking.value = false
    smsCode.value = 'idle'
  }

  return {
    isOpen,
    methods,
    method,
    refused,
    checking,
    smsCode,
    ask,
    close,
    choose,
    chooseAnother,
    submitCode,
    sendSmsCode,
    dismiss,
  }
})
