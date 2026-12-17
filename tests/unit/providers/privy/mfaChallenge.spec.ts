import { beforeEach, describe, expect, it, vi } from 'vitest'

type Waiting<T> = {
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

/** The part of the SDK's MFA hand-off this module talks to. */
const fake = vi.hoisted(() => {
  const handlers: Array<() => void> = []
  return {
    handlers,
    passkeyAssertion: vi.fn(),
    privy: {
      mfaPromises: {
        on: (_event: string, handler: () => void) => handlers.push(handler),
        rootPromise: { current: null as Waiting<unknown> | null },
        submitPromise: { current: null as Waiting<undefined> | null },
      },
    },
  }
})

/** The error the passkey module raises for a dismissed browser prompt. */
class PasskeyCancelledError extends Error {}

vi.mock('@/providers/privy/client', () => ({ privy: fake.privy }))
vi.mock('@/providers/privy/passkey', () => ({
  passkeyAssertion: fake.passkeyAssertion,
  PasskeyCancelledError,
}))

const PROOF = { id: 'bmV3', raw_id: 'bmV3', type: 'public-key' }

const { rootPromise, submitPromise } = fake.privy.mfaPromises

/** Privy holds a wallet action and asks for the check, as the SDK does. */
const privyAsksForTheCheck = () => {
  const held = { resolve: vi.fn(), reject: vi.fn() }
  rootPromise.current = held
  for (const handler of fake.handlers) handler()
  return held
}
/** Privy refuses the proof and waits for another, as the SDK does. */
const privyRefusesTheProof = () => {
  const refused = submitPromise.current
  const held = { resolve: vi.fn(), reject: vi.fn() }
  rootPromise.current = held
  refused?.reject({ type: 'missing_or_invalid_mfa' })
  return held
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

const onOutcome = vi.fn()
const start = async () => {
  const { answerWalletChecks } = await import('@/providers/privy/mfaChallenge')
  answerWalletChecks(onOutcome)
  return answerWalletChecks
}

describe('answerWalletChecks', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    fake.handlers.length = 0
    rootPromise.current = null
    submitPromise.current = null
    fake.passkeyAssertion.mockResolvedValue(PROOF)
  })

  it("answers Privy's check with a passkey proof made on this site", async () => {
    await start()

    const held = privyAsksForTheCheck()
    await settled()

    expect(fake.passkeyAssertion).toHaveBeenCalledTimes(1)
    expect(held.resolve).toHaveBeenCalledWith({
      mfaMethod: 'passkey',
      mfaCode: PROOF,
      relyingParty: window.location.origin,
    })
  })

  it('fails the held wallet action at once when the user dismisses the passkey prompt', async () => {
    fake.passkeyAssertion.mockRejectedValue(new PasskeyCancelledError())
    await start()

    const held = privyAsksForTheCheck()
    await settled()

    expect(held.resolve).not.toHaveBeenCalled()
    expect(held.reject).toHaveBeenCalledTimes(1)
    // The app's flows show a cancelled request for an error that says so.
    expect(held.reject.mock.calls[0][0]).toMatchObject({
      code: 'mfa_canceled',
      message: expect.stringMatching(/cancell?ed/i),
    })
  })

  it('fails the held wallet action as a failure, not a cancellation, when the check cannot be made', async () => {
    // No challenge from Privy, a passkey that belongs to another site, a
    // browser that cannot ask: none of these is the user saying no.
    fake.passkeyAssertion.mockRejectedValue(new Error('Failed to fetch'))
    await start()

    const held = privyAsksForTheCheck()
    await settled()

    expect(held.resolve).not.toHaveBeenCalled()
    expect(held.reject).toHaveBeenCalledTimes(1)
    const failure = held.reject.mock.calls[0][0] as Error & { code: string }
    expect(failure.code).not.toBe('mfa_canceled')
    // The app's flows show this message to the user as it is.
    expect(failure.message).toBe(
      'Your passkey could not be checked, so nothing was done. Please try again.',
    )
    expect(failure.message).not.toMatch(/cancell?ed|rejected|denied/i)
    expect(onOutcome.mock.calls).toEqual([['failed', 'passkey']])
  })

  it('asks for the passkey again when Privy refuses the proof', async () => {
    await start()
    privyAsksForTheCheck()
    await settled()

    const heldAgain = privyRefusesTheProof()
    await settled()

    expect(fake.passkeyAssertion).toHaveBeenCalledTimes(2)
    expect(heldAgain.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ mfaMethod: 'passkey', mfaCode: PROOF }),
    )
  })

  it('stops asking once Privy accepts the proof', async () => {
    await start()
    privyAsksForTheCheck()
    await settled()

    submitPromise.current?.resolve(undefined)
    await settled()

    expect(fake.passkeyAssertion).toHaveBeenCalledTimes(1)
  })

  it('stops asking once Privy has given up on the action', async () => {
    await start()
    privyAsksForTheCheck()
    await settled()

    submitPromise.current?.reject({
      type: 'mfa_verification_max_attempts_reached',
    })
    await settled()

    expect(fake.passkeyAssertion).toHaveBeenCalledTimes(1)
  })

  it('listens once however often it is started', async () => {
    const answerWalletChecks = await start()
    answerWalletChecks(onOutcome)

    privyAsksForTheCheck()
    await settled()

    expect(fake.passkeyAssertion).toHaveBeenCalledTimes(1)
  })

  it('reports how each check ended: cancelled, failed, then passed', async () => {
    fake.passkeyAssertion.mockRejectedValueOnce(new PasskeyCancelledError())
    await start()
    privyAsksForTheCheck()
    await settled()
    expect(onOutcome.mock.calls).toEqual([['cancelled', 'passkey']])

    privyAsksForTheCheck()
    await settled()
    privyRefusesTheProof()
    await settled()
    expect(onOutcome.mock.calls).toEqual([
      ['cancelled', 'passkey'],
      ['failed', 'passkey'],
    ])

    submitPromise.current?.resolve(undefined)
    await settled()
    expect(onOutcome.mock.calls).toEqual([
      ['cancelled', 'passkey'],
      ['failed', 'passkey'],
      ['passed', 'passkey'],
    ])
  })
})

describe('a check on an account that has a code check', () => {
  type Ask = { methods: string[]; refused: boolean }
  type Answer = { method: 'passkey' } | { method: 'sms' | 'totp'; code: string }
  /** The app's code prompt: each `ask` waits until the test answers it. */
  const prompt = {
    methods: vi.fn((): string[] => ['totp']),
    asked: [] as Array<Ask & Waiting<Answer>>,
    ask: vi.fn(),
    close: vi.fn(),
  }
  const startWithPrompt = async () => {
    const { answerWalletChecks } =
      await import('@/providers/privy/mfaChallenge')
    answerWalletChecks(onOutcome, prompt as never)
  }
  const lastAsk = () => prompt.asked[prompt.asked.length - 1]

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    fake.handlers.length = 0
    rootPromise.current = null
    submitPromise.current = null
    fake.passkeyAssertion.mockResolvedValue(PROOF)
    prompt.asked.length = 0
    prompt.methods.mockReturnValue(['totp'])
    prompt.ask.mockImplementation(
      (request: Ask) =>
        new Promise<Answer>((resolve, reject) => {
          prompt.asked.push({ ...request, resolve, reject })
        }),
    )
  })

  it('leaves an account whose only check is a passkey to the browser', async () => {
    prompt.methods.mockReturnValue(['passkey'])
    await startWithPrompt()

    const held = privyAsksForTheCheck()
    await settled()

    expect(prompt.ask).not.toHaveBeenCalled()
    expect(held.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ mfaMethod: 'passkey', mfaCode: PROOF }),
    )
  })

  it('asks the user, naming every check the account has', async () => {
    prompt.methods.mockReturnValue(['passkey', 'totp', 'sms'])
    await startWithPrompt()

    privyAsksForTheCheck()
    await settled()

    expect(prompt.ask).toHaveBeenCalledWith({
      methods: ['passkey', 'totp', 'sms'],
      refused: false,
    })
    expect(fake.passkeyAssertion).not.toHaveBeenCalled()
  })

  it.each(['totp', 'sms'] as const)(
    "answers Privy's check with the %s code the user typed",
    async method => {
      prompt.methods.mockReturnValue([method])
      await startWithPrompt()
      const held = privyAsksForTheCheck()
      await settled()

      lastAsk().resolve({ method, code: '123456' })
      await settled()

      expect(held.resolve).toHaveBeenCalledWith({
        mfaMethod: method,
        mfaCode: '123456',
        relyingParty: window.location.origin,
      })
    },
  )

  it('puts the prompt away once Privy accepts the code', async () => {
    await startWithPrompt()
    privyAsksForTheCheck()
    await settled()
    lastAsk().resolve({ method: 'totp', code: '123456' })
    await settled()
    expect(prompt.close).not.toHaveBeenCalled()

    submitPromise.current?.resolve(undefined)
    await settled()

    expect(prompt.close).toHaveBeenCalledTimes(1)
    expect(onOutcome.mock.calls).toEqual([['passed', 'totp']])
  })

  it('asks again, saying the code was refused, when Privy refuses it', async () => {
    await startWithPrompt()
    privyAsksForTheCheck()
    await settled()
    lastAsk().resolve({ method: 'totp', code: '000000' })
    await settled()

    const heldAgain = privyRefusesTheProof()
    await settled()

    expect(prompt.ask).toHaveBeenCalledTimes(2)
    expect(lastAsk().refused).toBe(true)
    expect(prompt.close).not.toHaveBeenCalled()
    expect(onOutcome.mock.calls).toEqual([['failed', 'totp']])

    lastAsk().resolve({ method: 'totp', code: '123456' })
    await settled()
    expect(heldAgain.resolve).toHaveBeenCalledWith(
      expect.objectContaining({ mfaMethod: 'totp', mfaCode: '123456' }),
    )
  })

  it('fails the held wallet action at once when the user closes the prompt', async () => {
    await startWithPrompt()
    const held = privyAsksForTheCheck()
    await settled()

    lastAsk().reject(new Error('closed'))
    await settled()

    expect(held.resolve).not.toHaveBeenCalled()
    expect(held.reject.mock.calls[0][0]).toMatchObject({ code: 'mfa_canceled' })
    expect(prompt.close).toHaveBeenCalledTimes(1)
    expect(onOutcome.mock.calls).toEqual([['cancelled', null]])
  })

  it('puts the prompt away when Privy gives up while it is open', async () => {
    await startWithPrompt()
    const held = privyAsksForTheCheck()
    await settled()

    // Five minutes without an answer: the SDK fails the action by itself.
    submitPromise.current?.reject({ type: 'mfa_timeout' })
    await settled()

    expect(prompt.close).toHaveBeenCalledTimes(1)
    expect(held.resolve).not.toHaveBeenCalled()
    expect(onOutcome.mock.calls).toEqual([['failed', null]])
  })

  it('puts the prompt away when Privy gives up after a refused code', async () => {
    await startWithPrompt()
    privyAsksForTheCheck()
    await settled()
    lastAsk().resolve({ method: 'totp', code: '000000' })
    await settled()

    submitPromise.current?.reject({
      type: 'mfa_verification_max_attempts_reached',
    })
    await settled()

    expect(prompt.ask).toHaveBeenCalledTimes(1)
    expect(prompt.close).toHaveBeenCalledTimes(1)
  })

  it('answers with a passkey when the user picks it over a code', async () => {
    prompt.methods.mockReturnValue(['passkey', 'totp'])
    await startWithPrompt()
    const held = privyAsksForTheCheck()
    await settled()

    lastAsk().resolve({ method: 'passkey' })
    await settled()

    expect(held.resolve).toHaveBeenCalledWith({
      mfaMethod: 'passkey',
      mfaCode: PROOF,
      relyingParty: window.location.origin,
    })
  })

  it("goes back to the prompt when the user dismisses the browser's passkey prompt", async () => {
    prompt.methods.mockReturnValue(['passkey', 'totp'])
    fake.passkeyAssertion.mockRejectedValue(new PasskeyCancelledError())
    await startWithPrompt()
    const held = privyAsksForTheCheck()
    await settled()

    lastAsk().resolve({ method: 'passkey' })
    await settled()

    // The user may still answer with a code: nothing has failed.
    expect(prompt.ask).toHaveBeenCalledTimes(2)
    expect(lastAsk().refused).toBe(false)
    expect(held.reject).not.toHaveBeenCalled()
    expect(prompt.close).not.toHaveBeenCalled()
  })

  it('fails the held wallet action when the passkey cannot be checked at all', async () => {
    prompt.methods.mockReturnValue(['passkey', 'totp'])
    fake.passkeyAssertion.mockRejectedValue(new Error('Failed to fetch'))
    await startWithPrompt()
    const held = privyAsksForTheCheck()
    await settled()

    lastAsk().resolve({ method: 'passkey' })
    await settled()

    expect(held.reject.mock.calls[0][0]).toMatchObject({
      code: 'invalid_passkey_response',
    })
    expect(prompt.close).toHaveBeenCalledTimes(1)
    expect(onOutcome.mock.calls).toEqual([['failed', 'passkey']])
  })
})
