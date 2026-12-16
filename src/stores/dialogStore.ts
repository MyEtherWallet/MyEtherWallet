import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useEventListener, useScrollLock } from '@vueuse/core'

export const useDialogStore = defineStore('dialogStore', () => {
  /**
   * Number of dialogs currently open. The app root reads `isAreaHidden` to set
   * `inert`/`aria-hidden` behind any open dialog, and the body scroll lock
   * below follows it, so stacked modals keep both until the last one closes.
   *
   * Refcounted rather than a boolean: several always-mounted dialogs share this
   * flag, and with a boolean the pre-flush watcher of whichever dialog happened
   * to run last won — on a transition between two modals (e.g. the trade flow's
   * processing → review) the closing dialog's `false` could land after the
   * opening dialog's `true`, leaving the background tabbable behind a modal.
   */
  const openDialogCount = ref(0)

  const isAreaHidden = computed(() => openDialogCount.value > 0)

  const bodyScrollLocked = useScrollLock(document.body)

  /**
   * iOS ignores `overflow: hidden` on the body for touch: a drag that does not
   * start in a box with something of its own to scroll moves the page, by the
   * keyboard's height while the on-screen keyboard is up. The page slides away
   * under the dialog and takes the fixed overlay with it. VueUse's lock is
   * meant to cancel those drags on iOS, but the production build drops that
   * branch of it, so they are cancelled here.
   */
  const isIOS =
    /iP(?:ad|hone|od)/.test(navigator.userAgent) ||
    // iPadOS reports a Mac user agent.
    (navigator.maxTouchPoints > 2 && /Macintosh/.test(navigator.userAgent))
  const hasOwnScroller = (target: EventTarget | null) => {
    let el = target instanceof Element ? target : null
    for (; el && el !== document.body; el = el.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(el)
      if (
        (/auto|scroll/.test(overflowY) && el.scrollHeight > el.clientHeight) ||
        (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth)
      )
        return true
    }
    return false
  }
  useEventListener(
    () => (isIOS && isAreaHidden.value ? document : null),
    'touchmove',
    (e: TouchEvent) => {
      // Two fingers are a pinch. A slider moves its thumb in the default action.
      const isSlider =
        e.target instanceof Element && !!e.target.closest('input[type="range"]')
      if (e.touches.length > 1 || isSlider || !e.cancelable) return
      if (!hasOwnScroller(e.target)) e.preventDefault()
    },
    { passive: false },
  )

  /**
   * What cancelling drags cannot stop: Safari panning the page by itself to
   * bring a focused field above the keyboard. So while a dialog is open, a
   * page that moved is put straight back.
   */
  const lockedAt = { left: 0, top: 0 }
  const holdPage = () => {
    const viewport = window.visualViewport
    // A zoomed page is panned by the user.
    if (viewport && Math.abs(viewport.scale - 1) > 0.01) return
    const moved =
      Math.abs(window.scrollX - lockedAt.left) >= 1 ||
      Math.abs(window.scrollY - lockedAt.top) >= 1 ||
      (viewport?.offsetTop ?? 0) >= 1
    if (moved) window.scrollTo({ ...lockedAt, behavior: 'instant' })
  }
  useEventListener(
    () => (isAreaHidden.value ? window : null),
    'scroll',
    holdPage,
  )
  useEventListener(
    () => (isAreaHidden.value ? window.visualViewport : null),
    'scroll',
    holdPage,
  )

  watch(isAreaHidden, hidden => {
    if (hidden) {
      // Held at the layout viewport, which is what a fixed overlay covers. The
      // visible area can already be off it: a field in the page has the
      // keyboard up and the page was panned before the dialog opened.
      const viewport = window.visualViewport
      lockedAt.left = viewport
        ? viewport.pageLeft - viewport.offsetLeft
        : window.scrollX
      lockedAt.top = viewport
        ? viewport.pageTop - viewport.offsetTop
        : window.scrollY
      holdPage()
    }
    bodyScrollLocked.value = hidden
  })

  /** A dialog opened. Call exactly once per open (AppModal owns this). */
  const pushAreaHidden = () => {
    openDialogCount.value += 1
  }

  /** A dialog closed or unmounted while open. Paired with pushAreaHidden. */
  const popAreaHidden = () => {
    openDialogCount.value = Math.max(0, openDialogCount.value - 1)
  }

  return {
    isAreaHidden,
    pushAreaHidden,
    popAreaHidden,
  }
})
