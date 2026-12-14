import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Types } from '@amplitude/analytics-browser'
import {
  REGION_VERDICT_MAX_WAIT_MS,
  createRegionRestrictedEnrichment,
} from '@/analytics/regionRestrictedEnrichment'

const pageViewed = (): Types.Event => ({
  event_type: '[Amplitude] Page Viewed',
})

/** Runs an event through the plugin and reports whether it has come out yet. */
const send = (plugin: Types.EnrichmentPlugin, event: Types.Event) => {
  const sent: { event: Types.Event | null | undefined } = { event: undefined }
  void plugin.execute?.(event).then(result => {
    sent.event = result
  })
  return sent
}

describe('region restriction on the first events', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  // A new user's first events used to leave before the region check answered,
  // so they carried no value at all.
  it('holds the first event until the region check answers, then carries the answer', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()

    const first = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(REGION_VERDICT_MAX_WAIT_MS / 2)
    expect(first.event).toBeUndefined()

    setVerdict(true)
    await vi.advanceTimersByTimeAsync(0)

    expect(first.event?.user_properties).toEqual({ isRegionRestricted: true })
  })

  it('carries an unrestricted answer as well', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(false)

    const first = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    expect(first.event?.user_properties).toEqual({ isRegionRestricted: false })
  })

  it('does not hold events once the answer is known', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(true)

    const first = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    expect(first.event).toBeDefined()
  })

  // One event is enough: Amplitude keeps the value on the user from then on.
  it('puts the answer on one event only', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(true)

    send(plugin, pageViewed())
    const second = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    expect(second.event).toBeDefined()
    expect(second.event?.user_properties).toBeUndefined()
  })

  it('keeps the user properties an event already has', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(true)

    const first = send(plugin, {
      ...pageViewed(),
      user_properties: { network: 'Ethereum' },
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(first.event?.user_properties).toEqual({
      network: 'Ethereum',
      isRegionRestricted: true,
    })
  })

  // An identify carries operations, not plain values, and the region identify
  // is one of them. It passes through and the next ordinary event is used.
  it('leaves identify events as they are', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(true)
    const operations = { $set: { network: 'Ethereum' } }

    const identify = send(plugin, {
      event_type: '$identify',
      user_properties: operations,
    })
    const next = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    expect(identify.event?.user_properties).toEqual(operations)
    expect(next.event?.user_properties).toEqual({ isRegionRestricted: true })
  })

  describe('when the region check is slow', () => {
    it('lets events go without the answer after the longest wait', async () => {
      const { plugin } = createRegionRestrictedEnrichment()

      const first = send(plugin, pageViewed())
      await vi.advanceTimersByTimeAsync(REGION_VERDICT_MAX_WAIT_MS)

      expect(first.event).toBeDefined()
      expect(first.event?.user_properties).toBeUndefined()
    })

    it('waits once, not again for every later event', async () => {
      const { plugin } = createRegionRestrictedEnrichment()
      send(plugin, pageViewed())
      await vi.advanceTimersByTimeAsync(REGION_VERDICT_MAX_WAIT_MS)

      const later = send(plugin, pageViewed())
      await vi.advanceTimersByTimeAsync(0)

      expect(later.event).toBeDefined()
    })

    it('puts the answer on the next event once it arrives', async () => {
      const { plugin, setVerdict } = createRegionRestrictedEnrichment()
      send(plugin, pageViewed())
      await vi.advanceTimersByTimeAsync(REGION_VERDICT_MAX_WAIT_MS)

      setVerdict(false)
      const later = send(plugin, pageViewed())
      await vi.advanceTimersByTimeAsync(0)

      expect(later.event?.user_properties).toEqual({
        isRegionRestricted: false,
      })
    })
  })

  // A failed check reports "restricted" and can be retried later in the
  // session, so the answer can change.
  it('sends a changed answer on the next event', async () => {
    const { plugin, setVerdict } = createRegionRestrictedEnrichment()
    setVerdict(true)
    send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    setVerdict(false)
    const next = send(plugin, pageViewed())
    await vi.advanceTimersByTimeAsync(0)

    expect(next.event?.user_properties).toEqual({ isRegionRestricted: false })
  })
})
