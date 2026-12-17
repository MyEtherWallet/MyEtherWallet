import type { Types } from '@amplitude/analytics-browser'

/**
 * The longest the first events wait for the region check. After this they go
 * out without the value, and it is added to the next event once it is known.
 */
export const REGION_VERDICT_MAX_WAIT_MS = 2000

/** Events whose `user_properties` hold operations (`$set`, ...), not values. */
const IDENTIFY_EVENT_TYPES = ['$identify', '$groupidentify']

/**
 * Puts `isRegionRestricted` on the first event of a page load, so a new user's
 * first events (session start, first page view) are not recorded without it.
 *
 * The value comes from a network request that normally answers after those
 * events are tracked, and a separate identify only applies to events sent
 * after it. So the plugin holds the event queue until the check answers, for at
 * most `REGION_VERDICT_MAX_WAIT_MS`, and writes the value onto the event itself.
 * Amplitude runs plugins one event at a time, so everything behind the held
 * event keeps its order, and its timestamp is already set by then.
 *
 * One event per answer is enough: Amplitude keeps the value on the user for the
 * events that follow.
 */
export const createRegionRestrictedEnrichment = (): {
  plugin: Types.EnrichmentPlugin
  setVerdict: (isRestricted: boolean) => void
} => {
  let verdict: boolean | undefined
  let isVerdictSent = false
  let wait: Promise<void> | undefined

  let announceVerdict = () => {}
  const verdictArrived = new Promise<void>(resolve => {
    announceVerdict = resolve
  })

  /** Report the region check's answer. Safe to call again if it changes. */
  const setVerdict = (isRestricted: boolean) => {
    if (verdict !== isRestricted) isVerdictSent = false
    verdict = isRestricted
    announceVerdict()
  }

  const waitForVerdict = (): Promise<void> => {
    wait ??= Promise.race([
      verdictArrived,
      new Promise<void>(resolve => {
        setTimeout(resolve, REGION_VERDICT_MAX_WAIT_MS)
      }),
    ])
    return wait
  }

  const plugin: Types.EnrichmentPlugin = {
    name: 'region-restricted-enrichment',
    type: 'enrichment',
    execute: async (event: Types.Event) => {
      if (verdict === undefined) await waitForVerdict()

      if (
        verdict === undefined ||
        isVerdictSent ||
        IDENTIFY_EVENT_TYPES.includes(event.event_type)
      ) {
        return event
      }

      isVerdictSent = true
      event.user_properties = {
        ...event.user_properties,
        isRegionRestricted: verdict,
      }
      return event
    },
  }

  return { plugin, setVerdict }
}
