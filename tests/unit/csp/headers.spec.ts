import { describe, expect, it } from 'vitest'
import {
  enforcedPolicy,
  headersFile,
  inlineScriptHashes,
  reportOnlyPolicy,
  reportUri,
} from '../../../csp/headers'

// SHA-256 of the exact text between the tags, worked out apart from the code
// under test: `printf "…" | openssl dgst -sha256 -binary | base64`.
const SPACED = "'sha256-rx+mvK5giDhEwko9ff9+5bgTnBVbJwF/FRgN70nK1/Q='"
const TIGHT = "'sha256-1ohZFo3B9w3UOFBbfx6JSomkpkME90iPs1r/qXzvX7Y='"
const MODULE = "'sha256-SkMHCmPeZCrKZTWOte71YEUMYVsupBO+MIRNtKNdj4w='"

const directive = (policy: string, name: string): string[] => {
  const found = policy
    .split(';')
    .map(part => part.trim().split(/\s+/))
    .find(([first]) => first === name)
  if (!found) throw new Error(`The policy has no ${name}`)
  return found.slice(1)
}

describe('the hashes of a page’s inline scripts', () => {
  it('is the SHA-256 of the script text, spaces and line breaks included', () => {
    expect(
      inlineScriptHashes("<script>\n  console.log('hi')\n</script>"),
    ).toEqual([SPACED])
    expect(inlineScriptHashes("<script>console.log('hi')</script>")).toEqual([
      TIGHT,
    ])
  })

  it('covers every inline script of the page, in order', () => {
    const html = `<head><script>console.log('hi')</script></head>
      <body><script type="module">import "./x"</script></body>`
    expect(inlineScriptHashes(html)).toEqual([TIGHT, MODULE])
  })

  it('leaves out a script that is loaded from a file', () => {
    expect(
      inlineScriptHashes('<script type="module" src="/assets/a.js"></script>'),
    ).toEqual([])
  })

  // The browser does not run these, so the policy has nothing to allow.
  it('leaves out data blocks such as JSON-LD', () => {
    expect(
      inlineScriptHashes(
        '<script type="application/ld+json">{"@type":"WebSite"}</script>',
      ),
    ).toEqual([])
  })

  it('lists a script that appears twice only once', () => {
    const html = "<script>console.log('hi')</script>".repeat(2)
    expect(inlineScriptHashes(html)).toEqual([TIGHT])
  })
})

describe('the policy', () => {
  const policy = reportOnlyPolicy([TIGHT, MODULE])

  it('runs our own files and the inline scripts it was given, nothing looser', () => {
    const scripts = directive(policy, 'script-src')
    expect(scripts).toEqual(expect.arrayContaining(["'self'", TIGHT, MODULE]))
    expect(scripts).not.toContain("'unsafe-inline'")
    expect(scripts).not.toContain("'unsafe-eval'")
    expect(scripts.some(source => /^https?:$|^\*$/.test(source))).toBe(false)
  })

  it('lets Privy’s wallet frame load', () => {
    expect(directive(policy, 'frame-src')).toContain('https://auth.privy.io')
  })

  it('reaches Privy’s API', () => {
    const connect = directive(policy, 'connect-src')
    expect(
      connect.includes('https://auth.privy.io') || connect.includes('https:'),
    ).toBe(true)
  })

  // Trezor Connect talks to the device from a hidden frame on Trezor's site.
  it('lets Trezor’s frame load', () => {
    expect(directive(policy, 'frame-src')).toContain(
      'https://connect.trezor.io',
    )
  })

  // The support messenger: its loader, the code the loader fetches, the
  // frame it shows help articles in, and its fonts and sounds.
  it('lets the Intercom messenger load', () => {
    expect(directive(policy, 'script-src')).toEqual(
      expect.arrayContaining([
        'https://widget.intercom.io',
        'https://js.intercomcdn.com',
      ]),
    )
    expect(directive(policy, 'frame-src')).toContain(
      'https://intercom-sheets.com',
    )
    expect(directive(policy, 'font-src')).toEqual(
      expect.arrayContaining([
        'https://js.intercomcdn.com',
        'https://fonts.intercomcdn.com',
      ]),
    )
    expect(directive(policy, 'media-src')).toEqual(
      expect.arrayContaining([
        "'self'",
        'https://js.intercomcdn.com',
        'https://downloads.intercomcdn.com',
      ]),
    )
  })

  // Only the Translate path, not every stylesheet gstatic.com serves.
  it('lets Chrome’s Google Translate style a translated page', () => {
    expect(directive(policy, 'style-src')).toEqual([
      "'self'",
      "'unsafe-inline'",
      'https://www.gstatic.com/_/translate_http/',
    ])
  })

  it('keeps other sites from framing the app', () => {
    expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"])
  })

  it('closes the plugin and base-tag routes', () => {
    expect(directive(policy, 'object-src')).toEqual(["'none'"])
    expect(directive(policy, 'base-uri')).toEqual(["'self'"])
  })

  it('falls back to our own origin for anything it does not name', () => {
    expect(directive(policy, 'default-src')).toEqual(["'self'"])
  })
})

// Enforced since 2026-12-14. These three cannot change what the app loads:
// the app is never shown in another site's frame, and it has no <object>,
// <embed> or <base> tag.
describe('the part of the policy the browser enforces', () => {
  const names = enforcedPolicy()
    .split(';')
    .map(part => part.trim().split(/\s+/)[0])

  it('keeps other sites from framing the app', () => {
    expect(directive(enforcedPolicy(), 'frame-ancestors')).toEqual(["'none'"])
  })

  it('closes the plugin and base-tag routes', () => {
    expect(directive(enforcedPolicy(), 'object-src')).toEqual(["'none'"])
    expect(directive(enforcedPolicy(), 'base-uri')).toEqual(["'self'"])
  })

  // Anything else here would start blocking scripts, frames or requests
  // that have only been watched in report-only so far.
  it('enforces nothing else', () => {
    expect(names.sort()).toEqual(['base-uri', 'frame-ancestors', 'object-src'])
  })
})

// Where the browser sends what the policy blocks or would block: the app's
// own Sentry project, the one its errors already go to.
describe('where violations are reported', () => {
  const url = reportUri({
    environment: 'production',
    release: 'myetherwallet@7.0.0',
  })

  it('is the Sentry project’s security endpoint', () => {
    expect(
      url.startsWith(
        'https://o382951.ingest.us.sentry.io/api/4511061868347392/security/?sentry_key=',
      ),
    ).toBe(true)
  })

  // So reports from branch builds can be told from production's, and a
  // report from an old cached page from the current release's.
  it('says which environment and release the page was built for', () => {
    const query = new URL(url).searchParams
    expect(query.get('sentry_environment')).toBe('production')
    expect(query.get('sentry_release')).toBe('myetherwallet@7.0.0')
  })

  // A space, comma or semicolon would end the address early inside the
  // header and silently send the reports nowhere.
  it('is one unbroken token inside the header', () => {
    const odd = reportUri({ environment: 'a b;c', release: 'x,y z' })
    expect(odd).not.toMatch(/[\s;,]/)
    expect(new URL(odd).searchParams.get('sentry_environment')).toBe('a b;c')
  })
})

describe('the _headers file Cloudflare Pages reads', () => {
  const header = (name: string): string => {
    const line = lines.find(each => each.trim().startsWith(`${name}:`))
    if (!line) throw new Error(`No ${name} header`)
    return line.slice(line.indexOf(':') + 1).trim()
  }

  const pages = [
    "<html><script>console.log('hi')</script></html>",
    `<html><script>console.log('hi')</script><script type="module">import "./x"</script></html>`,
  ]
  const build = { environment: 'dev', release: 'myetherwallet@7.0.0' }
  const lines = headersFile(pages, build).split('\n')

  it('applies one rule to every path', () => {
    expect(lines[0]).toBe('/*')
    expect(lines.filter(line => line && !line.startsWith(' '))).toEqual(['/*'])
  })

  it('sends the enforced policy, the framing header and the report-only policy', () => {
    const headers = lines
      .filter(line => line.startsWith('  '))
      .map(line => line.trim().split(':')[0])
    expect(headers).toEqual([
      'Content-Security-Policy',
      'X-Frame-Options',
      'Content-Security-Policy-Report-Only',
    ])
  })

  // The older header for the same rule as `frame-ancestors 'none'`, for
  // browsers and tools that only read this one. DENY, not SAMEORIGIN: the app
  // does not frame its own pages either.
  it('tells older browsers that no site may frame the app', () => {
    expect(header('X-Frame-Options')).toBe('DENY')
  })

  it('enforces only the enforced part', () => {
    expect(header('Content-Security-Policy')).toBe(
      `${enforcedPolicy()}; report-uri ${reportUri(build)}`,
    )
  })

  // Report-only: the browser reports what this would block and blocks
  // nothing. It is the whole policy, the enforced part included.
  it('keeps the whole policy in the report-only header', () => {
    expect(header('Content-Security-Policy-Report-Only')).toBe(
      `${reportOnlyPolicy([TIGHT, MODULE])}; report-uri ${reportUri(build)}`,
    )
  })

  it('allows the inline scripts of every page, each once', () => {
    const policy = header('Content-Security-Policy-Report-Only')
    const scripts = directive(policy, 'script-src')
    expect(scripts.filter(source => source === TIGHT)).toHaveLength(1)
    expect(scripts).toContain(MODULE)
  })

  // Pages drops a longer line without a word (its limit is 2,000 characters,
  // header name included), which would silently remove the whole policy.
  it('refuses to write a line longer than Cloudflare Pages accepts', () => {
    const many = Array.from(
      { length: 40 },
      (_, index) => `<script>console.log(${index})</script>`,
    ).join('')
    expect(() => headersFile([many], build)).toThrow(/2,?000/)
  })

  it('keeps today’s policy inside that limit', () => {
    expect(Math.max(...lines.map(line => line.length))).toBeLessThanOrEqual(
      2000,
    )
  })
})
