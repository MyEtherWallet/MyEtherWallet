import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'
import { useDialogStore } from '@/stores/dialogStore'

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'

let store: ReturnType<typeof useDialogStore> | undefined

/** The store reads the platform once, when it is first used. */
const openDialog = async (userAgent = IPHONE) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
  store = useDialogStore()
  store.pushAreaHidden()
  await nextTick()
  return store
}

/** A drag step as the browser reports it, from `target`. */
const drag = (target: Element, fingers = 1) => {
  const event = Object.assign(
    new Event('touchmove', { bubbles: true, cancelable: true }),
    { touches: Array.from({ length: fingers }, () => ({})) },
  )
  target.dispatchEvent(event)
  return event
}

/** jsdom has no layout: give `el` a scroll box of its own. */
const scroller = (
  el: HTMLElement,
  scrollHeight: number,
  clientHeight = 200,
) => {
  el.style.overflowY = 'auto'
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { value: clientHeight })
  return el
}

describe('dialogStore', () => {
  let list: HTMLElement
  let row: HTMLElement
  let header: HTMLElement

  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.style.overflow = ''
    document.body.innerHTML = `
      <div id="app"></div>
      <div data-test="panel">
        <header>Title</header>
        <ul><li>Row</li></ul>
        <input type="range" />
      </div>`
    header = document.querySelector('header')!
    list = document.querySelector('ul')!
    row = document.querySelector('li')!
  })

  afterEach(() => {
    // Takes the store's window and document listeners with it.
    store?.$dispose()
    store = undefined
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('locks body scroll while any dialog is open', async () => {
    const dialogs = await openDialog()
    dialogs.pushAreaHidden()
    await nextTick()
    expect(document.body.style.overflow).toBe('hidden')

    dialogs.popAreaHidden()
    await nextTick()
    expect(dialogs.isAreaHidden).toBe(true)
    expect(document.body.style.overflow).toBe('hidden')

    dialogs.popAreaHidden()
    await nextTick()
    expect(dialogs.isAreaHidden).toBe(false)
    expect(document.body.style.overflow).toBe('')
  })

  // iOS moves the page for a drag that nothing else can take, `overflow:
  // hidden` or not.
  describe('drags on iOS', () => {
    it('cancels a drag that starts outside anything scrollable', async () => {
      await openDialog()
      expect(drag(header).defaultPrevented).toBe(true)
    })

    it('leaves a drag on a list with more to scroll to the list', async () => {
      await openDialog()
      scroller(list, 900)
      expect(drag(row).defaultPrevented).toBe(false)
    })

    it('cancels a drag on a list too short to scroll', async () => {
      await openDialog()
      scroller(list, 200)
      expect(drag(row).defaultPrevented).toBe(true)
    })

    it('leaves a sideways scroller alone', async () => {
      await openDialog()
      list.style.overflowX = 'auto'
      Object.defineProperty(list, 'scrollWidth', { value: 900 })
      Object.defineProperty(list, 'clientWidth', { value: 300 })
      expect(drag(row).defaultPrevented).toBe(false)
    })

    it('leaves a pinch and a slider alone', async () => {
      await openDialog()
      expect(drag(header, 2).defaultPrevented).toBe(false)
      expect(drag(document.querySelector('input')!).defaultPrevented).toBe(
        false,
      )
    })

    it('does nothing once the last dialog has closed', async () => {
      const dialogs = await openDialog()
      dialogs.popAreaHidden()
      await nextTick()
      expect(drag(header).defaultPrevented).toBe(false)
    })

    it('recognises an iPad, which reports a Mac', async () => {
      // jsdom's navigator has no maxTouchPoints.
      Object.defineProperty(navigator, 'maxTouchPoints', {
        value: 5,
        configurable: true,
      })
      await openDialog(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      )
      Reflect.deleteProperty(navigator, 'maxTouchPoints')
      expect(drag(header).defaultPrevented).toBe(true)
    })
  })

  it('leaves drags alone where `overflow: hidden` already holds the page', async () => {
    await openDialog(ANDROID)
    expect(drag(header).defaultPrevented).toBe(false)
  })

  // Safari pans the page by itself to bring a focused field above the
  // keyboard; no drag is involved, so nothing can be cancelled.
  describe('a page the browser moved', () => {
    let viewport: EventTarget & {
      offsetLeft: number
      offsetTop: number
      pageLeft: number
      pageTop: number
      scale: number
    }
    let scrollTo: ReturnType<typeof vi.fn>

    const pagePannedTo = (top: number, target: EventTarget = window) => {
      vi.stubGlobal('scrollY', top)
      target.dispatchEvent(new Event('scroll'))
    }

    beforeEach(() => {
      viewport = Object.assign(new EventTarget(), {
        offsetLeft: 0,
        offsetTop: 0,
        pageLeft: 0,
        pageTop: 0,
        scale: 1,
      })
      scrollTo = vi.fn()
      vi.stubGlobal('visualViewport', viewport)
      vi.stubGlobal('scrollTo', scrollTo)
      vi.stubGlobal('scrollX', 0)
      vi.stubGlobal('scrollY', 0)
    })

    it('is put back where it was when the dialog opened', async () => {
      vi.stubGlobal('scrollY', 40)
      viewport.pageTop = 40
      await openDialog()
      expect(scrollTo).not.toHaveBeenCalled()
      pagePannedTo(208)
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
        left: 0,
        top: 40,
        behavior: 'instant',
      })
    })

    // A field in the page has the keyboard up and the page was dragged before
    // the dialog opened: the fixed overlay sits where the layout viewport is.
    it('starts from the layout viewport when the page is already panned', async () => {
      vi.stubGlobal('scrollY', 140)
      Object.assign(viewport, { pageTop: 140, offsetTop: 140 })
      await openDialog()
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
        left: 0,
        top: 0,
        behavior: 'instant',
      })
    })

    it('is put back when only the visible area moved', async () => {
      await openDialog()
      viewport.offsetTop = 168
      viewport.dispatchEvent(new Event('scroll'))
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({
        left: 0,
        top: 0,
        behavior: 'instant',
      })
    })

    it('is held on every platform', async () => {
      await openDialog(ANDROID)
      pagePannedTo(120)
      expect(scrollTo).toHaveBeenCalledTimes(1)
    })

    it('is left alone when nothing moved', async () => {
      await openDialog()
      pagePannedTo(0)
      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('is left to the user while pinch-zoomed', async () => {
      await openDialog()
      viewport.scale = 2
      viewport.offsetTop = 90
      pagePannedTo(120, viewport)
      expect(scrollTo).not.toHaveBeenCalled()
    })

    it('scrolls freely again once the last dialog has closed', async () => {
      const dialogs = await openDialog()
      dialogs.popAreaHidden()
      await nextTick()
      pagePannedTo(120)
      expect(scrollTo).not.toHaveBeenCalled()
    })
  })
})
