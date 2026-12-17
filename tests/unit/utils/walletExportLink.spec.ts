import { describe, expect, it } from 'vitest'
import {
  exportNetworkOf,
  exportedWalletIn,
  walletExportLink,
} from '@/utils/walletExportLink'

const ETHEREUM = '0x1111111111111111111111111111111111111111'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

describe('the link to the wallet export page', () => {
  it.each([ETHEREUM, BITCOIN])('names the wallet it is opened for: %s', a => {
    expect(walletExportLink(a)).toBe(`/wallet-export.html#for=${a}`)
  })

  // After the "#", which the browser keeps to itself: the address is not sent
  // to the server with the request for the page.
  it('carries the address where it is not sent to the server', () => {
    const link = new URL(walletExportLink(ETHEREUM), 'https://app.example')

    expect(link.search).toBe('')
    expect(link.hash).toBe(`#for=${ETHEREUM}`)
  })

  it.each([undefined, null, '', 'not an address', '<script>', 'a b'])(
    'is the plain page for what is no address: %s',
    address => {
      expect(walletExportLink(address)).toBe('/wallet-export.html')
    },
  )

  it.each([ETHEREUM, BITCOIN])('is read back by the page: %s', address => {
    const { hash } = new URL(walletExportLink(address), 'https://app.example')

    expect(exportedWalletIn(hash)).toBe(address)
  })

  it.each([
    '',
    '#',
    '#for=',
    '#for=short',
    '#for=<img src=x onerror=alert(1)>',
    `#for=${'a'.repeat(200)}`,
    `#other=${ETHEREUM}`,
  ])('reads no wallet from %s', hash => {
    expect(exportedWalletIn(hash)).toBeNull()
  })

  // An account has a wallet on each network: the page gives the recovery
  // phrase for the Ethereum one and a private key for the Bitcoin one.
  // Settings and the page both tell them apart by the address, so they agree.
  describe('the network of the wallet that is exported', () => {
    it.each([ETHEREUM, ETHEREUM.toUpperCase().replace('0X', '0x'), '0X1'])(
      'is Ethereum for %s',
      address => {
        expect(exportNetworkOf(address)).toBe('ethereum')
      },
    )

    it.each([
      BITCOIN,
      BITCOIN.toUpperCase(),
      '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
      '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
    ])('is Bitcoin for %s', address => {
      expect(exportNetworkOf(address)).toBe('bitcoin')
    })

    // The page opened by its address alone exports the recovery phrase.
    it.each([null, undefined, ''])('is Ethereum for no wallet: %s', address => {
      expect(exportNetworkOf(address)).toBe('ethereum')
    })
  })
})
