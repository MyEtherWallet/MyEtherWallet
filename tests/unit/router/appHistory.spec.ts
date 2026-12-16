import { beforeEach, describe, expect, it } from 'vitest'
import { createAppHistory } from '@/router/appHistory'
import { takeOAuthReply } from '@/modules/access/common/oauthReply'

describe("the router's history", () => {
  beforeEach(() => {
    takeOAuthReply()
    window.history.replaceState(null, '', '/')
  })

  it('starts on the address the page was opened at', () => {
    window.history.replaceState(null, '', '/stocks?tab=all')

    const history = createAppHistory()

    expect(history.location).toBe('/stocks?tab=all')
    history.destroy()
  })

  // The router's first address is what Sentry names its page-load span after
  // and what analytics records as the page: a login code must not be in it.
  it("never sees the code and state of a Google login's reply", () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )

    const history = createAppHistory()

    expect(history.location).toBe('/auth/callback')
    expect(window.location.search).toBe('')
    history.destroy()
  })

  it('keeps the reply for the page that finishes the login', () => {
    window.history.replaceState(
      null,
      '',
      '/auth/callback?privy_oauth_code=code-1&privy_oauth_state=state-1',
    )

    const history = createAppHistory()

    expect(takeOAuthReply()).toEqual({ code: 'code-1', state: 'state-1' })
    history.destroy()
  })
})
