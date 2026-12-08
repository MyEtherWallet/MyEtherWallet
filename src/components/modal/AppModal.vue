<template>
  <Teleport to="#app">
    <!-- The fade starts at 5%, not 0: the first control is focused on the
         fade's first frame, and WebKit on iOS treats a field focused inside a
         fully transparent container (under 1% opacity) as a hidden editable.
         From then on a drag on a list in the modal scrolls the page behind
         it instead, for as long as the on-screen keyboard is up. -->
    <Transition
      appear
      enter-from-class="opacity-5"
      enter-active-class="transition-opacity duration-300 ease-out"
      leave-active-class="transition-opacity duration-100 ease-in"
      leave-to-class="opacity-0"
      @after-enter="emit('opened')"
      @after-leave="emit('closed')"
    >
      <div
        v-if="isOpen"
        ref="backdrop"
        class="fixed inset-0 flex justify-center bg-black/40 px-4 pt-4 pb-[calc(--spacing(4)+var(--modal-keyboard-inset))] overscroll-none"
        :style="{ zIndex, '--modal-keyboard-inset': `${keyboardInset}px` }"
        @click.self="onBackdrop"
      >
        <div
          ref="panel"
          v-bind="$attrs"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="hasDefaultHeader ? titleId : undefined"
          :aria-label="
            hasDefaultHeader ? undefined : ariaLabel || title || undefined
          "
          tabindex="-1"
          class="app-modal-panel relative my-auto flex max-h-full flex-col overflow-hidden rounded-20 outline-none"
          @keydown.esc="onEsc"
          @keydown.tab="onTab"
        >
          <!-- First in the DOM so Tab order matches what the user sees. -->
          <AppBtnIcon
            v-if="showBackButton"
            icon="chevron-left"
            variant="filled"
            :label="t('common.back')"
            class="absolute left-4 top-4 z-10 sm:left-6 sm:top-6"
            @click="emit('back')"
          />
          <AppBtnIcon
            v-if="showCloseButton && !persistent"
            icon="x-mark"
            variant="filled"
            :label="t('common.close')"
            class="absolute right-4 top-4 z-10 sm:right-6 sm:top-6"
            @click="close"
          />

          <header
            v-if="hasHeader"
            class="flex min-h-20 shrink-0 items-center p-4 sm:p-6"
            :class="{ 'justify-center': centeredHeader }"
          >
            <slot name="header">
              <!-- Centred: px-12 keeps the title 8px clear of the 40px
                   back/close buttons. Left: 16 (64px) leaves a 24px gap to
                   them. A long title wraps instead of being cut off. -->
              <AppContentGroup
                :id="titleId"
                :title="title ?? ''"
                :description="subtitle"
                size="l"
                :align="headerAlign"
                wrap-title
                class="w-full"
                :class="
                  headerAlign === 'left'
                    ? ['pr-16', { 'pl-16': showBackButton }]
                    : 'px-12'
                "
              />
            </slot>
          </header>

          <div
            ref="body"
            class="mew-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <slot />
          </div>

          <footer v-if="$slots.footer || buttons" class="shrink-0 p-4 sm:p-6">
            <slot name="footer">
              <!-- The Button Group takes 2–3 buttons; a lone one fills the footer. -->
              <component
                :is="footerButtons.length > 1 ? AppBtnGroup : 'div'"
                v-bind="footerButtons.length > 1 ? { hasPadding: false } : {}"
              >
                <AppBaseButton
                  v-for="button in footerButtons"
                  :key="button.type"
                  :type="button.type"
                  surface="alternative"
                  :tone="button.tone"
                  :disabled="button.disabled"
                  :is-loading="button.loading"
                  class="w-full"
                  @click="button.onClick"
                >
                  {{ button.label }}
                </AppBaseButton>
              </component>
            </slot>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script lang="ts">
/**
 * Above the app-chrome overlays (multi-address popup + backdrop, settings and
 * notifications popups at z-[2100..2102]) and below what a modal itself can
 * open: tooltips z-[2150], teleported menus z-[2200], toasts z-[2300].
 */
const MODAL_Z_BASE = 2110

// Shared by every instance: each modal that opens stacks one above the last,
// so a modal opened from a modal (or swapped in the same tick) sits on top.
// Reset once nothing is open, so it never climbs into the tooltip range.
let stackTop = 0
</script>

<script setup lang="ts">
/**
 * AppModal — the one base modal (design library, Figma component set
 * 2279:31532; M 2279:27719 from `sm`/768px up, S 2279:31533 below).
 *
 * Optional header (Content Group L, centred or `headerAlign="left"`), back and close buttons, a
 * default slot with no padding of its own, and an optional Button Group
 * footer from `buttons` (or the `#footer` slot). `#header` replaces the
 * default header for layouts the Content Group can't express; pass `title`
 * anyway, it becomes the dialog's aria-label.
 *
 * Owns the modal plumbing: Teleport to #app, the background `inert` + body
 * scroll lock (dialogStore refcount), focus in on open / back to the opener
 * on close, a Tab loop, Esc / backdrop close and stacking. On open, focus
 * goes to the first control in the content; `:autofocus="false"` keeps it on
 * the panel instead (a browsing list whose search field should not light up
 * until the user reaches for it).
 *
 * Width (480 from `sm`, full width below) and the white surface are defaults
 * in the components layer (`.app-modal-panel` in main.css), so a class such
 * as `sm:w-200` or `bg-background-default` passed here simply wins.
 *
 * `close` fires only when the modal closes itself (close button, Esc,
 * backdrop), not when the parent flips v-model.
 *
 * @example
 * <AppModal v-model="open" :title="t('x.title')" :buttons="{
 *   primary: { label: t('common.confirm'), onClick: confirm },
 *   secondary: { label: t('common.cancel'), onClick: () => (open = false) },
 * }">
 *   <div class="px-4 sm:px-6">…</div>
 * </AppModal>
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  useSlots,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { useEventListener } from '@vueuse/core'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppBtnGroup from '@/components/AppBtnGroup.vue'
import AppBtnIcon from '@/components/AppBtnIcon.vue'
import AppContentGroup from '@/components/content_group/AppContentGroup.vue'
import { useDialogStore } from '@/stores/dialogStore'
import type { ModalButtons } from './types'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    title?: string
    subtitle?: string
    showHeader?: boolean
    /** Default header alignment: centred (default) or left. */
    headerAlign?: 'center' | 'left'
    centeredHeader?: boolean
    showBackButton?: boolean
    showCloseButton?: boolean
    buttons?: ModalButtons
    closeOnBackdrop?: boolean
    closeOnEsc?: boolean
    /** Must-act flows: no Esc, no backdrop close, no close button. */
    persistent?: boolean
    /**
     * Focus the first control in the content on open (default). `false`
     * focuses the panel itself, so a leading search field does not get
     * highlighted the moment the modal appears.
     */
    autofocus?: boolean
    /** Accessible name when there is no default header. */
    ariaLabel?: string
  }>(),
  {
    showHeader: true,
    headerAlign: 'center',
    showBackButton: false,
    showCloseButton: true,
    closeOnBackdrop: true,
    closeOnEsc: true,
    persistent: false,
    autofocus: true,
  },
)

const isOpen = defineModel<boolean>({ required: true })

const emit = defineEmits<{
  back: []
  close: []
  opened: []
  closed: []
}>()

const { t } = useI18n()
const slots = useSlots()
const dialogStore = useDialogStore()
const { pushAreaHidden, popAreaHidden } = dialogStore
const { isAreaHidden } = storeToRefs(dialogStore)
const backdrop = useTemplateRef<HTMLElement>('backdrop')
const panel = useTemplateRef<HTMLElement>('panel')
const body = useTemplateRef<HTMLElement>('body')
const titleId = useId()
const zIndex = ref(MODAL_Z_BASE)

const hasHeader = computed(
  () => props.showHeader && (!!props.title || !!slots.header),
)
const hasDefaultHeader = computed(() => hasHeader.value && !slots.header)

const footerButtons = computed(() => {
  const { primary, secondary, tertiary } = props.buttons ?? {}
  return [
    tertiary && { ...tertiary, type: 'tertiary' as const },
    secondary && { ...secondary, type: 'secondary' as const },
    primary && { ...primary, type: 'primary' as const },
  ].filter(b => !!b)
})

const close = () => {
  isOpen.value = false
  emit('close')
}

const onBackdrop = () => {
  if (props.closeOnBackdrop && !props.persistent) close()
}

const onEsc = () => {
  if (props.closeOnEsc && !props.persistent) close()
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Inert subtrees and unrendered nodes can't take focus, so a Tab loop that
// ends on one never wraps. Without checkVisibility (older browsers, jsdom)
// everything counts as visible.
const canFocus = (el: HTMLElement) =>
  !el.closest('[inert]') && el.checkVisibility?.() !== false

const focusables = (root = panel.value) =>
  Array.from(root?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
    canFocus,
  )

// The background is inert, but a modal stacked on another could still Tab
// into the one below, so wrap at both ends.
const onTab = (e: KeyboardEvent) => {
  const items = focusables()
  if (!items.length) return e.preventDefault()
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  const atEdge = e.shiftKey
    ? active === first || active === panel.value
    : active === last
  if (!atEdge) return
  e.preventDefault()
  ;(e.shiftKey ? last : first).focus()
}

// This instance's contribution to the dialogStore refcount, which drives the
// background `inert` and the body scroll lock. A refcount (not a boolean)
// keeps the background locked through modal-to-modal swaps, where the closing
// modal's watcher can run after the opening one's, and makes mounting a
// closed modal a no-op.
let countsAsOpen = false
// This modal's level in the stack; handed back on close when it's still the
// top one, so a child reopened over an open base doesn't climb each time.
let layer = 0
const syncAreaHidden = (open: boolean) => {
  if (open === countsAsOpen) return
  countsAsOpen = open
  if (open) {
    pushAreaHidden()
    layer = ++stackTop
    zIndex.value = MODAL_Z_BASE + layer
  } else {
    popAreaHidden()
    if (layer === stackTop) stackTop = Math.max(0, stackTop - 1)
    layer = 0
    if (!isAreaHidden.value) stackTop = 0
  }
}

// The on-screen keyboard shrinks only the visual viewport (iOS, and Android
// Chrome since 108); `fixed inset-0`, vh and dvh all keep measuring the layout
// viewport, so the lower part of the panel would sit behind the keyboard. The
// backdrop pads its bottom in by the covered height and the panel lays out in
// what is left; the dim layer still covers the page. Height is all this
// follows: the page itself is held in place by the scroll lock (dialogStore),
// so the visible area always starts at the top of the backdrop.
const keyboardInset = ref(0)
const syncKeyboardInset = () => {
  const viewport = window.visualViewport
  const layoutHeight = backdrop.value?.offsetHeight
  // Pinch zoom shrinks the visual viewport too; follow it only at 1:1.
  const isZoomed = !!viewport && Math.abs(viewport.scale - 1) > 0.01
  keyboardInset.value =
    viewport && layoutHeight && !isZoomed
      ? Math.max(0, Math.round(layoutHeight - viewport.height))
      : 0
}
// Keyboard in or out, rotation.
useEventListener(
  () => (isOpen.value ? window.visualViewport : null),
  'resize',
  syncKeyboardInset,
)
// The panel just changed height under the user's caret: keep the field being
// typed in on screen, as a browser does when the keyboard resizes the page.
watch(
  keyboardInset,
  () => {
    const active = document.activeElement
    if (active && body.value?.contains(active))
      active.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

let opener: HTMLElement | null = null

watch(
  isOpen,
  async open => {
    syncAreaHidden(open)
    if (open) {
      opener = document.activeElement as HTMLElement | null
      await nextTick()
      // A keyboard may already be up, e.g. a picker opened from a focused field.
      syncKeyboardInset()
      // First control in the content, else the panel: never the close button
      // or a footer action, so Enter can't confirm a destructive step.
      const first = props.autofocus ? focusables(body.value)[0] : undefined
      ;(first ?? panel.value)?.focus()
    } else if (opener) {
      // After the tick the background is no longer inert, so it can take focus.
      const target = opener
      // Read now: the ref is null after the tick while the panel still leaves.
      const own = panel.value
      opener = null
      await nextTick()
      // A modal that opened in the same tick (a swap) already took focus.
      const holder = document.activeElement?.closest('[role="dialog"]')
      if (holder && holder !== own) return
      target.focus()
    }
  },
  { immediate: true },
)

// Torn down while still open (a parent v-if flips, e.g. the wallet is
// removed): the watcher never runs a closing pass, so release the lock here
// or the whole app stays non-interactive (MEW-2094).
onBeforeUnmount(() => syncAreaHidden(false))
</script>
