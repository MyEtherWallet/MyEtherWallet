import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppModal from '@/components/modal/AppModal.vue'
import { useDialogStore } from '@/stores/dialogStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  fallbackWarn: false,
  messages: { en: { common: { close: 'close', back: 'Back' } } },
})

const mounted: VueWrapper[] = []

// The modal teleports to #app, so queries go through the document.
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const dialogs = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))
const closeBtn = () =>
  document.querySelector<HTMLButtonElement>('button[aria-label="close"]')
const backBtn = () =>
  document.querySelector<HTMLButtonElement>('button[aria-label="Back"]')
const backdrop = (el = dialog()) => el!.parentElement!

const mountModal = (
  props: Record<string, unknown> = {},
  slots: Record<string, string> = {},
) => {
  const wrapper = mount(AppModal, {
    props: {
      modelValue: true,
      title: 'Title',
      // Behave like a real v-model parent so closing actually closes.
      'onUpdate:modelValue': (v: boolean) =>
        wrapper.setProps({ modelValue: v }),
      ...props,
    },
    slots,
    attachTo: '#app',
    global: { plugins: [i18n] },
  })
  mounted.push(wrapper)
  return wrapper
}

describe('AppModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = '<div id="app"></div>'
    document.body.style.overflow = ''
  })

  afterEach(() => {
    mounted.splice(0).forEach(w => w.unmount())
  })

  describe('rendering', () => {
    it('renders nothing while closed', async () => {
      mountModal({ modelValue: false })
      await nextTick()
      expect(dialog()).toBeNull()
    })

    it('teleports an aria-modal dialog labelled by its header when open', async () => {
      mountModal({ subtitle: 'Sub' })
      await nextTick()
      const el = dialog()!
      expect(el.closest('#app')).not.toBeNull()
      expect(el.getAttribute('aria-modal')).toBe('true')
      const labelId = el.getAttribute('aria-labelledby')!
      expect(document.getElementById(labelId)!.textContent).toContain('Title')
      expect(el.textContent).toContain('Sub')
    })

    it('falls back to aria-label when the header is hidden', async () => {
      mountModal({ showHeader: false, ariaLabel: 'Pick one' })
      await nextTick()
      expect(dialog()!.hasAttribute('aria-labelledby')).toBe(false)
      expect(dialog()!.getAttribute('aria-label')).toBe('Pick one')
      expect(dialog()!.querySelector('header')).toBeNull()
    })

    it('uses the title as aria-label when a custom #header replaces it', async () => {
      mountModal({}, { header: '<span data-test="custom">Custom</span>' })
      await nextTick()
      expect(dialog()!.querySelector('[data-test="custom"]')).not.toBeNull()
      expect(dialog()!.getAttribute('aria-label')).toBe('Title')
    })

    // MEW-2669: a long title ("Connect with Recovery Phrase") was cut off on
    // mobile and slid under the 40px back button.
    it('wraps a long title and keeps it clear of the 40px back/close buttons', async () => {
      mountModal({ showBackButton: true })
      await nextTick()
      const title = dialog()!.querySelector('[data-testid="cg-title"]')!
      expect(title.classList).not.toContain('truncate')
      // Buttons sit at the header padding and are 40px wide (size-10): the
      // title needs at least that much side padding, plus a gap.
      expect(backBtn()!.classList).toContain('size-10')
      expect(
        dialog()!.querySelector('[data-testid="cg-root"]')!.classList,
      ).toContain('px-12')
    })

    it('left-aligns the header with headerAlign="left", 24px clear of the buttons', async () => {
      mountModal({ headerAlign: 'left', subtitle: 'Sub' })
      await nextTick()
      const group = dialog()!.querySelector('[data-testid="cg-root"]')!
      expect(group.classList).not.toContain('text-center')
      expect(group.classList).toContain('pr-16')
      expect(group.classList).not.toContain('pl-16')
      // Still the default header, so the dialog stays labelled by its title.
      expect(dialog()!.getAttribute('aria-labelledby')).toBe(group.id)

      mounted.splice(0).forEach(w => w.unmount())
      mountModal({ headerAlign: 'left', showBackButton: true })
      await nextTick()
      expect(
        dialog()!.querySelector('[data-testid="cg-root"]')!.classList,
      ).toContain('pl-16')
    })

    it('hides the header when there is no title and no #header slot', async () => {
      mountModal({ title: undefined, ariaLabel: 'x' })
      await nextTick()
      expect(dialog()!.querySelector('header')).toBeNull()
    })

    it('renders the default slot', async () => {
      mountModal({}, { default: '<p data-test="body">Body</p>' })
      await nextTick()
      expect(dialog()!.querySelector('[data-test="body"]')).not.toBeNull()
    })

    it('forwards attrs (class, data-test) to the panel', async () => {
      mountModal({ class: 'sm:w-200', 'data-test': 'my-modal' })
      await nextTick()
      expect(dialog()!.classList).toContain('sm:w-200')
      expect(dialog()!.getAttribute('data-test')).toBe('my-modal')
    })

    it('stacks a modal opened later above the earlier one', async () => {
      mountModal({ title: 'First' })
      await nextTick()
      mountModal({ title: 'Second' })
      await nextTick()
      const [first, second] = dialogs().map(d =>
        Number(backdrop(d).style.zIndex),
      )
      expect(second).toBeGreaterThan(first)
    })
  })

  describe('stacking', () => {
    const zOf = (title: string) =>
      Number(
        backdrop(dialogs().find(d => d.textContent!.includes(title))).style
          .zIndex,
      )

    it('a child reopened over an open base keeps the same layer', async () => {
      mountModal({ title: 'Base' })
      const child = mountModal({ title: 'Child', modelValue: false })
      await nextTick()

      const layers: number[] = []
      for (let i = 0; i < 3; i++) {
        await child.setProps({ modelValue: true })
        layers.push(zOf('Child'))
        await child.setProps({ modelValue: false })
      }
      expect(new Set(layers).size).toBe(1)
      expect(layers[0]).toBeGreaterThan(zOf('Base'))
    })
  })

  describe('back / close', () => {
    it('shows close and hides back by default', async () => {
      mountModal()
      await nextTick()
      expect(closeBtn()).not.toBeNull()
      expect(backBtn()).toBeNull()
    })

    it('close button closes and emits close', async () => {
      const wrapper = mountModal()
      await nextTick()
      closeBtn()!.click()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(dialog()).toBeNull()
    })

    it('hides the close button with showCloseButton=false', async () => {
      mountModal({ showCloseButton: false })
      await nextTick()
      expect(closeBtn()).toBeNull()
    })

    it('back emits back without closing', async () => {
      const wrapper = mountModal({ showBackButton: true })
      await nextTick()
      backBtn()!.click()
      await nextTick()
      expect(wrapper.emitted('back')).toHaveLength(1)
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
      expect(dialog()).not.toBeNull()
    })
  })

  describe('dismissal', () => {
    const pressEsc = () =>
      dialog()!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )

    it('Esc closes', async () => {
      const wrapper = mountModal()
      await nextTick()
      pressEsc()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('backdrop click closes, a click inside the panel does not', async () => {
      const wrapper = mountModal({}, { default: '<p data-test="body">x</p>' })
      await nextTick()
      dialog()!.querySelector<HTMLElement>('[data-test="body"]')!.click()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
      backdrop().click()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    })

    it('closeOnEsc=false / closeOnBackdrop=false keep it open', async () => {
      const wrapper = mountModal({ closeOnEsc: false, closeOnBackdrop: false })
      await nextTick()
      pressEsc()
      backdrop().click()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    })

    it('persistent blocks Esc and backdrop and hides close', async () => {
      const wrapper = mountModal({ persistent: true })
      await nextTick()
      expect(closeBtn()).toBeNull()
      pressEsc()
      backdrop().click()
      await nextTick()
      expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    })

    it('a parent closing it does not emit close', async () => {
      const wrapper = mountModal()
      await nextTick()
      await wrapper.setProps({ modelValue: false })
      expect(wrapper.emitted('close')).toBeUndefined()
    })
  })

  describe('footer', () => {
    it('renders buttons tertiary → secondary → primary and calls onClick', async () => {
      const clicked: string[] = []
      mountModal({
        buttons: {
          primary: { label: 'OK', onClick: () => clicked.push('primary') },
          secondary: { label: 'Cancel', onClick: () => clicked.push('sec') },
          tertiary: { label: 'More', onClick: () => clicked.push('ter') },
        },
      })
      await nextTick()
      const labels = Array.from(
        dialog()!.querySelectorAll<HTMLButtonElement>('footer button'),
      )
      expect(labels.map(b => b.textContent!.trim())).toEqual([
        'More',
        'Cancel',
        'OK',
      ])
      labels[2].click()
      expect(clicked).toEqual(['primary'])
    })

    it('lays out a lone primary full width, outside the Button Group', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mountModal({ buttons: { primary: { label: 'OK', onClick: () => {} } } })
      await nextTick()
      const button =
        dialog()!.querySelector<HTMLButtonElement>('footer button')!
      expect(button.className).toContain('w-full')
      expect(warn.mock.calls.flat().join(' ')).not.toContain('[AppBtnGroup]')
      warn.mockRestore()
    })

    it('drops the Button Group padding, the footer already has it', async () => {
      mountModal({
        buttons: {
          primary: { label: 'OK', onClick: () => {} },
          secondary: { label: 'Cancel', onClick: () => {} },
        },
      })
      await nextTick()
      const group = dialog()!.querySelector('footer > div')!
      expect(group.className).not.toMatch(/\bp-4\b/)
    })

    it('omits the footer without buttons or #footer', async () => {
      mountModal()
      await nextTick()
      expect(dialog()!.querySelector('footer')).toBeNull()
    })

    it('#footer overrides the buttons config', async () => {
      mountModal(
        { buttons: { primary: { label: 'OK', onClick: () => {} } } },
        { footer: '<span data-test="own-footer">mine</span>' },
      )
      await nextTick()
      const footer = dialog()!.querySelector('footer')!
      expect(footer.querySelector('[data-test="own-footer"]')).not.toBeNull()
      expect(footer.textContent).not.toContain('OK')
    })
  })

  describe('focus', () => {
    it('moves focus to the first focusable inside on open', async () => {
      mountModal({}, { default: '<input data-test="first" />' })
      await flushPromises()
      expect(document.activeElement).toBe(
        dialog()!.querySelector('[data-test="first"]'),
      )
    })

    it('focuses the panel, not the first control, when autofocus is off', async () => {
      mountModal(
        { autofocus: false },
        { default: '<input data-test="first" />' },
      )
      await flushPromises()
      expect(document.activeElement).toBe(dialog())
    })

    it('returns focus to the opener on close', async () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()
      const wrapper = mountModal({ modelValue: false })
      await wrapper.setProps({ modelValue: true })
      await flushPromises()
      expect(document.activeElement).not.toBe(opener)
      await wrapper.setProps({ modelValue: false })
      await flushPromises()
      expect(document.activeElement).toBe(opener)
    })

    it('leaves focus in a modal that opened in the same tick it closed', async () => {
      // The base stays open, so the closing modal's opener in it isn't inert.
      mountModal({}, { default: '<button data-test="base">base</button>' })
      // Mounted first so its focus pass runs before the closing one's.
      const incoming = mountModal(
        { modelValue: false },
        { default: '<button data-test="incoming">in</button>' },
      )
      const outgoing = mountModal({ modelValue: false })
      await flushPromises()
      await outgoing.setProps({ modelValue: true })
      await flushPromises()
      outgoing.setProps({ modelValue: false })
      incoming.setProps({ modelValue: true })
      await flushPromises()
      expect(document.activeElement).toBe(
        document.querySelector('[data-test="incoming"]'),
      )
    })

    it('returns focus to the modal below while the top one is still leaving', async () => {
      mountModal({}, { default: '<button data-test="base">base</button>' })
      await flushPromises()
      // Real transition, so the closing panel stays in the DOM after the tick.
      const top = mount(AppModal, {
        props: { modelValue: false, title: 'Top' },
        slots: { default: '<button>top</button>' },
        attachTo: '#app',
        global: { plugins: [i18n], stubs: { transition: false } },
      })
      mounted.push(top)
      await top.setProps({ modelValue: true })
      await flushPromises()
      await top.setProps({ modelValue: false })
      await flushPromises()
      expect(dialogs()).toHaveLength(2)
      expect(document.activeElement).toBe(
        document.querySelector('[data-test="base"]'),
      )
    })

    it('never lands on a footer action or close when the content has no control', async () => {
      mountModal({
        buttons: { primary: { label: 'Delete', onClick: () => {} } },
      })
      await flushPromises()
      expect(document.activeElement).toBe(dialog())
    })

    it('skips inert controls on open and in the Tab loop', async () => {
      mountModal(
        {},
        {
          default:
            '<div inert><input data-test="inert-first" /></div>' +
            '<input data-test="real" />' +
            '<div inert><button data-test="inert-last">x</button></div>',
        },
      )
      await flushPromises()
      const real = dialog()!.querySelector<HTMLElement>('[data-test="real"]')!
      expect(document.activeElement).toBe(real)

      const tab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      real.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(closeBtn())

      const shiftTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      closeBtn()!.dispatchEvent(shiftTab)
      expect(document.activeElement).toBe(real)
    })

    it('Tab wraps from the last focusable to the first and back', async () => {
      // Close is first in the DOM (top of the panel), the content input last.
      mountModal({}, { default: '<input data-test="last" />' })
      await flushPromises()
      const first = closeBtn()!
      const last = dialog()!.querySelector<HTMLElement>('[data-test="last"]')!

      last.focus()
      const tab = new KeyboardEvent('keydown', {
        key: 'Tab',
        bubbles: true,
        cancelable: true,
      })
      last.dispatchEvent(tab)
      expect(tab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(first)

      const shiftTab = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
      first.dispatchEvent(shiftTab)
      expect(shiftTab.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(last)
    })
  })

  describe('background lock', () => {
    it('marks the background inert and locks body scroll while open', async () => {
      const wrapper = mountModal()
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(true)
      expect(document.body.style.overflow).toBe('hidden')
      await wrapper.setProps({ modelValue: false })
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(false)
      expect(document.body.style.overflow).toBe('')
    })

    it('keeps the lock until the last of two stacked modals closes', async () => {
      const a = mountModal({ title: 'A' })
      const b = mountModal({ title: 'B' })
      await nextTick()
      await b.setProps({ modelValue: false })
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(true)
      expect(document.body.style.overflow).toBe('hidden')
      await a.setProps({ modelValue: false })
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(false)
      expect(document.body.style.overflow).toBe('')
    })

    // MEW-2094: a modal torn down by a parent v-if while open must release the
    // inert flag, or the whole app stays non-interactive.
    it('releases the lock when unmounted while still open', async () => {
      const wrapper = mountModal()
      await nextTick()
      wrapper.unmount()
      mounted.splice(mounted.indexOf(wrapper), 1)
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(false)
    })

    it('mounting a closed modal does not lock anything', async () => {
      mountModal({ modelValue: false })
      await nextTick()
      expect(useDialogStore().isAreaHidden).toBe(false)
    })
  })

  // The keyboard shrinks only the visual viewport; the layout viewport, and
  // with it the `fixed inset-0` backdrop, keeps its height.
  describe('on-screen keyboard', () => {
    const LAYOUT_HEIGHT = 800
    let viewport: EventTarget & {
      height: number
      offsetLeft: number
      offsetTop: number
      pageLeft: number
      pageTop: number
      scale: number
    }

    const moveViewport = async (
      next: Partial<typeof viewport>,
      event: 'resize' | 'scroll' = 'resize',
    ) => {
      Object.assign(viewport, next)
      viewport.dispatchEvent(new Event(event))
      await nextTick()
    }
    const keyboardInset = () =>
      backdrop().style.getPropertyValue('--modal-keyboard-inset')

    beforeEach(() => {
      viewport = Object.assign(new EventTarget(), {
        height: LAYOUT_HEIGHT,
        offsetLeft: 0,
        offsetTop: 0,
        pageLeft: 0,
        pageTop: 0,
        scale: 1,
      })
      vi.stubGlobal('visualViewport', viewport)
      // The dialog store puts a panned page back; jsdom cannot scroll.
      vi.stubGlobal('scrollTo', vi.fn())
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(
        LAYOUT_HEIGHT,
      )
      // jsdom has no scrollIntoView.
      Element.prototype.scrollIntoView = vi.fn()
    })

    afterEach(() => {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })

    it('leaves the backdrop alone while the whole page is visible', async () => {
      mountModal()
      await flushPromises()
      expect(keyboardInset()).toBe('0px')
    })

    it('pads the bottom of the backdrop in by the keyboard, and back', async () => {
      mountModal()
      await flushPromises()
      await moveViewport({ height: 460 })
      expect(keyboardInset()).toBe('340px')
      await moveViewport({ height: LAYOUT_HEIGHT })
      expect(keyboardInset()).toBe('0px')
    })

    it('reads a keyboard that is already up when it opens', async () => {
      viewport.height = 460
      mountModal()
      await flushPromises()
      expect(keyboardInset()).toBe('340px')
    })

    it('does not mistake a pinch zoom for a keyboard', async () => {
      mountModal()
      await flushPromises()
      await moveViewport({ height: 400, offsetTop: 100, scale: 2 })
      expect(keyboardInset()).toBe('0px')
    })

    // Chasing a panned page squeezed the panel on iOS: the further the page
    // went, the less room was left. The page is put back instead (dialogStore).
    it('keeps its size when the browser pans the page', async () => {
      mountModal()
      await flushPromises()
      await moveViewport({ height: 460 })
      await moveViewport({ offsetTop: 120 }, 'scroll')
      expect(keyboardInset()).toBe('340px')
    })

    it('keeps the focused field in view when the keyboard resizes the panel', async () => {
      mountModal({}, { default: '<input data-test="field" />' })
      await flushPromises()
      const field = document.querySelector<HTMLElement>('[data-test="field"]')!
      expect(document.activeElement).toBe(field)

      await moveViewport({ height: 460 })
      expect(field.scrollIntoView).toHaveBeenCalledTimes(1)
      expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    })

    it('listens for viewport resizes only while open', async () => {
      const resizes = (spy: { mock: { calls: unknown[][] } }) =>
        spy.mock.calls.filter(([type]) => type === 'resize')
      const add = vi.spyOn(viewport, 'addEventListener')
      const remove = vi.spyOn(viewport, 'removeEventListener')
      const wrapper = mountModal({ modelValue: false })
      await flushPromises()
      expect(resizes(add)).toHaveLength(0)

      await wrapper.setProps({ modelValue: true })
      await flushPromises()
      expect(resizes(add)).toHaveLength(1)

      await wrapper.setProps({ modelValue: false })
      await flushPromises()
      expect(resizes(remove)).toHaveLength(1)
    })
  })

  describe('transitions', () => {
    it('emits opened after enter and closed after leave', async () => {
      const wrapper = mount(AppModal, {
        props: { modelValue: false, title: 'T' },
        attachTo: '#app',
        global: { plugins: [i18n], stubs: { transition: false } },
      })
      mounted.push(wrapper)
      await wrapper.setProps({ modelValue: true })
      await vi.waitFor(() => expect(wrapper.emitted('opened')).toHaveLength(1))
      await wrapper.setProps({ modelValue: false })
      await vi.waitFor(() => expect(wrapper.emitted('closed')).toHaveLength(1))
    })

    // WebKit on iOS takes a field focused under a fully transparent ancestor
    // for a hidden one, and from then on a drag on the modal's list scrolls
    // the page behind it while the on-screen keyboard is up.
    it('is not fully transparent at the moment it focuses the first control', async () => {
      let classesAtFocus: string[] = []
      const onFocusIn = () => {
        classesAtFocus = Array.from(backdrop().classList)
      }
      document.addEventListener('focusin', onFocusIn)
      const wrapper = mount(AppModal, {
        props: { modelValue: false, title: 'T' },
        slots: { default: '<input data-test="field" />' },
        attachTo: '#app',
        global: { plugins: [i18n], stubs: { transition: false } },
      })
      mounted.push(wrapper)
      await wrapper.setProps({ modelValue: true })
      await flushPromises()
      document.removeEventListener('focusin', onFocusIn)

      expect(document.activeElement).toBe(
        document.querySelector('[data-test="field"]'),
      )
      // Still fading in when focus lands.
      expect(classesAtFocus).toContain('transition-opacity')
      expect(classesAtFocus).not.toContain('opacity-0')
    })
  })
})
