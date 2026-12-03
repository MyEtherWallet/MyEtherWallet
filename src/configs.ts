const mewWalletUrl =
  import.meta.env.VITE_MEW_WALLET_API || 'https://qa.mewwallet.dev'

// Strapi serves uploads from the host root (`/uploads/...`), not from `/api`,
// so the host is the shared constant and the API path hangs off it.
const strapiUrl = import.meta.env.VITE_STRAPI_URL || 'https://strapi.mewapi.io'

const configs = {
  WALLET_CONNECT_PROJECT_ID:
    import.meta.env.VITE_WALLET_CONNECT_PROJECT_ID ||
    '72299ce67c7d5c879dd8da2df1a6875b',
  MEW_API_URL: import.meta.env.VITE_MEW_API || 'https://mew-api-dev.ethvm.dev',
  MEW_PURCHASE_BASE_URL: mewWalletUrl,
  MEW_PURCHASE_API: `${mewWalletUrl}/v5/purchase/info`,
  MEW_EXCHANGE_RATES_API: `${mewWalletUrl}/v2/prices/exchange-rates`,
  MEW_EMAIL: `${mewWalletUrl}/email-web`,
  MEW_WALLET_API: mewWalletUrl,
  IS_DEV_MODE: false,
  MEW_DONATION_ADDRESS: '0xDECAF9CD2367cdbb726E904cD6397eDFcAe6068D',
  POPULAR_CHAINS: [
    'ETHEREUM',
    'BSC',
    'BITCOIN',
    'POLYGON',
    'POLYGON_ZKEVM',
    'BASE',
    'GNOSIS',
    'ROOTSTOCK',
  ],
  MEW_REWARDS_API_URL: 'https://mew-rewards-prod.ethvm.dev',
  /**
   * Off for now: while false, rewardsStore sends nothing to
   * MEW_REWARDS_API_URL and shows the swap/trade rewards as paused. Set to
   * true to turn the requests back on, nothing else was removed.
   */
  MEW_REWARDS_API_ENABLED: false,
  STRAPI_CMS_URL: strapiUrl,
  STRAPI_CMS_API: `${strapiUrl}/api`,
  RWA_REWARDS_API: `${mewWalletUrl}/rwa-rewards/season2`,
  /**
   * Off for now: while false, holdingsStore sends nothing to RWA_REWARDS_API
   * (no info, register or claim) and shows the hold campaign as temporarily
   * paused. Set to true to turn the requests back on, nothing else was removed.
   */
  RWA_REWARDS_API_ENABLED: false,
  /** Rewards marketing page: the full rewards list. */
  REWARDS_PAGE_URL: 'https://myetherwallet.com/rewards',
  TERMS_OF_SERVICE_URL: 'https://www.myetherwallet.com/terms-of-service',
  MEW_MOBILE_DOWNLOAD_URL: 'https://download.mewwallet.com',
  MEW_SENTRY_DSN:
    import.meta.env.VITE_SENTRY_DSN ||
    'https://3779ba7db0670350a396d35fbeb766c0@o382951.ingest.us.sentry.io/4511061868347392',
  VINTAGE: 'https://v6.myetherwallet.com/wallet/access',
  APP_VERSION: import.meta.env.VITE_APP_VERSION || '0.0.0',
  INTERCOM_APP_ID: import.meta.env.VITE_INTERCOM_ID || undefined,
  TRADING_RESTRICTION: import.meta.env.VITE_TRADING_RESTRICTION || 'off',
  // Watchlist (home banner + table + add modal) stays hidden unless the env var
  // is explicitly 'true', so it can be flipped per environment.
  SHOW_WATCHLIST: import.meta.env.VITE_WATCHLIST_ENABLED === 'true',
  // Google/email login in the connect modal's Sign Up view stays hidden until
  // Privy is wired up (MEW-2289); set the env var to 'true' to show it.
  SHOW_SOCIAL_LOGIN: import.meta.env.VITE_SOCIAL_LOGIN_ENABLED === 'true',
  BUILD_MODE: import.meta.env.VITE_BUILD_MODE || 'dev',
}

export default configs
