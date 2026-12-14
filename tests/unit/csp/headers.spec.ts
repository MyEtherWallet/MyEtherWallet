import { describe, expect, it } from 'vitest'
import {
  headersFile,
  inlineScriptHashes,
  reportOnlyPolicy,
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

describe('the _headers file Cloudflare Pages reads', () => {
  const pages = [
    "<html><script>console.log('hi')</script></html>",
    `<html><script>console.log('hi')</script><script type="module">import "./x"</script></html>`,
  ]
  const lines = headersFile(pages).split('\n')

  it('applies one rule to every path', () => {
    expect(lines[0]).toBe('/*')
    expect(lines.filter(line => line && !line.startsWith(' '))).toEqual(['/*'])
  })

  // Report-only: the browser reports what the policy would block and blocks
  // nothing. Enforcing is a later, separate decision.
  it('sends the policy as report-only, and never as an enforced one', () => {
    const headers = lines
      .filter(line => line.startsWith('  '))
      .map(line => line.trim().split(':')[0])
    expect(headers).toEqual(['Content-Security-Policy-Report-Only'])
  })

  it('allows the inline scripts of every page, each once', () => {
    const policy = lines[1].slice(lines[1].indexOf(':') + 1)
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
    expect(() => headersFile([many])).toThrow(/2,?000/)
  })

  it('keeps today’s policy inside that limit', () => {
    expect(Math.max(...lines.map(line => line.length))).toBeLessThanOrEqual(
      2000,
    )
  })
})
