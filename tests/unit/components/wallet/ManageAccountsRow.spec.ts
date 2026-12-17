import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('@/modules/access/common/walletConfigs', () => ({
  WalletConfigType: {
    SOFTWARE: 'software',
    HARDWARE: 'hardware',
    EXTENSION: 'extension',
  },
}))

import ManageAccountsRow from '@/components/core_layouts/wallet/ManageAccountsRow.vue'
import { truncateAddress } from '@/utils/filters'
import type { SavedAccount } from '@/stores/saved_accounts/savedAccountsLogic'
import { WalletConfigType } from '@/modules/access/common/walletConfigs'
import { WalletType } from '@/providers/types'

const stubs = {
  AppPopUpMenu: {
    name: 'AppPopUpMenu',
    template: '<div><slot name="menu-button" :toggleMenu="() => {}" /><slot name="menu-content" :toggleMenu="() => {}" /></div>',
  },
  AppBlockie: true,
  IconWatchOnly: true,
}

const acc = (over: Partial<SavedAccount> = {}): SavedAccount => ({
  id: 'EVM:0x1', address: '0xAbC0000000000000000000000000000000000001',
  chainType: 'EVM', kind: over.kind ?? 'signing',
  walletConfigType: WalletConfigType.SOFTWARE, providerType: WalletType.INJECTED,
  walletName: 'Enkrypt', addressName: over.addressName ?? 'Address 1',
  icon: '', ...over,
})

interface FactoryProps {
  account?: Partial<SavedAccount>
  isActive?: boolean
  balance?: { usdValue: number; tokenCount: number }
  canViewPhrase?: boolean
  canViewKey?: boolean
}

const factory = (props: FactoryProps = {}) =>
  mount(ManageAccountsRow, {
    props: {
      account: acc(props.account),
      isActive: props.isActive ?? false,
      balance: props.balance,
      canViewPhrase: props.canViewPhrase,
      canViewKey: props.canViewKey,
    },
    global: { stubs, mocks: { $t: (k: string) => k } },
  })

describe('ManageAccountsRow', () => {
  it('shows the addressName as the primary label', () => {
    expect(factory().text()).toContain('Address 1')
  })

  it('shows the wallet name always; the truncated address only for a custom label', () => {
    const address = '0xAbC0000000000000000000000000000000000001'
    const truncated = truncateAddress(address, 6, 4)
    // Default label (== truncated address): wallet name only, no bullet/address repeat
    const dflt = factory({ account: { address, addressName: truncated } })
    expect(dflt.text()).toContain('Enkrypt')
    expect(dflt.text()).not.toContain('•')
    // Custom label: shows "<address> • <wallet>"
    const custom = factory({ account: { address, addressName: 'Savings' } })
    expect(custom.text()).toContain('•')
    expect(custom.text()).toContain(truncated)
    expect(custom.text()).toContain('Enkrypt')
  })

  it('no longer renders a selected check badge (removed per QA)', () => {
    expect(
      factory({ isActive: true, account: { kind: 'signing' } })
        .find('[data-test="badge"]').exists(),
    ).toBe(false)
  })

  it('shows the connected dot for signing rows and hides it for watch-only', () => {
    expect(
      factory({ account: { kind: 'signing' } }).find('[data-test="row-connected"]').exists(),
    ).toBe(true)
    expect(
      factory({ account: { kind: 'watchOnly' } }).find('[data-test="row-connected"]').exists(),
    ).toBe(false)
  })

  it('rings the avatar only when active AND connected (signing)', () => {
    // active + connected → ring
    expect(
      factory({ isActive: true, account: { kind: 'signing' } }).find('.ring-2').exists(),
    ).toBe(true)
    // active watch-only is not connected → no ring
    expect(
      factory({ isActive: true, account: { kind: 'watchOnly' } }).find('.ring-2').exists(),
    ).toBe(false)
    // saved but not active → no ring
    expect(
      factory({ isActive: false, account: { kind: 'signing' } }).find('.ring-2').exists(),
    ).toBe(false)
  })

  it('emits select when the row body is clicked', async () => {
    const w = factory()
    await w.get('[data-test="row-body"]').trigger('click')
    expect(w.emitted('select')).toHaveLength(1)
  })

  it('shows "Open Paper wallet" on every row', () => {
    expect(factory({ isActive: true }).find('[data-test="menu-paper"]').exists()).toBe(true)
    expect(factory({ isActive: false }).find('[data-test="menu-paper"]').exists()).toBe(true)
  })

  it('emits a rename request from the menu (rename happens in a modal)', async () => {
    const w = factory()
    await w.get('[data-test="menu-rename"]').trigger('click')
    expect(w.emitted('rename')).toHaveLength(1)
    expect(w.emitted('rename')![0]).toEqual([])
  })

  it('emits delete when Remove is clicked (confirmation happens in a modal)', async () => {
    const w = factory()
    await w.get('[data-test="menu-remove"]').trigger('click')
    expect(w.emitted('delete')).toHaveLength(1)
  })

  it('shows Disconnect only for a signing (connected) row and emits disconnect', async () => {
    expect(factory({ account: { kind: 'watchOnly' } }).find('[data-test="menu-disconnect"]').exists()).toBe(false)
    const w = factory({ account: { kind: 'signing' }, isActive: true })
    expect(w.find('[data-test="menu-disconnect"]').exists()).toBe(true)
    await w.get('[data-test="menu-disconnect"]').trigger('click')
    expect(w.emitted('disconnect')).toHaveLength(1)
  })

  it('offers "View Recovery Phrase" only when told the account can view its phrase, and emits phrase', async () => {
    expect(factory().find('[data-test="menu-phrase"]').exists()).toBe(false)
    const w = factory({ canViewPhrase: true })
    await w.get('[data-test="menu-phrase"]').trigger('click')
    expect(w.emitted('phrase')).toHaveLength(1)
  })

  it('offers "View Private Key" only when told the account can view its key, and emits key', async () => {
    expect(factory().find('[data-test="menu-key"]').exists()).toBe(false)
    expect(factory({ canViewPhrase: true }).find('[data-test="menu-key"]').exists()).toBe(false)
    const w = factory({ canViewKey: true })
    await w.get('[data-test="menu-key"]').trigger('click')
    expect(w.emitted('key')).toHaveLength(1)
    expect(w.emitted('phrase')).toBeUndefined()
  })

  // What the menu offers is the parent's word, not read off the address: a
  // Bitcoin account can view the phrase too, which restores its wallet.
  it('offers the phrase to a Bitcoin account that can view it', () => {
    const bitcoin = { address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', chainType: 'BITCOIN' as const }
    const w = factory({ account: bitcoin, canViewPhrase: true, canViewKey: true })

    expect(w.get('[data-test="menu-phrase"]').text()).toBe('multi_address.menu.recovery_phrase')
    expect(w.get('[data-test="menu-key"]').text()).toBe('multi_address.menu.private_key')
  })

  it('emits copy / refresh / explorer from the menu', async () => {
    const w = factory()
    await w.get('[data-test="menu-copy"]').trigger('click')
    await w.get('[data-test="menu-refresh"]').trigger('click')
    await w.get('[data-test="menu-explorer"]').trigger('click')
    expect(w.emitted('copy')).toHaveLength(1)
    expect(w.emitted('refresh')).toHaveLength(1)
    expect(w.emitted('explorer')).toHaveLength(1)
  })

  it('reports not-visible on unmount so a collapsed group stops being polled', () => {
    const w = factory()
    w.unmount()
    expect(w.emitted('visibility-change')?.at(-1)).toEqual([false])
  })

  it('survives an in-page translator rewriting the balance cell — APP-MEW-WEB-1QC', async () => {
    // Browser translators swap the "$12.34" text for their own <font> nodes,
    // detaching what Vue holds. A balance refresh then swapped skeleton <-> amount
    // and Vue walked the detached nodes into null (`nextSibling` of null).
    const errors: unknown[] = []
    const w = mount(ManageAccountsRow, {
      attachTo: document.body,
      props: {
        account: acc(),
        isActive: true,
        balance: { usdValue: 12.34, tokenCount: 1 },
        balanceLoading: false,
      },
      global: {
        stubs,
        mocks: { $t: (k: string) => k },
        config: { errorHandler: err => void errors.push(err) },
      },
    })
    const cell = w.get('.text-right').element
    // Amounts have nothing to translate; this keeps translators off the cell
    expect(cell.getAttribute('translate')).toBe('no')
    const font = document.createElement('font')
    font.textContent = '$12.34'
    cell.replaceChildren(font)

    await w.setProps({ balanceLoading: true })
    await w.setProps({ balanceLoading: false })

    expect(errors.map(e => (e as Error).message)).toEqual([])
    w.unmount()
  })
})
