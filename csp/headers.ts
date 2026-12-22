import { createHash } from 'node:crypto'

/**
 * The app's Content Security Policy, written at build time into the
 * `_headers` file that Cloudflare Pages reads (see `cspHeadersPlugin` in
 * vite.config.ts). Build-time code: it is never part of the app bundle.
 *
 * Two headers are sent. The whole policy goes out as REPORT-ONLY: the
 * browser reports what it would block (in the console, and to Sentry) and
 * blocks nothing.
 * A small part of it is also ENFORCED (see `ENFORCED`). Moving a directive
 * from the first to the second is a separate decision each time.
 */

/** Cloudflare Pages drops a `_headers` line longer than this, name included. */
const PAGES_LINE_LIMIT = 2000

const ENFORCED_HEADER = 'Content-Security-Policy'
const REPORT_ONLY_HEADER = 'Content-Security-Policy-Report-Only'

/**
 * The older header for what `frame-ancestors 'none'` says, for browsers and
 * tools that only read this one. A browser that knows both follows
 * `frame-ancestors`. DENY, not SAMEORIGIN: the app does not frame its own
 * pages either.
 */
const FRAMING_HEADER = 'X-Frame-Options'
const FRAMING = 'DENY'

type Directive = [name: string, sources: string[]]

const written = (directives: Directive[]): string =>
  directives.map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ')

/**
 * What the browser enforces, since 2026-12-14. None of these changes what the
 * app loads: the app is never meant to be shown inside another site's frame,
 * and it has no `<object>`, `<embed>` or `<base>` tag.
 */
const ENFORCED: Directive[] = [
  ['frame-ancestors', ["'none'"]],
  ['object-src', ["'none'"]],
  ['base-uri', ["'self'"]],
]

/**
 * Where the browser sends each violation: the security endpoint of the app's
 * own Sentry project (the one in `MEW_SENTRY_DSN`; the key is that DSN's
 * public key). Given by the project's Settings › Security Headers page.
 */
const SENTRY_SECURITY_ENDPOINT =
  'https://o382951.ingest.us.sentry.io/api/4511061868347392/security/?sentry_key=3779ba7db0670350a396d35fbeb766c0'

/** What a build says about itself in its reports. */
export type BuildInfo = {
  /** `production` or `dev`, as `VITE_BUILD_MODE` has it. */
  environment: string
  /** The Sentry release, as the app's own Sentry setup names it. */
  release: string
}

/**
 * The address violations are reported to, tagged with the build's
 * environment and release so branch builds can be told from production.
 * Every value is encoded: a space, comma or semicolon would end the address
 * early inside the header.
 */
export const reportUri = ({ environment, release }: BuildInfo): string =>
  `${SENTRY_SECURITY_ENDPOINT}&sentry_environment=${encodeURIComponent(environment)}` +
  `&sentry_release=${encodeURIComponent(release)}`

/** The enforced part of the policy. */
export const enforcedPolicy = (): string => written(ENFORCED)

/** Privy's wallet iframe and API. No base domain is set on the Privy app. */
const PRIVY = 'https://auth.privy.io'

/** The frames WalletConnect opens to verify the site a wallet connects to. */
const WALLETCONNECT_VERIFY = [
  'https://verify.walletconnect.com',
  'https://verify.walletconnect.org',
]

/**
 * Trezor Connect (through @enkryptcom/hw-wallets) talks to the device from a
 * hidden frame on Trezor's own site. Found by reading the built bundle on
 * 2026-12-14, not by a test with a device.
 */
const TREZOR = 'https://connect.trezor.io'

/**
 * The Intercom support messenger, from Intercom's own CSP guide: the loader
 * (widget), the code, fonts and sounds it then fetches (the two CDNs), and
 * the frame it shows help articles in.
 */
const INTERCOM = {
  scripts: ['https://widget.intercom.io', 'https://js.intercomcdn.com'],
  frames: ['https://intercom-sheets.com'],
  fonts: ['https://js.intercomcdn.com', 'https://fonts.intercomcdn.com'],
  media: ['https://js.intercomcdn.com', 'https://downloads.intercomcdn.com'],
}

/** The stylesheet Chrome's built-in Google Translate adds to a translated page. */
const GOOGLE_TRANSLATE_STYLES = 'https://www.gstatic.com/_/translate_http/'

/** `<script>` types the browser runs; any other type is a data block. */
const RUNS = /^(module|(text|application)\/(java|ecma)script)?$/i

const SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi

const attribute = (attributes: string, name: string): string | null => {
  const found = new RegExp(
    `(?:^|\\s)${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`,
    'i',
  ).exec(attributes)
  if (!found) return null
  return found[1] ?? found[2] ?? found[3] ?? ''
}

/**
 * The `'sha256-…'` source of every inline script the browser would run on a
 * page, in order and without repeats. The hash is of the exact text between
 * the tags, so this must be given the HTML as it is served.
 */
export const inlineScriptHashes = (html: string): string[] => {
  const hashes: string[] = []
  for (const [, attributes, text] of html.matchAll(SCRIPT)) {
    if (attribute(attributes, 'src') !== null) continue
    if (!RUNS.test(attribute(attributes, 'type') ?? '')) continue
    const hash = createHash('sha256').update(text, 'utf8').digest('base64')
    const source = `'sha256-${hash}'`
    if (!hashes.includes(source)) hashes.push(source)
  }
  return hashes
}

/**
 * The policy, given the inline scripts it has to allow.
 *
 * Strict where it protects the Privy session (which scripts run, which
 * frames load, who may frame us). Open, for now, where a wallet talks to
 * hosts it only learns at run time: network nodes in `connect-src`, token
 * and NFT pictures in `img-src`. Those are to be narrowed from the reports.
 */
export const reportOnlyPolicy = (scriptHashes: string[]): string => {
  const frames = [PRIVY, ...WALLETCONNECT_VERIFY, TREZOR, ...INTERCOM.frames]
  const directives: Directive[] = [
    ['default-src', ["'self'"]],
    // Our own files, the page's inline scripts by hash, WebAssembly
    // (vite-plugin-wasm), and the one outside script the app loads: Intercom.
    // No 'unsafe-inline', no 'unsafe-eval', no scheme-wide sources.
    [
      'script-src',
      ["'self'", "'wasm-unsafe-eval'", ...scriptHashes, ...INTERCOM.scripts],
    ],
    // Vue style bindings and the libraries' injected styles need inline.
    ['style-src', ["'self'", "'unsafe-inline'", GOOGLE_TRANSLATE_STYLES]],
    ['img-src', ["'self'", 'data:', 'blob:', 'https:']],
    ['font-src', ["'self'", 'data:', ...INTERCOM.fonts]],
    ['media-src', ["'self'", ...INTERCOM.media]],
    ['connect-src', ["'self'", 'https:', 'wss:']],
    ['frame-src', frames],
    // What browsers without `worker-src` read for workers and frames.
    ['child-src', ["'self'", 'blob:', ...frames]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['form-action', ["'self'"]],
    ...ENFORCED,
  ]
  return written(directives)
}

/**
 * The `_headers` file for the built pages: one rule for every path, carrying
 * the enforced part, the older framing header, and the whole policy as
 * report-only with the inline scripts of all the pages allowed.
 *
 * @param pages the built HTML of each page, as it will be served
 * @param build what the reports say about this build
 * @throws if a line is longer than Cloudflare Pages accepts, since Pages
 *   would drop it and with it the whole policy
 */
export const headersFile = (pages: string[], build: BuildInfo): string => {
  const hashes = [...new Set(pages.flatMap(inlineScriptHashes))]
  // `report-uri` is the older of the two reporting directives and the one
  // every browser still follows.
  const report = `report-uri ${reportUri(build)}`
  const lines = [
    '/*',
    `  ${ENFORCED_HEADER}: ${enforcedPolicy()}; ${report}`,
    `  ${FRAMING_HEADER}: ${FRAMING}`,
    `  ${REPORT_ONLY_HEADER}: ${reportOnlyPolicy(hashes)}; ${report}`,
  ]
  const tooLong = lines.find(line => line.length > PAGES_LINE_LIMIT)
  if (tooLong) {
    throw new Error(
      `A _headers line is ${tooLong.length} characters; Cloudflare Pages ` +
        `drops lines over 2,000. Shorten the policy or move it to a Pages Function.`,
    )
  }
  return `${lines.join('\n')}\n`
}
