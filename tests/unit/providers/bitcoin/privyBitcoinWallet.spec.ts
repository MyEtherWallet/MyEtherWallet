// @vitest-environment node
// Node, not jsdom: under jsdom a Node Buffer is not an instance of the page's
// Uint8Array, and the secp256k1 library refuses every key it is handed.
import { describe, expect, it, vi } from 'vitest'

// The translations read the saved language as they load; Node has no storage.
vi.hoisted(() => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  })
})

// The Bitcoin wallets read the selected chain from the store layer, which
// reaches the hardware-wallet SDK: unavailable under jsdom.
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

import { Psbt, payments, script, Transaction } from 'bitcoinjs-lib'
import { ECPairFactory } from 'ecpair'
import * as tinysecp from 'tiny-secp256k1'
import * as bitcoinMessage from 'bitcoinjs-message'
import { toHex } from 'viem'
import i18n from '@/i18n'
import { fetchWithRetry } from '@/mew_api/fetchWithRetry'
import { sendFromWallet } from '@/utils/walletSend'
import PrivyBitcoinWallet from '@/providers/bitcoin/privyBitcoinWallet'
import BitcoinPrivateKeyWallet from '@/providers/bitcoin/privateKeyWallet'
import { INFO_MAP } from '@/providers/common/btcInfo'
import {
  PrivyLoginExpiredError,
  PrivySignatureError,
} from '@/providers/privy/errors'
import { WalletType, type HexPrefixedString } from '@/providers/types'

const ECPair = ECPairFactory(tinysecp)
const NETWORK = INFO_MAP.BITCOIN.network

/** A throwaway key standing in for the one Privy holds for the user. */
const PRIVY_KEY = Buffer.alloc(32, 0x11)
const PRIVY_PUBLIC_KEY = Buffer.from(ECPair.fromPrivateKey(PRIVY_KEY).publicKey)
/** The address Privy lists for that key: its native segwit one. */
const PRIVY_ADDRESS = payments.p2wpkh({
  pubkey: PRIVY_PUBLIC_KEY,
  network: INFO_MAP.BITCOIN.network,
}).address!
const OTHER_KEY = Buffer.alloc(32, 0x22)
const RECIPIENT = payments.p2wpkh({
  pubkey: Buffer.from(ECPair.fromPrivateKey(OTHER_KEY).publicKey),
  network: NETWORK,
}).address!

/** The order of the curve: a signature's `s` may be given as `n - s` too. */
const CURVE_ORDER = BigInt(
  '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
)

/** What Privy's raw sign does: sign one 32-byte hash with the wallet's key. */
const privySigns = (hash: Uint8Array): Uint8Array =>
  tinysecp.sign(hash, PRIVY_KEY)

/** An unsigned transaction spending `inputs` coins of the Privy wallet. */
const unsignedPsbt = (inputs = 2): HexPrefixedString => {
  const own = payments.p2wpkh({ pubkey: PRIVY_PUBLIC_KEY, network: NETWORK })
  const psbt = new Psbt({ network: NETWORK })
  for (let i = 0; i < inputs; i++) {
    psbt.addInput({
      hash: Buffer.alloc(32, i + 1).toString('hex'),
      index: i,
      witnessUtxo: { script: own.output!, value: 50_000 },
    })
  }
  psbt.addOutput({ address: RECIPIENT, value: 30_000 })
  psbt.addOutput({ address: own.address!, value: inputs * 50_000 - 31_000 })
  return psbt.toHex() as HexPrefixedString
}

const build = (
  overrides: {
    signHash?: (hash: Uint8Array) => Promise<Uint8Array>
    logout?: () => Promise<void>
    loginLost?: () => Promise<boolean>
    publicKey?: string
    address?: string
  } = {},
) => {
  const signHash = vi.fn(
    overrides.signHash ?? (async (hash: Uint8Array) => privySigns(hash)),
  )
  const logout = vi.fn(overrides.logout ?? (async () => undefined))
  const loginLost = vi.fn(overrides.loginLost ?? (async () => false))
  const wallet = new PrivyBitcoinWallet({
    chainName: 'BITCOIN',
    publicKey: overrides.publicKey ?? PRIVY_PUBLIC_KEY.toString('hex'),
    address: overrides.address ?? PRIVY_ADDRESS,
    signHash,
    logout,
    loginLost,
  })
  return { wallet, signHash, logout, loginLost }
}

/** The same transaction signed by the app's own key wallet holding that key. */
const signedByKeyWallet = async (
  unsigned: HexPrefixedString,
): Promise<string> =>
  (
    await new BitcoinPrivateKeyWallet('BITCOIN', {
      privateKey: PRIVY_KEY,
    }).SignTransaction(unsigned)
  ).signed

describe('PrivyBitcoinWallet', () => {
  it.each([
    ['nothing', ''],
    ['an Ethereum address', '0x52908400098527886E0F7030069857D2E4169EE7'],
    ['a point that is not on the curve', `02${'ff'.repeat(32)}`],
  ])('is not built on %s for a public key', (_what, publicKey) => {
    expect(() => build({ publicKey })).toThrow(/public key/)
  })

  // The address Privy lists is the one the user is shown and sends coins to.
  // It has to be the native segwit address of the key Privy signs with.
  it.each([
    ["another key's address", RECIPIENT],
    [
      "the key's legacy address",
      payments.p2pkh({ pubkey: PRIVY_PUBLIC_KEY, network: NETWORK }).address!,
    ],
    [
      "the key's testnet address",
      payments.p2wpkh({
        pubkey: PRIVY_PUBLIC_KEY,
        network: INFO_MAP.BITCOIN_TEST.network,
      }).address!,
    ],
    ['no address', ''],
  ])('is not built when Privy lists %s for the wallet', (_what, address) => {
    expect(() => build({ address })).toThrow(/address/)
  })

  it('takes the key in its long form too, and uses the short form segwit needs', async () => {
    const long = Buffer.from(
      tinysecp.pointCompress(Uint8Array.from(PRIVY_PUBLIC_KEY), false),
    )
    expect(long).toHaveLength(65)
    const unsigned = unsignedPsbt()
    const { wallet } = build({ publicKey: long.toString('hex') })

    expect(await wallet.getAddress()).toBe(PRIVY_ADDRESS)
    expect(await wallet.getPublicKey()).toBe(toHex(PRIVY_PUBLIC_KEY))
    expect((await wallet.SignTransaction(unsigned)).signed).toBe(
      await signedByKeyWallet(unsigned),
    )
  })

  it('is the Privy wallet type, so the app treats it like the Ethereum one', () => {
    expect(build().wallet.getWalletType()).toBe(WalletType.PRIVY)
  })

  it("has the native segwit address of Privy's key, as the app's own Bitcoin wallets derive it", async () => {
    const { wallet } = build()

    const address = await wallet.getAddress()

    expect(address).toMatch(/^bc1q/)
    expect(address).toBe(
      await new BitcoinPrivateKeyWallet('BITCOIN', {
        privateKey: PRIVY_KEY,
      }).getAddress(),
    )
    expect(await wallet.getPublicKey()).toBe(toHex(PRIVY_PUBLIC_KEY))
  })

  it('accepts the public key with or without a 0x prefix', async () => {
    const prefixed = build({ publicKey: toHex(PRIVY_PUBLIC_KEY) })

    expect(await prefixed.wallet.getAddress()).toBe(
      await build().wallet.getAddress(),
    )
  })

  describe('signing a transaction', () => {
    it('gives the same signed transaction the key itself would', async () => {
      const unsigned = unsignedPsbt()

      const { signed } = await build().wallet.SignTransaction(unsigned)

      expect(signed).toBe(await signedByKeyWallet(unsigned))
    })

    it('asks Privy for one 32-byte hash per input and for nothing else', async () => {
      const { wallet, signHash } = build()

      await wallet.SignTransaction(unsignedPsbt(3))

      expect(signHash).toHaveBeenCalledTimes(3)
      for (const [hash] of signHash.mock.calls) expect(hash).toHaveLength(32)
    })

    it('asks for one signature at a time, so a passkey check is not asked for twice at once', async () => {
      let open = 0
      let mostOpen = 0
      const { wallet } = build({
        signHash: async hash => {
          open += 1
          mostOpen = Math.max(mostOpen, open)
          await new Promise(resolve => setTimeout(resolve, 5))
          open -= 1
          return privySigns(hash)
        },
      })

      await wallet.SignTransaction(unsignedPsbt(3))

      expect(mostOpen).toBe(1)
    })

    // Whichever of these Privy's raw sign answers with, the result is the same.
    it.each([
      [
        'with a recovery byte after it',
        (hash: Uint8Array) => {
          const { signature, recoveryId } = tinysecp.signRecoverable(
            hash,
            PRIVY_KEY,
          )
          return Uint8Array.from([...signature, recoveryId])
        },
      ],
      [
        'with an Ethereum-style recovery byte (27 or 28) after it',
        (hash: Uint8Array) => {
          const { signature, recoveryId } = tinysecp.signRecoverable(
            hash,
            PRIVY_KEY,
          )
          return Uint8Array.from([...signature, 27 + recoveryId])
        },
      ],
      [
        'with a Bitcoin-style header byte before it',
        (hash: Uint8Array) => {
          const { signature, recoveryId } = tinysecp.signRecoverable(
            hash,
            PRIVY_KEY,
          )
          return Uint8Array.from([31 + recoveryId, ...signature])
        },
      ],
      [
        'DER encoded',
        (hash: Uint8Array) =>
          // bitcoinjs appends the hash type to the DER bytes: drop it.
          Uint8Array.from(
            script.signature
              .encode(Buffer.from(privySigns(hash)), Transaction.SIGHASH_ALL)
              .subarray(0, -1),
          ),
      ],
      [
        'with the high half of s, which Bitcoin nodes refuse to relay',
        (hash: Uint8Array) => {
          const signature = privySigns(hash)
          const s = BigInt(toHex(signature.subarray(32)))
          const flipped = (CURVE_ORDER - s).toString(16).padStart(64, '0')
          return Uint8Array.from([
            ...signature.subarray(0, 32),
            ...Buffer.from(flipped, 'hex'),
          ])
        },
      ],
    ])('takes a signature %s', async (_format, answer) => {
      const unsigned = unsignedPsbt()
      const { wallet } = build({ signHash: async hash => answer(hash) })

      const { signed } = await wallet.SignTransaction(unsigned)

      expect(signed).toBe(await signedByKeyWallet(unsigned))
    })

    it('refuses a signature made by another key, and returns no transaction', async () => {
      const { wallet } = build({
        signHash: async hash => tinysecp.sign(hash, OTHER_KEY),
      })

      const signing = wallet.SignTransaction(unsignedPsbt())

      await expect(signing).rejects.toBeInstanceOf(PrivySignatureError)
      await expect(signing).rejects.toMatchObject({
        code: 'different_transaction',
        message: i18n.global.t('common.error.signature_not_verified'),
      })
    })

    it('refuses a signature over another hash', async () => {
      const { wallet } = build({
        signHash: async () => privySigns(Buffer.alloc(32, 9)),
      })

      await expect(
        wallet.SignTransaction(unsignedPsbt()),
      ).rejects.toBeInstanceOf(PrivySignatureError)
    })

    it.each([
      ['nothing', new Uint8Array(0), 'not_a_signature'],
      ['a few stray bytes', Uint8Array.from([1, 2, 3, 4]), 'not_a_signature'],
      ['64 zero bytes', new Uint8Array(64), 'different_transaction'],
    ])('refuses an answer that is %s', async (_what, answer, code) => {
      const { wallet } = build({ signHash: async () => answer })

      const signing = wallet.SignTransaction(unsignedPsbt())

      await expect(signing).rejects.toBeInstanceOf(PrivySignatureError)
      await expect(signing).rejects.toMatchObject({ code })
    })

    it("refuses a transaction that spends another wallet's coins", async () => {
      const other = payments.p2wpkh({
        pubkey: Buffer.from(ECPair.fromPrivateKey(OTHER_KEY).publicKey),
        network: NETWORK,
      })
      const psbt = new Psbt({ network: NETWORK })
      psbt.addInput({
        hash: Buffer.alloc(32, 7).toString('hex'),
        index: 0,
        witnessUtxo: { script: other.output!, value: 50_000 },
      })
      psbt.addOutput({ address: RECIPIENT, value: 30_000 })
      const { wallet, signHash } = build()

      await expect(
        wallet.SignTransaction(psbt.toHex() as HexPrefixedString),
      ).rejects.toThrow()
      expect(signHash).not.toHaveBeenCalled()
    })

    it('reports an expired login as that, when Privy fails with the login gone', async () => {
      const { wallet } = build({
        signHash: async () => {
          throw new Error('missing_or_invalid_token')
        },
        loginLost: async () => true,
      })

      await expect(
        wallet.SignTransaction(unsignedPsbt()),
      ).rejects.toBeInstanceOf(PrivyLoginExpiredError)
    })

    it("passes Privy's own failure on while the login is still there", async () => {
      const { wallet } = build({
        signHash: async () => {
          throw new Error('The passkey check was cancelled')
        },
      })

      await expect(wallet.SignTransaction(unsignedPsbt())).rejects.toThrow(
        'The passkey check was cancelled',
      )
    })
  })

  // Privy signs and nothing more: it is handed hashes, never the transaction,
  // and the signed transaction goes out through MEW's API like any other.
  describe('sending', () => {
    const BROADCAST = '/v1/btc/BITCOIN/broadcasts/?noInjectErrors=false'

    it('sends nothing anywhere while it signs', async () => {
      vi.mocked(fetchWithRetry).mockReset()
      const { wallet } = build()

      await wallet.SignTransaction(unsignedPsbt())

      expect(fetchWithRetry).not.toHaveBeenCalled()
    })

    it("broadcasts through MEW's API, without going back to Privy", async () => {
      vi.mocked(fetchWithRetry).mockReset().mockResolvedValue({ txid: 'f00d' })
      const { wallet, signHash } = build()
      const { signed } = await wallet.SignTransaction(unsignedPsbt())
      signHash.mockClear()

      await expect(wallet.broadcastTransaction(signed)).resolves.toBe('f00d')

      expect(fetchWithRetry).toHaveBeenCalledExactlyOnceWith(BROADCAST, {
        method: 'POST',
        body: JSON.stringify({ signedTransaction: signed }),
      })
      expect(signHash).not.toHaveBeenCalled()
    })

    it("is sent by the app as its own key wallets are: signed here, broadcast by MEW's API", async () => {
      vi.mocked(fetchWithRetry).mockReset().mockResolvedValue({ txid: 'f00d' })
      const unsigned = unsignedPsbt()
      const { wallet } = build()

      await expect(sendFromWallet(wallet, unsigned)).resolves.toBe('f00d')

      expect(fetchWithRetry).toHaveBeenCalledExactlyOnceWith(BROADCAST, {
        method: 'POST',
        body: JSON.stringify({
          signedTransaction: await signedByKeyWallet(unsigned),
        }),
      })
    })

    it('has no way to sign and send in one step', async () => {
      vi.mocked(fetchWithRetry).mockReset()
      const { wallet, signHash } = build()

      expect(() => wallet.SendTransaction(unsignedPsbt())).toThrow(
        /not implemented/i,
      )

      expect(signHash).not.toHaveBeenCalled()
      expect(fetchWithRetry).not.toHaveBeenCalled()
    })
  })

  describe('signing a message', () => {
    // Several messages, so that both of the recovery numbers a signature can
    // carry come up.
    it.each(['hello MEW', 'message 1', 'message 2', 'message 3', 'message 4'])(
      "signs %j the way the app's own Bitcoin wallets do, verifiable against the address",
      async message => {
        const { wallet } = build()

        const signature = await wallet.SignMessage({ message })

        const fromKeyWallet = await new BitcoinPrivateKeyWallet('BITCOIN', {
          privateKey: PRIVY_KEY,
        }).SignMessage({ message })
        expect(signature).toBe(fromKeyWallet)
        expect(
          bitcoinMessage.verify(
            toHex(message),
            await wallet.getAddress(),
            Buffer.from(signature, 'base64'),
            undefined,
            true,
          ),
        ).toBe(true)
      },
    )

    it('refuses a message signature made by another key', async () => {
      const { wallet } = build({
        signHash: async hash => tinysecp.sign(hash, OTHER_KEY),
      })

      await expect(
        wallet.SignMessage({ message: 'hello MEW' }),
      ).rejects.toBeInstanceOf(PrivySignatureError)
    })
  })

  describe('disconnecting', () => {
    it('ends the Privy login', async () => {
      const { wallet, logout } = build()

      expect(await wallet.disconnect()).toBe(true)
      expect(logout).toHaveBeenCalledTimes(1)
    })

    it('never rejects: the wallet store does not wait for it', async () => {
      const { wallet } = build({
        logout: async () => {
          throw new Error('offline')
        },
      })

      await expect(wallet.disconnect()).resolves.toBe(false)
    })
  })
})
