import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAppLayoutStore } from '@/stores/appLayoutStore'

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('appLayoutStore', () => {
  it('starts with Settings closed and no Recovery Phrase request', () => {
    const store = useAppLayoutStore()

    expect(store.isSettingsOpen).toBe(false)
    expect(store.recoveryPhraseRequested).toBe(false)
  })

  // Settings reads the request and clears it; see TheSettingsPopup.spec.ts.
  it('opens Settings and asks for its Recovery Phrase screen on openRecoveryPhrase', () => {
    const store = useAppLayoutStore()

    store.openRecoveryPhrase()

    expect(store.isSettingsOpen).toBe(true)
    expect(store.recoveryPhraseRequested).toBe(true)
  })
})
