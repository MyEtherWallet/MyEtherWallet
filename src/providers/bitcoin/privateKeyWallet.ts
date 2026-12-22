import { toHex } from 'viem'
import BaseBtcWallet from './baseBitcoinWallet'
import type { PostSignedTransaction } from '../common/types'
import { WalletType, type HexPrefixedString } from '../types'
import HDkey from 'hdkey'

import { Psbt } from 'bitcoinjs-lib'
import { ECPairFactory, type ECPairAPI } from 'ecpair'
import { INFO_MAP } from '../common/btcInfo'
import * as bitcoinMessage from 'bitcoinjs-message'

let ecPairLoading: Promise<ECPairAPI> | undefined

// Loaded on demand: its wasm init is a top-level await, which must stay out
// of the entry chunk.
const loadECPair = (): Promise<ECPairAPI> => {
  ecPairLoading ??= import('tiny-secp256k1')
    .then(ECPairFactory)
    .catch(error => {
      ecPairLoading = undefined
      throw error
    })
  return ecPairLoading
}

export default class BitcoinPrivateKeyWallet extends BaseBtcWallet {
  private privateKey: Buffer
  private walletType: WalletType

  constructor(
    chainName: string,
    hdkeyInstance: HDkey | { privateKey: Buffer },
    walletType?: WalletType,
  ) {
    super(chainName)
    this.privateKey = hdkeyInstance.privateKey!
    this.walletType = walletType || WalletType.PRIVATE_KEY
  }

  override async SignTransaction(
    serializedTx: HexPrefixedString,
  ): Promise<PostSignedTransaction> {
    const ECPair = await loadECPair()
    const priv = ECPair.fromPrivateKey(this.privateKey, {
      network: INFO_MAP[this.chainName].network,
    })
    const psbt = Psbt.fromHex(serializedTx, {
      network: INFO_MAP[this.chainName].network,
    })

    psbt.signAllInputs(priv)
    psbt.finalizeAllInputs()
    const tx = psbt.extractTransaction(false)
    const rsig = tx.toHex()
    return Promise.resolve({
      signed: `0x${rsig}`,
    })
  }

  override getWalletType(): WalletType {
    return this.walletType
  }

  override async getAddress(): Promise<string> {
    const ECPair = await loadECPair()
    const priv = ECPair.fromPrivateKey(this.privateKey, {
      network: INFO_MAP[this.chainName].network,
    })
    const publicKey = priv.publicKey
    const { address } = INFO_MAP[this.chainName].paymentType({
      ...INFO_MAP[this.chainName],
      pubkey: publicKey,
    })
    return address!
  }

  override async getPublicKey(): Promise<HexPrefixedString> {
    const ECPair = await loadECPair()
    const priv = ECPair.fromPrivateKey(this.privateKey, {
      network: INFO_MAP[this.chainName].network,
    })
    return toHex(priv.publicKey) as HexPrefixedString
  }

  override async SignMessage(options: {
    message: string
    options?: unknown
  }): Promise<HexPrefixedString> {
    const signature = await bitcoinMessage.signAsync(
      toHex(options.message),
      this.privateKey,
      true,
      {
        segwitType: 'p2wpkh',
      },
    )
    return signature.toString('base64') as HexPrefixedString
  }
}
