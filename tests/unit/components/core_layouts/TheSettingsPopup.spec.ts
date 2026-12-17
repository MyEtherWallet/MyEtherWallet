import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

type FakeWallet = { getWalletType: () => string } | null

// Refs the mocked stores hand out, so a test can change what is connected.
// storeToRefs is stubbed to a passthrough below.
const h = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return {
    isSettingsOpen: ref(true),
    secretRequested: ref<'phrase' | 'key' | null>(null),
    // The login's Ethereum wallet, through which the phrase is handed out.
    ethereumAddress: ref<string | null>(null),
    // What the Privy account is offered; a test turns Login methods on.
    offer: { loginMethods: false },
    wallet: ref<FakeWallet>(null),
    isWatchOnly: ref(false),
    email: ref<string | null>(null),
    loginMethod: ref<string | null>(null),
    emailOptIn: ref<boolean | null>(null),
    setEmailNotifications: vi.fn(),
    addToastMessage: vi.fn(),
    disconnectWallet: vi.fn(),
    analytics: { consent: true, setTrackingConsent: vi.fn() },
    walletAddress: ref<string | null>(null),
    selectedChain: ref<{ nameLong: string; icon: string; type?: string }>({
      nameLong: 'Ethereum',
      icon: '',
    }),
    track: vi.fn(),
  }
})

vi.mock('@/analytics', () => ({
  analytics: { trackAccountSecurityEvent: h.track },
}))

vi.mock('@/providers/privy/accountOffer', async importOriginal => ({
  ...(await importOriginal<typeof import('@/providers/privy/accountOffer')>()),
  loginMethodsOffered: () => h.offer.loginMethods,
}))
vi.mock('@/stores/appLayoutStore', () => ({
  useAppLayoutStore: () => ({
    isSettingsOpen: h.isSettingsOpen,
    secretRequested: h.secretRequested,
  }),
}))
vi.mock('@/stores/walletStore', async () => {
  const { computed } = await import('vue')
  return {
    useWalletStore: () => ({
      wallet: h.wallet,
      walletAddress: h.walletAddress,
      isWatchOnly: h.isWatchOnly,
      isWalletUnlocked: computed(
        () => h.wallet.value !== null && !h.isWatchOnly.value,
      ),
      disconnectWallet: h.disconnectWallet,
    }),
  }
})
vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({
    email: h.email,
    loginMethod: h.loginMethod,
    emailOptIn: h.emailOptIn,
    ethereumAddress: h.ethereumAddress,
    setEmailNotifications: h.setEmailNotifications,
  }),
}))
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage: h.addToastMessage }),
}))
vi.mock('@/stores/analyticsStore', () => ({
  useAnalyticsStore: () => h.analytics,
}))
vi.mock('@/stores/globalStore', async () => {
  const { ref } = await import('vue')
  const store = { defaultGasPriceType: ref('REGULAR'), locale: ref('en') }
  return { useGlobalStore: () => store }
})
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: () => ({ selectedChain: h.selectedChain }),
}))
vi.mock('@/stores/currencyStore', async () => {
  const { ref } = await import('vue')
  const store = {
    selectedCurrency: ref('USD'),
    setCurrency: vi.fn(),
    ensureRates: vi.fn(),
  }
  return {
    useCurrencyStore: () => store,
    SUPPORTED_CURRENCIES: [{ code: 'USD' }, { code: 'EUR' }],
  }
})
vi.mock('@/composables/useAppBreakpoints', async () => {
  const { ref } = await import('vue')
  return { useAppBreakpoints: () => ({ isXS: ref(false) }) }
})
vi.mock('@/utils/fiatIcons', () => ({ getFiatIcon: () => '' }))
vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  const { ref } = await import('vue')
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key, locale: ref('en') }),
  }
})
vi.mock('pinia', async importOriginal => {
  const actual = await importOriginal<typeof import('pinia')>()
  return { ...actual, storeToRefs: (store: Record<string, unknown>) => store }
})

import TheSettingsPopup from '@/components/core_layouts/TheSettingsPopup.vue'
import SettingsLoginMethods from '@/components/core_layouts/settings/SettingsLoginMethods.vue'
import SettingsPhraseAcknowledge from '@/components/core_layouts/settings/SettingsPhraseAcknowledge.vue'
import { ToastType } from '@/types/notification'

// The mocked stores are shared refs: a component left mounted by one test
// would react to the next test's changes.
enableAutoUnmount(afterEach)

const EMAIL = 'ada@example.com'

const open = () =>
  mount(TheSettingsPopup, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        teleport: true,
        AppTokenLogo: true,
        AppSearchbar: true,
        SelectChainForApp: true,
        AppTooltip: { template: '<span><slot /></span>' },
        // Reads the auth store's passkeys; it has its own spec.
        SettingsPasskeys: true,
        // Reads the auth store's code checks; it has its own spec.
        SettingsCodeChecks: true,
      },
    },
  })

const connect = (walletType: string, watchOnly = false) => {
  h.wallet.value = { getWalletType: () => walletType }
  h.isWatchOnly.value = watchOnly
}
const ADDRESS = '0x1111111111111111111111111111111111111111'
const connectPrivy = () => {
  connect('PRIVY')
  h.walletAddress.value = ADDRESS
  h.email.value = EMAIL
  h.loginMethod.value = 'google'
}

type Popup = ReturnType<typeof open>
const main = (w: Popup) => w.find('[data-test="settings-main"]')
const loginMethods = (w: Popup) =>
  w.find('[data-test="settings-login-methods"]')
const row = (w: Popup, label: string) =>
  main(w)
    .findAll('[data-testid="cell"]')
    .find(cell => cell.text().includes(label))
/**
 * Whether a panel is the one out of use. Browsers reflect `inert` as a
 * property; jsdom has none, so Vue writes the attribute as 'true' / 'false'.
 */
const isInert = (panel: ReturnType<Popup['find']>) => {
  const value = panel.attributes('inert')
  return value !== undefined && value !== 'false'
}
const logOut = (w: Popup) =>
  main(w)
    .findAll('button')
    .find(button => button.text().includes('settings.log_out'))

describe('TheSettingsPopup', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.isSettingsOpen.value = true
    h.secretRequested.value = null
    h.ethereumAddress.value = null
    h.wallet.value = null
    h.isWatchOnly.value = false
    h.email.value = null
    h.loginMethod.value = null
    h.emailOptIn.value = null
    h.setEmailNotifications.mockReset().mockResolvedValue(undefined)
    h.analytics.consent = true
    h.walletAddress.value = null
    h.selectedChain.value = { nameLong: 'Ethereum', icon: '', type: 'EVM' }
    // Each test starts with Login methods hidden, whatever the app ships with.
    h.offer.loginMethods = false
  })

  describe('for every user', () => {
    it('lists the preferences, Analytics among them, with no Security heading', () => {
      const w = open()

      for (const label of [
        'settings.currency',
        'settings.language',
        'settings.default_fee',
        'settings.usage_analytics',
      ]) {
        expect(row(w, label)).toBeDefined()
      }
      expect(main(w).text()).not.toContain('settings.security')
    })

    it('is as wide as the account menu and never wider than the screen', () => {
      const w = open()

      const popup = w.find('[data-test="settings-popup"]')
      expect(popup.classes()).toContain('w-96')
      expect(popup.classes()).toContain('max-w-[calc(100vw-32px)]')
    })

    it('turns analytics off from its switch', async () => {
      const w = open()

      await main(w).find('[role="switch"]').trigger('click')

      expect(h.analytics.setTrackingConsent).toHaveBeenCalledWith(false)
    })

    it('still opens the currency list from its row', async () => {
      const w = open()

      await row(w, 'settings.currency')!.trigger('click')

      expect(isInert(main(w))).toBe(true)
      expect(isInert(w.find('[data-test="settings-currency"]'))).toBe(false)
    })
  })

  describe('the connected wallet', () => {
    it('gives a wallet that is not Privy a Log out and no Connected wallet section', () => {
      connect('INJECTED')
      const w = open()

      expect(logOut(w)).toBeDefined()
      expect(main(w).text()).not.toContain('settings.connected_wallet')
      expect(row(w, 'settings.login_methods')).toBeUndefined()
    })

    it('gives a watch-only address neither', () => {
      connect('PRIVY', true)
      const w = open()

      expect(logOut(w)).toBeUndefined()
      expect(main(w).text()).not.toContain('settings.connected_wallet')
    })

    it('gives a visitor with no wallet neither', () => {
      const w = open()

      expect(logOut(w)).toBeUndefined()
      expect(main(w).text()).not.toContain('settings.connected_wallet')
    })

    it('gives a connected Privy wallet the Connected wallet section, with Recovery Phrase and Email notifications as its rows, and Log out', () => {
      connectPrivy()
      const w = open()

      const section = w.find('[data-test="settings-connected-wallet"]')
      expect(section.text()).toContain('settings.connected_wallet')
      const rows = section.findAll('[data-testid="cell"]')
      expect(rows.map(cell => cell.text())).toEqual([
        'settings.recovery_phrase',
        'settings.email_notifications',
      ])
      expect(logOut(w)).toBeDefined()
    })

    // Design review: account creation asks whether to "Get updates", so the
    // account needs a place to see that answer and change it.
    describe('Email notifications', () => {
      const emailSwitch = (w: Popup) =>
        w.find('[data-test="settings-email-notifications"]')

      it('is a switch named for screen readers', () => {
        connectPrivy()
        const control = emailSwitch(open())

        expect(control.attributes('role')).toBe('switch')
        expect(control.attributes('aria-label')).toBe(
          'settings.email_notifications',
        )
      })

      it('is on for an account that chose "Get updates"', () => {
        connectPrivy()
        h.emailOptIn.value = true

        expect(emailSwitch(open()).attributes('aria-checked')).toBe('true')
      })

      it.each([
        ['chose "Create account only"', false],
        ['was never asked', null],
      ])('is off for an account that %s', (_case, answer) => {
        connectPrivy()
        h.emailOptIn.value = answer

        expect(emailSwitch(open()).attributes('aria-checked')).toBe('false')
      })

      it('hands a change to the account, on and off', async () => {
        connectPrivy()
        const w = open()

        await emailSwitch(w).trigger('click')
        expect(h.setEmailNotifications).toHaveBeenLastCalledWith(true)

        h.emailOptIn.value = true
        await flushPromises()
        await emailSwitch(w).trigger('click')
        expect(h.setEmailNotifications).toHaveBeenLastCalledWith(false)
      })

      // The account puts the switch back itself; the user is told why it moved.
      it('says so when the change could not be saved', async () => {
        connectPrivy()
        h.setEmailNotifications.mockRejectedValue(
          new Error('Response status: 424'),
        )
        const w = open()

        await emailSwitch(w).trigger('click')
        await flushPromises()

        expect(h.addToastMessage).toHaveBeenCalledExactlyOnceWith({
          text: 'common.something_went_wrong',
          textSecondary: 'common.subscribe.error',
          type: ToastType.Error,
        })
      })

      it('says nothing when the change was saved', async () => {
        connectPrivy()
        const w = open()

        await emailSwitch(w).trigger('click')
        await flushPromises()

        expect(h.setEmailNotifications).toHaveBeenCalledOnce()
        expect(h.addToastMessage).not.toHaveBeenCalled()
      })

      it('is not offered to a wallet that is not a Privy account', () => {
        connect('INJECTED')

        expect(emailSwitch(open()).exists()).toBe(false)
      })
    })

    // Login methods is shown only while accountOffer's loginMethodsOffered() is on.
    describe('Login methods', () => {
      it('has no row and no panel while it is hidden', () => {
        connectPrivy()
        const w = open()

        expect(row(w, 'settings.login_methods')).toBeUndefined()
        expect(loginMethods(w).exists()).toBe(false)
        expect(w.findComponent(SettingsLoginMethods).exists()).toBe(false)
      })

      describe('when it is shown', () => {
        beforeEach(() => {
          h.offer.loginMethods = true
        })

        it('is the first row of the Connected wallet section', () => {
          connectPrivy()
          const w = open()

          const rows = w
            .find('[data-test="settings-connected-wallet"]')
            .findAll('[data-testid="cell"]')
          expect(rows.map(cell => cell.text())).toEqual([
            'settings.login_methods',
            'settings.recovery_phrase',
            'settings.email_notifications',
          ])
        })

        it('opens with the method and email of the login, and comes back', async () => {
          connectPrivy()
          const w = open()

          await row(w, 'settings.login_methods')!.trigger('click')

          expect(isInert(main(w))).toBe(true)
          expect(isInert(loginMethods(w))).toBe(false)
          const screen = w.findComponent(SettingsLoginMethods)
          expect(screen.props()).toMatchObject({
            method: 'google',
            email: EMAIL,
          })

          screen.vm.$emit('back')
          await flushPromises()

          expect(isInert(main(w))).toBe(false)
          expect(isInert(loginMethods(w))).toBe(true)
        })

        it('closes when the Privy wallet stops being the connected one', async () => {
          connectPrivy()
          const w = open()
          await row(w, 'settings.login_methods')!.trigger('click')

          h.isWatchOnly.value = true
          await flushPromises()

          expect(isInert(main(w))).toBe(false)
          expect(isInert(loginMethods(w))).toBe(true)
        })
      })
    })

    it('disconnects the wallet and closes on Log out', async () => {
      connect('LEDGER')
      const w = open()

      await logOut(w)!.trigger('click')

      expect(h.disconnectWallet).toHaveBeenCalledTimes(1)
      expect(h.isSettingsOpen.value).toBe(false)
    })
  })

  // The phrase itself is shown by Privy, on the wallet export page: Settings
  // only says what to know first and sends the user there.
  describe('the recovery phrase', () => {
    const acknowledge = (w: Popup) =>
      w.find('[data-test="settings-phrase-ack"]')
    let openWindow: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      openWindow = vi.spyOn(window, 'open').mockReturnValue(null)
    })
    afterEach(() => openWindow.mockRestore())

    /** Settings on "Before you continue", for a connected Privy wallet. */
    const openAcknowledgement = async () => {
      connectPrivy()
      const w = open()
      await row(w, 'settings.recovery_phrase')!.trigger('click')
      return w
    }

    it('opens on "Before you continue" and opens nothing else yet', async () => {
      const w = await openAcknowledgement()

      expect(isInert(acknowledge(w))).toBe(false)
      expect(isInert(main(w))).toBe(true)
      expect(openWindow).not.toHaveBeenCalled()
      expect(h.track).toHaveBeenCalledWith('Recovery_Phrase_Opened')
    })

    it('opens the wallet export page in its own tab when the user asks to view the phrase', async () => {
      const w = await openAcknowledgement()

      w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
      await flushPromises()

      // No opener: the page gets nothing of this tab, not even its storage.
      // It is told which wallet it is opened for, so that it shows the phrase
      // of that wallet's account and of no other.
      expect(openWindow.mock.calls).toEqual([
        [`/wallet-export.html#for=${ADDRESS}`, '_blank', 'noopener'],
      ])
      expect(h.track).toHaveBeenCalledWith('Recovery_Phrase_Export_Opened')
      expect(isInert(main(w))).toBe(false)
    })

    it('goes back to Settings from "Before you continue"', async () => {
      const w = await openAcknowledgement()

      w.findComponent(SettingsPhraseAcknowledge).vm.$emit('back')
      await flushPromises()

      expect(isInert(main(w))).toBe(false)
      expect(openWindow).not.toHaveBeenCalled()
    })

    it('leaves "Before you continue" when the Privy wallet stops being the connected one', async () => {
      const w = await openAcknowledgement()

      h.isWatchOnly.value = true
      await flushPromises()

      expect(isInert(main(w))).toBe(false)
    })

    // The account menu's "View Recovery Phrase" is a second way in: it asks
    // for this screen and opens Settings, which was closed.
    describe('asked for from outside Settings', () => {
      /** What appLayoutStore's openRecoveryPhrase() / openPrivateKey() do. */
      const request = async (secret: 'phrase' | 'key' = 'phrase') => {
        h.secretRequested.value = secret
        h.isSettingsOpen.value = true
        await flushPromises()
      }

      it('opens Settings on "Before you continue", for a connected Privy wallet', async () => {
        connectPrivy()
        h.isSettingsOpen.value = false
        const w = open()

        await request()

        expect(isInert(acknowledge(w))).toBe(false)
        expect(isInert(main(w))).toBe(true)
        expect(h.track).toHaveBeenCalledWith('Recovery_Phrase_Opened')
        expect(openWindow).not.toHaveBeenCalled()
      })

      it('goes on to the wallet export page like the row does', async () => {
        connectPrivy()
        h.isSettingsOpen.value = false
        const w = open()
        await request()

        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
        await flushPromises()

        expect(openWindow.mock.calls).toEqual([
          [`/wallet-export.html#for=${ADDRESS}`, '_blank', 'noopener'],
        ])
      })

      it('uses a request once: Settings opens on its main list the next time', async () => {
        connectPrivy()
        h.isSettingsOpen.value = false
        const w = open()
        await request()
        expect(h.secretRequested.value).toBeNull()

        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('back')
        h.isSettingsOpen.value = false
        await flushPromises()
        h.isSettingsOpen.value = true
        await flushPromises()

        expect(isInert(main(w))).toBe(false)
      })

      it('finds a request made before Settings was mounted', async () => {
        connectPrivy()
        h.secretRequested.value = 'phrase'
        const w = open()
        await flushPromises()

        expect(isInert(acknowledge(w))).toBe(false)
        expect(h.secretRequested.value).toBeNull()
      })

      it('opens on the main list for a wallet that is not the connected Privy one', async () => {
        connect('LEDGER')
        h.isSettingsOpen.value = false
        const w = open()

        await request()

        expect(isInert(main(w))).toBe(false)
        expect(isInert(acknowledge(w))).toBe(true)
        expect(h.secretRequested.value).toBeNull()
        expect(h.track).not.toHaveBeenCalled()
      })
    })

    it('tells "Before you continue" that the phrase is what is asked for', async () => {
      const w = await openAcknowledgement()

      expect(w.findComponent(SettingsPhraseAcknowledge).props('secret')).toBe(
        'phrase',
      )
    })

    it('does not open on a Private Key screen for the Ethereum wallet, when asked from outside', async () => {
      connectPrivy()
      h.isSettingsOpen.value = false
      const w = open()

      h.secretRequested.value = 'key'
      h.isSettingsOpen.value = true
      await flushPromises()

      expect(isInert(main(w))).toBe(false)
      expect(isInert(acknowledge(w))).toBe(true)
      expect(h.secretRequested.value).toBeNull()
    })

    // The account's two wallets come from one seed: the Recovery Phrase
    // restores the Bitcoin wallet too, and that wallet also has a private
    // key to take out. Settings offers both on Bitcoin. The phrase is handed
    // out through the account's Ethereum wallet.
    describe("while the account's Bitcoin wallet is the connected one", () => {
      const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
      const openBitcoin = (ethereumAddress: string | null = ADDRESS) => {
        connectPrivy()
        h.walletAddress.value = BITCOIN
        h.ethereumAddress.value = ethereumAddress
        h.selectedChain.value = {
          nameLong: 'Bitcoin',
          icon: '',
          type: 'BITCOIN',
        }
        return open()
      }

      it('has a Recovery Phrase row and a Private Key row', () => {
        const w = openBitcoin()

        expect(row(w, 'settings.recovery_phrase')).toBeDefined()
        expect(row(w, 'settings.private_key')).toBeDefined()
      })

      // Nothing to open the export page for: the phrase waits for the
      // Ethereum wallet, which is made behind the connection.
      it('has the Private Key row alone while the account has no Ethereum wallet', () => {
        const w = openBitcoin(null)

        expect(row(w, 'settings.private_key')).toBeDefined()
        expect(row(w, 'settings.recovery_phrase')).toBeUndefined()
      })

      it('gets the Recovery Phrase row once the Ethereum wallet has been made', async () => {
        const w = openBitcoin(null)

        h.ethereumAddress.value = ADDRESS
        await flushPromises()

        expect(row(w, 'settings.recovery_phrase')).toBeDefined()
      })

      it('opens "Before you continue" for the private key from the Private Key row', async () => {
        const w = openBitcoin()

        await row(w, 'settings.private_key')!.trigger('click')

        expect(isInert(acknowledge(w))).toBe(false)
        expect(w.findComponent(SettingsPhraseAcknowledge).props('secret')).toBe(
          'key',
        )
      })

      it('opens the export page for the Bitcoin wallet, for its private key', async () => {
        const w = openBitcoin()
        await row(w, 'settings.private_key')!.trigger('click')

        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
        await flushPromises()

        expect(openWindow.mock.calls).toEqual([
          [`/wallet-export.html#for=${BITCOIN}`, '_blank', 'noopener'],
        ])
      })

      it('opens "Before you continue" for the phrase from the Recovery Phrase row', async () => {
        const w = openBitcoin()

        await row(w, 'settings.recovery_phrase')!.trigger('click')

        expect(isInert(acknowledge(w))).toBe(false)
        expect(w.findComponent(SettingsPhraseAcknowledge).props('secret')).toBe(
          'phrase',
        )
      })

      // The export page shows the phrase for an Ethereum wallet, and a
      // private key for a Bitcoin one: it is opened for the account's
      // Ethereum wallet.
      it("opens the export page for the account's Ethereum wallet, for the phrase", async () => {
        const w = openBitcoin()
        await row(w, 'settings.recovery_phrase')!.trigger('click')

        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
        await flushPromises()

        expect(openWindow.mock.calls).toEqual([
          [`/wallet-export.html#for=${ADDRESS}`, '_blank', 'noopener'],
        ])
      })

      it('asks for the key again after the phrase was asked for', async () => {
        const w = openBitcoin()
        await row(w, 'settings.recovery_phrase')!.trigger('click')
        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('back')
        await flushPromises()

        await row(w, 'settings.private_key')!.trigger('click')
        w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
        await flushPromises()

        expect(openWindow.mock.calls).toEqual([
          [`/wallet-export.html#for=${BITCOIN}`, '_blank', 'noopener'],
        ])
      })

      // The login's Ethereum wallet becomes the wallet in use while the
      // screen for the private key is open: that wallet has no private key
      // to hand out, and the export page would show the phrase instead.
      describe('once the wallet in use has no private key to hand out', () => {
        const switchToEthereum = async (w: ReturnType<typeof openBitcoin>) => {
          await row(w, 'settings.private_key')!.trigger('click')
          h.walletAddress.value = ADDRESS
          await flushPromises()
        }

        it('goes back from "Before you continue" to the main list', async () => {
          const w = openBitcoin()

          await switchToEthereum(w)

          expect(isInert(main(w))).toBe(false)
          expect(isInert(acknowledge(w))).toBe(true)
        })

        it('opens no export page from the screen that was left', async () => {
          const w = openBitcoin()
          await switchToEthereum(w)

          w.findComponent(SettingsPhraseAcknowledge).vm.$emit('view')
          await flushPromises()

          expect(openWindow).not.toHaveBeenCalled()
        })
      })

      it('goes back to the main list when the phrase can no longer be handed out', async () => {
        const w = openBitcoin()
        await row(w, 'settings.recovery_phrase')!.trigger('click')

        h.ethereumAddress.value = null
        await flushPromises()

        expect(isInert(main(w))).toBe(false)
        expect(isInert(acknowledge(w))).toBe(true)
      })

      // The account menu's "View Private Key" and "View Recovery Phrase".
      describe('asked for from outside Settings', () => {
        const request = async (secret: 'phrase' | 'key') => {
          h.secretRequested.value = secret
          h.isSettingsOpen.value = true
          await flushPromises()
        }

        it.each(['key', 'phrase'] as const)(
          'opens Settings on "Before you continue" for the %s',
          async secret => {
            h.isSettingsOpen.value = false
            const w = openBitcoin()

            await request(secret)

            expect(isInert(acknowledge(w))).toBe(false)
            expect(
              w.findComponent(SettingsPhraseAcknowledge).props('secret'),
            ).toBe(secret)
            expect(h.secretRequested.value).toBeNull()
          },
        )

        it('opens on the main list for the phrase while the account has no Ethereum wallet', async () => {
          h.isSettingsOpen.value = false
          const w = openBitcoin(null)

          await request('phrase')

          expect(isInert(main(w))).toBe(false)
          expect(isInert(acknowledge(w))).toBe(true)
          expect(h.secretRequested.value).toBeNull()
        })
      })
    })

    it('has no Private Key row for the Ethereum wallet', () => {
      connectPrivy()
      const w = open()

      expect(row(w, 'settings.private_key')).toBeUndefined()
    })

    it('has no Recovery Phrase row for a wallet that is not Privy', () => {
      connect('LEDGER')
      const w = open()

      expect(row(w, 'settings.recovery_phrase')).toBeUndefined()
    })
  })

  // The popup is fixed to the screen, so the page cannot scroll it: a panel
  // taller than the room under the popup has to scroll by itself, or its last
  // controls (removing a passkey, the button to the phrase) cannot be reached.
  describe('a Privy panel on a short screen', () => {
    const SCREEN_HEIGHT = window.innerHeight
    // Login methods is one of the two panels, so it is shown here.
    beforeEach(() => {
      h.offer.loginMethods = true
    })
    afterEach(() => {
      window.innerHeight = SCREEN_HEIGHT
    })

    // jsdom lays nothing out, so the popup sits at the top of the screen:
    // 8px under its button, with 16px kept clear at the bottom.
    const ROOM_ON_500 = 500 - 8 - 16
    const panels = [
      ['Login methods', 'settings.login_methods', 'settings-login-methods'],
      [
        '"Before you continue"',
        'settings.recovery_phrase',
        'settings-phrase-ack',
      ],
    ] as const

    /** Open `rowLabel`'s panel, laid out `contentHeight` tall, on a 500px screen. */
    const openPanel = async (
      rowLabel: string,
      testId: string,
      contentHeight: number,
    ) => {
      window.innerHeight = 500
      connectPrivy()
      const w = open()
      const panel = w.find(`[data-test="${testId}"]`)
      Object.defineProperty(panel.element, 'scrollHeight', {
        configurable: true,
        value: contentHeight,
      })
      await row(w, rowLabel)!.trigger('click')
      await flushPromises()
      const track = panel.element.parentElement as HTMLElement
      return { w, panel: panel.element as HTMLElement, track }
    }

    it.each(panels)(
      '%s keeps its own height when it fits',
      async (_name, rowLabel, testId) => {
        const { track } = await openPanel(rowLabel, testId, 300)

        expect(track.style.height).toBe('300px')
      },
    )

    it.each(panels)(
      '%s stops at the bottom of the screen and scrolls when it does not fit',
      async (_name, rowLabel, testId) => {
        const { panel, track } = await openPanel(rowLabel, testId, 700)

        expect(track.style.height).toBe(`${ROOM_ON_500}px`)
        expect(panel.style.maxHeight).toBe(`${ROOM_ON_500}px`)
        expect(panel.classList).toContain('overflow-y-auto')
      },
    )

    it('follows the screen when it gets shorter', async () => {
      const { track } = await openPanel(
        'settings.recovery_phrase',
        'settings-phrase-ack',
        400,
      )
      expect(track.style.height).toBe('400px')

      window.innerHeight = 300
      window.dispatchEvent(new Event('resize'))
      await flushPromises()

      expect(track.style.height).toBe(`${300 - 8 - 16}px`)
    })
  })
})
