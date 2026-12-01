import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k }) }))
vi.mock('@sentry/vue', () => ({ captureException: vi.fn() }))

import AppBtnCopy from '@/components/AppBtnCopy.vue'
import { useToastStore } from '@/stores/toastStore'

const PAIRING_LINK = 'wc:topic123@2?relay-protocol=irn&symKey=secret456'
const writeText = vi.fn()

/** Clicks the button and returns everything the toasts would show. */
const copy = async (props: { hideValue?: boolean } = {}) => {
  const btn = mount(AppBtnCopy, {
    props: { copyValue: PAIRING_LINK, ...props },
    global: { mocks: { $t: (k: string) => k } },
  })
  await btn.get('button').trigger('click')
  await flushPromises()
  return JSON.stringify(useToastStore().messages)
}

describe('AppBtnCopy hide-value', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    writeText.mockReset().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
  })

  // The toast is plain page text: a session replay would record the value.
  it('copies the value and confirms it without showing the value', async () => {
    const toasts = await copy({ hideValue: true })

    expect(writeText).toHaveBeenCalledWith(PAIRING_LINK)
    expect(toasts).toContain('common.copied_to_clipboard')
    expect(toasts).not.toContain('topic123')
    expect(toasts).not.toContain('secret456')
  })

  it('shows the copied value in the toast unless told to hide it', async () => {
    expect(await copy()).toContain(PAIRING_LINK)
  })
})
