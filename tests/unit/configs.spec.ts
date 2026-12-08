import { describe, it, expect, vi, afterEach } from 'vitest'

// `BUILD_MODE` is resolved at module load, so each case re-imports the module
// with a fresh env.
const loadBuildMode = async () => {
  vi.resetModules()
  const { default: configs } = await import('@/configs')
  return configs.BUILD_MODE
}

describe('configs BUILD_MODE', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to dev when VITE_BUILD_MODE is unset', async () => {
    vi.stubEnv('VITE_BUILD_MODE', '')
    expect(await loadBuildMode()).toBe('dev')
  })

  it('uses a valid VITE_BUILD_MODE override', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'production')
    expect(await loadBuildMode()).toBe('production')
  })

  it('rejects an unknown VITE_BUILD_MODE instead of silently running as dev', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'prod')
    await expect(loadBuildMode()).rejects.toThrow(
      'Invalid VITE_BUILD_MODE "prod": expected one of production, dev',
    )
  })
})

// The two cards have switches so one can be hidden, for a screenshot say. A
// switch left off would take a live offer off the home page.
describe('configs home offer cards', () => {
  it('ships with both rewards offer cards switched on', async () => {
    vi.resetModules()
    const { default: configs } = await import('@/configs')

    expect(configs.HOME_TRADE_OFFER_ENABLED).toBe(true)
    expect(configs.HOME_HOLD_OFFER_ENABLED).toBe(true)
  })
})

describe('configs RWA rewards', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  // The hold campaign reads one season. Season 3 is served under the web
  // platform's own path; the season 2 path had no platform segment.
  it('points the hold campaign at web season 3', async () => {
    vi.stubEnv('VITE_MEW_WALLET_API', 'https://wallet-api.test')
    vi.resetModules()
    const { default: configs } = await import('@/configs')
    expect(configs.RWA_REWARDS_API).toBe(
      'https://wallet-api.test/rwa-rewards/web/season3',
    )
  })
})
