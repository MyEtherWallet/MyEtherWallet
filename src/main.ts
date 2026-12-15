import '@assets/main.css'
import i18n from './i18n/index'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '@assets/fonts/DMSans/DMSans.css'
import {
  init as sentryInit,
  browserTracingIntegration,
  replayIntegration,
  createSentryPiniaPlugin,
  vueIntegration,
} from '@sentry/vue'
import App from './App.vue'
import router from './router'
import { Provider } from './providers'
import { analytics, initAnalytics } from './analytics'
import { useGlobalStore } from '@/stores/globalStore'
import rippleDirective from '@/directives/ripple'
import { autoAnimatePlugin } from '@formkit/auto-animate/vue'
import configs from '@/configs'
import {
  isBenignBackProjectionServerError,
  isBenignBalanceHistoryNotAcceptable,
  isBenignPurchaseInfoForbidden,
  isBluetoothGattDisconnectedError,
  isCoinNotFoundApiError,
  isEip6963NullProviderError,
  isEnkryptNotInitializedError,
  isExpectedTradeClientError,
  isExtensionContextInvalidatedError,
  isExtensionOrProviderError,
  isForeignStackOverflow,
  isIndexedDbMutationError,
  isInvalidWalletAddressError,
  isLedgerAppNotOpenError,
  isLockedDeviceError,
  isMetaMaskSdkDecryptError,
  isMetaMaskSdkKeysNotExchangedError,
  isMetaMaskSdkUndefinedProviderError,
  isProviderNotFoundError,
  isProviderProxyRemoveListenerError,
  isRainbowKitNotFoundError,
  isStorageQuotaExceededError,
  isTransactionReceiptTimeoutError,
  isTrezorHandshakeError,
  isWalletConnectPublishFailedError,
  isWalletConnectStaleSessionTopicError,
  isWalletConnectSubscribeInterruptedError,
  isWatchOnlyWalletSignError,
} from '@/sentry/extensionNoise'
import { isTransientRpcError } from '@/modules/trade/common/transientRpcError'
import {
  CHUNK_LOAD_ERROR_MESSAGES,
  installStaleChunkReload,
} from '@/router/chunkError'

const app = createApp(App)

/**-------------------------
 * Sentry initialization
 -------------------------*/

const dsn = configs.MEW_SENTRY_DSN

if (dsn && process.env.NODE_ENV === 'production') {
  sentryInit({
    app,
    dsn,
    release: 'myetherwallet@' + configs.APP_VERSION,
    ignoreErrors: [
      'TypeError: Failed to fetch',
      'TypeError: NetworkError when attempting to fetch resource',
      'TypeError: Load failed',
      // Stale-deploy lazy-chunk errors: a cached index.html requests hashed
      // assets that no longer exist after a redeploy. These are already
      // auto-recovered (reload once) by router.onError for route chunks and
      // by installStaleChunkReload for imports inside libraries, so they are
      // noise.
      // Covers every browser wording of the same failure (Safari "Importing a
      // module script failed" APP-MEW-WEB-A5, "text/html ... MIME type"
      // APP-MEW-WEB-B8, "Unable to preload CSS" APP-MEW-WEB-1K6).
      ...CHUNK_LOAD_ERROR_MESSAGES,
      // WalletConnect benign rejections when the user abandons the connection flow
      'Proposal expired',
      'Pairing expired',
      'Request expired',
      // Transient WalletConnect relay hiccup: the @walletconnect/core Subscriber
      // fails to subscribe to a session topic over the relay WebSocket. The
      // connect flow already handles it (user gets a "Could not connect" toast
      // and can retry), so it is benign, unactionable network noise.
      /Subscribing to \w+ failed, please try again/,
    ],
    // Drop errors thrown inside browser extensions (catches events that DO
    // carry parsed extension frames). `webkit-masked-url` is how iOS 16.4+
    // WebKit exposes the source of extension / content-blocker / in-app-browser
    // injected scripts.
    denyUrls: [
      /(?:chrome|moz|safari-web)-extension:\/\//i,
      /webkit-masked-url:\/\//i,
    ],
    // Drop wallet-extension / EIP-1193 provider rejections (e.g. code 4900
    // "provider disconnected"), viem InvalidAddressError (a wallet returned a
    // malformed address on connect — already handled with a user toast), wagmi
    // ProviderNotFoundError (user tried to connect a browser wallet with no
    // injected provider — already handled with a user toast), and
    // transient RPC/WebSocket drops (e.g. a mewapi wss node closing mid-request,
    // surfacing as an unhandled "Connection is closed" rejection), viem
    // WaitForTransactionReceiptTimeoutError (a submitted trade tx that did not
    // confirm within the timeout — a network condition the app already handles),
    // and the external "not found rainbowkit" rejection emitted by a wallet's
    // injected in-app-browser detection script (not app code — our bundle never
    // throws it). Also a global backstop for trade quote/order errors already
    // flagged `expectedClientError` / `transientNetworkError` (1inch 4xx /
    // network hiccups) — the per-call-site catch in useTradeQuote /
    // useTradeExecution already skips its own captureException for these, but
    // they kept reaching Sentry anyway (APP-MEW-WEB-1F8 / MEW-2180), so this
    // drops them here too regardless of call site or build. These surface as
    // serialized plain objects or bare strings with no parsed frames, so
    // denyUrls can't catch them — inspect the original exception instead.
    // Genuine app errors are unaffected.
    beforeSend(event, hint) {
      const originalException = hint?.originalException
      if (
        isBluetoothGattDisconnectedError(originalException) ||
        isCoinNotFoundApiError(originalException) ||
        // EIP-6963 `announceProvider` with a null/malformed `detail` from a
        // buggy/hostile extension — crashes mipd/wagmi provider discovery and
        // MEW's own providerStore.addProvider with a null-`info` deref; not an
        // app bug (APP-MEW-WEB-1JM / 1JN / 1JG / MEW-2257).
        isEip6963NullProviderError(originalException) ||
        isExpectedTradeClientError(originalException) ||
        isExtensionContextInvalidatedError(originalException) ||
        isExtensionOrProviderError(originalException) ||
        isIndexedDbMutationError(originalException) ||
        isInvalidWalletAddressError(originalException) ||
        // Ledger app not open (0x6511 / 0x6e00 / 0x6e01) — device state,
        // already toasted by the flow (APP-MEW-WEB-AT / APP-MEW-WEB-4A).
        isLedgerAppNotOpenError(originalException) ||
        // Ledger "locked device" (0x5515) — hardware/user-state error, already
        // shown to the user as a toast; unactionable noise (APP-MEW-WEB-BH).
        isLockedDeviceError(originalException) ||
        isMetaMaskSdkDecryptError(originalException) ||
        // MetaMask SDK "encrypt/decryptMessage: Keys not exchanged" from a
        // stale mobile pairing running in the background; no app frame, no
        // user affected (APP-MEW-WEB-1TP / 136, MEW-2743).
        isMetaMaskSdkKeysNotExchangedError(originalException) ||
        // MetaMask SDK "SDK state invalid -- undefined provider" — thrown inside
        // the bundled SDK when it loses the mobile-app connection and
        // activeProvider is undefined; no app frame, no user affected
        // (APP-MEW-WEB-SN / MEW-2297).
        isMetaMaskSdkUndefinedProviderError(originalException) ||
        isProviderNotFoundError(originalException) ||
        // V8 Proxy-invariant TypeError when wagmi reads `removeListener` off a
        // `window.ethereum` a browser extension wrapped in a non-compliant
        // Proxy — fire-and-forget inside wagmi's connector setup, no fixable
        // MEW frame, external noise (APP-MEW-WEB-1K8 / MEW-2298).
        isProviderProxyRemoveListenerError(originalException) ||
        isRainbowKitNotFoundError(originalException) ||
        isStorageQuotaExceededError(originalException) ||
        isTransactionReceiptTimeoutError(originalException) ||
        isTransientRpcError(originalException) ||
        isTrezorHandshakeError(originalException) ||
        // WalletConnect relay "Connection interrupted while trying to subscribe"
        // — a transient relay-WebSocket drop thrown inside @walletconnect/core,
        // no app frame, already handled by the connect flow (APP-MEW-WEB-61 /
        // MEW-2240).
        isWalletConnectSubscribeInterruptedError(originalException) ||
        // WalletConnect "No matching key. session topic doesn't exist" thrown
        // inside @walletconnect/sign-client when the relay delivers a message
        // for an already-removed session; no app frame, no user impact
        // (APP-MEW-WEB-C9 / MEW-2656).
        isWalletConnectStaleSessionTopicError(originalException) ||
        // WalletConnect relay publish timeout ("Failed to publish payload")
        // for the connect-flow tags only: 1112 (deleting a stale session
        // before connect) and 1100 (the connection proposal), which the
        // connect flow already toasts. Other tags (e.g. signing requests)
        // keep reporting (APP-MEW-WEB-1RW / MEW-2657, APP-MEW-WEB-1TT).
        isWalletConnectPublishFailedError(originalException) ||
        // The wallet's active account is watch-only (Trust Wallet), so it
        // refuses to sign. Wallet-side state, already toasted by the flow
        // (APP-MEW-WEB-1RY / MEW-2660).
        isWatchOnlyWalletSignError(originalException) ||
        // Enkrypt has no wallet set up yet, so it rejects connect. Wallet-side
        // state, already shown by the connect flow (APP-MEW-WEB-2W / MEW-2677).
        isEnkryptNotInitializedError(originalException) ||
        // iOS injected-script "Maximum call stack" RangeErrors with no app
        // frame — external, unactionable noise (APP-MEW-WEB-BB / MEW-2065).
        isForeignStackOverflow(event) ||
        // Purchase-info 403 from a region/wallet the fiat-purchase backend
        // denies — expected, already-handled business rule, not an app bug
        // (APP-MEW-WEB-1F5 / MEW-2173).
        isBenignPurchaseInfoForbidden(event) ||
        // Intermittent backend 406 from portfolio balance-history; the chart
        // already shows its empty state (APP-MEW-WEB-1K0 / MEW-2547).
        isBenignBalanceHistoryNotAcceptable(event) ||
        // Backend 500 from the legacy 7d back-projection endpoint on chains
        // it doesn't serve; the chart already shows its empty state
        // (APP-MEW-WEB-1FJ / MEW-2665).
        isBenignBackProjectionServerError(event)
      )
        return null
      return event
    },
    integrations: [
      browserTracingIntegration({ router }),
      replayIntegration({
        // Replays exist to explain errors and are kept for every user,
        // whatever their tracking choice, so they hold no readable content.
        // The first three are the SDK defaults, spelled out so an upgrade
        // cannot loosen them; `block` leaves marked elements out altogether.
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
        block: ['[data-private]'],
      }),
      vueIntegration({
        tracingOptions: {
          trackComponents: true,
        },
      }),
    ],
    // Tracing
    tracesSampleRate: 0.2, //  Capture 20% of the transactions
    // Set 'tracePropagationTargets' to control for which URLs distributed tracing should be enabled
    tracePropagationTargets: [
      'localhost',
      /^https?:\/\/app\.myetherwallet\.com(?:\/|$)/,
      /^https?:\/\/www\.app\.myetherwallet\.com(?:\/|$)/,
      /^https?:\/\/www\.app\.beta\.myetherwallet\.com(?:\/|$)/,
      /^https?:\/\/app\.beta\.myetherwallet\.com(?:\/|$)/,
    ],
    // Session Replay: only sessions in which an error is reported are kept.
    // Ordinary sessions are never uploaded.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,

    enableLogs: true,
  })
}

/**-------------------------
 * PINIA
 -------------------------*/
const pinia = createPinia()
pinia.use(
  createSentryPiniaPlugin({
    // Strip the live wallet instance from the walletStore state before it is
    // attached to Sentry events. The wallet holds provider/account internals
    // (and potentially sensitive material) that must never leave the client.
    stateTransformer: state => {
      const walletStore = state.walletStore as
        Record<string, unknown> | undefined
      if (walletStore && 'wallet' in walletStore) {
        return {
          ...state,
          walletStore: {
            ...walletStore,
            wallet: '[Filtered]',
          },
          purchase: null,
          chainsStore: {
            ...(state.chainsStore as Record<string, unknown> | undefined),
            allChains: null, // too large to send
            chains: null, // too large to send
          },
        }
      }
      return state
    },
  }),
)

app.use(pinia)
app.use(router)
// Reload once on stale-deploy chunk 404s that happen outside the router (see
// router/chunkError.ts). Installed before mount so the first lazy import is
// already covered.
installStaleChunkReload()
app.use(i18n as any)
app.directive('ripple', rippleDirective)
app.use(autoAnimatePlugin)

// Initialize analytics only after the router's initial navigation has resolved,
// so the first auto-captured Page Viewed event includes the active route.
// (Right after app.use(router) the current route is still START_LOCATION.)
//
// The region check runs once here, on initial landing, so the
// `isRegionRestricted` user property is reported no matter which page the user
// entered on — not just the pages that consume the restriction themselves. It is
// chained after init so the identify call is not buffered pre-initialization,
// and it is a no-op for latency: the store dedupes with the earlier calls from
// TheHeader and the perps route guard, whichever fires first.
void router.isReady().then(async () => {
  await initAnalytics()
  void useGlobalStore().fetchTradingRestriction()
})

// Provide analytics for legacy inject() usage in Vue components
app.provide(Provider.ANALYTICS, analytics)

app.mount('#app')
