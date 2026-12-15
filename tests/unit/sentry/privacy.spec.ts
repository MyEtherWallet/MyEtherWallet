import { describe, expect, it } from 'vitest'
import { piniaStateForSentry, VUE_ERROR_OPTIONS } from '@/sentry/privacy'

const EMAIL = 'someone@example.com'

const stores = () => ({
  authStore: {
    status: 'authenticated',
    loginMethod: 'google',
    user: {
      id: 'did:privy:abc',
      linked_accounts: [{ type: 'email', address: EMAIL }],
    },
    email: EMAIL,
    walletAddress: '0xabc',
    emailOptIn: true,
    error: `No account for ${EMAIL}`,
    passkeys: [{ credentialId: 'cred-1' }],
    walletChecks: [{ type: 'sms', phoneNumber: '+15550100' }],
  },
  walletStore: { wallet: { privateKey: 'secret' }, walletName: 'Privy' },
  purchase: { orders: [1, 2, 3] },
  chainsStore: { allChains: [1], chains: [2], selectedChainName: 'ETHEREUM' },
  toastStore: { toasts: [] },
})

describe('what Sentry is given of the stores', () => {
  it('holds nothing that says who is logged in', () => {
    const sent = JSON.stringify(piniaStateForSentry(stores()))

    expect(sent).not.toContain(EMAIL)
    expect(sent).not.toContain('did:privy:abc')
    expect(sent).not.toContain('cred-1')
    expect(sent).not.toContain('+15550100')
  })

  it('keeps how far the login got, which identifies nobody', () => {
    expect(piniaStateForSentry(stores()).authStore).toEqual({
      status: 'authenticated',
      loginMethod: 'google',
    })
  })

  it('leaves the auth store out of a field it gains later', () => {
    const state = stores()
    Object.assign(state.authStore, { phoneNumber: '+15550199' })

    expect(JSON.stringify(piniaStateForSentry(state))).not.toContain(
      '+15550199',
    )
  })

  it('never sends the wallet itself', () => {
    expect(piniaStateForSentry(stores()).walletStore).toEqual({
      wallet: '[Filtered]',
      walletName: 'Privy',
    })
  })

  it('filters the auth store when there is no wallet store to filter', () => {
    const { authStore } = stores()

    expect(JSON.stringify(piniaStateForSentry({ authStore }))).not.toContain(
      EMAIL,
    )
  })

  it('leaves out the purchase history and the chain lists, which are too large', () => {
    const sent = piniaStateForSentry(stores())

    expect(sent.purchase).toBeNull()
    expect(sent.chainsStore).toEqual({
      allChains: null,
      chains: null,
      selectedChainName: 'ETHEREUM',
    })
  })

  it('passes the other stores on as they are', () => {
    expect(piniaStateForSentry(stores()).toastStore).toEqual({ toasts: [] })
  })

  it('adds no store that was not there', () => {
    expect(piniaStateForSentry({ toastStore: { toasts: [] } })).toEqual({
      toastStore: { toasts: [] },
    })
  })
})

describe('what Sentry is given of a component that failed', () => {
  it('does not include its props, which can hold an email address', () => {
    expect(VUE_ERROR_OPTIONS.attachProps).toBe(false)
  })
})
