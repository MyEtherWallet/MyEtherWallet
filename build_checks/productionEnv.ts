/**
 * What a production build must be given. Build-time only: vite.config.ts
 * stops a production build that lacks any of it.
 *
 * Each of these has a fallback in src/configs.ts that suits a local or branch
 * build and is wrong, without any error, in production:
 * - `VITE_MEW_WALLET_API` falls back to the QA wallet API, so the email
 *   choices, prices and purchases of production users would go to QA.
 * - `VITE_PRIVY_APP_ID` falls back to nothing: Google and email login are
 *   offered and every attempt fails.
 * - `VITE_PRIVY_CLIENT_ID` falls back to nothing: Privy then treats the build
 *   as the app's default client, with that client's origins and sessions.
 */
const REQUIRED_IN_PRODUCTION = [
  'VITE_MEW_WALLET_API',
  'VITE_PRIVY_APP_ID',
  'VITE_PRIVY_CLIENT_ID',
] as const

type BuildEnv = Record<string, string | undefined>

/**
 * The required values a production build was not given. Never any for
 * another build: the mode is read as src/configs.ts reads it, and only
 * `production` is production.
 */
export const missingProductionEnv = (env: BuildEnv): string[] =>
  env.VITE_BUILD_MODE === 'production'
    ? REQUIRED_IN_PRODUCTION.filter(name => !env[name]?.trim())
    : []

/** What to stop the build with, or null when nothing is missing. */
export const productionEnvError = (env: BuildEnv): string | null => {
  const missing = missingProductionEnv(env)
  return missing.length
    ? `A build with VITE_BUILD_MODE=production needs ${missing.join(', ')}. ` +
        'Without them the app falls back to values meant for test builds ' +
        '(see build_checks/productionEnv.ts).'
    : null
}
