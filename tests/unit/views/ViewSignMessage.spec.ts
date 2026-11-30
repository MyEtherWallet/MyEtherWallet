import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { InvalidInputRpcError } from 'viem'
import { ToastType } from '@/types/notification'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const { addToastMessage, captureException, signMessageMock } = vi.hoisted(
  () => ({
    addToastMessage: vi.fn(),
    captureException: vi.fn(),
    signMessageMock: vi.fn(),
  }),
)

vi.mock('@/stores/walletStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useWalletStore: defineStore('wallet', () => ({
      wallet: ref({ SignMessage: signMessageMock }),
      isWatchOnly: ref(false),
      walletAddress: ref('0xb758527ffE7b8ab0F89Fb666Ac42Fd344c47c6cC'),
      isWalletConnected: ref(true),
    })),
  }
})
vi.mock('@/stores/chainsStore', async () => {
  const { defineStore } = await import('pinia')
  const { ref } = await import('vue')
  return {
    useChainsStore: defineStore('chains', () => ({
      selectedChain: ref({ name: 'ETHEREUM', type: 'EVM' }),
    })),
  }
})
vi.mock('@/stores/toastStore', () => ({
  useToastStore: () => ({ addToastMessage }),
}))
vi.mock('@/stores/accessStore', () => ({
  useAccessStore: () => ({ openAccessDialog: vi.fn() }),
}))
vi.mock('@/analytics', () => ({
  analytics: { trackConnectWalletEvent: vi.fn() },
  ConnectWalletEvent: { CLICKED: 'clicked' },
}))
vi.mock('@sentry/vue', () => ({ captureException }))
vi.mock('@/configs', () => ({ default: { IS_DEV_MODE: false } }))

import ViewSignMessage from '@/views/ViewSignMessage.vue'

const stubs = {
  RouterView: true,
  AppSheet: { template: '<div><slot /></div>' },
  AppModal: true,
  AppTextAreaLegacy: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template:
      '<textarea :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  // the parent's @click falls through to the native button
  AppBaseButton: { template: '<button><slot /></button>' },
}

const mountView = () =>
  mount(ViewSignMessage, { global: { plugins: [i18n], stubs } })

const clickSign = async (wrapper: ReturnType<typeof mountView>) => {
  await wrapper.find('textarea').setValue('hello')
  await wrapper.find('button').trigger('click')
  await flushPromises()
  // let Node's unhandledRejection check run after the microtask queue drains
  await new Promise(resolve => setTimeout(resolve, 0))
}

describe('ViewSignMessage', () => {
  const unhandled = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    process.on('unhandledRejection', unhandled)
  })
  afterEach(() => {
    process.off('unhandledRejection', unhandled)
  })

  // APP-MEW-WEB-1SB: Trust Wallet over WalletConnect reports a cancel as
  // -32602 "User canceled", which viem maps to InvalidInputRpcError.
  it('handles a wallet cancel without an unhandled rejection or Sentry report', async () => {
    signMessageMock.mockRejectedValueOnce(
      new InvalidInputRpcError(new Error('User canceled')),
    )
    const wrapper = mountView()

    await clickSign(wrapper)

    expect(unhandled).not.toHaveBeenCalled()
    expect(addToastMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ToastType.Info,
        text: 'common.error.user_canceled_request',
      }),
    )
    expect(captureException).not.toHaveBeenCalled()
  })

  it('toasts and reports a genuine signing failure', async () => {
    const error = new Error('boom')
    signMessageMock.mockRejectedValueOnce(error)
    const wrapper = mountView()

    await clickSign(wrapper)

    expect(unhandled).not.toHaveBeenCalled()
    expect(addToastMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: ToastType.Error,
        text: 'sign_message.signing_failed',
        textSecondary: 'boom',
      }),
    )
    expect(captureException).toHaveBeenCalledWith(error, expect.anything())
  })

  it('opens the signature modal on success', async () => {
    signMessageMock.mockResolvedValueOnce('0xsig')
    const wrapper = mountView()

    await clickSign(wrapper)

    expect(addToastMessage).not.toHaveBeenCalled()
    expect(
      wrapper.findComponent({ name: 'AppModal' }).props('modelValue'),
    ).toBe(true)
  })
})
