import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  OAUTH_STATE_KEY,
  startedOAuthState,
  tabHoldsPrivyData,
  tabHoldsPrivyLogin,
  tabStorage,
} from '@/providers/privy/tabStorage'

describe('tabStorage', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
  })

  it('round-trips a structured value', async () => {
    await tabStorage.put('privy:token', { jwt: 'abc', exp: 123 })

    expect(await tabStorage.get('privy:token')).toEqual({
      jwt: 'abc',
      exp: 123,
    })
  })

  it('returns undefined for a key that was never stored', async () => {
    expect(await tabStorage.get('privy:missing')).toBeUndefined()
  })

  it('removes the key when asked to store undefined', async () => {
    await tabStorage.put('privy:token', 'abc')

    await tabStorage.put('privy:token', undefined)

    expect(sessionStorage.getItem('privy:token')).toBeNull()
  })

  it('deletes a stored key', async () => {
    await tabStorage.put('privy:refresh_token', 'r1')

    await tabStorage.del('privy:refresh_token')

    expect(await tabStorage.get('privy:refresh_token')).toBeUndefined()
  })

  it('keeps values in sessionStorage and never in localStorage', async () => {
    await tabStorage.put('privy:token', 'abc')

    expect(sessionStorage.getItem('privy:token')).toBe('"abc"')
    expect(localStorage.length).toBe(0)
  })

  it('lists the keys it holds', async () => {
    await tabStorage.put('privy:token', 'abc')
    await tabStorage.put('privy:state_code', 's')

    expect((await tabStorage.getKeys()).sort()).toEqual([
      'privy:state_code',
      'privy:token',
    ])
  })
})

describe('tabHoldsPrivyData', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('is true once Privy has stored something in this tab', async () => {
    await tabStorage.put('privy:token', 'abc')

    expect(tabHoldsPrivyData()).toBe(true)
  })

  it('is false for a tab that only holds other data', () => {
    sessionStorage.setItem('mew:auth:return_to', '/stocks')

    expect(tabHoldsPrivyData()).toBe(false)
  })

  it('is false, without throwing, when storage is blocked', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(tabHoldsPrivyData()).toBe(false)
  })
})

describe('tabHoldsPrivyLogin', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it.each(['privy:token', 'privy:refresh_token'])(
    'is true while the tab holds %s',
    async key => {
      await tabStorage.put(key, 'abc')

      expect(tabHoldsPrivyLogin()).toBe(true)
    },
  )

  it('is false for a tab Privy has only left other data in', async () => {
    await tabStorage.put('privy:caid', 'c')

    expect(tabHoldsPrivyLogin()).toBe(false)
  })

  it('is false for a tab that holds nothing', () => {
    expect(tabHoldsPrivyLogin()).toBe(false)
  })

  it('is false, without throwing, when storage is blocked', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(tabHoldsPrivyLogin()).toBe(false)
  })

  // The names are the SDK's own and not part of its public API.
  it.each(['privy:token', 'privy:refresh_token'])(
    'goes by a name the installed SDK stores its tokens under: %s',
    key => {
      const sdk = readFileSync(
        resolve('node_modules/@privy-io/js-sdk-core/dist/esm/index.mjs'),
        'utf8',
      )

      expect(sdk).toContain(key)
    },
  )
})

describe('startedOAuthState', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('is the state of the Google login the SDK began in this tab', async () => {
    await tabStorage.put(OAUTH_STATE_KEY, 'state-1')

    expect(startedOAuthState()).toBe('state-1')
  })

  it('is nothing for a tab that began no Google login', () => {
    expect(startedOAuthState()).toBeUndefined()
  })

  it('is nothing for a stored value that is no state', async () => {
    await tabStorage.put(OAUTH_STATE_KEY, { not: 'a state' })

    expect(startedOAuthState()).toBeUndefined()
  })

  it('is nothing, without throwing, when storage is blocked or holds what cannot be read', () => {
    sessionStorage.setItem(OAUTH_STATE_KEY, 'not json')
    expect(startedOAuthState()).toBeUndefined()

    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(startedOAuthState()).toBeUndefined()
  })

  // The name is the SDK's own, not part of its public API. If an upgrade
  // renames it, this fails and the name is brought up to date with it.
  it('reads the place the installed SDK keeps that state', () => {
    const built = readFileSync(
      resolve('node_modules/@privy-io/js-sdk-core/dist/esm/index.mjs'),
      'utf8',
    )

    expect(built).toContain(`\`${OAUTH_STATE_KEY}\``)
  })
})
