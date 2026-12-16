import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstance, type Types } from '@amplitude/analytics-browser'

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }))
vi.mock('@amplitude/session-replay-browser', () => ({ shutdown: vi.fn() }))
// The analytics class imports the wallet configs, which reach the
// hardware-wallet SDK — unavailable under jsdom.
vi.mock('@/modules/access/common/walletConfigs', () => ({
  WalletConfigType: {},
}))

import { Analytics } from '@/analytics/amplitude'
import { createRegionRestrictedEnrichment } from '@/analytics/regionRestrictedEnrichment'

/**
 * The real Amplitude client, with the network replaced by a list of the events
 * it uploaded, in upload order.
 */
const startAmplitude = async () => {
  const uploaded: Types.Event[] = []
  vi.stubGlobal('fetch', (_url: string, request: { body: string }) => {
    const { events } = JSON.parse(request.body) as { events: Types.Event[] }
    uploaded.push(...events)
    return Promise.resolve(
      new Response(
        JSON.stringify({ code: 200, events_ingested: events.length }),
      ),
    )
  })

  const amplitude = createInstance()
  const regionRestricted = createRegionRestrictedEnrichment()
  const analytics = new Analytics({
    amplitude,
    onRegionVerdict: regionRestricted.setVerdict,
  })

  amplitude.add(regionRestricted.plugin)
  await amplitude.init('0123456789abcdef0123456789abcdef', {
    instanceName: `first-events-${Math.random()}`,
    flushIntervalMillis: 0,
    logLevel: 0,
    remoteConfig: { fetchRemoteConfig: false },
    autocapture: false,
    defaultTracking: {
      sessions: true,
      pageViews: true,
      attribution: false,
      formInteractions: false,
      fileDownloads: false,
    },
  }).promise

  return { amplitude, analytics, uploaded }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 100))

describe('a new visit, through the real Amplitude client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // Without the plugin the same client uploads these straight away, which is
  // what the test below it relies on to mean anything.
  it('uploads the first events at once when nothing holds them', async () => {
    const { amplitude, uploaded } = await startAmplitude()
    amplitude.remove('region-restricted-enrichment')

    await amplitude.track('Anything').promise

    expect(uploaded.map(event => event.event_type)).toContain('Anything')
  })

  it('uploads nothing until the region check answers', async () => {
    const { amplitude, uploaded } = await startAmplitude()

    void amplitude.track('First')
    await settle()

    expect(uploaded).toEqual([])
  })

  it('uploads the first event with the answer on it, ahead of everything else', async () => {
    const { amplitude, analytics, uploaded } = await startAmplitude()
    void amplitude.track('First')
    void amplitude.track('Second')
    await settle()

    analytics.setIsRegionRestricted(true)
    await amplitude.track('Third').promise

    expect(
      uploaded.map(event => [event.event_type, event.user_properties]),
    ).toEqual([
      ['First', { isRegionRestricted: true }],
      ['Second', undefined],
      ['$identify', { $set: { isRegionRestricted: true } }],
      ['Third', undefined],
    ])
  })

  // The time an event is given must be when it happened, not when the region
  // check let it go.
  it('keeps the time the held event was tracked', async () => {
    const { amplitude, analytics, uploaded } = await startAmplitude()
    const trackedAt = Date.now()
    void amplitude.track('First')
    await settle()

    analytics.setIsRegionRestricted(true)
    await amplitude.track('Second').promise

    const [first] = uploaded
    expect(first.event_type).toBe('First')
    expect(first.time).toBeLessThan(trackedAt + 50)
  })
})
