import { Psbt, Transaction, address as btcAddress } from 'bitcoinjs-lib'
import { INFO_MAP, type InfoTemplate } from '../common/btcInfo'

/**
 * A Bitcoin transfer as the user reviewed it: what was sent to MEW's API for
 * the quote, and the fee the review shows for the chosen priority. Amounts
 * are in the chain's smallest unit.
 */
export interface ReviewedBitcoinTransfer {
  /** The recipient. */
  to: string
  /** What the recipient gets. */
  amount: string
  /** Where what is left over goes back to: the sender's own address. */
  changeAddress: string
  /** The network fee. */
  fee: string
}

type Network = InfoTemplate['network']

const OP_0 = 0x00
/** `OP_1`..`OP_16` are this plus the number. */
const OP_N_BASE = 0x50
const OP_DUP = 0x76
const OP_HASH160 = 0xa9
const OP_EQUAL = 0x87
const OP_EQUALVERIFY = 0x88
const OP_CHECKSIG = 0xac

/**
 * The output script that pays an address of this network.
 *
 * Worked out here from the address's parts. The library's own
 * `toOutputScript` cannot read a taproot address until an elliptic curve
 * library has been registered with it for the whole page.
 *
 * @throws when it is no address of the network
 */
const scriptPaying = (to: string, network: Network): Buffer => {
  let base58
  try {
    base58 = btcAddress.fromBase58Check(to)
  } catch {
    base58 = null
  }
  if (base58) {
    const push = [base58.hash.length, ...base58.hash]
    if (base58.version === network.pubKeyHash) {
      return Buffer.from([
        OP_DUP,
        OP_HASH160,
        ...push,
        OP_EQUALVERIFY,
        OP_CHECKSIG,
      ])
    }
    if (base58.version === network.scriptHash) {
      return Buffer.from([OP_HASH160, ...push, OP_EQUAL])
    }
    throw new Error('An address of another network')
  }
  // Segwit, of any version: checks the checksum, and that version 0 uses the
  // old encoding and every later version the new one.
  const { prefix, version, data } = btcAddress.fromBech32(to)
  if (prefix !== network.bech32)
    throw new Error('An address of another network')
  return Buffer.from([
    version === 0 ? OP_0 : OP_N_BASE + version,
    data.length,
    ...data,
  ])
}

/**
 * What the transaction's inputs are worth together.
 *
 * @throws when an input does not say, or says it with a transaction that is
 *   not the one it spends
 */
const inputTotal = (psbt: Psbt): bigint =>
  psbt.data.inputs.reduce((total, input, index) => {
    if (input.witnessUtxo) return total + BigInt(input.witnessUtxo.value)
    if (!input.nonWitnessUtxo) throw new Error('An input of unknown value')
    const spent = psbt.txInputs[index]
    const previous = Transaction.fromBuffer(input.nonWitnessUtxo)
    if (!previous.getHash().equals(spent.hash)) {
      throw new Error(
        'An input with another transaction than the one it spends',
      )
    }
    return total + BigInt(previous.outs[spent.index].value)
  }, 0n)

/**
 * Whether a transaction built elsewhere is the transfer the user reviewed:
 * it pays the recipient the amount, sends what is left over back to the
 * sender and nowhere else, and costs no more than the fee the review shows.
 *
 * MEW's API builds the transaction a wallet signs. A wallet that signs inside
 * the app has no screen of its own, so without this a wrong or tampered
 * answer would be signed under a review that shows the right recipient.
 * A Bitcoin fee is whatever the outputs leave of the inputs, so it is part of
 * what is compared. Which coins are spent is the API's to choose.
 *
 * @param serializedPsbt the unsigned transaction (PSBT), hex
 * @param chainName the network's name, as in `INFO_MAP`
 */
export const matchesReviewedBitcoinTransfer = (
  serializedPsbt: string,
  chainName: string,
  reviewed: ReviewedBitcoinTransfer,
): boolean => {
  try {
    const { network } = INFO_MAP[chainName]
    const psbt = Psbt.fromHex(serializedPsbt.replace(/^0x/, ''), { network })
    const amount = BigInt(reviewed.amount || 'none')
    const fee = BigInt(reviewed.fee || 'none')
    const toRecipient = scriptPaying(reviewed.to, network)
    const toSender = scriptPaying(reviewed.changeAddress, network)

    const outputs = psbt.txOutputs
    const payment = outputs.findIndex(
      output =>
        output.script.equals(toRecipient) && BigInt(output.value) === amount,
    )
    if (payment < 0) return false
    // Whatever else it pays goes back to the sender.
    const rest = outputs.filter((_, index) => index !== payment)
    if (!rest.every(output => output.script.equals(toSender))) return false

    const sent = outputs.reduce(
      (total, output) => total + BigInt(output.value),
      0n,
    )
    const paidInFee = inputTotal(psbt) - sent
    return paidInFee >= 0n && paidInFee <= fee
  } catch {
    // Bytes that are no transaction of this network, an address that is none,
    // an input of unknown value: none of it is what the user reviewed.
    return false
  }
}
