import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

const h = await vi.hoisted(async () => {
  const { ref } = await import('vue')
  return {
    walletChecks: ref<string[]>([]),
    offered: { totp: true, sms: true },
    removeCodeCheck: vi.fn(),
  }
})

vi.mock('@/stores/authStore', () => ({
  useAuthStore: () => ({
    walletChecks: h.walletChecks,
    removeCodeCheck: h.removeCodeCheck,
  }),
}))
vi.mock('@/providers/privy/accountOffer', () => ({
  authenticatorCheckOffered: () => h.offered.totp,
  smsCheckOffered: () => h.offered.sms,
}))
vi.mock('vue-i18n', async importOriginal => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})
vi.mock('pinia', async importOriginal => {
  const actual = await importOriginal<typeof import('pinia')>()
  return { ...actual, storeToRefs: (store: Record<string, unknown>) => store }
})

import SettingsCodeChecks from '@/components/core_layouts/settings/SettingsCodeChecks.vue'

enableAutoUnmount(afterEach)

/** Stands in for the setup panel, which has its own spec. */
const SetupStub = {
  name: 'SettingsCodeCheckSetup',
  props: ['method'],
  emits: ['done', 'cancel'],
  template: '<div data-testid="setup" :data-method="method" />',
}
const render = () =>
  mount(SettingsCodeChecks, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { SettingsCodeCheckSetup: SetupStub },
    },
  })
type Section = ReturnType<typeof render>
const row = (w: Section, method: string) =>
  w.find(`[data-testid="code-check-${method}"]`)
const setUp = (w: Section, method: string) =>
  w.find(`[data-testid="set-up-${method}"]`)
const remove = (w: Section, method: string) =>
  w.find(`[data-testid="remove-${method}"]`)
const button = (w: Section, label: string) =>
  w.findAll('button').find(b => b.text().includes(label))

describe('SettingsCodeChecks', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.walletChecks.value = []
    h.offered = { totp: true, sms: true }
    h.removeCodeCheck.mockResolvedValue(undefined)
  })

  it('offers both code checks to an account that has neither', () => {
    const w = render()

    expect(setUp(w, 'totp').exists()).toBe(true)
    expect(setUp(w, 'sms').exists()).toBe(true)
    expect(remove(w, 'totp').exists()).toBe(false)
  })

  it('shows a check the account has as on, with a way to remove it', () => {
    h.walletChecks.value = ['totp']
    const w = render()

    expect(row(w, 'totp').text()).toContain('settings.code_check_on')
    expect(setUp(w, 'totp').exists()).toBe(false)
    expect(remove(w, 'totp').exists()).toBe(true)
    expect(setUp(w, 'sms').exists()).toBe(true)
  })

  it('does not offer a check that is turned off', () => {
    h.offered = { totp: true, sms: false }
    const w = render()

    expect(row(w, 'sms').exists()).toBe(false)
    expect(row(w, 'totp').exists()).toBe(true)
  })

  it('still lists a check the account has after it stopped being offered, so it can be removed', () => {
    h.offered = { totp: false, sms: false }
    h.walletChecks.value = ['sms']
    const w = render()

    expect(remove(w, 'sms').exists()).toBe(true)
    expect(row(w, 'totp').exists()).toBe(false)
  })

  it('shows nothing when no code check is offered or held', () => {
    h.offered = { totp: false, sms: false }
    const w = render()

    expect(w.find('section').exists()).toBe(false)
  })

  it('opens the setup of the check chosen, and closes it when done', async () => {
    const w = render()

    await setUp(w, 'sms').trigger('click')
    const setup = w.findComponent(SetupStub)
    expect(setup.props('method')).toBe('sms')

    setup.vm.$emit('done')
    await flushPromises()
    expect(w.findComponent(SetupStub).exists()).toBe(false)
  })

  it('closes the setup when it is cancelled', async () => {
    const w = render()
    await setUp(w, 'totp').trigger('click')

    w.findComponent(SetupStub).vm.$emit('cancel')
    await flushPromises()

    expect(w.findComponent(SetupStub).exists()).toBe(false)
  })

  it('removes a check at once while the account has another', async () => {
    h.walletChecks.value = ['passkey', 'totp']
    const w = render()

    await remove(w, 'totp').trigger('click')
    await flushPromises()

    expect(h.removeCodeCheck).toHaveBeenCalledWith('totp')
  })

  it("asks before removing the account's only check", async () => {
    h.walletChecks.value = ['sms']
    const w = render()

    await remove(w, 'sms').trigger('click')
    await flushPromises()

    expect(h.removeCodeCheck).not.toHaveBeenCalled()
    expect(w.text()).toContain('settings.remove_last_check')

    await button(w, 'settings.remove')!.trigger('click')
    await flushPromises()
    expect(h.removeCodeCheck).toHaveBeenCalledWith('sms')
  })

  it('keeps the only check when the user thinks again', async () => {
    h.walletChecks.value = ['sms']
    const w = render()
    await remove(w, 'sms').trigger('click')

    await button(w, 'common.cancel')!.trigger('click')

    expect(h.removeCodeCheck).not.toHaveBeenCalled()
    expect(w.text()).not.toContain('settings.remove_last_check')
  })

  it('says so when a check could not be removed', async () => {
    h.walletChecks.value = ['passkey', 'totp']
    h.removeCodeCheck.mockRejectedValue(new Error('offline'))
    const w = render()

    await remove(w, 'totp').trigger('click')
    await flushPromises()

    expect(w.find('[role="alert"]').text()).toBe('settings.code_check_error')
  })

  it('reports nothing when the user would not pass the check asked before a removal', async () => {
    h.walletChecks.value = ['passkey', 'totp']
    h.removeCodeCheck.mockRejectedValue(
      Object.assign(new Error('Wallet check canceled'), {
        code: 'mfa_canceled',
      }),
    )
    const w = render()

    await remove(w, 'totp').trigger('click')
    await flushPromises()

    expect(w.find('[role="alert"]').exists()).toBe(false)
  })
})
