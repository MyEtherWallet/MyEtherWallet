import configs from '@/configs'

/**
 * MEW's email service (`/email-web`): the mailing list for product updates.
 *
 * It can add an address to a list, take one off, and say which lists an
 * address is on.
 *
 * No call needs a login: the service takes any address.
 */

const PRODUCT = 'MEW_PORTFOLIO'
/** The one list the web app adds to, and so the one it takes off. */
const GROUPS = ['V7_UPDATES']
/**
 * What the service answers when asked about an address it has never been
 * given (seen on QA, 2026-12-04). It is not a failure to report: most
 * accounts never subscribe.
 */
const UNKNOWN_ADDRESS_STATUS = 424

const post = (url: string, body: Record<string, unknown>): Promise<Response> =>
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  })

// The status and nothing else: this error goes to error tracking, and must
// not carry the address.
const refused = (response: Response): Error =>
  new Error(`Response status: ${response.status}`)

/** Make a change on the service, which answers with nothing to read. */
const change = async (
  url: string,
  body: Record<string, unknown>,
): Promise<void> => {
  const response = await post(url, body)
  if (!response.ok) throw refused(response)
}

/** Put `email` on the updates list. Harmless to repeat. */
export const subscribeToEmailUpdates = (email: string): Promise<void> =>
  change(configs.MEW_EMAIL, {
    email,
    fields: { platform: 'web' },
    groups: GROUPS,
    product: PRODUCT,
  })

/**
 * Take `email` off the updates list.
 *
 * The list is named on purpose. Without `groups` the service marks the
 * address unsubscribed, which stops ALL of MEW's mail to it, on every list.
 * With it, the address leaves this list only: what subscribing here added.
 */
export const unsubscribeFromEmailUpdates = (email: string): Promise<void> =>
  change(`${configs.MEW_EMAIL}/unsubscribe`, {
    email,
    product: PRODUCT,
    groups: GROUPS,
  })

/**
 * Whether `email` gets the updates subscribing here signs it up for: the
 * address is subscribed, and on the updates list. An address that is only on
 * MEW's other lists is not, and neither is one that was unsubscribed, which
 * stops all mail to it whatever lists still name it.
 *
 * @throws when the service cannot say; the error does not carry the address
 */
export const isSubscribedToEmailUpdates = async (
  email: string,
): Promise<boolean> => {
  const response = await post(`${configs.MEW_EMAIL}/status`, {
    email,
    product: PRODUCT,
  })
  if (response.status === UNKNOWN_ADDRESS_STATUS) return false
  if (!response.ok) throw refused(response)
  const { subscribed, groups } = ((await response.json()) ?? {}) as {
    subscribed?: unknown
    groups?: unknown
  }
  return (
    subscribed === true &&
    Array.isArray(groups) &&
    GROUPS.every(group => groups.includes(group))
  )
}
