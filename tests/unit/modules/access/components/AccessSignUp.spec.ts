import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { reactive } from 'vue'

vi.mock('@/modules/access/common/walletConfigs', () => ({
  walletConfigs: {
    enkrypt: { downloadUrls: { browserExtension: 'https://enkrypt.com' } },
  },
}))
const setCurrentView = vi.fn()
// The access store's own rules, over a network the test picks.
const access = reactive({
  selectedChain: { type: 'EVM' } as { type: string; name?: string } | null,
  get isEvmChain(): boolean {
    return this.selectedChain?.type === 'EVM'
  },
  get isBitcoinChain(): boolean {
    return this.selectedChain?.type === 'BITCOIN'
  },
  setCurrentView,
})
vi.mock('@/stores/accessStore', () => ({
  useAccessStore: () => access,
}))
// What the browser can do and what the app has switched on, as the test says.
const passkey = reactive({ supported: true, loginOffered: true })
vi.mock('@/providers/privy/passkeySupport', () => ({
  passkeySupported: () => passkey.supported,
}))
vi.mock('@/providers/privy/accountOffer', async importOriginal => ({
  ...(await importOriginal<typeof import('@/providers/privy/accountOffer')>()),
  passkeyLoginOffered: () => passkey.loginOffered,
}))
// The wallet row has its own spec; here it only needs to be present.
vi.mock('@/modules/access/components/SignUpWalletRow.vue', () => ({
  default: {
    name: 'SignUpWalletRow',
    template: '<div data-testid="wallet-row" />',
  },
}))

const { default: configs } = await import('@/configs')
const { default: AccessSignUp } =
  await import('@/modules/access/components/AccessSignUp.vue')
const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: {
    en: {
      access_wallet: {
        social: { terms: 'By logging in I agree to the {terms} & {privacy}' },
        sign_up: { or_connect_wallet: 'or connect wallet' },
      },
    },
  },
})

let wrapper: VueWrapper | undefined
const mountSignUp = (props: Record<string, unknown> = {}) => {
  wrapper = mount(AccessSignUp, {
    attachTo: document.body,
    props,
    global: { plugins: [i18n], stubs: { AppAvatar: true } },
  })
  return wrapper
}
beforeEach(() => {
  access.selectedChain = { type: 'EVM' }
  passkey.supported = true
  passkey.loginOffered = true
})
afterEach(() => wrapper?.unmount())

const continueBtn = (w: VueWrapper) => w.get('[data-testid="email-continue"]')

describe('AccessSignUp', () => {
  it('emits google sign-up', async () => {
    const w = mountSignUp()
    await w.get('[data-testid="google"]').trigger('click')
    expect(w.emitted('sign-up')?.[0]).toEqual([{ method: 'google' }])
  })

  it('enables Continue only for a valid email and emits it trimmed', async () => {
    const w = mountSignUp()
    expect(continueBtn(w).attributes('disabled')).toBeDefined()
    await w.get('input[type="email"]').setValue('  me@mew.com ')
    expect(continueBtn(w).attributes('disabled')).toBeUndefined()
    await continueBtn(w).trigger('click')
    expect(w.emitted('sign-up')?.[0]).toEqual([
      { method: 'email', email: 'me@mew.com' },
    ])
  })

  it('does not emit for an invalid email on Enter', async () => {
    const w = mountSignUp()
    const input = w.get('input[type="email"]')
    await input.setValue('not-an-email')
    await input.trigger('keydown', { key: 'Enter' })
    await input.trigger('keyup', { key: 'Enter' })
    expect(w.emitted('sign-up')).toBeUndefined()
  })

  it('links the Terms and the Privacy Policy under the email field', () => {
    const w = mountSignUp()

    expect(w.get('[data-testid="terms-link"]').attributes()).toMatchObject({
      href: configs.TERMS_OF_SERVICE_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
    })
    expect(w.get('[data-testid="privacy-link"]').attributes('href')).toBe(
      'https://www.myetherwallet.com/privacy-policy',
    )
  })

  it('shows why a code could not be sent under the email field', () => {
    const w = mountSignUp({ emailError: 'We could not send a code' })

    expect(w.text()).toContain('We could not send a code')
  })

  describe('logging in with a passkey', () => {
    const passkeyBtn = (w: VueWrapper) => w.find('[data-testid="passkey"]')

    it('is offered beside Google and email, and reports the choice', async () => {
      const w = mountSignUp()

      await passkeyBtn(w).trigger('click')

      expect(w.emitted('sign-up')?.[0]).toEqual([{ method: 'passkey' }])
    })

    // A passkey logs in to an account that has one; it cannot make an account.
    it('is not offered to someone who came to create a wallet', () => {
      const w = mountSignUp({ createWallet: true })

      expect(passkeyBtn(w).exists()).toBe(false)
    })

    it('is not offered in a browser that has no passkeys', () => {
      passkey.supported = false

      expect(passkeyBtn(mountSignUp()).exists()).toBe(false)
    })

    it('is not offered while passkey login is switched off', () => {
      passkey.loginOffered = false

      expect(passkeyBtn(mountSignUp()).exists()).toBe(false)
    })

    it('is not offered on a network the account has no wallet on', () => {
      access.selectedChain = { type: 'SOLANA', name: 'SOLANA' }

      expect(passkeyBtn(mountSignUp()).exists()).toBe(false)
    })
  })

  describe('how the screen is laid out', () => {
    const el = (w: VueWrapper, testId: string) =>
      w.get(`[data-testid="${testId}"]`).element
    const loginCard = (w: VueWrapper) => el(w, 'google').closest('section')!
    const walletCard = (w: VueWrapper) =>
      el(w, 'wallet-row').closest('section')!
    const terms = (w: VueWrapper) => el(w, 'terms-link').closest('p')!
    const comesAfter = (later: Element, earlier: Element) =>
      Boolean(
        earlier.compareDocumentPosition(later) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      )

    it('gives the wallets a card of their own, apart from Google and email', () => {
      const w = mountSignUp()

      expect(walletCard(w)).not.toBe(loginCard(w))
      expect(comesAfter(walletCard(w), loginCard(w))).toBe(true)
    })

    it('puts "or connect wallet" between the two cards', () => {
      const w = mountSignUp()
      const or = w.get('[data-testid="or-connect-wallet"]')

      expect(or.text()).toBe('or connect wallet')
      expect(or.element.closest('section')).toBeNull()
      expect(comesAfter(or.element, loginCard(w))).toBe(true)
      expect(comesAfter(walletCard(w), or.element)).toBe(true)
    })

    it('has no "or connect wallet" where the wallets are all that is offered', () => {
      access.selectedChain = { type: 'SOLANA', name: 'SOLANA' }

      const w = mountSignUp()

      expect(w.find('[data-testid="or-connect-wallet"]').exists()).toBe(false)
    })

    it('has no "or connect wallet" for someone who came to create a wallet', () => {
      const w = mountSignUp({ createWallet: true })

      expect(w.find('[data-testid="or-connect-wallet"]').exists()).toBe(false)
    })

    it('says who protects the login under the email field, in the login card', () => {
      const w = mountSignUp()
      const protectedBy = el(w, 'protected-by')

      expect(loginCard(w).contains(protectedBy)).toBe(true)
      expect(comesAfter(protectedBy, w.get('input[type="email"]').element)).toBe(
        true,
      )
      expect(protectedBy.querySelector('img[alt="Privy"]')).not.toBeNull()
    })

    it('says it once, and not in the wallet card', () => {
      const w = mountSignUp()

      expect(w.findAll('img[alt="Privy"]')).toHaveLength(1)
      expect(walletCard(w).querySelector('img[alt="Privy"]')).toBeNull()
    })

    it('keeps the terms at the very bottom, outside the cards', () => {
      const w = mountSignUp()

      expect(terms(w).closest('section')).toBeNull()
      expect(w.element.lastElementChild).toBe(terms(w))
    })

    it('keeps the terms at the very bottom under the wallets to download', () => {
      const w = mountSignUp({ createWallet: true })

      expect(terms(w).closest('section')).toBeNull()
      expect(w.element.lastElementChild).toBe(terms(w))
      expect(comesAfter(terms(w), el(w, 'download-enkrypt'))).toBe(true)
    })

    // The terms are those of the Google / email login.
    it('shows no terms where Google and email are not offered', () => {
      access.selectedChain = { type: 'SOLANA', name: 'SOLANA' }

      const w = mountSignUp()

      expect(w.find('[data-testid="terms-link"]').exists()).toBe(false)
      expect(w.find('img[alt="Privy"]').exists()).toBe(false)
    })
  })

  it('offers the wallet row next to the Google/email login', () => {
    const w = mountSignUp()

    expect(w.find('[data-testid="wallet-row"]').exists()).toBe(true)
  })

  // Design review: MEW Mobile and Enkrypt are already among the wallets of
  // that row, so the first Log in/Sign Up does not list them a second time.
  it('leaves the MEW wallet downloads off the first Log in/Sign Up', () => {
    const w = mountSignUp()

    expect(w.find('[data-testid="download-mew-mobile"]').exists()).toBe(false)
    expect(w.find('[data-testid="download-enkrypt"]').exists()).toBe(false)
  })

  describe('opened from "Don\'t have a wallet?" (create a wallet)', () => {
    it('offers the two MEW wallets to download under the Google/email login', () => {
      const w = mountSignUp({ createWallet: true })

      expect(w.find('[data-testid="google"]').exists()).toBe(true)
      expect(w.find('input[type="email"]').exists()).toBe(true)
      expect(w.find('[data-testid="terms-link"]').exists()).toBe(true)
      expect(w.find('[data-testid="download-mew-mobile"]').exists()).toBe(true)
      expect(w.find('[data-testid="download-enkrypt"]').exists()).toBe(true)
    })

    // Figma 3225:41509: someone without a wallet has no use for a wallet row.
    it('has no wallet row', () => {
      const w = mountSignUp({ createWallet: true })

      expect(w.find('[data-testid="wallet-row"]').exists()).toBe(false)
    })

    it('shows the downloads alone, with no empty card, where Google and email are not offered', () => {
      access.selectedChain = { type: 'SOLANA', name: 'SOLANA' }

      const w = mountSignUp({ createWallet: true })

      expect(w.find('[data-testid="google"]').exists()).toBe(false)
      expect(w.find('[data-testid="wallet-row"]').exists()).toBe(false)
      expect(w.find('[data-testid="download-enkrypt"]').exists()).toBe(true)
      for (const section of w.findAll('section')) {
        expect(section.element.children.length).toBeGreaterThan(0)
      }
    })
  })

  // The embedded wallet is an Ethereum or a Bitcoin one.
  it.each(['SOLANA', 'KADENA', 'POLKADOT'])(
    'keeps only the wallet row when %s is selected',
    type => {
      access.selectedChain = { type }

      const w = mountSignUp()

      expect(w.find('[data-testid="google"]').exists()).toBe(false)
      expect(w.find('input[type="email"]').exists()).toBe(false)
      expect(w.find('[data-testid="wallet-row"]').exists()).toBe(true)
    },
  )

  it('offers Google and email while no network has been selected yet', () => {
    access.selectedChain = null

    const w = mountSignUp()

    expect(w.find('[data-testid="google"]').exists()).toBe(true)
    expect(w.find('input[type="email"]').exists()).toBe(true)
  })

  it('offers Google and email when Bitcoin is selected', () => {
    access.selectedChain = { type: 'BITCOIN', name: 'BITCOIN' }

    const w = mountSignUp()

    expect(w.find('[data-testid="google"]').exists()).toBe(true)
    expect(w.find('input[type="email"]').exists()).toBe(true)
    expect(w.find('[data-testid="wallet-row"]').exists()).toBe(true)
  })

  // They work like Bitcoin in the app, but Privy's wallet is a Bitcoin one.
  it.each(['LITECOIN', 'DOGECOIN'])(
    'keeps only the wallet row when %s is selected',
    name => {
      access.selectedChain = { type: 'BITCOIN', name }

      const w = mountSignUp()

      expect(w.find('[data-testid="google"]').exists()).toBe(false)
      expect(w.find('input[type="email"]').exists()).toBe(false)
      expect(w.find('[data-testid="wallet-row"]').exists()).toBe(true)
    },
  )

  // MEW-2669: stacked, the two cards took most of a phone's modal.
  it('keeps both download cards in one row, compact on small screens', () => {
    configs.SHOW_SOCIAL_LOGIN = false
    const w = mountSignUp({ createWallet: true })
    const mobile = w.get('[data-testid="download-mew-mobile"]')
    expect(mobile.element.parentElement!.classList).toContain('grid-cols-2')
    expect(mobile.element.parentElement!.classList).not.toContain(
      'grid-cols-1',
    )
    for (const id of ['download-mew-mobile', 'download-enkrypt']) {
      expect(
        w.get(`[data-testid="${id}"] [data-testid="cell-description"]`).classes(),
      ).toContain('max-xs:text-xs')
    }
  })

  it('opens the MEW Mobile download view and links Enkrypt externally', async () => {
    const w = mountSignUp({ createWallet: true })
    await w.get('[data-testid="download-mew-mobile"]').trigger('click')
    expect(setCurrentView).toHaveBeenCalledWith('download_mobile')
    expect(
      w.get('[data-testid="download-enkrypt"]').attributes(),
    ).toMatchObject({
      href: 'https://enkrypt.com',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })
})
