import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import configs from '@/configs'
import {
  subscribeToEmailUpdates,
  unsubscribeFromEmailUpdates,
} from '@/utils/emailUpdates'

const EMAIL = 'ada@example.com'

const answer = (status: number, body: unknown = { msg: 'ok' }) =>
  new Response(JSON.stringify(body), { status })

describe('email updates', () => {
  const request = vi.fn<typeof fetch>()

  beforeEach(() => {
    request.mockReset()
    request.mockResolvedValue(answer(200))
    vi.stubGlobal('fetch', request)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** The one request made: where it went, how, and the JSON it carried. */
  const sent = () => {
    expect(request).toHaveBeenCalledOnce()
    const [url, init] = request.mock.calls[0]
    return {
      url,
      method: init?.method,
      headers: init?.headers,
      body: JSON.parse(String(init?.body)),
    }
  }

  describe('subscribeToEmailUpdates', () => {
    it("puts the address on MEW's updates list", async () => {
      await subscribeToEmailUpdates(EMAIL)

      expect(sent()).toEqual({
        url: configs.MEW_EMAIL,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: {
          email: EMAIL,
          fields: { platform: 'web' },
          groups: ['V7_UPDATES'],
          product: 'MEW_PORTFOLIO',
        },
      })
    })
  })

  describe('unsubscribeFromEmailUpdates', () => {
    it('asks the email service to take the address off', async () => {
      await unsubscribeFromEmailUpdates(EMAIL)

      const { url, method, headers, body } = sent()
      expect(url).toBe(`${configs.MEW_EMAIL}/unsubscribe`)
      expect(method).toBe('POST')
      expect(headers).toEqual({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      })
      expect(body.email).toBe(EMAIL)
    })

    // The service stops ALL of MEW's mail to the address when no list is
    // named. Naming the list leaves the other lists the address is on alone.
    it('names the list subscribing adds to, and no other', async () => {
      await subscribeToEmailUpdates(EMAIL)
      const subscribed = JSON.parse(String(request.mock.calls[0][1]?.body))
      request.mockClear()

      await unsubscribeFromEmailUpdates(EMAIL)

      expect(sent().body).toEqual({
        email: EMAIL,
        product: subscribed.product,
        groups: subscribed.groups,
      })
    })
  })

  describe.each([
    ['subscribing', subscribeToEmailUpdates],
    ['unsubscribing', unsubscribeFromEmailUpdates],
  ])('%s', (_what, call) => {
    it('resolves when the service accepts it', async () => {
      await expect(call(EMAIL)).resolves.toBeUndefined()
    })

    it.each([422, 424, 500])(
      'fails when the service answers %i',
      async status => {
        request.mockResolvedValue(answer(status, { msg: 'Error' }))

        await expect(call(EMAIL)).rejects.toThrow(`Response status: ${status}`)
      },
    )

    // The failure is reported to error tracking: it must not carry the address.
    it('fails without naming the address', async () => {
      request.mockResolvedValue(answer(424, { msg: 'Error' }))

      const error = await call(EMAIL).catch((e: unknown) => e)

      expect(String(error)).not.toContain(EMAIL)
      expect(String(error)).not.toContain('example.com')
    })

    it('passes on a request that could not be made', async () => {
      request.mockRejectedValue(new TypeError('Failed to fetch'))

      await expect(call(EMAIL)).rejects.toThrow('Failed to fetch')
    })
  })
})
