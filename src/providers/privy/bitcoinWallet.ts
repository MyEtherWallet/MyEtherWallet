import {
  create,
  getAllUserEmbeddedBitcoinWallets,
  isUnifiedWallet,
  rawSign,
} from '@privy-io/js-sdk-core'
import type Privy from '@privy-io/js-sdk-core'
import { hexToBytes, isHex, toHex } from 'viem'
import type { PrivyUser } from './user'

/**
 * The embedded Bitcoin wallet of a Privy login.
 *
 * Privy's part in Bitcoin is small: it makes the wallet and it signs a hash
 * with the wallet's key ("raw sign"). It builds no Bitcoin transaction and
 * sends none: MEW's API builds the transaction and broadcasts it, as for
 * every other Bitcoin wallet, and `PrivyBitcoinWallet` does the signing work
 * in between.
 *
 * The wallet comes from the same seed as the login's Ethereum wallet: the
 * recovery phrase gives its address at m/84'/0'/0'/0/0 (checked against a
 * live account on 2026-12-17, with the Bitcoin wallet made first). Privy
 * hands the phrase out through the Ethereum wallet only. The Bitcoin wallet
 * itself is taken out of Privy as a private key, on the wallet export page.
 *
 * Reach this module through a dynamic `import()` only, like every module that
 * loads the Privy SDK.
 */

/** Native segwit (P2WPKH, `bc1q…`): the address type the app's Bitcoin wallets use. */
const CHAIN_TYPE = 'bitcoin-segwit'

/** What the app needs of the user's Bitcoin wallet to show it and sign with it. */
export type PrivyBitcoinAccount = {
  /** Privy's id of the wallet: what a signing request names. */
  id: string
  address: string
  /** The wallet's compressed public key, hex. */
  publicKey: string
}

/**
 * The user's embedded native segwit wallet, or null while none has been
 * created. Only a wallet Privy's wallet API can sign with counts: raw signing
 * reaches no other kind. Of several, the first one made, so that the address
 * the user sees never changes.
 */
export const embeddedBitcoinWallet = (
  user: PrivyUser | null,
): PrivyBitcoinAccount | null => {
  for (const wallet of getAllUserEmbeddedBitcoinWallets(user)) {
    if (wallet.chain_type !== CHAIN_TYPE || !isUnifiedWallet(wallet)) continue
    return {
      id: wallet.id,
      address: wallet.address,
      publicKey: wallet.public_key,
    }
  }
  return null
}

/**
 * Key that makes creating this user's Bitcoin wallet safe to repeat: Privy
 * answers a second create that carries the same key with the wallet it
 * already made. The SDK's own key maker knows Ethereum and Solana only, so
 * this one is built the same way under a name of its own.
 *
 * Privy also answers a create it refused with that refusal again, for a day,
 * under the same key. So the name changes with the request: `auto-btc-segwit`
 * was the key of the creates that asked for a derived wallet, all refused.
 */
export const bitcoinWalletIdempotencyKey = async (
  user: PrivyUser,
): Promise<string> => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${user.id}-auto-btc-segwit-own-key`),
  )
  return toHex(new Uint8Array(digest)).slice(2)
}

/**
 * Have Privy create the user's Bitcoin wallet. The wallet shows up among the
 * user's linked accounts: ask Privy for the user again to read it.
 *
 * Only the kind of wallet is asked for. A request that names a wallet to
 * derive from is refused for a wallet the user owns ("derivation is not
 * supported for user-owned wallets"), and is not needed: Privy makes every
 * wallet of a user from that user's own seed.
 */
export const createBitcoinWallet = async (
  privy: Privy,
  user: PrivyUser,
): Promise<void> => {
  await create(privy, {
    request: { chain_type: CHAIN_TYPE },
    headers: {
      'privy-idempotency-key': await bitcoinWalletIdempotencyKey(user),
    },
  })
}

/**
 * A function that has Privy sign one hash with the wallet `walletId`, and
 * resolves with the bytes Privy answered with.
 *
 * The request is authorized by the user's own signer in the wallet iframe,
 * which is where Privy asks for a passkey when the account has one. An answer
 * that is not hex comes back as no bytes at all; the wallet checks every
 * answer against its key and refuses that one like any other wrong one.
 */
export const bitcoinHashSigner =
  (privy: Privy, walletId: string) =>
  async (hash: Uint8Array): Promise<Uint8Array> => {
    const answer = await rawSign(
      privy,
      request => privy.embeddedWallet.signWithUserSigner(request),
      { wallet_id: walletId, params: { hash: toHex(hash) } },
    )
    const signature: unknown = answer?.data?.signature
    return isHex(signature) && signature.length % 2 === 0
      ? hexToBytes(signature)
      : new Uint8Array(0)
  }
