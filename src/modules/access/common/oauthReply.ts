import { OAUTH_CODE_PARAM, OAUTH_STATE_PARAM } from './privyOnboarding'

/**
 * Privy's reply to a Google login: the code and state it adds to the address
 * it sends the browser back to (MEW-2289).
 *
 * The page address is recorded by analytics (the page of every event) and by
 * Sentry (spans and breadcrumbs), and a login code belongs in neither. So the
 * reply is taken out of the address when the app starts, before anything has
 * read it, and kept here in memory for the page that finishes the login.
 */
export type OAuthReply = { code: string | undefined; state: string | undefined }

let held: OAuthReply | null = null

/**
 * Take the reply out of the address and hold it. Does nothing when the
 * address carries none, so a reply already held stays held.
 */
export const holdOAuthReply = (): void => {
  const url = new URL(window.location.href)
  const { searchParams } = url
  if (
    !searchParams.has(OAUTH_CODE_PARAM) &&
    !searchParams.has(OAUTH_STATE_PARAM)
  ) {
    return
  }
  held = {
    code: searchParams.get(OAUTH_CODE_PARAM) || undefined,
    state: searchParams.get(OAUTH_STATE_PARAM) || undefined,
  }
  searchParams.delete(OAUTH_CODE_PARAM)
  searchParams.delete(OAUTH_STATE_PARAM)
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`,
  )
}

/** The reply held for this page load, handed over once. */
export const takeOAuthReply = (): OAuthReply | null => {
  const reply = held
  held = null
  return reply
}
