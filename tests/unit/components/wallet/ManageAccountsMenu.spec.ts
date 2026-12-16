import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import ManageAccountsMenu from '@/components/core_layouts/wallet/ManageAccountsMenu.vue'

interface FactoryProps {
  kind?: 'signing' | 'watchOnly'
  isActive?: boolean
  canViewPhrase?: boolean
  exportNetwork?: 'ethereum' | 'bitcoin'
  toggle?: () => void
}

const factory = (props: FactoryProps = {}) =>
  mount(ManageAccountsMenu, {
    props: {
      kind: props.kind ?? 'signing',
      isActive: props.isActive ?? false,
      canViewPhrase: props.canViewPhrase,
      exportNetwork: props.exportNetwork,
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

  // A Bitcoin wallet has no phrase of its own: its secret is a private key.
  it('says "View Private Key" for a Bitcoin account, and "View Recovery Phrase" for an Ethereum one', () => {
    const label = (exportNetwork: 'ethereum' | 'bitcoin') =>
      factory({ canViewPhrase: true, exportNetwork }).get('[data-test="menu-phrase"]').text()

    expect(label('bitcoin')).toBe('multi_address.menu.private_key')
    expect(label('ethereum')).toBe('multi_address.menu.recovery_phrase')
  })

  it('offers no private key either to an account that cannot view its secret', () => {
    expect(factory({ exportNetwork: 'bitcoin' }).find('[data-test="menu-phrase"]').exists()).toBe(false)
  })

  it('emits phrase on "View Private Key" too', async () => {
    const w = factory({ canViewPhrase: true, exportNetwork: 'bitcoin' })
    await w.get('[data-test="menu-phrase"]').trigger('click')
    expect(w.emitted('phrase')).toHaveLength(1)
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
