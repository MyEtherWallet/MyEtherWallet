import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAppLayoutStore } from '@/stores/appLayoutStore'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('appLayoutStore', () => {
  it('starts with Settings closed and no secret asked for', () => {
    const store = useAppLayoutStore()

    expect(store.isSettingsOpen).toBe(false)
    expect(store.secretRequested).toBeNull()
  })

  // Settings reads the request and clears it; see TheSettingsPopup.spec.ts.
  it('opens Settings and asks for its Recovery Phrase screen on openRecoveryPhrase', () => {
    const store = useAppLayoutStore()

    store.openRecoveryPhrase()

    expect(store.isSettingsOpen).toBe(true)
    expect(store.secretRequested).toBe('phrase')
  })

  it('opens Settings and asks for its Private Key screen on openPrivateKey', () => {
    const store = useAppLayoutStore()

    store.openPrivateKey()

    expect(store.isSettingsOpen).toBe(true)
    expect(store.secretRequested).toBe('key')
  })
})
