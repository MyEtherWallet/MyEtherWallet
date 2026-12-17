import { describe, expect, it, vi } from 'vitest'
import type Privy from '@privy-io/js-sdk-core'
import {
  bitcoinHashSigner,
  bitcoinWalletIdempotencyKey,
  createBitcoinWallet,
  embeddedBitcoinWallet,
} from '@/providers/privy/bitcoinWallet'
import { walletIdempotencyKey, type PrivyUser } from '@/providers/privy/user'

const PUBLIC_KEY =
  '034f355bdcb7cc0af728ef3cceb9615d90684bb5b2ca5f859ab0f0b704075871aa'

const segwitWallet = {
  type: 'wallet',
  id: 'btc-1',
  address: 'bc1qfm6x0yhghl5dy25hx5ygvfhc6x5k32d9hqfm5s',
  chain_id: 'bip122:000000000019d6689c085ae165831e93',
  chain_type: 'bitcoin-segwit',
  connector_type: 'embedded',
  wallet_client: 'privy',
  wallet_client_type: 'privy',
  wallet_index: 0,
  delegated: false,
  imported: false,
  public_key: PUBLIC_KEY,
  recovery_method: 'privy-v2',
  user_can_sign: true,
  verified_at: 1,
  first_verified_at: 1,
  latest_verified_at: 1,
}
const ethereumWallet = {
  ...segwitWallet,
  id: 'eth-1',
  address: '0x1111111111111111111111111111111111111111',
  chain_id: 'eip155:1',
  chain_type: 'ethereum',
}

const userWith = (accounts: unknown[], id = 'did:privy:1'): PrivyUser =>
  ({
    id,
    created_at: 1_000,
    has_accepted_terms: false,
    is_guest: false,
    linked_accounts: accounts,
    mfa_methods: [],
  }) as unknown as PrivyUser

/** The parts of the Privy client the SDK's wallet calls use. */
const fakePrivy = (answer: unknown = {}) => {
  const fetchPrivyRoute = vi.fn(async () => answer)
  const signWithUserSigner = vi.fn(async () => ({ signature: 'dXNlci1zaWc=' }))
  const privy = {
    fetchPrivyRoute,
    getCompiledPath: () => 'https://privy.test/api/v1/wallets/btc-1/raw_sign',
    app: { appId: 'app-1' },
    embeddedWallet: { signWithUserSigner },
  } as unknown as Privy
  return { privy, fetchPrivyRoute, signWithUserSigner }
}

describe('embeddedBitcoinWallet', () => {
  it("finds the user's native segwit wallet, with what signing needs", () => {
    const user = userWith([ethereumWallet, segwitWallet])

    expect(embeddedBitcoinWallet(user)).toEqual({
      id: 'btc-1',
      address: segwitWallet.address,
      publicKey: PUBLIC_KEY,
    })
  })

  it.each([
    ['there is no user', null],
    ['the user has no wallet', userWith([])],
    ['the user only has an Ethereum wallet', userWith([ethereumWallet])],
    [
      'the only Bitcoin wallet is a taproot one, an address type the app does not use',
      userWith([{ ...segwitWallet, chain_type: 'bitcoin-taproot' }]),
    ],
    [
      "the wallet has no id, so Privy's wallet API cannot be asked to sign with it",
      userWith([{ ...segwitWallet, id: null }]),
    ],
    [
      'the wallet is of the kind held on the device, which raw signing does not reach',
      userWith([{ ...segwitWallet, recovery_method: 'privy' }]),
    ],
    [
      'the wallet was connected from outside, not made by Privy',
      userWith([{ ...segwitWallet, connector_type: 'injected' }]),
    ],
  ])('finds none when %s', (_why, user) => {
    expect(embeddedBitcoinWallet(user)).toBeNull()
  })

  it('takes the first of several, so the address stays the same', () => {
    const second = { ...segwitWallet, id: 'btc-2', wallet_index: 1 }

    expect(embeddedBitcoinWallet(userWith([second, segwitWallet]))?.id).toBe(
      'btc-1',
    )
  })
})

describe('bitcoinWalletIdempotencyKey', () => {
  it('is the same every time for one user', async () => {
    const user = userWith([])

    expect(await bitcoinWalletIdempotencyKey(user)).toBe(
      await bitcoinWalletIdempotencyKey(user),
    )
    expect(await bitcoinWalletIdempotencyKey(user)).toMatch(/^[0-9a-f]{64}$/)
  })

  it('differs from user to user', async () => {
    expect(
      await bitcoinWalletIdempotencyKey(userWith([], 'did:privy:1')),
    ).not.toBe(await bitcoinWalletIdempotencyKey(userWith([], 'did:privy:2')))
  })

  // With the Ethereum wallet's key, Privy would answer the create with the
  // Ethereum wallet it made under that key, or refuse the reuse.
  it("is not the key the user's Ethereum wallet was created under", async () => {
    const user = userWith([])

    expect(await bitcoinWalletIdempotencyKey(user)).not.toBe(
      await walletIdempotencyKey(user),
    )
  })

  // Privy answers a create it refused with the same refusal for a day, to
  // whoever asks again under the same key. The creates that asked for a
  // derived wallet were all refused, under the key built on this name.
  it('is not the key the refused creates of a derived wallet were sent under', async () => {
    const user = userWith([])
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`${user.id}-auto-btc-segwit`),
    )
    const refused = Array.from(new Uint8Array(digest), byte =>
      byte.toString(16).padStart(2, '0'),
    ).join('')

    expect(await bitcoinWalletIdempotencyKey(user)).not.toBe(refused)
  })
})

describe('createBitcoinWallet', () => {
  it('asks Privy for one native segwit wallet, under a key that makes repeating it harmless', async () => {
    const { privy, fetchPrivyRoute } = fakePrivy()
    const user = userWith([ethereumWallet])

    await createBitcoinWallet(privy, user)

    expect(fetchPrivyRoute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ method: 'POST', path: '/api/v1/wallets' }),
      {
        body: expect.objectContaining({ chain_type: 'bitcoin-segwit' }),
        headers: {
          'privy-idempotency-key': await bitcoinWalletIdempotencyKey(user),
        },
      },
    )
  })

  // Privy refuses a request that names a wallet to derive from, for a user's
  // own wallets ("derivation is not supported for user-owned wallets"), so
  // only the kind of wallet is asked for. Privy makes it from the user's own
  // seed all the same.
  it('asks for the kind of wallet and names no wallet to derive it from', async () => {
    const { privy, fetchPrivyRoute } = fakePrivy()

    await createBitcoinWallet(privy, userWith([ethereumWallet]))

    expect(fetchPrivyRoute.mock.calls[0]).toEqual([
      expect.anything(),
      expect.objectContaining({ body: { chain_type: 'bitcoin-segwit' } }),
    ])
  })

  it("passes Privy's refusal on", async () => {
    const { privy, fetchPrivyRoute } = fakePrivy()
    fetchPrivyRoute.mockRejectedValue(new Error('not allowed'))

    await expect(
      createBitcoinWallet(privy, userWith([ethereumWallet])),
    ).rejects.toThrow('not allowed')
  })
})

describe('bitcoinHashSigner', () => {
  const HASH = new Uint8Array(32).fill(0xab)
  const signed = (signature: unknown) => ({
    method: 'raw_sign',
    data: { signature, encoding: 'hex' },
  })

  it('has Privy sign the hash, and nothing but the hash, with that wallet', async () => {
    const { privy, fetchPrivyRoute } = fakePrivy(signed('0x0102'))

    await bitcoinHashSigner(privy, 'btc-1')(HASH)

    expect(fetchPrivyRoute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        method: 'POST',
        path: '/api/v1/wallets/:wallet_id/raw_sign',
      }),
      expect.objectContaining({
        params: { wallet_id: 'btc-1' },
        body: { params: { hash: `0x${'ab'.repeat(32)}` } },
      }),
    )
  })

  it("returns the signature's bytes", async () => {
    const { privy } = fakePrivy(signed('0x0102ff'))

    expect(await bitcoinHashSigner(privy, 'btc-1')(HASH)).toEqual(
      Uint8Array.from([1, 2, 255]),
    )
  })

  it("authorizes the request with the user's own signer, which is where a passkey is asked for", async () => {
    const { privy, fetchPrivyRoute, signWithUserSigner } = fakePrivy(
      signed('0x01'),
    )

    await bitcoinHashSigner(privy, 'btc-1')(HASH)

    expect(signWithUserSigner).toHaveBeenCalledOnce()
    expect(fetchPrivyRoute.mock.calls[0]).toEqual([
      expect.anything(),
      expect.objectContaining({
        headers: expect.objectContaining({
          'privy-authorization-signature': 'dXNlci1zaWc=',
        }),
      }),
    ])
  })

  // The wallet checks every answer against its key: no bytes is an answer it
  // refuses, in the user's language.
  it.each([
    ['no data', { method: 'raw_sign' }],
    ['no signature', signed(undefined)],
    ['a signature that is not hex', signed('not hex at all')],
    ['a signature with half a byte', signed('0x123')],
    ['a signature that is not a string', signed(42)],
  ])('returns no bytes for an answer with %s', async (_what, answer) => {
    const { privy } = fakePrivy(answer)

    expect(await bitcoinHashSigner(privy, 'btc-1')(HASH)).toEqual(
      new Uint8Array(0),
    )
  })

  it("passes Privy's failure on, for the wallet to tell an expired login from the rest", async () => {
    const { privy, fetchPrivyRoute } = fakePrivy()
    fetchPrivyRoute.mockRejectedValue(new Error('offline'))

    await expect(bitcoinHashSigner(privy, 'btc-1')(HASH)).rejects.toThrow(
      'offline',
    )
  })
})
