import { describe, it, expect, vi, afterEach } from 'vitest'
import { nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'

const signingAddress = ref('')
vi.mock('@/stores/walletStore', () => ({
  useWalletStore: () => ({ isWalletConnected: ref(true) }),
}))
vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: () => ({
    selectedChain: ref({ type: 'EVM', name: 'Ethereum' }),
  }),
}))
vi.mock('pinia', async orig => ({
  ...(await orig<typeof import('pinia')>()),
  storeToRefs: (store: unknown) => store,
}))
vi.mock('@/composables/useAddressInput', () => ({
  useAddressInput: () => ({
    adrInput: signingAddress,
    resolvedAddress: ref(''),
    onInput: vi.fn(),
    validateAddressInput: vi.fn(),
    adrError: ref(''),
  }),
}))
vi.mock('@/utils/verifySignature', () => ({ default: {} }))
// Their import graphs reach the stores and wallet providers.
vi.mock('@/components/address_book/AddressBookDialog.vue', () => ({
  default: { template: '<div />' },
}))
vi.mock('@/components/select_chain/SelectChainForApp.vue', () => ({
  default: { template: '<div />' },
}))

const { default: ViewVerifyMessage } =
  await import('@/views/ViewVerifyMessage.vue')
const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: {} },
})

const SIGNED_MESSAGE = JSON.stringify({
  address: '0xAbC0000000000000000000000000000000000001',
  msg: '0x68656c6c6f',
  sig: 'c0ffee',
})

let wrapper: VueWrapper | undefined
const mountIt = () => {
  signingAddress.value = ''
  wrapper = mount(ViewVerifyMessage, {
    global: { plugins: [i18n], stubs: { RouterView: true } },
  })
  return wrapper
}
afterEach(() => wrapper?.unmount())

describe('ViewVerifyMessage', () => {
  // The recorder only honours a mark that is there on the first render, so
  // this is checked before anything is typed.
  it('keeps the message, the signature and the address field out of session replay', () => {
    const w = mountIt()
    const fields = [
      ...w.findAll('textarea'),
      w.get('input[name="address-input"]'),
    ]

    expect(fields).toHaveLength(3)
    for (const field of fields) {
      expect(field.element.closest('[data-private]')).not.toBeNull()
    }
  })

  // Why the address field is private: this is the paste the view accepts.
  it('splits a signed-message JSON pasted into the address field', async () => {
    const w = mountIt()
    await w.get('input[name="address-input"]').setValue(SIGNED_MESSAGE)
    await nextTick()

    const [message, signature] = w.findAll('textarea')
    expect(message.element.value).toBe('hello')
    expect(signature.element.value).toBe('0xc0ffee')
    expect(signingAddress.value).toBe(
      '0xabc0000000000000000000000000000000000001',
    )
  })
})
