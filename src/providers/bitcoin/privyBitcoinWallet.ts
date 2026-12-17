import { hexToBytes, toHex } from 'viem'
import { Psbt } from 'bitcoinjs-lib'
import * as tinysecp from 'tiny-secp256k1'
import * as bitcoinMessage from 'bitcoinjs-message'
import BaseBtcWallet from './baseBitcoinWallet'
import { INFO_MAP } from '../common/btcInfo'
import type { PostSignedTransaction } from '../common/types'
import { PrivyLoginExpiredError, PrivySignatureError } from '../privy/errors'
import { WalletType, type HexPrefixedString } from '../types'

type PrivyBitcoinWalletOptions = {
  chainName: string
  /** The wallet's public key, hex, with or without `0x`. */
  publicKey: string
  /**
   * The address Privy lists for the wallet: the one the user is shown and
   * sends coins to. It has to be the native segwit address of `publicKey`.
   */
  address: string
  /**
   * Has Privy sign one 32-byte hash with the wallet's key (its "raw sign").
   * Privy signs whatever hash it is given, so everything that makes the
   * signature a Bitcoin one happens in this class.
   */
  signHash: (hash: Uint8Array) => Promise<Uint8Array>
  /** Ends the Privy login this wallet belongs to (supplied by the auth store). */
  logout: () => Promise<void>
  /**
   * Asked after a request failed: whether the Privy login behind this wallet
   * is gone. The auth store answers, and when it is gone has dropped it by
   * then; the wallet store turns this address watch-only shortly after.
   */
  loginLost: () => Promise<boolean>
}

/** The order of secp256k1. A signature's `s` is as valid given as `n - s`. */
const CURVE_ORDER = BigInt(
  '0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141',
)
const HALF_CURVE_ORDER = CURVE_ORDER / 2n
const RECOVERY_IDS = [0, 1, 2, 3] as const

/**
 * `r` and `s` out of a DER-encoded signature, 32 bytes each, or null when the
 * bytes are not one: `30 len 02 len r 02 len s`.
 */
const fromDer = (bytes: Uint8Array): Uint8Array | null => {
  if (bytes.length < 8 || bytes[0] !== 0x30 || bytes[1] !== bytes.length - 2) {
    return null
  }
  let at = 2
  const readInteger = (): Uint8Array | null => {
    if (bytes[at] !== 0x02) return null
    const end = at + 2 + bytes[at + 1]
    if (end > bytes.length) return null
    let value = bytes.subarray(at + 2, end)
    at = end
    // A leading zero only says the number is positive.
    while (value.length > 32 && value[0] === 0) value = value.subarray(1)
    if (value.length === 0 || value.length > 32) return null
    const padded = new Uint8Array(32)
    padded.set(value, 32 - value.length)
    return padded
  }
  const r = readInteger()
  const s = r && readInteger()
  return r && s && at === bytes.length ? Uint8Array.from([...r, ...s]) : null
}

/**
 * The signatures an answer could hold, each as 64 bytes of `r` then `s`.
 * Privy documents the answer as hex and not its layout, so the layouts a
 * signer commonly returns are all read: bare, with a recovery byte before or
 * after, and DER.
 */
const signaturesIn = (answer: Uint8Array): Uint8Array[] => {
  if (answer.length === 64) return [answer]
  if (answer.length === 65) return [answer.subarray(0, 64), answer.subarray(1)]
  const der = fromDer(answer)
  return der ? [der] : []
}

/** The same signature with `s` in the low half, the only form nodes relay. */
const withLowS = (signature: Uint8Array): Uint8Array => {
  const s = BigInt(toHex(signature.subarray(32)))
  if (s <= HALF_CURVE_ORDER) return signature
  const low = hexToBytes(
    `0x${(CURVE_ORDER - s).toString(16).padStart(64, '0')}`,
  )
  return Uint8Array.from([...signature.subarray(0, 32), ...low])
}

/**
 * Privy's answer as a signature of `hash` by this wallet's key, 64 bytes.
 * The answer comes from Privy's servers and the signed transaction goes
 * straight to broadcast, so it is checked here against the key and the hash
 * that was sent: nothing else stands between a wrong answer and the chain.
 *
 * @throws {PrivySignatureError} when the answer holds no such signature
 */
const verifiedSignature = (
  answer: Uint8Array,
  hash: Uint8Array,
  publicKey: Uint8Array,
): Buffer => {
  const candidates = signaturesIn(answer)
  if (candidates.length === 0) throw new PrivySignatureError('not_a_signature')
  for (const candidate of candidates) {
    try {
      const signature = withLowS(candidate)
      if (tinysecp.verify(hash, publicKey, signature, true)) {
        return Buffer.from(signature)
      }
    } catch {
      // Not a signature at all (r or s out of range): try the next reading.
    }
  }
  throw new PrivySignatureError('different_transaction')
}

/**
 * The embedded Bitcoin wallet of a Privy login (Google / email): native
 * segwit (P2WPKH), the kind the app's own Bitcoin wallets are.
 *
 * Privy holds the key and signs hashes, nothing more. MEW's API builds the
 * transaction as for every Bitcoin wallet; this class works out the hash of
 * each input, has Privy sign it, checks the signature and puts the
 * transaction together. MEW broadcasts it. Privy shows no prompt of its own,
 * so the app's review screen is the user's consent.
 *
 * Disconnecting it logs out of Privy; the wallet store then falls back to
 * the same address as watch-only.
 */
class PrivyBitcoinWallet extends BaseBtcWallet {
  private readonly publicKey: Buffer
  private readonly address: string
  private readonly signHash: (hash: Uint8Array) => Promise<Uint8Array>
  private readonly logout: () => Promise<void>
  private readonly loginLost: () => Promise<boolean>

  constructor({
    chainName,
    publicKey,
    address,
    signHash,
    logout,
    loginLost,
  }: PrivyBitcoinWalletOptions) {
    super(chainName)
    const key = Buffer.from(publicKey.replace(/^0x/, ''), 'hex')
    if (!tinysecp.isPoint(key)) {
      throw new Error('The Privy wallet has no usable public key')
    }
    // Segwit takes the key in its short (compressed) form only.
    this.publicKey = Buffer.from(tinysecp.pointCompress(key, true))
    const info = INFO_MAP[chainName]
    const own = info.paymentType({ ...info, pubkey: this.publicKey }).address
    // Coins sent to an address this key cannot spend from would be lost, so
    // no wallet is built on a mismatch.
    if (!own || own !== address) {
      throw new Error(
        'The address Privy lists for the wallet is not the address of its key',
      )
    }
    this.address = own
    this.signHash = signHash
    this.logout = logout
    this.loginLost = loginLost
  }

  /**
   * Have Privy sign `hash`, and take only a signature this wallet's key made
   * of it. A failure with the login gone is reported as the expired login it
   * is, so the user is told to log in again.
   */
  private async sign(hash: Uint8Array): Promise<Buffer> {
    let answer: Uint8Array
    try {
      answer = await this.signHash(hash)
    } catch (error) {
      if (await this.loginLost()) throw new PrivyLoginExpiredError()
      throw error
    }
    return verifiedSignature(answer, hash, this.publicKey)
  }

  // The wallet store does not await this, so it must never reject.
  override async disconnect(): Promise<boolean> {
    try {
      await this.logout()
      return true
    } catch {
      return false
    }
  }

  override async getAddress(): Promise<string> {
    return this.address
  }

  override async getPublicKey(): Promise<HexPrefixedString> {
    return toHex(this.publicKey) as HexPrefixedString
  }

  override getWalletType(): WalletType {
    return WalletType.PRIVY
  }

  override async SignTransaction(
    serializedTx: HexPrefixedString,
  ): Promise<PostSignedTransaction> {
    const psbt = Psbt.fromHex(serializedTx, {
      network: INFO_MAP[this.chainName].network,
    })
    const signer = {
      publicKey: this.publicKey,
      sign: (hash: Buffer) => this.sign(hash),
    }
    // One input at a time: each is its own request to Privy, and Privy may
    // ask the user for a passkey before it answers one.
    for (let input = 0; input < psbt.inputCount; input++) {
      await psbt.signInputAsync(input, signer)
    }
    psbt.finalizeAllInputs()
    return { signed: `0x${psbt.extractTransaction(false).toHex()}` }
  }

  /** A message signed as the app's own Bitcoin wallets sign one. */
  override async SignMessage(options: {
    message: string
    options?: unknown
  }): Promise<HexPrefixedString> {
    const signer = {
      sign: async (hash: Buffer) => {
        const signature = await this.sign(hash)
        // The format carries which of the keys a signature recovers to; Privy
        // is not asked for it, the key is known here.
        const recovery = RECOVERY_IDS.find(id => {
          const recovered = tinysecp.recover(hash, signature, id, true)
          return recovered !== null && this.publicKey.equals(recovered)
        })
        if (recovery === undefined) {
          throw new PrivySignatureError('different_transaction')
        }
        return { signature, recovery }
      },
    }
    const signature = await bitcoinMessage.signAsync(
      toHex(options.message),
      signer,
      true,
      { segwitType: 'p2wpkh' },
    )
    return signature.toString('base64') as HexPrefixedString
  }
}

export default PrivyBitcoinWallet
