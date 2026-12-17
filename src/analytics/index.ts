import isEU from '@/utils/isEU'
import { Types, createInstance } from '@amplitude/analytics-browser'
import { Analytics } from './amplitude'
import { StoreConfigs } from '@/stores/configs'
import type { AnalyticsState } from '@/stores/analyticsStore'
import { captureException } from '@sentry/vue'
import * as sessionReplay from '@amplitude/session-replay-browser'
import { pageUrlEnrichmentPlugin } from '@amplitude/plugin-page-url-enrichment-browser'
import { pageViewedEnrichmentPlugin } from './pageViewedEnrichment'
import { createRegionRestrictedEnrichment } from './regionRestrictedEnrichment'
import configs from '@/configs'
import { safeLocalStorage } from '@/utils/safeStorage'

const __TMP_VERSION__ = configs.APP_VERSION
const __TMP_HASHED_VERSION__ = `tmp_local_mew_web_${__TMP_VERSION__}`

// Amplitude instance is created eagerly (no side effects, no router dependency),
// but initialization is deferred to initAnalytics() so it runs after the router
// is set up. Initializing here would otherwise fire during the router import via
// the router -> walletStore -> analytics dependency chain.
const amplitude = createInstance()
const regionRestricted = createRegionRestrictedEnrichment()

/**
 * Reads the persisted consent state from localStorage.
 */
const getConsentToTrack = (): boolean => {
  const initialPopupStateJson = safeLocalStorage.getItem(
    StoreConfigs.LOCAL_STORAGE_KEYS.analytics,
  )
  if (!initialPopupStateJson) {
    return false
  }
  try {
    const initialAnalyticsState = JSON.parse(
      initialPopupStateJson,
    ) as AnalyticsState
    if (
      typeof initialAnalyticsState?.consentToTrack === 'boolean' &&
      initialAnalyticsState?.hasSetConsent === true
    ) {
      return initialAnalyticsState.consentToTrack
    }
  } catch (err) {
    console.error('Error parsing analytics store from localStorage', err)
    captureException(err)
  }
  return false
}

let initialized = false

/**
 * Initializes Amplitude and Session Replay.
 *
 * Must be called AFTER the router is created (e.g. after `app.use(router)` in
 * main.ts) so that the page-view enrichment plugin can read the active route.
 * Safe to call multiple times — subsequent calls are no-ops.
 */
export const initAnalytics = async (): Promise<void> => {
  if (initialized) {
    return
  }

  const consentToTrack = getConsentToTrack()
  const isProd = configs.BUILD_MODE === 'production'
  const serverUrl = isProd
    ? 'https://analytics-web-v7.mewwallet.dev'
    : 'https://analytics-web-development-v7.mewwallet.dev'

  const analyticsUrl = `${serverUrl}/record`

  amplitude.add(pageUrlEnrichmentPlugin())
  amplitude.add(pageViewedEnrichmentPlugin())
  amplitude.add(regionRestricted.plugin)
  amplitude.init(__TMP_HASHED_VERSION__, {
    instanceName: isProd ? 'mew-web-prod' : 'mew-web-dev',
    optOut: !consentToTrack,
    serverUrl: analyticsUrl,
    appVersion: __TMP_VERSION__,
    identityStorage: 'localStorage',
    logLevel: Types.LogLevel.None,
    defaultTracking: {
      formInteractions: false,
    },
    remoteConfig: {
      fetchRemoteConfig: false,
    },
  })

  const inEU = await isEU()
  const configUrl = inEU ? `${serverUrl}/config-eu` : `${serverUrl}/config`
  const sessionReplayUrl = inEU
    ? `${serverUrl}/session-replay-eu`
    : `${serverUrl}/session-replay`

  const sessionId = amplitude.getSessionId()
  const deviceId = amplitude.getDeviceId()

  sessionReplay.init(__TMP_HASHED_VERSION__, {
    configServerUrl: configUrl,
    trackServerUrl: sessionReplayUrl,
    // Read again: the recorder looks at the choice only here, and the user may
    // have turned tracking off while the region check above was running.
    optOut: !consentToTrack || !getConsentToTrack(),
    sessionId: sessionId,
    deviceId: deviceId,
    serverZone: inEU ? 'EU' : 'US',
    debugMode: configs.BUILD_MODE !== 'production',
    sampleRate: 0.8,
    privacyConfig: {
      // Anything marked `data-private` is left out of recordings altogether:
      // a placeholder box, no text and no attributes. Masking is not enough
      // for a recovery phrase, it keeps the length of every word.
      blockSelector: ['[data-private]'],
      // Fallback should the settings the recorder fetches ever replace the
      // rule above: mask the text instead. Written differently on purpose.
      // The recorder keeps one rule per selector string, and "mask" would
      // replace "block" if both used the same one.
      maskSelector: ['*[data-private]'],
      defaultMaskLevel: 'light',
    },
  })

  // Latch only after every fallible step succeeds, so a failure leaves the
  // flag unset and a later call can retry initialization.
  initialized = true
}

/**
 * Analytics singleton instance
 *
 * Usage:
 * ```ts
 * import { analytics } from '@/analytics'
 *
 * analytics.trackSwapEvent(SwapEvent.SUCCESS, { fromToken: 'ETH' })
 * analytics.setNetwork('Ethereum')
 * ```
 */
export const analytics = new Analytics({
  amplitude,
  onRegionVerdict: regionRestricted.setVerdict,
})

// Re-export types and events for convenience
export * from './events'
export * from './user'
export { Analytics } from './amplitude'
