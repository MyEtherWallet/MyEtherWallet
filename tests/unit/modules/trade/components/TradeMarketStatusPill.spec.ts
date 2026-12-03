import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import i18n from '@/i18n'
import TradeMarketStatusPill from '@/modules/trade/components/TradeMarketStatusPill.vue'
import TradeMarketStatusPopover from '@/modules/trade/components/TradeMarketStatusPopover.vue'

const mountPill = (props: Record<string, unknown> = {}) =>
  mount(TradeMarketStatusPill, {
    props: { status: 'regular', untilText: 'Until 3:59 PM', ...props },
    global: { plugins: [i18n] },
  })

describe('TradeMarketStatusPill', () => {
  it('renders the open state in green without the limited note', () => {
    const pill = mountPill()
    expect(pill.text()).toContain('Regular market')
    expect(pill.find('p').classes()).toContain('text-text-success')
    expect(pill.text()).not.toContain('Market limited')
  })

  it.each(['premarket', 'postmarket', 'overnight', 'weekend'])(
    'renders %s in orange with the limited note',
    status => {
      const pill = mountPill({ status })
      expect(pill.find('p').classes()).toContain('text-text-warning')
      expect(pill.text()).toContain('Market limited')
    },
  )

  it('renders paused in the subtle color without the limited note', () => {
    const pill = mountPill({ status: 'paused' })
    expect(pill.text()).toContain('Market paused')
    expect(pill.find('p').classes()).toContain('text-text-subtle')
    expect(pill.text()).not.toContain('Market limited')
  })

  it('shows the until text on the right', () => {
    expect(mountPill({ untilText: 'Until 8:59 PM' }).text()).toContain(
      'Until 8:59 PM',
    )
  })

  it('toggles the info popover from a single pill-wide button', async () => {
    const pill = mountPill()
    // One control for the whole pill: the info icon is no longer its own button.
    expect(pill.findAll('button')).toHaveLength(1)
    const toggle = pill.find('button')
    expect(toggle.classes()).toEqual(
      expect.arrayContaining(['absolute', 'inset-0']),
    )
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(pill.findComponent(TradeMarketStatusPopover).exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(pill.findComponent(TradeMarketStatusPopover).exists()).toBe(true)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(pill.findComponent(TradeMarketStatusPopover).exists()).toBe(false)
  })

  describe('hover', () => {
    afterEach(() => vi.useRealTimers())

    it('opens on hover and closes shortly after the pointer leaves', async () => {
      vi.useFakeTimers()
      const pill = mountPill()
      const popover = () => pill.findComponent(TradeMarketStatusPopover)

      await pill.trigger('mouseenter')
      expect(popover().exists()).toBe(true)

      await pill.trigger('mouseleave')
      // Grace period to cross the gap into the popover.
      expect(popover().exists()).toBe(true)
      await vi.advanceTimersByTimeAsync(200)
      expect(popover().exists()).toBe(false)
    })

    it('stays open when the pointer comes back before the close delay', async () => {
      vi.useFakeTimers()
      const pill = mountPill()
      await pill.trigger('mouseenter')
      await pill.trigger('mouseleave')
      await pill.trigger('mouseenter')
      await vi.advanceTimersByTimeAsync(200)
      expect(pill.findComponent(TradeMarketStatusPopover).exists()).toBe(true)
    })

    it('a click pins it open past mouseleave; a second click closes it', async () => {
      vi.useFakeTimers()
      const pill = mountPill()
      const popover = () => pill.findComponent(TradeMarketStatusPopover)

      await pill.trigger('mouseenter')
      await pill.find('button').trigger('click')
      await pill.trigger('mouseleave')
      await vi.advanceTimersByTimeAsync(200)
      expect(popover().exists()).toBe(true)

      await pill.find('button').trigger('click')
      expect(popover().exists()).toBe(false)
    })
  })

  it('passes the pill as the popover boundary', async () => {
    const pill = mountPill()
    await pill.find('button').trigger('click')
    expect(pill.findComponent(TradeMarketStatusPopover).props('boundary')).toBe(
      pill.element,
    )
  })
})
