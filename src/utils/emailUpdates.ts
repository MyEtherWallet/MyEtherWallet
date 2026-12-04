import configs from '@/configs'

/**
 * MEW's email service (`/email-web`): the mailing list for product updates.
 *
 * It can add an address to a list and take one off. It cannot say whether an
 * address is on a list, so nothing in the app can show a choice that was made
 * in another session.
 *
 * Neither call needs a login: the service takes any address.
 */

const PRODUCT = 'MEW_PORTFOLIO'
/** The one list the web app adds to, and so the one it takes off. */
const GROUPS = ['V7_UPDATES']

const post = async (
  url: string,
  body: Record<string, unknown>,
): Promise<void> => {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  })
  // The status and nothing else: this error goes to error tracking, and must
  // not carry the address.
  if (!response.ok) throw new Error(`Response status: ${response.status}`)
}

/** Put `email` on the updates list. Harmless to repeat. */
export const subscribeToEmailUpdates = (email: string): Promise<void> =>
  post(configs.MEW_EMAIL, {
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
  post(`${configs.MEW_EMAIL}/unsubscribe`, {
    email,
    product: PRODUCT,
    groups: GROUPS,
  })
