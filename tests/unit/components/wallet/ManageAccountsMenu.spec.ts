import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import ManageAccountsMenu from '@/components/core_layouts/wallet/ManageAccountsMenu.vue'

interface FactoryProps {
  kind?: 'signing' | 'watchOnly'
  isActive?: boolean
  canViewPhrase?: boolean
  canViewKey?: boolean
  toggle?: () => void
}

const factory = (props: FactoryProps = {}) =>
  mount(ManageAccountsMenu, {
    props: {
      kind: props.kind ?? 'signing',
      isActive: props.isActive ?? false,
      canViewPhrase: props.canViewPhrase,
      canViewKey: props.canViewKey,
      toggle: props.toggle,
    },
    global: { mocks: { $t: (k: string) => k } },
  })

describe('ManageAccountsMenu', () => {
  it('always shows rename / copy / refresh / explorer / remove', () => {
    const w = factory()
    expect(w.find('[data-test="menu-rename"]').exists()).toBe(true)
    expect(w.find('[data-test="menu-copy"]').exists()).toBe(true)
    expect(w.find('[data-test="menu-refresh"]').exists()).toBe(true)
    expect(w.find('[data-test="menu-explorer"]').exists()).toBe(true)
    expect(w.find('[data-test="menu-remove"]').exists()).toBe(true)
  })

  it('always shows "Open Paper wallet" (available for every address)', () => {
    expect(factory({ isActive: true }).find('[data-test="menu-paper"]').exists()).toBe(true)
    expect(factory({ isActive: false }).find('[data-test="menu-paper"]').exists()).toBe(true)
  })

  it('shows "Disconnect" only for signing (connected) accounts, not watch-only', () => {
    expect(factory({ kind: 'signing' }).find('[data-test="menu-disconnect"]').exists()).toBe(true)
    expect(factory({ kind: 'watchOnly' }).find('[data-test="menu-disconnect"]').exists()).toBe(false)
  })

  it('emits the matching action and closes the menu for non-destructive items', async () => {
    const toggle = vi.fn()
    const w = factory({ isActive: true, toggle })
    await w.get('[data-test="menu-rename"]').trigger('click')
    await w.get('[data-test="menu-copy"]').trigger('click')
    await w.get('[data-test="menu-refresh"]').trigger('click')
    await w.get('[data-test="menu-paper"]').trigger('click')
    await w.get('[data-test="menu-explorer"]').trigger('click')
    await w.get('[data-test="menu-disconnect"]').trigger('click')
    expect(w.emitted('rename')).toHaveLength(1)
    expect(w.emitted('copy')).toHaveLength(1)
    expect(w.emitted('refresh')).toHaveLength(1)
    expect(w.emitted('paper')).toHaveLength(1)
    expect(w.emitted('explorer')).toHaveLength(1)
    expect(w.emitted('disconnect')).toHaveLength(1)
    expect(toggle).toHaveBeenCalledTimes(6)
  })

  // The parent says which account that is: the connected Privy wallet.
  it('shows "View Recovery Phrase" only to an account that can view its phrase', () => {
    expect(factory().find('[data-test="menu-phrase"]').exists()).toBe(false)
    expect(factory({ canViewPhrase: false }).find('[data-test="menu-phrase"]').exists()).toBe(false)

    const item = factory({ canViewPhrase: true }).get('[data-test="menu-phrase"]')
    expect(item.text()).toBe('multi_address.menu.recovery_phrase')
  })

  // The parent says which account that is: the connected Privy Bitcoin wallet.
  it('shows "View Private Key" only to an account that can view its key', () => {
    expect(factory().find('[data-test="menu-key"]').exists()).toBe(false)
    expect(factory({ canViewPhrase: true }).find('[data-test="menu-key"]').exists()).toBe(false)

    const item = factory({ canViewKey: true }).get('[data-test="menu-key"]')
    expect(item.text()).toBe('multi_address.menu.private_key')
  })

  // The phrase restores the Bitcoin wallet too, so its account has both.
  it('shows both to an account that can view its phrase and its key, each under its own name', () => {
    const w = factory({ canViewPhrase: true, canViewKey: true })

    expect(w.get('[data-test="menu-phrase"]').text()).toBe('multi_address.menu.recovery_phrase')
    expect(w.get('[data-test="menu-key"]').text()).toBe('multi_address.menu.private_key')
  })

  it('shows the key alone to an account that can only view its key', () => {
    const w = factory({ canViewKey: true })

    expect(w.find('[data-test="menu-phrase"]').exists()).toBe(false)
    expect(w.find('[data-test="menu-key"]').exists()).toBe(true)
  })

  it('emits key, not phrase, and closes the menu on "View Private Key"', async () => {
    const toggle = vi.fn()
    const w = factory({ canViewPhrase: true, canViewKey: true, toggle })
    await w.get('[data-test="menu-key"]').trigger('click')
    expect(w.emitted('key')).toHaveLength(1)
    expect(w.emitted('phrase')).toBeUndefined()
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('emits phrase and closes the menu on "View Recovery Phrase"', async () => {
    const toggle = vi.fn()
    const w = factory({ canViewPhrase: true, toggle })
    await w.get('[data-test="menu-phrase"]').trigger('click')
    expect(w.emitted('phrase')).toHaveLength(1)
    expect(toggle).toHaveBeenCalledTimes(1)
  })

  it('emits remove and closes the menu (confirmation lives in a modal)', async () => {
    const toggle = vi.fn()
    const w = factory({ toggle })
    await w.get('[data-test="menu-remove"]').trigger('click')
    expect(w.emitted('remove')).toHaveLength(1)
    expect(toggle).toHaveBeenCalledTimes(1)
  })
})
