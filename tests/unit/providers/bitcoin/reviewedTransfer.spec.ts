// @vitest-environment node
// Real Bitcoin transactions are built and read here: under jsdom a Node Buffer
// is not a Uint8Array to the library.
import { describe, expect, it } from 'vitest'
import { Psbt, Transaction, payments } from 'bitcoinjs-lib'
import { INFO_MAP } from '@/providers/common/btcInfo'
import {
  matchesReviewedBitcoinTransfer,
  type ReviewedBitcoinTransfer,
} from '@/providers/bitcoin/reviewedTransfer'

/**
 * An unsigned transaction as MEW's dev API built it on 2026-12-14 for the
 * quote below (priority REGULAR), kept as it came: six inputs with their
 * `witnessUtxo`, the payment, and the change back to the sender.
 */
const FROM_API = {
  serialized:
    '70736274ff0100fd3e010200000006a0c59a3917cc507aa637e3f6c41b444dc1449b0928' +
    'bd07827a35a67d782968a90900000000fdffffff225070ce3e5b1946c802bd60c15aae31' +
    'c548fa1fc995dec21f630ac358a0d6540100000000fdffffff31973e79c55744b7df054d' +
    '5075511d93bb9c3f23665abda4528ab46965ca97910000000000fdffffffd98f9f628fbe' +
    '37d4f24039473d1b95bc35fac92e9ac0436132bef06d71c7ae190100000000fdffffff38' +
    '300e6319eaa53c99d7efead7f85a98c59660e8eedd7f0a88987b1cd3956a3f0000000000' +
    'fdffffffb248ab3c0264caf5b7145720f986f74218a2f09e9674e57af653387f328fa94f' +
    '1800000000fdffffff029757020000000000160014311564348890e005880a9bc834aaa5' +
    '884f1b59322112000000000000160014dc6bf86354105de2fcd9868a2b0376d6731cb92f' +
    '000000000001011f956a010000000000160014dc6bf86354105de2fcd9868a2b0376d673' +
    '1cb92f0001011f5ff9000000000000160014dc6bf86354105de2fcd9868a2b0376d6731c' +
    'b92f0001011fce04000000000000160014dc6bf86354105de2fcd9868a2b0376d6731cb9' +
    '2f0001011f2202000000000000160014dc6bf86354105de2fcd9868a2b0376d6731cb92f' +
    '0001011f4c01000000000000160014dc6bf86354105de2fcd9868a2b0376d6731cb92f00' +
    '01011f4c01000000000000160014dc6bf86354105de2fcd9868a2b0376d6731cb92f0000' +
    '00',
  reviewed: {
    to: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
    amount: '153495',
    changeAddress: 'bc1qm34lsc65zpw79lxes69zkqmk6ee3ewf0j77s3h',
    fee: '964',
  },
}

const key = (hex: string) => Buffer.from(hex, 'hex')
// The curve's generator and its first multiples: valid public keys.
const SENDER_KEY = key(
  '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798',
)
const RECIPIENT_KEY = key(
  '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5',
)
const STRANGER_KEY = key(
  '02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9',
)

const BITCOIN = INFO_MAP.BITCOIN.network
const segwit = (pubkey: Buffer, network = BITCOIN) =>
  payments.p2wpkh({ pubkey, network }).address!
const SENDER = segwit(SENDER_KEY)
const RECIPIENT = segwit(RECIPIENT_KEY)
const STRANGER = segwit(STRANGER_KEY)
/** BIP-86's first test address and the script that pays it. */
const TAPROOT = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
const TAPROOT_SCRIPT = key(
  '5120a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c',
)

type Out =
  { address: string; value: number } | { script: Buffer; value: number }

/** An unsigned segwit transaction spending the sender's coins of these values. */
const unsigned = (inputs: number[], outputs: Out[]): string => {
  const psbt = new Psbt({ network: BITCOIN })
  inputs.forEach((value, index) =>
    psbt.addInput({
      hash: 'aa'.repeat(32),
      index,
      witnessUtxo: {
        script: payments.p2wpkh({ pubkey: SENDER_KEY, network: BITCOIN })
          .output!,
        value,
      },
    }),
  )
  outputs.forEach(output => psbt.addOutput(output))
  return psbt.toHex()
}

/** 0.001 BTC to the recipient for a fee of 500, as the review shows it. */
const REVIEWED: ReviewedBitcoinTransfer = {
  to: RECIPIENT,
  amount: '100000',
  changeAddress: SENDER,
  fee: '500',
}
const matches = (
  serialized: string,
  reviewed: Partial<ReviewedBitcoinTransfer> = {},
  chainName = 'BITCOIN',
) =>
  matchesReviewedBitcoinTransfer(serialized, chainName, {
    ...REVIEWED,
    ...reviewed,
  })

describe('whether a Bitcoin transaction is the transfer the user reviewed', () => {
  describe("a transaction built by MEW's API", () => {
    const { serialized, reviewed } = FROM_API
    const check = (changed: Partial<ReviewedBitcoinTransfer> = {}) =>
      matchesReviewedBitcoinTransfer(serialized, 'BITCOIN', {
        ...reviewed,
        ...changed,
      })

    it('is the transfer it was quoted for', () => {
      expect(check()).toBe(true)
    })

    it('is not a transfer to someone else', () => {
      expect(check({ to: STRANGER })).toBe(false)
    })

    it('is not a transfer of another amount', () => {
      expect(check({ amount: String(Number(reviewed.amount) + 1) })).toBe(false)
    })

    it('is not a transfer whose change goes back to another sender', () => {
      expect(check({ changeAddress: STRANGER })).toBe(false)
    })

    it('costs exactly the fee it was quoted, so a review of a lower fee refuses it', () => {
      expect(check({ fee: String(Number(reviewed.fee) - 1) })).toBe(false)
    })
  })

  describe('what the recipient gets', () => {
    it('is accepted with the change going back to the sender', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 49_500 },
        ],
      )

      expect(matches(tx)).toBe(true)
    })

    it('is accepted whichever of the two outputs comes first', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: SENDER, value: 49_500 },
          { address: RECIPIENT, value: 100_000 },
        ],
      )

      expect(matches(tx)).toBe(true)
    })

    it('is accepted with no change: everything was sent', () => {
      const tx = unsigned([100_500], [{ address: RECIPIENT, value: 100_000 }])

      expect(matches(tx)).toBe(true)
    })

    it('is refused when it goes to another address', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: STRANGER, value: 100_000 },
          { address: SENDER, value: 49_500 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })

    it.each([99_999, 100_001])(
      'is refused when it is %i, not the amount reviewed',
      value => {
        const tx = unsigned(
          [150_000],
          [
            { address: RECIPIENT, value },
            { address: SENDER, value: 149_500 - value },
          ],
        )

        expect(matches(tx)).toBe(false)
      },
    )

    it('is refused when nothing pays the recipient at all', () => {
      const tx = unsigned([150_000], [{ address: SENDER, value: 149_500 }])

      expect(matches(tx)).toBe(false)
    })

    it('is accepted for a transfer to the sender itself', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: SENDER, value: 100_000 },
          { address: SENDER, value: 49_500 },
        ],
      )

      expect(matches(tx, { to: SENDER })).toBe(true)
    })
  })

  describe('what is left over', () => {
    it('is refused when the change goes to an address that is not the sender', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: STRANGER, value: 49_500 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })

    it('is refused when a third output takes part of it', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 20_000 },
          { address: STRANGER, value: 29_500 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })

    it('is refused when the recipient is paid twice', () => {
      const tx = unsigned(
        [250_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 49_500 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })

    it('is refused when more than the reviewed fee is left to the miners', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 49_499 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })

    it('is refused when everything left over is taken as the fee', () => {
      const tx = unsigned([150_000], [{ address: RECIPIENT, value: 100_000 }])

      expect(matches(tx)).toBe(false)
    })

    it('is accepted when the fee is lower than the one reviewed', () => {
      const tx = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 49_600 },
        ],
      )

      expect(matches(tx)).toBe(true)
    })

    it('adds up every input', () => {
      const tx = unsigned(
        [60_000, 50_000, 40_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 49_500 },
        ],
      )

      expect(matches(tx)).toBe(true)
    })

    it('is refused when an input does not say what it is worth', () => {
      const psbt = new Psbt({ network: BITCOIN })
      psbt.addInput({ hash: 'aa'.repeat(32), index: 0 })
      psbt.addOutput({ address: RECIPIENT, value: 100_000 })

      expect(matches(psbt.toHex())).toBe(false)
    })

    // The silent input could be worth anything, all of it left to the miners.
    it('is refused when one input of several does not say what it is worth', () => {
      const psbt = Psbt.fromHex(
        unsigned(
          [150_000],
          [
            { address: RECIPIENT, value: 100_000 },
            { address: SENDER, value: 49_500 },
          ],
        ),
        { network: BITCOIN },
      )
      psbt.addInput({ hash: 'bb'.repeat(32), index: 0 })

      expect(matches(psbt.toHex())).toBe(false)
    })

    it('is refused when it pays out more than its inputs are worth', () => {
      const tx = unsigned(
        [100_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 500 },
        ],
      )

      expect(matches(tx)).toBe(false)
    })
  })

  describe('the kinds of address a transfer can go to', () => {
    const paying = (output: Out) =>
      unsigned([150_000], [output, { address: SENDER, value: 49_500 }])

    it('reads a taproot address', () => {
      const tx = paying({ script: TAPROOT_SCRIPT, value: 100_000 })

      expect(matches(tx, { to: TAPROOT })).toBe(true)
      expect(matches(tx, { to: RECIPIENT })).toBe(false)
    })

    it('reads a legacy address', () => {
      const legacy = payments.p2pkh({ pubkey: RECIPIENT_KEY, network: BITCOIN })

      expect(
        matches(paying({ address: legacy.address!, value: 100_000 }), {
          to: legacy.address,
        }),
      ).toBe(true)
    })

    it('reads a script address', () => {
      const wrapped = payments.p2sh({
        redeem: payments.p2wpkh({ pubkey: RECIPIENT_KEY, network: BITCOIN }),
        network: BITCOIN,
      })

      expect(
        matches(paying({ address: wrapped.address!, value: 100_000 }), {
          to: wrapped.address,
        }),
      ).toBe(true)
    })

    it('tells a legacy address from the script address of the same bytes', () => {
      const legacy = payments.p2pkh({ pubkey: RECIPIENT_KEY, network: BITCOIN })
      const script = payments.p2sh({ hash: legacy.hash, network: BITCOIN })

      expect(
        matches(paying({ address: script.address!, value: 100_000 }), {
          to: legacy.address,
        }),
      ).toBe(false)
    })

    it('reads a segwit address typed in capitals', () => {
      const tx = paying({ address: RECIPIENT, value: 100_000 })

      expect(matches(tx, { to: RECIPIENT.toUpperCase() })).toBe(true)
    })

    it('refuses an address of another network', () => {
      const tx = paying({ address: RECIPIENT, value: 100_000 })
      const onLitecoin = segwit(RECIPIENT_KEY, INFO_MAP.LITECOIN.network)

      expect(matches(tx, { to: onLitecoin })).toBe(false)
    })

    // The same key hash, written as a Litecoin address: no Bitcoin address,
    // whichever Bitcoin output of that hash the transaction pays.
    it.each([
      ['key', payments.p2pkh],
      ['script', payments.p2sh],
    ] as const)(
      'refuses a legacy address of another network, paid as a Bitcoin %s address',
      (_kind, payment) => {
        const onLitecoin = payments.p2pkh({
          pubkey: RECIPIENT_KEY,
          network: INFO_MAP.LITECOIN.network,
        })
        const tx = paying({
          script: payment({ hash: onLitecoin.hash!, network: BITCOIN }).output!,
          value: 100_000,
        })

        expect(matches(tx, { to: onLitecoin.address! })).toBe(false)
      },
    )

    it('refuses what is no address', () => {
      const tx = paying({ address: RECIPIENT, value: 100_000 })

      expect(matches(tx, { to: 'not an address' })).toBe(false)
      expect(matches(tx, { changeAddress: '' })).toBe(false)
    })
  })

  describe('on Dogecoin, whose inputs come with the transaction they spend', () => {
    const DOGECOIN = INFO_MAP.DOGECOIN.network
    const legacy = (pubkey: Buffer) =>
      payments.p2pkh({ pubkey, network: DOGECOIN })
    /** The earlier transaction that paid the sender `value`. */
    const funding = (value: number): Transaction => {
      const tx = new Transaction()
      tx.addInput(Buffer.alloc(32, 1), 0)
      tx.addOutput(legacy(SENDER_KEY).output!, value)
      return tx
    }
    const spend = (
      prev: Transaction,
      spentHash: Buffer,
      outputs: Out[],
    ): string => {
      const psbt = new Psbt({ network: DOGECOIN })
      psbt.addInput({ hash: spentHash, index: 0 })
      // Set past the library's own check, as a tampered answer would be.
      psbt.data.inputs[0].nonWitnessUtxo = prev.toBuffer()
      outputs.forEach(output => psbt.addOutput(output))
      return psbt.toHex()
    }
    const reviewed = {
      to: legacy(RECIPIENT_KEY).address!,
      amount: '500000000',
      changeAddress: legacy(SENDER_KEY).address!,
      fee: '1000000',
    }
    const outputs = [
      { address: reviewed.to, value: 500_000_000 },
      { address: reviewed.changeAddress, value: 99_000_000 },
    ]

    it('takes what an input is worth from that transaction', () => {
      const prev = funding(600_000_000)

      expect(
        matchesReviewedBitcoinTransfer(
          spend(prev, prev.getHash(), outputs),
          'DOGECOIN',
          reviewed,
        ),
      ).toBe(true)
    })

    it('refuses a fee above the one reviewed', () => {
      const prev = funding(700_000_000)

      expect(
        matchesReviewedBitcoinTransfer(
          spend(prev, prev.getHash(), outputs),
          'DOGECOIN',
          reviewed,
        ),
      ).toBe(false)
    })

    it('takes it from the output the input spends, not from the first one', () => {
      const prev = new Transaction()
      prev.addInput(Buffer.alloc(32, 1), 0)
      prev.addOutput(legacy(STRANGER_KEY).output!, 900_000_000)
      prev.addOutput(legacy(SENDER_KEY).output!, 600_000_000)
      const psbt = new Psbt({ network: DOGECOIN })
      psbt.addInput({ hash: prev.getHash(), index: 1 })
      psbt.data.inputs[0].nonWitnessUtxo = prev.toBuffer()
      outputs.forEach(output => psbt.addOutput(output))

      expect(
        matchesReviewedBitcoinTransfer(psbt.toHex(), 'DOGECOIN', reviewed),
      ).toBe(true)
    })

    // A smaller stand-in would hide the real, larger coin, and with it a fee
    // above the one reviewed.
    it('refuses an input whose transaction is not the one it spends', () => {
      const standIn = funding(600_000_000)
      const spent = funding(900_000_000)

      expect(
        matchesReviewedBitcoinTransfer(
          spend(standIn, spent.getHash(), outputs),
          'DOGECOIN',
          reviewed,
        ),
      ).toBe(false)
    })
  })

  describe('what cannot be read', () => {
    const tx = unsigned(
      [150_000],
      [
        { address: RECIPIENT, value: 100_000 },
        { address: SENDER, value: 49_500 },
      ],
    )

    it('is refused: bytes that are no transaction', () => {
      expect(matches('00ff00ff')).toBe(false)
      expect(matches('')).toBe(false)
    })

    it('is refused: a network the app has no Bitcoin rules for', () => {
      expect(matches(tx, {}, 'ETHEREUM')).toBe(false)
    })

    it('is refused: an amount or a fee that is no number', () => {
      expect(matches(tx, { amount: 'a lot' })).toBe(false)
      expect(matches(tx, { fee: '' })).toBe(false)
    })

    // A blank is no zero: a review that shows no amount or no fee matches
    // nothing, not even a transaction that pays nothing or costs nothing.
    it('is refused: a blank amount, for a transaction that pays the recipient nothing', () => {
      const payingNothing = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 0 },
          { address: SENDER, value: 149_500 },
        ],
      )

      expect(matches(payingNothing, { amount: '' })).toBe(false)
    })

    it('is refused: a blank fee, for a transaction that costs nothing', () => {
      const free = unsigned(
        [150_000],
        [
          { address: RECIPIENT, value: 100_000 },
          { address: SENDER, value: 50_000 },
        ],
      )

      expect(matches(free, { fee: '' })).toBe(false)
    })

    it('is read with or without a 0x in front', () => {
      expect(matches(`0x${tx}`)).toBe(true)
    })
  })
})
