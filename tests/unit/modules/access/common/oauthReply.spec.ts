import { beforeEach, describe, expect, it } from 'vitest'
import {
  holdOAuthReply,
  takeOAuthReply,
} from '@/modules/access/common/oauthReply'

const address = (): string =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`

describe("Privy's reply to a Google login", () => {
  beforeEach(() => {
    takeOAuthReply()
    window.history.replaceState(null, '', '/')
  })

  it('is taken out of the address the page shows', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )

    holdOAuthReply()

    expect(address()).toBe('/auth/callback')
  })

  it('is handed over once to whoever finishes the login', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )
    holdOAuthReply()

    expect(takeOAuthReply()).toEqual({ code: 'code-1', state: 'state-1' })
    expect(takeOAuthReply()).toBeNull()
  })

  it('leaves the rest of the address as it was', () => {
    window.history.replaceState(
      { kept: true },
      '',
      '/auth/callback?privy_oauth_provider=google&privy_oauth_code=code-1&privy_oauth_state=state-1&tab=all#top',
    )

    holdOAuthReply()

    expect(address()).toBe(
      '/auth/callback?privy_oauth_provider=google&tab=all#top',
    )
    expect(window.history.state).toEqual({ kept: true })
  })

  it('adds no entry to the history', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )
    const entries = window.history.length

    holdOAuthReply()

    expect(window.history.length).toBe(entries)
  })

  it('takes out a code that came without a state, and holds what came', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1',
    )

    holdOAuthReply()

    expect(address()).toBe('/auth/callback')
    expect(takeOAuthReply()).toEqual({ code: 'code-1', state: undefined })
  })

  it('touches nothing when the address carries no reply', () => {
    window.history.replaceState(null, '', '/auth/callback?error=access_denied')

    holdOAuthReply()

    expect(address()).toBe('/auth/callback?error=access_denied')
    expect(takeOAuthReply()).toBeNull()
  })

  it('keeps the reply it holds when it is asked again on a clean address', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )
    holdOAuthReply()

    holdOAuthReply()

    expect(takeOAuthReply()).toEqual({ code: 'code-1', state: 'state-1' })
  })
})
