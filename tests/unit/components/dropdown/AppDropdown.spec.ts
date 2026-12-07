import { describe, it, expect, afterEach, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AppDropdown from '@/components/dropdown/AppDropdown.vue'
import AppMenuList from '@/components/menu_list/AppMenuList.vue'
import AppCell from '@/components/cell/AppCell.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { common: { search: 'Search', clear_icon: 'Clear' } } },
})

const TITLES = ['Ethereum', 'Base', 'Polygon']

const mountDropdown = (
  props: Record<string, unknown> = {},
  slots: Record<string, unknown> = {},
) =>
  mount(AppDropdown, {
    props: { title: 'Network', ...props },
    slots: {
      default: () =>
        TITLES.map(title =>
          h(AppCell, {
            key: title,
            size: 'small',
            inset: true,
            role: 'option',
            title,
          }),
        ),
      ...slots,
    },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })

const trigger = (wrapper: ReturnType<typeof mountDropdown>) =>
  wrapper.get('[data-testid="dropdown-trigger"]')

const openMenu = async (wrapper: ReturnType<typeof mountDropdown>) => {
  await trigger(wrapper).trigger('click')
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('AppDropdown — design-library Dropdown (MEW-2468)', () => {
  it('starts closed: no menu, collapsed trigger that announces a listbox', () => {
    const wrapper = mountDropdown()
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
    expect(trigger(wrapper).attributes()).toMatchObject({
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
    })
    expect(trigger(wrapper).attributes('aria-controls')).toBeUndefined()
  })

  it('opens on click with the menu wired to the trigger', async () => {
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    const list = wrapper.get('[data-testid="menu-list-rows"]')
    expect(trigger(wrapper).attributes('aria-expanded')).toBe('true')
    expect(trigger(wrapper).attributes('aria-controls')).toBe(
      list.attributes('id'),
    )
    expect(list.attributes('aria-labelledby')).toBe(
      trigger(wrapper).attributes('id'),
    )
    expect(wrapper.emitted('update:open')?.[0]).toEqual([true])
    expect(wrapper.find('.rotate-180').exists()).toBe(true)
  })

  it('moves focus to the first row on open, or to the search field when searchable', async () => {
    const plain = mountDropdown()
    await openMenu(plain)
    expect(document.activeElement).toBe(plain.find('[role="option"]').element)
    plain.unmount()

    const searchable = mountDropdown({ searchable: true })
    await openMenu(searchable)
    expect(document.activeElement).toBe(searchable.get('input').element)
  })

  it('leaves focus on the trigger when opened with the pointer', async () => {
    const wrapper = mountDropdown({ searchable: true })
    ;(trigger(wrapper).element as HTMLButtonElement).focus()
    // A pointer click counts ≥ 1 (Test Utils can't set `detail` itself).
    trigger(wrapper).element.dispatchEvent(
      new MouseEvent('click', { bubbles: true, detail: 1 }),
    )
    await flushPromises()
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(true)
    expect(document.activeElement).toBe(trigger(wrapper).element)
  })

  it('opens with ↓ on the trigger', async () => {
    const wrapper = mountDropdown()
    await trigger(wrapper).trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('[role="option"]').element)
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    await wrapper.find('[role="option"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
    expect(document.activeElement).toBe(trigger(wrapper).element)
  })

  it('closes when focus leaves the dropdown', async () => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    await wrapper
      .find('[role="option"]')
      .trigger('focusout', { relatedTarget: outside })
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
  })

  it('closes on a click outside without taking focus back', async () => {
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    document.body.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true }),
    )
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
    expect(document.activeElement).not.toBe(trigger(wrapper).element)
  })

  it('closes once a row is picked by click or keyboard, unless closeOnSelect is off', async () => {
    const byClick = mountDropdown()
    await openMenu(byClick)
    await byClick.find('[role="option"]').trigger('click')
    expect(byClick.findComponent(AppMenuList).exists()).toBe(false)
    byClick.unmount()

    const byEnter = mountDropdown()
    await openMenu(byEnter)
    await byEnter.find('[role="option"]').trigger('keydown', { key: 'Enter' })
    expect(byEnter.findComponent(AppMenuList).exists()).toBe(false)
    byEnter.unmount()

    const stays = mountDropdown({ closeOnSelect: false })
    await openMenu(stays)
    await stays.find('[role="option"]').trigger('click')
    expect(stays.findComponent(AppMenuList).exists()).toBe(true)
  })

  it('hands the default slot a close function', async () => {
    const wrapper = mountDropdown(
      { closeOnSelect: false },
      {
        default: ({ close }: { close: () => void }) =>
          h('button', { 'data-test': 'done', onClick: close }),
      },
    )
    await openMenu(wrapper)
    await wrapper.get('[data-test="done"]').trigger('click')
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
  })

  it('stays open while v-model:open is controlled and the parent keeps it open', async () => {
    const wrapper = mountDropdown({ open: true, 'onUpdate:open': () => {} })
    await trigger(wrapper).trigger('click')
    expect(wrapper.emitted('update:open')?.[0]).toEqual([false])
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(true)
  })

  it('does not open while disabled', async () => {
    const wrapper = mountDropdown({ disabled: true })
    expect(trigger(wrapper).attributes('disabled')).toBeDefined()
    await trigger(wrapper).trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.findComponent(AppMenuList).exists()).toBe(false)
  })

  it('draws a bare text trigger without the pill, opening the S menu', async () => {
    const bare = mountDropdown({ bare: true }, { suffix: '<i />' })
    const classes = trigger(bare).classes()
    expect(classes).not.toContain('rounded-full')
    expect(classes.some(c => c.startsWith('bg-background'))).toBe(false)
    expect(trigger(bare).text()).toBe('Network')
    expect(bare.find('[data-testid="dropdown-suffix"]').exists()).toBe(false)
    expect(trigger(bare).find('svg').classes()).toContain('size-[18px]')

    await openMenu(bare)
    expect(bare.getComponent(AppMenuList).classes()).toContain('w-60')
  })

  it('draws the trigger slot in place of title and chevron, named by the title', async () => {
    const icon = mountDropdown(
      { menuAlign: 'end' },
      { trigger: '<span data-testid="icon">+</span>' },
    )
    expect(trigger(icon).find('[data-testid="icon"]').exists()).toBe(true)
    expect(trigger(icon).find('svg').exists()).toBe(false)
    expect(trigger(icon).attributes('aria-label')).toBe('Network')
    expect(trigger(icon).text()).toBe('+')

    await openMenu(icon)
    expect(icon.getComponent(AppMenuList).classes()).toContain('w-60')
    expect(icon.getComponent(AppMenuList).classes()).toContain('right-0')
  })

  it('draws no resting border on any trigger and the suffix only at M', () => {
    const mDefault = mountDropdown({}, { suffix: '<i />' })
    expect(mDefault.find('[data-testid="dropdown-suffix"]').exists()).toBe(true)

    const mAlternative = mountDropdown({ surface: 'alternative' })

    const small = mountDropdown({ size: 's' }, { suffix: '<i />' })
    expect(trigger(small).classes()).toContain('rounded-full')
    expect(small.find('[data-testid="dropdown-suffix"]').exists()).toBe(false)

    for (const w of [mDefault, mAlternative, small])
      expect(trigger(w).classes()).not.toContain('ring-border-default')
  })

  it('draws the 0.5px border/default hairline only when bordered', () => {
    const bordered = mountDropdown({ bordered: true })
    expect(trigger(bordered).classes()).toEqual(
      expect.arrayContaining([
        'ring-[0.5px]',
        'ring-inset',
        'ring-border-default',
      ]),
    )
    expect(trigger(mountDropdown()).classes()).not.toContain('ring-[0.5px]')
  })

  it('lets the M suffix share the row with the title, right-aligned', () => {
    const wrapper = mountDropdown({}, { suffix: '<b>Best value</b>' })
    const suffix = wrapper.get('[data-testid="dropdown-suffix"]')
    expect(suffix.classes()).toEqual(
      expect.arrayContaining(['flex-1', 'justify-end']),
    )
    expect(suffix.classes()).not.toContain('w-10')
  })

  it('renders the title slot in place of the title text at both sizes', () => {
    for (const size of ['m', 's']) {
      const wrapper = mountDropdown(
        { size },
        { title: '<b data-test="rich-title">≈ $0.26</b>' },
      )
      expect(trigger(wrapper).find('[data-test="rich-title"]').exists()).toBe(
        true,
      )
      expect(trigger(wrapper).text()).not.toContain('Network')
    }
  })

  it('opens the menu at the trigger width for M and at 240px for S', async () => {
    const medium = mountDropdown()
    await openMenu(medium)
    expect(medium.getComponent(AppMenuList).classes()).toContain('right-0')
    medium.unmount()

    const small = mountDropdown({ size: 's' })
    await openMenu(small)
    expect(small.getComponent(AppMenuList).classes()).toContain('w-60')
  })

  it('lines an S menu up with the trigger end when asked', async () => {
    const start = mountDropdown({ size: 's' })
    await openMenu(start)
    expect(start.getComponent(AppMenuList).classes()).toContain('left-0')

    const end = mountDropdown({ size: 's', menuAlign: 'end' })
    await openMenu(end)
    const classes = end.getComponent(AppMenuList).classes()
    expect(classes).toEqual(expect.arrayContaining(['right-0', 'w-60']))
    expect(classes).not.toContain('left-0')
  })

  it('scrolls the opened menu into view inside a clipping container', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    await nextTick()
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  })

  it('forwards the search query both ways', async () => {
    const wrapper = mountDropdown({ searchable: true })
    await openMenu(wrapper)
    await wrapper.get('input').setValue('ba')
    expect(wrapper.emitted('update:search')?.[0]).toEqual(['ba'])
  })

  it('opens above the trigger when the menu does not fit below', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 900,
      bottom: 952,
    } as DOMRect)
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(960)
    // jsdom lays nothing out; give the panel its Figma height.
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(208)
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    expect(wrapper.getComponent(AppMenuList).classes()).toContain('bottom-full')
  })

  it('opens above when a clipping ancestor (e.g. a modal body) cuts it off below', async () => {
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    document.body.appendChild(scroller)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        // The viewport has room below; the scrolling body ends 100px lower.
        return (
          this === scroller
            ? { top: 0, bottom: 552 }
            : { top: 400, bottom: 452 }
        ) as DOMRect
      },
    )
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(208)
    const wrapper = mount(AppDropdown, {
      props: { title: 'Network fee' },
      slots: {
        default: () =>
          h(AppCell, {
            size: 'small',
            inset: true,
            role: 'option',
            title: 'Economy',
          }),
      },
      global: { plugins: [i18n] },
      attachTo: scroller,
    })
    await openMenu(wrapper as ReturnType<typeof mountDropdown>)
    expect(wrapper.getComponent(AppMenuList).classes()).toContain('bottom-full')
  })

  it('stays below when it would fit above only outside the clipping ancestor', async () => {
    const scroller = document.createElement('div')
    scroller.style.overflowY = 'auto'
    document.body.appendChild(scroller)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        // Below: 352 + 4 + 208 > 552. Above: 300 - 4 - 208 = 88 fits the
        // viewport but not the scroller, which starts at 200.
        return (
          this === scroller
            ? { top: 200, bottom: 552 }
            : { top: 300, bottom: 352 }
        ) as DOMRect
      },
    )
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(208)
    const wrapper = mount(AppDropdown, {
      props: { title: 'Network fee' },
      slots: {
        default: () =>
          h(AppCell, {
            size: 'small',
            inset: true,
            role: 'option',
            title: 'Economy',
          }),
      },
      global: { plugins: [i18n] },
      attachTo: scroller,
    })
    await openMenu(wrapper as ReturnType<typeof mountDropdown>)
    expect(wrapper.getComponent(AppMenuList).classes()).toContain('top-full')
  })

  it('opens below when there is room', async () => {
    const wrapper = mountDropdown()
    await openMenu(wrapper)
    expect(wrapper.getComponent(AppMenuList).classes()).toContain('top-full')
  })
})
