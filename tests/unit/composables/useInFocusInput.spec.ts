import { describe, it, expect, vi, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useInFocusInput } from '@/composables/useInFocusInput'

// Same wiring as AppInput / AppTextArea / AddressInput: the input's own
// @focus handler calls setInFocusInput, which calls input.focus().
const Host = defineComponent({
  setup() {
    const el = ref<HTMLInputElement | null>(null)
    const { inFocusInput, setInFocusInput } = useInFocusInput(el)
    return () =>
      h('input', {
        ref: el,
        'data-focused': String(inFocusInput.value),
        onFocus: () => setInFocusInput(),
      })
  },
})

describe('useInFocusInput (APP-MEW-WEB-FS)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('does not recurse when focus() re-dispatches focus synchronously (iOS Chrome)', async () => {
    // Chrome on iOS can fire `focus` from inside a programmatic focus() call,
    // even for the field that is already focused. Model that, and stand in for
    // the engine's stack limit so a regression fails instead of hanging.
    let calls = 0
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (
      this: HTMLElement,
    ) {
      calls++
      if (calls > 50) throw new RangeError('Maximum call stack size exceeded.')
      this.dispatchEvent(new FocusEvent('focus'))
    })
    const errors: unknown[] = []
    const onError = (e: ErrorEvent) => {
      errors.push(e.error)
      e.preventDefault()
    }
    window.addEventListener('error', onError)

    const w = mount(Host, { attachTo: document.body })
    try {
      await w.get('input').trigger('focus')
    } finally {
      window.removeEventListener('error', onError)
    }

    expect(errors).toEqual([])
    expect(calls).toBe(1)
    expect(w.get('input').attributes('data-focused')).toBe('true')
    w.unmount()
  })
})
