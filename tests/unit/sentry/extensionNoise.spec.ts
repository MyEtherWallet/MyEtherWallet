import { describe, it, expect } from 'vitest'
import {
  InvalidAddressError,
  WaitForTransactionReceiptTimeoutError,
} from 'viem'
import {
  isBenignBackProjectionServerError,
  isBenignBalanceHistoryNotAcceptable,
  isBenignPurchaseInfoForbidden,
  isBluetoothGattDisconnectedError,
  isCoinNotFoundApiError,
  isEip6963NullProviderError,
  isEnkryptNotInitializedError,
  isExpectedTradeClientError,
  isExtensionContextInvalidatedError,
  isExtensionOrProviderError,
  isForeignStackOverflow,
  isIndexedDbMutationError,
  isInvalidWalletAddressError,
  isLedgerAppNotOpenError,
  isLockedDeviceError,
  isMetaMaskSdkDecryptError,
  isMetaMaskSdkKeysNotExchangedError,
  isMetaMaskSdkUndefinedProviderError,
  isNullishUnhandledRejection,
  isProviderNotFoundError,
  isProviderProxyRemoveListenerError,
  isRainbowKitNotFoundError,
  isStorageQuotaExceededError,
  isTransactionReceiptTimeoutError,
  isTrezorHandshakeError,
  isWalletConnectPublishFailedError,
  isWalletConnectStaleSessionTopicError,
  isWalletConnectSubscribeInterruptedError,
  isWatchOnlyWalletSignError,
} from '@/sentry/extensionNoise'
import { describeMewApiFetchError } from '@/utils/mewApiFetchError'
import { toReportableWalletError } from '@/utils/walletUtils'
import configs from '@/configs'

describe('isExtensionOrProviderError', () => {
  it('is true for the EIP-1193 4900 "disconnected" rejection from an extension', () => {
    // The exact production payload (serialized plain object, no parsed frames).
    expect(
      isExtensionOrProviderError({
        code: 4900,
        message: 'The provider is disconnected from all chains.',
        stack:
          'Error: The provider is disconnected from all chains.\n    at s (chrome-extension://acmacodkjbdgmoleebolmdjonilkdbch/background.js:2:7674223)',
      }),
    ).toBe(true)
  })

  it('is true for benign EIP-1193 provider codes regardless of stack', () => {
    expect(isExtensionOrProviderError({ code: 4001 })).toBe(true) // user rejected
    expect(isExtensionOrProviderError({ code: 4901 })).toBe(true) // chain disconnected
    expect(isExtensionOrProviderError({ code: -32002 })).toBe(true) // request pending
  })

  it('is true when the stack points at any browser extension scheme', () => {
    expect(
      isExtensionOrProviderError({
        // no benign code → forces the chrome-extension stack branch
        message: 'boom',
        stack: 'Error\n    at s (chrome-extension://abc/background.js:1:1)',
      }),
    ).toBe(true)
    expect(
      isExtensionOrProviderError({
        message: 'boom',
        stack: 'Error\n    at moz-extension://abc/background.js:1:1',
      }),
    ).toBe(true)
    expect(
      isExtensionOrProviderError({
        message: 'boom',
        stack: 'Error\n    at safari-web-extension://abc/x.js:1:1',
      }),
    ).toBe(true)
  })

  it('is false for a genuine app error (no extension stack, non-provider code)', () => {
    expect(
      isExtensionOrProviderError({
        message: "Cannot read properties of undefined (reading 'x')",
        stack:
          'TypeError: ...\n    at https://app.myetherwallet.com/assets/index-abc.js:1:1',
      }),
    ).toBe(false)
  })

  it('is false for non-benign provider-looking codes (e.g. -32603 internal)', () => {
    expect(
      isExtensionOrProviderError({ code: -32603, message: 'Internal' }),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isExtensionOrProviderError(null)).toBe(false)
    expect(isExtensionOrProviderError(undefined)).toBe(false)
    expect(isExtensionOrProviderError('chrome-extension://x')).toBe(false)
    expect(isExtensionOrProviderError(new Error('plain'))).toBe(false)
  })
})

describe('isExtensionContextInvalidatedError', () => {
  it('is true for the exact production payload (serialized JSON-RPC object)', () => {
    // APP-MEW-WEB-1JD: the injected Rabby provider rejects a connect request
    // with a raw object after its extension context was torn down.
    expect(
      isExtensionContextInvalidatedError({
        code: -32603,
        data: { originalError: {} },
        message: 'Extension context invalidated.',
      }),
    ).toBe(true)
  })

  it('is true for an Error-object payload and matches regardless of casing/surrounding text', () => {
    expect(
      isExtensionContextInvalidatedError(
        new Error('Extension context invalidated.'),
      ),
    ).toBe(true)
    expect(
      isExtensionContextInvalidatedError(
        new Error('Error: extension context invalidated'),
      ),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(
      isExtensionContextInvalidatedError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    // A different -32603 internal error must NOT be swept up by the code alone.
    expect(
      isExtensionContextInvalidatedError({ code: -32603, message: 'Internal' }),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isExtensionContextInvalidatedError(null)).toBe(false)
    expect(isExtensionContextInvalidatedError(undefined)).toBe(false)
    expect(
      isExtensionContextInvalidatedError('Extension context invalidated.'),
    ).toBe(false)
    expect(isExtensionContextInvalidatedError({ message: 42 })).toBe(false)
  })
})

describe('isInvalidWalletAddressError', () => {
  it('is true for a real viem InvalidAddressError instance', () => {
    // The exact production trigger: a wallet returns a malformed account
    // address from eth_requestAccounts and viem's getAddress throws.
    const err = new InvalidAddressError({
      address: '87ee29ce5319f07638605abc5f053e40d4e1b1d94e',
    })
    expect(isInvalidWalletAddressError(err)).toBe(true)
  })

  it('is true for the serialized production payload (plain object with name)', () => {
    // Sentry hands beforeSend the original exception, but be robust to a
    // serialized plain object carrying only the viem error name.
    expect(
      isInvalidWalletAddressError({
        name: 'InvalidAddressError',
        message: 'Address "87ee29ce…94e" is invalid.',
      }),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(
      isInvalidWalletAddressError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(isInvalidWalletAddressError(new Error('boom'))).toBe(false)
    expect(
      isInvalidWalletAddressError({ name: 'SomeOtherError', message: 'x' }),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isInvalidWalletAddressError(null)).toBe(false)
    expect(isInvalidWalletAddressError(undefined)).toBe(false)
    expect(isInvalidWalletAddressError('InvalidAddressError')).toBe(false)
  })
})

describe('isProviderNotFoundError', () => {
  it('is true for a wagmi ProviderNotFoundError (matched by name)', () => {
    // The exact production trigger: a connector calls getProvider() with no
    // injected wallet present and @wagmi/core throws ProviderNotFoundError.
    expect(
      isProviderNotFoundError({
        name: 'ProviderNotFoundError',
        message: 'Provider not found.',
      }),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(isProviderNotFoundError(new Error('boom'))).toBe(false)
    expect(isProviderNotFoundError({ name: 'TypeError', message: 'x' })).toBe(
      false,
    )
  })

  it('is false for non-object inputs', () => {
    expect(isProviderNotFoundError(null)).toBe(false)
    expect(isProviderNotFoundError(undefined)).toBe(false)
    expect(isProviderNotFoundError('Provider not found.')).toBe(false)
  })
})

describe('isStorageQuotaExceededError', () => {
  it('is true for a real DOMException QuotaExceededError (async IndexedDB write)', () => {
    // The exact production trigger: a third-party library's IndexedDB write
    // rejects when the browser's per-origin quota is exhausted.
    const err = new DOMException(
      'The current transaction exceeded its quota limitations.',
      'QuotaExceededError',
    )
    expect(isStorageQuotaExceededError(err)).toBe(true)
  })

  it('is true for the serialized production payload (plain object with name)', () => {
    expect(
      isStorageQuotaExceededError({
        name: 'QuotaExceededError',
        message: 'The current transaction exceeded its quota limitations.',
      }),
    ).toBe(true)
  })

  it('is true when only the legacy DOMException code 22 survives serialization', () => {
    // Sentry tags this issue with `DOMException.code: 22` (QUOTA_EXCEEDED_ERR).
    expect(isStorageQuotaExceededError({ code: 22, message: 'quota' })).toBe(
      true,
    )
  })

  it('is false for a genuine app error', () => {
    expect(
      isStorageQuotaExceededError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(
      isStorageQuotaExceededError({ name: 'SomeOtherError', code: 1 }),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isStorageQuotaExceededError(null)).toBe(false)
    expect(isStorageQuotaExceededError(undefined)).toBe(false)
    expect(isStorageQuotaExceededError('QuotaExceededError')).toBe(false)
  })
})

describe('isTrezorHandshakeError', () => {
  it('is true for the Trezor Connect "handshake failed" Error', () => {
    // The exact production trigger: the Trezor Connect popup/iframe fails to
    // handshake with connect.trezor.io and @trezor/connect throws a plain Error.
    expect(isTrezorHandshakeError(new Error('handshake failed'))).toBe(true)
  })

  it('is true for the serialized production payload (plain object with message)', () => {
    expect(isTrezorHandshakeError({ message: 'handshake failed' })).toBe(true)
  })

  it('matches regardless of surrounding text / casing', () => {
    expect(
      isTrezorHandshakeError(new Error('TrezorConnect: Handshake failed')),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(
      isTrezorHandshakeError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(isTrezorHandshakeError(new Error('popup failed to open'))).toBe(
      false,
    )
  })

  it('is false for non-object inputs', () => {
    expect(isTrezorHandshakeError(null)).toBe(false)
    expect(isTrezorHandshakeError(undefined)).toBe(false)
    expect(isTrezorHandshakeError('handshake failed')).toBe(false)
  })
})

describe('isForeignStackOverflow', () => {
  // Builds a Sentry ErrorEvent-shaped payload for a single exception value.
  const evt = (
    value: string,
    frames?: Array<{ filename?: unknown }>,
    type = 'RangeError',
  ) => ({
    exception: {
      values: [
        {
          type,
          value,
          ...(frames ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  })

  it('is true for the production payload: iOS masked frame, no app origin', () => {
    // APP-MEW-WEB-BB: single frame Sentry could not attribute to a file
    // (rendered as `undefined:38:249`), from an injected/extension script.
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: undefined, lineno: 38, colno: 249 } as {
            filename?: unknown
          },
        ]),
      ),
    ).toBe(true)
  })

  it('is true when frames point at iOS webkit-masked-url (extension/injected)', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'webkit-masked-url://hidden/' },
        ]),
      ),
    ).toBe(true)
  })

  it('is true when there is no parsed stacktrace at all', () => {
    expect(
      isForeignStackOverflow(evt('Maximum call stack size exceeded.')),
    ).toBe(true)
  })

  it('is true regardless of exception type when the message matches', () => {
    // Some iOS payloads surface the message on a generic Error type.
    expect(
      isForeignStackOverflow(
        evt(
          'RangeError: Maximum call stack size exceeded',
          [{ filename: undefined }],
          'Error',
        ),
      ),
    ).toBe(true)
  })

  it('is FALSE for a genuine in-app stack overflow (carries an app frame)', () => {
    // A real MEW recursion — must NOT be dropped.
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://app.myetherwallet.com/assets/index-abc.js' },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE when an app frame appears anywhere among masked frames', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'webkit-masked-url://hidden/' },
          { filename: undefined },
          { filename: 'https://app.myetherwallet.com/assets/chunk-x.js' },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE for a localhost (dev) app frame', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://localhost:8080/src/App.vue' },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE for a relative /assets/ app bundle path', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: '/assets/index-abc.js' },
        ]),
      ),
    ).toBe(false)
  })

  it('is true for an extension bundle whose path merely contains /assets/', () => {
    // `/assets/` must be anchored: chrome-extension://…/assets/… is NOT ours.
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'chrome-extension://abcd/assets/foo.js' },
        ]),
      ),
    ).toBe(true)
  })

  it('is true for a look-alike host (not our anchored domain)', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://notmyetherwallet.com/assets/x.js' },
        ]),
      ),
    ).toBe(true)
  })

  it('is true when every frame is the page document URL (Chrome iOS injected script)', () => {
    // APP-MEW-WEB-1SP / 1SN / 1GE: Chrome Mobile iOS injects a script into the
    // page and its frames carry the document URL itself, not a script file.
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://app.myetherwallet.com/' },
        ]),
      ),
    ).toBe(true)
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://app.myetherwallet.com/access' },
          { filename: 'https://app.myetherwallet.com/' },
        ]),
      ),
    ).toBe(true)
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://app.myetherwallet.com/portfolio/stock/USHYon' },
          { filename: '/access' },
          { filename: 'https://app.myetherwallet.com/swap?token=a.js' },
        ]),
      ),
    ).toBe(true)
  })

  it('is FALSE when a real bundle frame sits among document-URL frames', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'https://app.myetherwallet.com/access' },
          { filename: '[native code]' },
          {
            filename: 'https://app.myetherwallet.com/assets/index-CdBOKFxJ.js',
          },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE for a dev-server module frame with a query string', () => {
    expect(
      isForeignStackOverflow(
        evt('Maximum call stack size exceeded.', [
          { filename: 'http://localhost:5173/src/App.vue?t=1732100000000' },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE for a non-stack-overflow error, even with no app frame', () => {
    expect(
      isForeignStackOverflow(
        evt("Cannot read properties of undefined (reading 'x')", [
          { filename: undefined },
        ]),
      ),
    ).toBe(false)
  })

  it('is FALSE for empty / non-object / frameless-exception inputs', () => {
    expect(isForeignStackOverflow(null)).toBe(false)
    expect(isForeignStackOverflow(undefined)).toBe(false)
    expect(isForeignStackOverflow({})).toBe(false)
    expect(isForeignStackOverflow({ exception: { values: [] } })).toBe(false)
  })
})

describe('isTransactionReceiptTimeoutError', () => {
  it('is true for a real viem WaitForTransactionReceiptTimeoutError instance', () => {
    const err = new WaitForTransactionReceiptTimeoutError({ hash: '0xabc' })
    expect(isTransactionReceiptTimeoutError(err)).toBe(true)
  })

  it('is true for the serialized production payload (plain object with name)', () => {
    // Sentry hands beforeSend the original exception, but be robust to a
    // serialized plain object carrying only the viem error name.
    expect(
      isTransactionReceiptTimeoutError({
        name: 'WaitForTransactionReceiptTimeoutError',
        message:
          'Timed out while waiting for transaction with hash "0x99…" to be confirmed.',
      }),
    ).toBe(true)
  })

  it('is true when nested in the cause chain', () => {
    expect(
      isTransactionReceiptTimeoutError({
        name: 'SomeWrapperError',
        cause: { name: 'WaitForTransactionReceiptTimeoutError' },
      }),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(
      isTransactionReceiptTimeoutError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(
      isTransactionReceiptTimeoutError({
        name: 'SomeOtherError',
        message: 'x',
      }),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isTransactionReceiptTimeoutError(null)).toBe(false)
    expect(isTransactionReceiptTimeoutError(undefined)).toBe(false)
    expect(
      isTransactionReceiptTimeoutError('WaitForTransactionReceiptTimeoutError'),
    ).toBe(false)
  })
})

describe('isRainbowKitNotFoundError', () => {
  it('is true for the Error-object rejection from the injected script', () => {
    expect(isRainbowKitNotFoundError(new Error('not found rainbowkit'))).toBe(
      true,
    )
    expect(isRainbowKitNotFoundError({ message: 'not found rainbowkit' })).toBe(
      true,
    )
  })

  it('is true for a bare-string rejection', () => {
    expect(isRainbowKitNotFoundError('not found rainbowkit')).toBe(true)
    // Some handlers prefix the Error name onto the serialized value.
    expect(isRainbowKitNotFoundError('Error: not found rainbowkit')).toBe(true)
  })

  it('is false for our bundled rainbowkit "Connector not found" error', () => {
    expect(isRainbowKitNotFoundError(new Error('Connector not found'))).toBe(
      false,
    )
  })

  it('is false for genuine app errors and non-matching inputs', () => {
    expect(
      isRainbowKitNotFoundError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(isRainbowKitNotFoundError(null)).toBe(false)
    expect(isRainbowKitNotFoundError(undefined)).toBe(false)
    expect(isRainbowKitNotFoundError({ message: 42 })).toBe(false)
    expect(isRainbowKitNotFoundError('something else')).toBe(false)
  })
})

describe('isBluetoothGattDisconnectedError', () => {
  it('is true for the exact Chrome DOMException from the Ledger BLE teardown', () => {
    // The exact production trigger (APP-MEW-WEB-1AY): the Ledger BLE transport
    // fire-and-forgets stopNotifications() after the GATT server disconnected.
    expect(
      isBluetoothGattDisconnectedError({
        name: 'NetworkError',
        code: 19,
        message:
          "Failed to execute 'stopNotifications' on 'BluetoothRemoteGATTCharacteristic': GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.",
      }),
    ).toBe(true)
  })

  it('is true for a real DOMException instance', () => {
    expect(
      isBluetoothGattDisconnectedError(
        new Error(
          "Failed to execute 'readValue' on 'BluetoothRemoteGATTCharacteristic': GATT Server is disconnected.",
        ),
      ),
    ).toBe(true)
  })

  it('is true for a bare-string rejection', () => {
    expect(
      isBluetoothGattDisconnectedError(
        'NetworkError: GATT Server is disconnected. Cannot perform GATT operations.',
      ),
    ).toBe(true)
  })

  it('is false for a genuine app error', () => {
    expect(
      isBluetoothGattDisconnectedError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    // A different BLE error we do NOT want to blanket-suppress.
    expect(
      isBluetoothGattDisconnectedError(
        new Error('GATT operation already in progress'),
      ),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isBluetoothGattDisconnectedError(null)).toBe(false)
    expect(isBluetoothGattDisconnectedError(undefined)).toBe(false)
    expect(isBluetoothGattDisconnectedError({ message: 42 })).toBe(false)
    expect(isBluetoothGattDisconnectedError('something else')).toBe(false)
  })
})

describe('isMetaMaskSdkDecryptError', () => {
  it('drops the MetaMask SDK AES-GCM decrypt rejection (APP-MEW-WEB-CQ)', () => {
    const err = new Error('aes/gcm: invalid ghash tag')
    err.stack =
      'Error: aes/gcm: invalid ghash tag\n' +
      '    at decrypt (/assets/metamask-sdk-RwJkC4lN.js:1:193237)\n' +
      '    at /assets/metamask-sdk-RwJkC4lN.js:1:212867'
    expect(isMetaMaskSdkDecryptError(err)).toBe(true)
  })

  it('ignores the same message from a non-metamask-sdk frame', () => {
    const err = new Error('aes/gcm: invalid ghash tag')
    err.stack =
      'Error: aes/gcm: invalid ghash tag\n' +
      '    at decrypt (/assets/index-abc123.js:1:100)'
    expect(isMetaMaskSdkDecryptError(err)).toBe(false)
  })

  it('ignores an unrelated metamask-sdk error', () => {
    const err = new Error('some other failure')
    err.stack =
      'Error: some other failure\n    at /assets/metamask-sdk-RwJkC4lN.js:1:1'
    expect(isMetaMaskSdkDecryptError(err)).toBe(false)
  })

  it('handles non-error inputs', () => {
    expect(isMetaMaskSdkDecryptError(null)).toBe(false)
    expect(isMetaMaskSdkDecryptError('aes/gcm: invalid ghash tag')).toBe(false)
    expect(isMetaMaskSdkDecryptError({})).toBe(false)
  })
})

describe('isMetaMaskSdkUndefinedProviderError', () => {
  it('drops the MetaMask SDK "undefined provider" rejection (APP-MEW-WEB-SN)', () => {
    const err = new Error('SDK state invalid -- undefined provider')
    err.stack =
      'Error: SDK state invalid -- undefined provider\n' +
      '    at /assets/metamask-sdk-BjvlAT9C.js:27:111644\n' +
      '    at /assets/metamask-sdk-BjvlAT9C.js:1:77170'
    expect(isMetaMaskSdkUndefinedProviderError(err)).toBe(true)
  })

  it('ignores the same message from a non-metamask-sdk frame', () => {
    const err = new Error('SDK state invalid -- undefined provider')
    err.stack =
      'Error: SDK state invalid -- undefined provider\n' +
      '    at /assets/index-abc123.js:1:100'
    expect(isMetaMaskSdkUndefinedProviderError(err)).toBe(false)
  })

  it('ignores an unrelated metamask-sdk error', () => {
    const err = new Error('some other failure')
    err.stack =
      'Error: some other failure\n    at /assets/metamask-sdk-BjvlAT9C.js:1:1'
    expect(isMetaMaskSdkUndefinedProviderError(err)).toBe(false)
  })

  it('handles non-error inputs', () => {
    expect(isMetaMaskSdkUndefinedProviderError(null)).toBe(false)
    expect(
      isMetaMaskSdkUndefinedProviderError(
        'SDK state invalid -- undefined provider',
      ),
    ).toBe(false)
    expect(isMetaMaskSdkUndefinedProviderError({})).toBe(false)
  })
})

describe('isMetaMaskSdkKeysNotExchangedError', () => {
  it.each(['encryptMessage', 'decryptMessage'])(
    'drops the MetaMask SDK %s "Keys not exchanged" rejection (APP-MEW-WEB-1TP / 136)',
    fn => {
      const err = new Error(`${fn}: Keys not exchanged - missing otherPubKey`)
      err.stack =
        `Error: ${fn}: Keys not exchanged - missing otherPubKey\n` +
        `    at V0.${fn} (https://app.myetherwallet.com/assets/metamask-sdk-BJimvDo1.js:1:222670)\n` +
        '    at https://app.myetherwallet.com/assets/metamask-sdk-BJimvDo1.js:1:228141'
      expect(isMetaMaskSdkKeysNotExchangedError(err)).toBe(true)
    },
  )

  it('ignores the same message from a non-metamask-sdk frame', () => {
    const err = new Error(
      'encryptMessage: Keys not exchanged - missing otherPubKey',
    )
    err.stack =
      'Error: encryptMessage: Keys not exchanged - missing otherPubKey\n' +
      '    at /assets/index-abc123.js:1:100'
    expect(isMetaMaskSdkKeysNotExchangedError(err)).toBe(false)
  })

  it('ignores an unrelated metamask-sdk error', () => {
    const err = new Error('some other failure')
    err.stack =
      'Error: some other failure\n    at /assets/metamask-sdk-BJimvDo1.js:1:1'
    expect(isMetaMaskSdkKeysNotExchangedError(err)).toBe(false)
  })

  it('handles non-error inputs', () => {
    expect(isMetaMaskSdkKeysNotExchangedError(null)).toBe(false)
    expect(
      isMetaMaskSdkKeysNotExchangedError(
        'encryptMessage: Keys not exchanged - missing otherPubKey',
      ),
    ).toBe(false)
    expect(isMetaMaskSdkKeysNotExchangedError({})).toBe(false)
  })
})

describe('isIndexedDbMutationError', () => {
  it('is true for the production DOMException payload (Firefox idb-keyval write)', () => {
    // APP-MEW-WEB-1GG: a wallet-SDK idb-keyval write rejects on Firefox with
    // DOMException code 11 (InvalidStateError). Sentry hands beforeSend the
    // original exception, robust to a serialized plain object carrying the
    // browser-native name + code.
    expect(
      isIndexedDbMutationError({
        name: 'InvalidStateError',
        code: 11,
        message:
          'A mutation operation was attempted on a database that did not allow mutations.',
      }),
    ).toBe(true)
  })

  it('is true on the message alone when the numeric code is absent', () => {
    expect(
      isIndexedDbMutationError({
        name: 'InvalidStateError',
        message:
          'A mutation operation was attempted on a database that did not allow mutations.',
      }),
    ).toBe(true)
  })

  it('is false for an InvalidStateError that is not the IDB mutation failure', () => {
    // Every InvalidStateError carries code 11, so the code alone cannot gate
    // the filter — an unrelated InvalidStateError (e.g. from another Web API)
    // with a non-mutation message must NOT be dropped.
    expect(
      isIndexedDbMutationError({
        name: 'InvalidStateError',
        code: 11,
        message: 'The object is in an invalid state.',
      }),
    ).toBe(false)
  })

  it('is false for a genuine app error', () => {
    expect(
      isIndexedDbMutationError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(isIndexedDbMutationError({ name: 'SomeOtherError', code: 11 })).toBe(
      false,
    )
  })

  it('is false for non-object inputs', () => {
    expect(isIndexedDbMutationError(null)).toBe(false)
    expect(isIndexedDbMutationError(undefined)).toBe(false)
    expect(isIndexedDbMutationError('InvalidStateError')).toBe(false)
  })
})

describe('isExpectedTradeClientError', () => {
  it('is true for an OneInchFusion.getQuote 1inch 4xx error (expectedClientError)', () => {
    // The exact shape OneInchFusion.getQuote throws for a 1inch Fusion 400
    // (illiquid/unsupported pair, invalid params) — see APP-MEW-WEB-1F8.
    const err = new Error('Bad Request') as Error & {
      expectedClientError?: boolean
    }
    err.expectedClientError = true
    expect(isExpectedTradeClientError(err)).toBe(true)
  })

  it('is true for a flagged transient axios network error', () => {
    const err = new Error('Network Error') as Error & {
      transientNetworkError?: boolean
    }
    err.transientNetworkError = true
    expect(isExpectedTradeClientError(err)).toBe(true)
  })

  it('is true for the serialized production payload (plain object)', () => {
    expect(
      isExpectedTradeClientError({
        message: 'Bad Request',
        expectedClientError: true,
      }),
    ).toBe(true)
  })

  it('is false when the flag is explicitly false or absent', () => {
    expect(
      isExpectedTradeClientError(
        Object.assign(new Error('Bad Request'), {
          expectedClientError: false,
        }),
      ),
    ).toBe(false)
    expect(
      isExpectedTradeClientError(new Error('Some genuine 5xx failure')),
    ).toBe(false)
  })

  it('is false for a genuine app error carrying unrelated properties', () => {
    expect(isExpectedTradeClientError({ message: 'boom', code: 500 })).toBe(
      false,
    )
  })

  it('is false for non-object inputs', () => {
    expect(isExpectedTradeClientError(null)).toBe(false)
    expect(isExpectedTradeClientError(undefined)).toBe(false)
    expect(isExpectedTradeClientError('Bad Request')).toBe(false)
  })
})

describe('isLockedDeviceError', () => {
  it('drops the @ledgerhq LockedDeviceError by name (APP-MEW-WEB-BH)', () => {
    const err = new Error('Ledger device: Locked device (0x5515)')
    err.name = 'LockedDeviceError'
    expect(isLockedDeviceError(err)).toBe(true)
  })

  it('matches by name even without the 0x5515 message', () => {
    expect(isLockedDeviceError({ name: 'LockedDeviceError' })).toBe(true)
  })

  it('matches the 0x5515 / "locked device" message shape on a plain Error', () => {
    // Covers a rethrow that lost the original @ledgerhq error name.
    expect(
      isLockedDeviceError(new Error('Ledger device: Locked device (0x5515)')),
    ).toBe(true)
    expect(
      isLockedDeviceError({ message: 'the LOCKED DEVICE needs unlocking' }),
    ).toBe(true)
  })

  it('is false for a genuine unrelated app error', () => {
    expect(
      isLockedDeviceError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(isLockedDeviceError({ name: 'TransportStatusError' })).toBe(false)
  })

  it('handles non-error inputs', () => {
    expect(isLockedDeviceError(null)).toBe(false)
    expect(isLockedDeviceError(undefined)).toBe(false)
    expect(isLockedDeviceError('Locked device (0x5515)')).toBe(false)
    expect(isLockedDeviceError({ message: 42 })).toBe(false)
  })
})

describe('isLedgerAppNotOpenError', () => {
  it('drops the TransportStatusError by status code (APP-MEW-WEB-AT)', () => {
    const err = Object.assign(
      new Error('Ledger device: UNKNOWN_ERROR (0x6511)'),
      { name: 'TransportStatusError', statusCode: 0x6511 },
    )
    expect(isLedgerAppNotOpenError(err)).toBe(true)
  })

  it('matches every app-not-open status code without a message', () => {
    expect(isLedgerAppNotOpenError({ statusCode: 0x6511 })).toBe(true)
    expect(isLedgerAppNotOpenError({ statusCode: 0x6e00 })).toBe(true)
    expect(isLedgerAppNotOpenError({ statusCode: 0x6e01 })).toBe(true)
  })

  it('matches the message shape on a plain Error', () => {
    // The send flow rethrows a lowercased message without the status code.
    expect(
      isLedgerAppNotOpenError(
        new Error('ledger device: unknown_error (0x6511)'),
      ),
    ).toBe(true)
    expect(
      isLedgerAppNotOpenError(
        new Error('Ledger device: CLA_NOT_SUPPORTED (0x6e00)'),
      ),
    ).toBe(true)
  })

  it('is false for other Ledger status codes and unrelated errors', () => {
    expect(
      isLedgerAppNotOpenError(
        Object.assign(new Error('Ledger device: UNKNOWN_APDU (0x6d02)'), {
          statusCode: 0x6d02,
        }),
      ),
    ).toBe(false)
    expect(
      isLedgerAppNotOpenError(
        new Error('Ledger device: Locked device (0x5515)'),
      ),
    ).toBe(false)
    expect(
      isLedgerAppNotOpenError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
  })

  it('handles non-error inputs', () => {
    expect(isLedgerAppNotOpenError(null)).toBe(false)
    expect(isLedgerAppNotOpenError(undefined)).toBe(false)
    expect(isLedgerAppNotOpenError('UNKNOWN_ERROR (0x6511)')).toBe(false)
    expect(isLedgerAppNotOpenError({ message: 42 })).toBe(false)
  })
})

describe('isCoinNotFoundApiError', () => {
  it('is true for the mew-api "CoinGecko coin not found" 400 message', () => {
    // The exact production trigger (APP-MEW-WEB-1F3): GET
    // /v1/web/token-price-chart/coins/CRYN replies 400 with this body
    // message, which describeMewApiFetchError surfaces verbatim.
    expect(
      isCoinNotFoundApiError(new Error('CoinGecko coin not found: CRYN.')),
    ).toBe(true)
    expect(
      isCoinNotFoundApiError({ message: 'CoinGecko coin not found: CRYN.' }),
    ).toBe(true)
  })

  it('matches regardless of the token symbol or casing', () => {
    expect(
      isCoinNotFoundApiError(new Error('coingecko coin not found: FOO.')),
    ).toBe(true)
  })

  it('is false for other mew-api 400s that happen to mention "not found"', () => {
    expect(isCoinNotFoundApiError(new Error('Address not found: 0x0.'))).toBe(
      false,
    )
  })

  it('is false for a genuine app error', () => {
    expect(
      isCoinNotFoundApiError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isCoinNotFoundApiError(null)).toBe(false)
    expect(isCoinNotFoundApiError(undefined)).toBe(false)
    expect(isCoinNotFoundApiError('CoinGecko coin not found: CRYN.')).toBe(
      false,
    )
  })
})

describe('isBenignPurchaseInfoForbidden', () => {
  it('is true for the production tag pair: purchase/info + 403', () => {
    // The exact production shape: tags set by describeMewApiFetchError in the
    // shared useFetchMewApi onFetchError handler.
    expect(
      isBenignPurchaseInfoForbidden({
        tags: {
          mew_api_url: configs.MEW_PURCHASE_API,
          mew_api_status: '403',
        },
      }),
    ).toBe(true)
  })

  it('is false for a different status on the same endpoint', () => {
    expect(
      isBenignPurchaseInfoForbidden({
        tags: {
          mew_api_url: configs.MEW_PURCHASE_API,
          mew_api_status: '500',
        },
      }),
    ).toBe(false)
  })

  it('is false for a 403 on a different MEW API endpoint (not swallowed)', () => {
    expect(
      isBenignPurchaseInfoForbidden({
        tags: {
          mew_api_url: `${configs.MEW_API_URL}/v1/some/other/route`,
          mew_api_status: '403',
        },
      }),
    ).toBe(false)
  })

  it('is false when tags are missing or the event has no tags', () => {
    expect(isBenignPurchaseInfoForbidden({})).toBe(false)
    expect(isBenignPurchaseInfoForbidden({ tags: {} })).toBe(false)
  })

  it('is false for non-object inputs', () => {
    expect(isBenignPurchaseInfoForbidden(null)).toBe(false)
    expect(isBenignPurchaseInfoForbidden(undefined)).toBe(false)
  })
})

describe('isBenignBalanceHistoryNotAcceptable', () => {
  const BALANCE_HISTORY = `${configs.MEW_PURCHASE_BASE_URL}/v5/portfolio/balance-history`
  // Build the event the way production does: the shared useFetchMewWalletApi
  // reporter tags it through describeMewApiFetchError (APP-MEW-WEB-1K0).
  const eventFor = (url: string, status: number, statusText: string) => ({
    tags: describeMewApiFetchError({
      error: new Error(statusText),
      data: {},
      status,
      statusText,
      url,
    }).tags,
  })

  it('is true for the production 406 from balance-history', () => {
    expect(
      isBenignBalanceHistoryNotAcceptable(
        eventFor(
          `${BALANCE_HISTORY}?address=0xe3d17904566328bab5b1662be219923195554640&period=max&chain=ETH`,
          406,
          'Not Acceptable',
        ),
      ),
    ).toBe(true)
  })

  it('is false for another status on balance-history (still reported)', () => {
    expect(
      isBenignBalanceHistoryNotAcceptable(
        eventFor(`${BALANCE_HISTORY}?period=max&chain=ETH`, 403, 'Forbidden'),
      ),
    ).toBe(false)
  })

  it('is false for a 406 from another MEW wallet API route', () => {
    expect(
      isBenignBalanceHistoryNotAcceptable(
        eventFor(configs.MEW_PURCHASE_API, 406, 'Not Acceptable'),
      ),
    ).toBe(false)
  })

  it('is false for events without tags and non-object inputs', () => {
    expect(isBenignBalanceHistoryNotAcceptable({})).toBe(false)
    expect(isBenignBalanceHistoryNotAcceptable(null)).toBe(false)
  })
})

describe('isBenignBackProjectionServerError', () => {
  const backProjection = (chain: string) =>
    `${configs.MEW_API_URL}/v1/web/chains/${chain}/addresses/0xfa115dd970090b24c1019ee65bd69f1b181ae059/7d-balances-back-projection`
  // The production context (APP-MEW-WEB-1FJ): HTTP/2 500 with an empty
  // statusText and the generic body message, tagged by the shared reporter.
  const eventFor = (url: string, status: number) => ({
    tags: describeMewApiFetchError({
      error: new Error(''),
      data: { message: 'Something went wrong.' },
      status,
      statusText: '',
      url,
    }).tags,
  })

  it('is true for the production 500 from 7d-balances-back-projection', () => {
    for (const chain of ['MOONBEAM', 'CANTO', 'MOONRIVER', 'BLAST', 'RARI']) {
      expect(
        isBenignBackProjectionServerError(eventFor(backProjection(chain), 500)),
      ).toBe(true)
    }
  })

  it('is false for another status on back-projection (still reported)', () => {
    expect(
      isBenignBackProjectionServerError(
        eventFor(backProjection('MOONBEAM'), 404),
      ),
    ).toBe(false)
  })

  it('is false for a 500 from another MEW API route', () => {
    expect(
      isBenignBackProjectionServerError(
        eventFor(
          `${configs.MEW_API_URL}/v1/web/pages/stocks-info/stocks/blkhion/summary`,
          500,
        ),
      ),
    ).toBe(false)
  })

  it('is false for events without tags and non-object inputs', () => {
    expect(isBenignBackProjectionServerError({})).toBe(false)
    expect(isBenignBackProjectionServerError(null)).toBe(false)
  })
})

describe('isWalletConnectSubscribeInterruptedError', () => {
  const MSG = 'Connection interrupted while trying to subscribe'

  it('drops the @walletconnect/core relay rejection (APP-MEW-WEB-61)', () => {
    // The exact production trigger: the relay WebSocket disconnects mid-connect
    // and the Relayer rejects with `new Error(...)`.
    expect(isWalletConnectSubscribeInterruptedError(new Error(MSG))).toBe(true)
  })

  it('is true for the serialized production payload (plain object with message)', () => {
    expect(isWalletConnectSubscribeInterruptedError({ message: MSG })).toBe(
      true,
    )
  })

  it('is true for a bare-string rejection', () => {
    expect(isWalletConnectSubscribeInterruptedError(MSG)).toBe(true)
    expect(isWalletConnectSubscribeInterruptedError(`Error: ${MSG}`)).toBe(true)
  })

  it('does NOT over-match the sibling "Subscribing to X failed" shape', () => {
    expect(
      isWalletConnectSubscribeInterruptedError(
        new Error('Subscribing to abc123 failed, please try again'),
      ),
    ).toBe(false)
  })

  it('is false for a genuine app error', () => {
    expect(
      isWalletConnectSubscribeInterruptedError(
        new TypeError("Cannot read properties of undefined (reading 'x')"),
      ),
    ).toBe(false)
    expect(
      isWalletConnectSubscribeInterruptedError(
        new Error('Connection is closed'),
      ),
    ).toBe(false)
  })

  it('is false for non-matching inputs', () => {
    expect(isWalletConnectSubscribeInterruptedError(null)).toBe(false)
    expect(isWalletConnectSubscribeInterruptedError(undefined)).toBe(false)
    expect(isWalletConnectSubscribeInterruptedError({})).toBe(false)
    expect(isWalletConnectSubscribeInterruptedError({ message: 42 })).toBe(
      false,
    )
    expect(isWalletConnectSubscribeInterruptedError('something else')).toBe(
      false,
    )
  })
})

describe('isWalletConnectStaleSessionTopicError', () => {
  const BUNDLE = 'https://app.myetherwallet.com/assets/index.es-Bw52XZxW.js'
  const MSG =
    "No matching key. session topic doesn't exist: 8a42442134e32cf7e131fc30ca870a372e2b17d3540240c3be5dae7d8fe515df"
  const err = (message: string, stack?: string) =>
    Object.assign(new Error(message), { stack })

  it('drops the inbound relay rejection on V8 (APP-MEW-WEB-C9, Chrome/Edge)', () => {
    const stack = [
      `Error: ${MSG}`,
      `    at A$.isValidSessionTopic (${BUNDLE}:12:176340)`,
      `    at async A$.onRelayMessage (${BUNDLE}:12:174453)`,
    ].join('\n')
    expect(isWalletConnectStaleSessionTopicError(err(MSG, stack))).toBe(true)
  })

  it('drops the inbound relay rejection on Firefox/Safari stack format', () => {
    const stack = [
      `isValidSessionTopic@${BUNDLE}:12:176340`,
      `onRelayMessage@${BUNDLE}:12:174453`,
    ].join('\n')
    expect(isWalletConnectStaleSessionTopicError(err(MSG, stack))).toBe(true)
  })

  it('keeps an outbound request() on a stale session (no relay frame)', () => {
    const stack = [
      `Error: ${MSG}`,
      `    at A$.isValidSessionTopic (${BUNDLE}:12:176340)`,
      `    at A$.isValidRequest (${BUNDLE}:12:166000)`,
      `    at A$.request (${BUNDLE}:12:140000)`,
    ].join('\n')
    expect(isWalletConnectStaleSessionTopicError(err(MSG, stack))).toBe(false)
  })

  it('fails open when there is no stack', () => {
    expect(isWalletConnectStaleSessionTopicError(err(MSG))).toBe(false)
    expect(isWalletConnectStaleSessionTopicError(MSG)).toBe(false)
  })

  it('does NOT match other "No matching key" shapes', () => {
    expect(
      isWalletConnectStaleSessionTopicError(
        err(
          "No matching key. pairing topic doesn't exist: abc",
          `onRelayMessage@${BUNDLE}:12:174453`,
        ),
      ),
    ).toBe(false)
  })

  it('is false for non-matching inputs', () => {
    expect(isWalletConnectStaleSessionTopicError(null)).toBe(false)
    expect(isWalletConnectStaleSessionTopicError(undefined)).toBe(false)
    expect(isWalletConnectStaleSessionTopicError({})).toBe(false)
    expect(isWalletConnectStaleSessionTopicError({ message: 42 })).toBe(false)
  })
})

describe('isWalletConnectPublishFailedError', () => {
  // Exact production message (APP-MEW-WEB-1RW): tag 1112 = wc_sessionDelete.
  const MSG =
    'Failed to publish payload, please try again. id:1794229263589309184 tag:1112'

  it('drops the @walletconnect/core relay publish timeout (APP-MEW-WEB-1RW)', () => {
    expect(isWalletConnectPublishFailedError(new Error(MSG))).toBe(true)
  })

  it('is true for the serialized payload and a bare-string rejection', () => {
    expect(isWalletConnectPublishFailedError({ message: MSG })).toBe(true)
    expect(isWalletConnectPublishFailedError(MSG)).toBe(true)
  })

  it('drops the session proposal publish timeout (APP-MEW-WEB-1TT)', () => {
    // Exact production message: tag 1100 = wc_sessionPropose.
    const SESSION_PROPOSE_MSG =
      'Failed to publish payload, please try again. id:1796799527819373568 tag:1100'
    expect(
      isWalletConnectPublishFailedError(new Error(SESSION_PROPOSE_MSG)),
    ).toBe(true)
    expect(
      isWalletConnectPublishFailedError({ message: SESSION_PROPOSE_MSG }),
    ).toBe(true)
    expect(isWalletConnectPublishFailedError(SESSION_PROPOSE_MSG)).toBe(true)
  })

  it('keeps reporting every other relay tag (fails closed)', () => {
    // tag 1108 = wc_sessionRequest: a failed signing/send request must report.
    expect(
      isWalletConnectPublishFailedError(
        new Error('Failed to publish payload, please try again. id:1 tag:1108'),
      ),
    ).toBe(false)
    expect(
      isWalletConnectPublishFailedError(
        'Failed to publish payload, please try again. id:1 tag:11120',
      ),
    ).toBe(false)
  })

  it('keeps reporting an app error that wraps the message with a prefix', () => {
    expect(
      isWalletConnectPublishFailedError(new Error(`Signing failed: ${MSG}`)),
    ).toBe(false)
  })

  it('is false for a genuine app error and non-matching inputs', () => {
    expect(
      isWalletConnectPublishFailedError(new Error('Failed to publish post')),
    ).toBe(false)
    expect(isWalletConnectPublishFailedError(null)).toBe(false)
    expect(isWalletConnectPublishFailedError({})).toBe(false)
    expect(isWalletConnectPublishFailedError({ message: 42 })).toBe(false)
  })
})

describe('isEip6963NullProviderError', () => {
  const BUNDLE = 'https://app.myetherwallet.com/assets/index-DnJdQRhG.js'

  it('is true for the mipd requestProviders null-detail crash (APP-MEW-WEB-1JM)', () => {
    // A browser extension dispatched `eip6963:announceProvider` with a null
    // `detail`; mipd's requestProviders callback derefs `he.info`.
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
        stack:
          `TypeError: Cannot read properties of null (reading 'info')\n` +
          `    at ${BUNDLE}:296:13033\n` +
          `    at de (${BUNDLE}:296:12977)\n` +
          `    at requestProviders (${BUNDLE}:296:12792)\n` +
          `    at createStore$1 (${BUNDLE}:296:13106)`,
      }),
    ).toBe(true)
  })

  it('is true for the "destructure property info" message variant (APP-MEW-WEB-1JM)', () => {
    expect(
      isEip6963NullProviderError({
        message:
          "Cannot destructure property 'info' of 'object null' as it is null.",
        stack:
          `TypeError\n    at requestProviders (${BUNDLE}:296:12792)\n` +
          `    at createStore$1 (${BUNDLE}:296:13106)`,
      }),
    ).toBe(true)
  })

  it('is true for the wagmi getProviders enumeration crash (APP-MEW-WEB-1JN)', () => {
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
        stack:
          `TypeError: Cannot read properties of null (reading 'info')\n` +
          `    at ${BUNDLE}:296:19605\n` +
          `    at createStore (${BUNDLE}:296:16404)\n` +
          `    at createStoreImpl (${BUNDLE}:296:16361)\n` +
          `    at createConfig (${BUNDLE}:296:19334)`,
      }),
    ).toBe(true)
  })

  it('is true for the first-party providerStore.addProvider crash (APP-MEW-WEB-1JG)', () => {
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
        stack:
          `TypeError: Cannot read properties of null (reading 'info')\n` +
          `    at ${BUNDLE}:3925:205839\n` +
          `    at Array.find (<anonymous>)\n` +
          `    at Proxy.addProvider (${BUNDLE}:3925:205812)\n` +
          `    at ${BUNDLE}:3983:107689`, // App.vue announceProvider listener
      }),
    ).toBe(true)
  })

  it('does NOT match an unrelated null-`info` deref in app code (no discovery frame)', () => {
    // Same message, but the stack is ordinary app code — must keep reporting.
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
        stack:
          `TypeError: Cannot read properties of null (reading 'info')\n` +
          `    at renderTokenInfo (${BUNDLE}:3981:833633)\n` +
          `    at setup (${BUNDLE}:7:64256)`,
      }),
    ).toBe(false)
  })

  it('does NOT match a null-`info` deref through a generic zustand createStore frame', () => {
    // `createStore` / `createStoreImpl` are zustand internals used well beyond
    // provider discovery; a real null-`info` bug that merely passes through one
    // must keep reporting. Only the wagmi-specific `createConfig` anchor counts.
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
        stack:
          `TypeError: Cannot read properties of null (reading 'info')\n` +
          `    at selectState (${BUNDLE}:296:88888)\n` +
          `    at createStore (${BUNDLE}:296:16404)\n` +
          `    at createStoreImpl (${BUNDLE}:296:16361)`,
      }),
    ).toBe(false)
  })

  it('does NOT match a different null-deref even on a discovery frame', () => {
    // A null-`uuid` read (not `info`) in the same area is a different bug.
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'uuid')",
        stack: `TypeError\n    at requestProviders (${BUNDLE}:296:12792)`,
      }),
    ).toBe(false)
  })

  it('fails open when there is no stack (never suppresses on message alone)', () => {
    expect(
      isEip6963NullProviderError({
        message: "Cannot read properties of null (reading 'info')",
      }),
    ).toBe(false)
  })

  it('is false for non-matching inputs', () => {
    expect(isEip6963NullProviderError(null)).toBe(false)
    expect(isEip6963NullProviderError(undefined)).toBe(false)
    expect(isEip6963NullProviderError({})).toBe(false)
    expect(isEip6963NullProviderError('boom')).toBe(false)
    expect(isEip6963NullProviderError({ message: 42 })).toBe(false)
  })
})

describe('isProviderProxyRemoveListenerError', () => {
  // The exact production message (APP-MEW-WEB-1K8): a browser extension proxies
  // window.ethereum and wagmi's injected connector reads `removeListener`.
  const MSG =
    "'get' on proxy: property 'removeListener' is a read-only and non-configurable data property on the proxy target but the proxy did not return its actual value (expected 'function(e,t){...}' but got 'function(e,t){...}')"

  it('drops the V8 proxy-invariant removeListener TypeError', () => {
    expect(isProviderProxyRemoveListenerError(new TypeError(MSG))).toBe(true)
  })

  it('is true for the serialized production payload (plain object with message)', () => {
    expect(isProviderProxyRemoveListenerError({ message: MSG })).toBe(true)
  })

  it('is true for a bare-string rejection', () => {
    expect(isProviderProxyRemoveListenerError(MSG)).toBe(true)
    expect(isProviderProxyRemoveListenerError(`TypeError: ${MSG}`)).toBe(true)
  })

  it('does NOT match a proxy-invariant error for a different property', () => {
    expect(
      isProviderProxyRemoveListenerError(
        new TypeError(
          "'get' on proxy: property 'request' is a read-only and non-configurable data property on the proxy target but the proxy did not return its actual value",
        ),
      ),
    ).toBe(false)
  })

  it('is false for a genuine app TypeError that merely mentions removeListener', () => {
    expect(
      isProviderProxyRemoveListenerError(
        new TypeError(
          "Cannot read properties of undefined (reading 'removeListener')",
        ),
      ),
    ).toBe(false)
  })

  it('is false for non-matching inputs', () => {
    expect(isProviderProxyRemoveListenerError(null)).toBe(false)
    expect(isProviderProxyRemoveListenerError(undefined)).toBe(false)
    expect(isProviderProxyRemoveListenerError({})).toBe(false)
    expect(isProviderProxyRemoveListenerError({ message: 42 })).toBe(false)
    expect(isProviderProxyRemoveListenerError('something else')).toBe(false)
  })
})

describe('isWatchOnlyWalletSignError', () => {
  // APP-MEW-WEB-1RY: Trust Wallet rejects eth_sendTransaction from one of its
  // own watch-only accounts with this exact Error.
  const MSG = 'Watch-only wallets cannot sign transactions or messages.'

  it('is true for the exact production payload (Error from the wallet provider)', () => {
    expect(isWatchOnlyWalletSignError(new Error(MSG))).toBe(true)
  })

  it('is true for a plain-object or lowercased (send-flow re-wrapped) payload', () => {
    expect(isWatchOnlyWalletSignError({ message: MSG })).toBe(true)
    expect(isWatchOnlyWalletSignError(new Error(MSG.toLowerCase()))).toBe(true)
  })

  it('is false for genuine app errors and non-matching inputs', () => {
    expect(
      isWatchOnlyWalletSignError(
        new Error('Method not implemented: SignTransaction'),
      ),
    ).toBe(false)
    expect(isWatchOnlyWalletSignError(new Error('insufficient funds'))).toBe(
      false,
    )
    expect(isWatchOnlyWalletSignError(null)).toBe(false)
    expect(isWatchOnlyWalletSignError(MSG)).toBe(false)
    expect(isWatchOnlyWalletSignError({ message: 42 })).toBe(false)
  })
})

describe('isEnkryptNotInitializedError', () => {
  // APP-MEW-WEB-2W: Enkrypt rejects the connect request with a plain
  // { code: 8546, message } object when the extension has no wallet set up yet.
  const rejection = { code: 8546, message: 'Enkrypt not initialized' }

  it('is true for the exact production payload (connect flow wraps the rejection)', () => {
    // What useConnectWallet hands to captureException: "8546: Enkrypt not initialized"
    expect(
      isEnkryptNotInitializedError(toReportableWalletError(rejection)),
    ).toBe(true)
  })

  it('is true for the raw plain-object rejection', () => {
    expect(isEnkryptNotInitializedError(rejection)).toBe(true)
  })

  it('is false for other Enkrypt errors, app errors and non-matching inputs', () => {
    expect(
      isEnkryptNotInitializedError({
        code: 8546,
        message:
          'Enkrypt: Geo restricted https://www.myetherwallet.com/blocked',
      }),
    ).toBe(false)
    expect(
      isEnkryptNotInitializedError(new Error('Store not initialized')),
    ).toBe(false)
    // A distinct failure that only mentions the phrase must still be reported.
    expect(
      isEnkryptNotInitializedError(
        new Error(
          'Unexpected failure after Enkrypt not initialized: recovery failed',
        ),
      ),
    ).toBe(false)
    expect(isEnkryptNotInitializedError(null)).toBe(false)
    expect(isEnkryptNotInitializedError('Enkrypt not initialized')).toBe(false)
    expect(isEnkryptNotInitializedError({ message: 42 })).toBe(false)
  })
})

describe('isNullishUnhandledRejection', () => {
  // The event the Sentry SDK builds for a rejection with a primitive reason.
  const primitiveRejectionEvent = (reason: unknown) => ({
    exception: {
      values: [
        {
          type: 'UnhandledRejection',
          value: `Non-Error promise rejection captured with value: ${String(reason)}`,
          mechanism: {
            handled: false,
            type: 'auto.browser.global_handlers.onunhandledrejection',
          },
        },
      ],
    },
  })

  it('is true for the production payload (rejection with null)', () => {
    expect(
      isNullishUnhandledRejection(primitiveRejectionEvent(null), null),
    ).toBe(true)
  })

  it('is true for a rejection with undefined', () => {
    expect(
      isNullishUnhandledRejection(
        primitiveRejectionEvent(undefined),
        undefined,
      ),
    ).toBe(true)
  })

  it('is false for other primitive reasons, including falsy ones and the string "null"', () => {
    for (const reason of ['null', '', 0, false, 'Request failed']) {
      expect(
        isNullishUnhandledRejection(primitiveRejectionEvent(reason), reason),
      ).toBe(false)
    }
  })

  it('is false for an Error rejection', () => {
    const error = new TypeError("Cannot read properties of null (reading 'x')")
    const event = {
      exception: { values: [{ type: 'TypeError', value: error.message }] },
    }
    expect(isNullishUnhandledRejection(event, error)).toBe(false)
  })

  it('is false for an event without an original exception that is not a primitive rejection', () => {
    const manualEvent = {
      exception: { values: [{ type: 'Error', value: 'Manual capture' }] },
    }
    expect(isNullishUnhandledRejection(manualEvent, undefined)).toBe(false)
    expect(isNullishUnhandledRejection({ message: 'hello' }, undefined)).toBe(
      false,
    )
  })

  it('is false for non-object events', () => {
    expect(isNullishUnhandledRejection(null, null)).toBe(false)
    expect(isNullishUnhandledRejection(undefined, undefined)).toBe(false)
    expect(isNullishUnhandledRejection('UnhandledRejection', null)).toBe(false)
  })
})
