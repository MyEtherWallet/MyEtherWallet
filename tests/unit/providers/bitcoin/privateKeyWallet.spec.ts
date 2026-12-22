// @vitest-environment node
// Node, not jsdom: under jsdom a Node Buffer is not an instance of the page's
// Uint8Array, and the secp256k1 library refuses every key it is handed.
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/stores/chainsStore', () => ({
  useChainsStore: () => ({ selectedChain: { name: 'BITCOIN' } }),
}))
vi.mock('pinia', async orig => ({
  ...(await orig<typeof import('pinia')>()),
  storeToRefs: (store: { selectedChain: unknown }) => ({
    selectedChain: { value: store.selectedChain },
  }),
}))
vi.mock('@/mew_api/fetchWithRetry', () => ({ fetchWithRetry: vi.fn() }))

import { Psbt, payments } from 'bitcoinjs-lib'
import { ECPairFactory } from 'ecpair'
import * as tinysecp from 'tiny-secp256k1'
import * as bitcoinMessage from 'bitcoinjs-message'
import { toHex } from 'viem'
import BitcoinPrivateKeyWallet from '@/providers/bitcoin/privateKeyWallet'
import { INFO_MAP } from '@/providers/common/btcInfo'
import { WalletType, type HexPrefixedString } from '@/providers/types'

const NETWORK = INFO_MAP.BITCOIN.network

// The private key 1: its public key and native segwit address are the
// published BIP-173 examples.
const PRIVATE_KEY = Buffer.from(`${'00'.repeat(31)}01`, 'hex')
const PUBLIC_KEY =
  '0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

const keyPair = ECPairFactory(tinysecp).fromPrivateKey(PRIVATE_KEY, {
  network: NETWORK,
})

const unsignedPsbt = (): Psbt => {
  const psbt = new Psbt({ network: NETWORK })
  psbt.addInput({
    hash: 'aa'.repeat(32),
    index: 0,
    witnessUtxo: {
      script: payments.p2wpkh({ pubkey: keyPair.publicKey, network: NETWORK })
        .output!,
      value: 50_000,
    },
  })
  psbt.addOutput({ address: ADDRESS, value: 40_000 })
  return psbt
}

describe('BitcoinPrivateKeyWallet', () => {
  it('derives the native segwit address and public key of its key', async () => {
    const wallet = new BitcoinPrivateKeyWallet('BITCOIN', {
      privateKey: PRIVATE_KEY,
    })

    expect(await wallet.getAddress()).toBe(ADDRESS)
    expect(await wallet.getPublicKey()).toBe(PUBLIC_KEY)
  })

  it('is a private key wallet unless told another type', () => {
    const wallet = new BitcoinPrivateKeyWallet('BITCOIN', {
      privateKey: PRIVATE_KEY,
    })
    const fromMnemonic = new BitcoinPrivateKeyWallet(
      'BITCOIN',
      { privateKey: PRIVATE_KEY },
      WalletType.MNEMONIC,
    )

    expect(wallet.getWalletType()).toBe(WalletType.PRIVATE_KEY)
    expect(fromMnemonic.getWalletType()).toBe(WalletType.MNEMONIC)
  })

  it('signs a transaction as the key itself would', async () => {
    const wallet = new BitcoinPrivateKeyWallet('BITCOIN', {
      privateKey: PRIVATE_KEY,
    })
    const expected = unsignedPsbt().signAllInputs(keyPair).finalizeAllInputs()

    // The API hands the unsigned transaction over as bare hex.
    const { signed } = await wallet.SignTransaction(
      unsignedPsbt().toHex() as HexPrefixedString,
    )

    expect(signed).toBe(`0x${expected.extractTransaction(false).toHex()}`)
  })

  it('signs a message its address verifies', async () => {
    const wallet = new BitcoinPrivateKeyWallet('BITCOIN', {
      privateKey: PRIVATE_KEY,
    })
    const message = 'hello'

    const signature = await wallet.SignMessage({ message })

    expect(
      bitcoinMessage.verify(
        toHex(message),
        ADDRESS,
        Buffer.from(signature, 'base64'),
        undefined,
        true,
      ),
    ).toBe(true)
  })
})

describe('BitcoinPrivateKeyWallet loading the secp256k1 library', () => {
  afterEach(() => {
    vi.doUnmock('tiny-secp256k1')
    vi.resetModules()
  })

  it('loads it again after a failed load', async () => {
    vi.resetModules()
    vi.doMock('tiny-secp256k1', () => {
      throw new Error('chunk failed to load')
    })
    const { default: Wallet } =
      await import('@/providers/bitcoin/privateKeyWallet')
    const wallet = new Wallet('BITCOIN', { privateKey: PRIVATE_KEY })

    await expect(wallet.getAddress()).rejects.toThrow()

    vi.doUnmock('tiny-secp256k1')
    expect(await wallet.getAddress()).toBe(ADDRESS)
  })
})
