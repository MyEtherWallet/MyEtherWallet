import { describe, expect, it, vi } from 'vitest'
import type { Identify } from '@amplitude/analytics-browser'

vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }))
vi.mock('@amplitude/session-replay-browser', () => ({ shutdown: vi.fn() }))
// The analytics class imports the wallet configs, which reach the
// hardware-wallet SDK — unavailable under jsdom.
vi.mock('@/modules/access/common/walletConfigs', () => ({
  WalletConfigType: {},
}))

import { Analytics } from '@/analytics/amplitude'

/**
 * An Amplitude client that behaves like the real one where it matters here: an
 * identify sent while opted out is dropped, and nothing replays it.
 */
const makeAnalytics = () => {
  let optedOut = true
  const received: Record<string, unknown>[] = []
  const amplitude = {
    setOptOut: (value: boolean) => {
      optedOut = value
    },
    identify: (identify: Identify) => {
      if (!optedOut) received.push({ ...identify.getUserProperties().$set })
    },
  }
  return {
    analytics: new Analytics({ amplitude: amplitude as never }),
    /** What Amplitude kept, one entry per identify. */
    received,
  }
}

describe('user properties set while tracking is off', () => {
  // A first visit starts opted out, and the region check can answer before the
  // opt-in lands. Its identify used to be lost for the whole session.
  it('reach Amplitude once tracking is turned on', () => {
    const { analytics, received } = makeAnalytics()
    analytics.setTrackingConsent(false)

    analytics.setIsRegionRestricted(true)
    expect(received).toEqual([])

    analytics.setTrackingConsent(true)

    expect(received).toEqual([{ isRegionRestricted: true }])
  })

  it('reach Amplitude when they were set before the choice was known', () => {
    const { analytics, received } = makeAnalytics()

    analytics.setIsRegionRestricted(false)
    analytics.setTrackingConsent(true)

    expect(received).toEqual([{ isRegionRestricted: false }])
  })

  it('are sent together, each with its latest value', () => {
    const { analytics, received } = makeAnalytics()
    analytics.setTrackingConsent(false)

    analytics.setNetwork('Ethereum')
    analytics.setIsRegionRestricted(true)
    analytics.setNetwork('Base')
    analytics.setTrackingConsent(true)

    expect(received).toEqual([{ network: 'Base', isRegionRestricted: true }])
  })

  it('are sent once, not on every later opt-in', () => {
    const { analytics, received } = makeAnalytics()
    analytics.setTrackingConsent(false)
    analytics.setIsRegionRestricted(true)
    analytics.setTrackingConsent(true)

    analytics.setTrackingConsent(false)
    analytics.setTrackingConsent(true)

    expect(received).toHaveLength(1)
  })

  it('stay unsent while tracking is still off', () => {
    const { analytics, received } = makeAnalytics()
    analytics.setTrackingConsent(false)

    analytics.setIsRegionRestricted(true)
    analytics.setTrackingConsent(false)

    expect(received).toEqual([])
  })
})

describe('user properties set while tracking is on', () => {
  it('are sent once and not repeated by a later opt-in', () => {
    const { analytics, received } = makeAnalytics()
    analytics.setTrackingConsent(true)

    analytics.setIsRegionRestricted(true)
    analytics.setTrackingConsent(false)
    analytics.setTrackingConsent(true)

    expect(received).toEqual([{ isRegionRestricted: true }])
  })

  it('send nothing extra when there is nothing waiting', () => {
    const { analytics, received } = makeAnalytics()

    analytics.setTrackingConsent(true)

    expect(received).toEqual([])
  })
})
