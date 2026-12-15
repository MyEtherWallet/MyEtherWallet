<template>
  <div class="flex h-full flex-col sm:px-1 sm:pt-2">
    <!-- The shared panel pads 16/24px; Figma side panels sit at 20/32 on desktop -->
    <div class="flex w-full flex-col gap-5">
      <AppContentGroup
        size="l"
        :title="$t('common.send')"
        :description="$t('send.description')"
      />
      <div class="flex w-full flex-col gap-2">
        <app-enter-amount
          v-model:amount="amount"
          v-model:selected-token="tokenSelectedContract"
          v-model:error="amountError"
          :validate-input="checkAmountForError"
          :is-pristine="isPristine"
        >
          <template v-if="tokenSelected && canUseMax()" #footer>
            <app-chip
              :label="$t('common.max')"
              :disabled="!isWalletConnected"
              class="ml-auto uppercase"
              @click="setMaxAmount()"
            />
          </template>
        </app-enter-amount>
        <address-input
          v-model:adr-input="adrInput"
          :resolved-address="toAddress"
          :address-error-messages="toAddressError"
          :network="selectedChain"
          :found-nick-name="foundNickName"
          :is-pristine="isPristine"
          filled
          @validate:address="validateAddressInput"
          @immediate-update:resolved-address="onInput"
        />
      </div>
      <!-- Fee row moves to the summary screen; the fee logic and its error stay -->
      <app-select-tx-fee
        v-if="isBitcoinChain ? hasChainBalance : true"
        hide-selector
        :fees="gasFees"
        :is-loading-fees="isLoadingFees"
        :txRequestBody="gasFeeTxEstimate"
        v-model:gas-fee-error="gasFeeError"
        v-model:selected-fee-native-value="selectedFeeNativeValue"
        @fee-is-loading="setDefaultFee"
      />
      <app-base-button
        v-if="!isWalletConnected || isWatchOnly"
        class="w-full capitalize"
        @click="connectWallet"
      >
        {{ $t('common.connect_wallet') }}</app-base-button
      >
      <app-no-chain-balance v-else-if="!hasChainBalance" source="send" />
      <app-base-button
        v-else
        :disabled="!validSend"
        :is-loading="isLoadingFees || isPreparingTx"
        class="w-full"
        @click="handleSubmit"
      >
        {{ ctaLabel }}</app-base-button
      >
    </div>

    <!-- TODO: replace network with actual selected network info -->
    <evm-transaction-confirmation
      v-if="isWalletConnected && tokenSelected && toAddress"
      :fromAddress="address"
      :toAddress="toAddress"
      :networkFeeUSD="networkFeeUSD"
      :networkFeeCrypto="networkFeeCrypto"
      :network="selectedChain || null"
      :to-token="tokenSelected"
      :to-amount="new BigNumber(amount).toFixed()"
      :to-amount-fiat="amountToFiat"
      :signed-tx="signedTx"
      :gas-fees="gasFees"
      :tx-request-body="gasFeeTxEstimate"
      :is-preparing="isPreparingTx"
      v-model:gas-fee-error="gasFeeError"
      v-model="openTxModal"
      @tx-sent="onTxSent"
    />
    <send-initiated-modal
      v-model:send-initiated-open="sendInitiatedOpen"
      :chain="sendModalData.chain"
      :tx-hash="sendModalData.txHash"
      :to-address="sendModalData.toAddress"
      :from-address="sendModalData.fromAddress"
      :amount="sendModalData.amount"
      :amount-fiat="sendModalData.amountFiat"
      :token-symbol="sendModalData.tokenSymbol"
      :token-icon="sendModalData.tokenIcon"
      :token-address="sendModalData.tokenAddress"
    />
  </div>
</template>
<script setup lang="ts">
import { nextTick, onMounted, ref, computed, type Ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { fromWei } from 'web3-utils'
import { Contract } from 'web3-eth-contract'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppEnterAmount from '@/components/AppEnterAmount.vue'
import AppChip from '@/components/chip/AppChip.vue'
import AppSelectTxFee from '@/components/AppSelectTxFee.vue'
import AppContentGroup from '@/components/content_group/AppContentGroup.vue'
import AddressInput from '@/components/address_book/AddressInput.vue'
import AppNoChainBalance from '@/components/AppNoChainBalance.vue'
import type {
  QuotesResponse,
  EstimatesRequestBody,
  BitcoinQuotesRequestBody,
} from '@/mew_api/types'
import { isP2shAddress } from '@/providers/common/btcInfo'
import { useWalletStore, MAIN_TOKEN_CONTRACT } from '@/stores/walletStore'
import { abi } from './tokenAbi'
import { type HexPrefixedString } from '@/providers/types'
import { hexToBigInt } from '@ethereumjs/util'
import EvmTransactionConfirmation from './components/EvmTransactionConfirmation.vue'
import SendInitiatedModal from './components/SendInitiatedModal.vue'
import BigNumber from 'bignumber.js'
import { useChainsStore } from '@/stores/chainsStore'
import { useToastStore } from '@/stores/toastStore'
import { useGlobalStore } from '@/stores/globalStore'
import { ToastType } from '@/types/notification'
import { useI18n } from 'vue-i18n'
import {
  getLocalizedWalletError,
  holdsKeyInApp,
  isInAppSigner,
} from '@/utils/walletUtils'
import { matchesReviewedTransfer } from '@/providers/ethereum/utils'
import { matchesReviewedBitcoinTransfer } from '@/providers/bitcoin/reviewedTransfer'
import { formatUnits } from 'viem'
import { safeParseUnits } from '@/utils/unit'
import { watchDebounced } from '@vueuse/core'
import { useAddressInput } from '@/composables/useAddressInput'
import { useMaxAmount } from '@/composables/useMaxAmount'
import { useFormPristine } from '@/composables/useFormPristine'
import { useAccessStore } from '@/stores/accessStore'
import {
  analytics,
  ConnectWalletEvent,
  SendEvent,
  SendEventError,
} from '@/analytics'

const { t } = useI18n()
const walletStore = useWalletStore()
const {
  wallet,
  isWalletConnected,
  isLoadingBalances,
  balanceWei,
  isWatchOnly,
  hasChainBalance,
  walletAddress,
} = storeToRefs(walletStore)

/** ----------------
 * Current Selected Fee
 ------------------*/
const globalStore = useGlobalStore()
const { gasPriceType: selectedFee } = storeToRefs(globalStore)

// stored inputs
import { useInputStore } from '@/stores/inputStore'
import { useAddressBookStore, type Address } from '@/stores/addressBook'

const inputStore = useInputStore()
const { storeSendValues, clearSendValues } = inputStore
const { hasSendValues, sendValues } = storeToRefs(inputStore)
const { inAddressBook, addRecentAddress } = useAddressBookStore()

const chainsStore = useChainsStore()
const { selectedChain, isEvmChain, isBitcoinChain } = storeToRefs(chainsStore)
const amount = ref<number | string>('')
const tokenSelectedContract: Ref<string> = ref(MAIN_TOKEN_CONTRACT)
const amountError = ref('')
const gasPrice = ref('0x0')
const data = ref('0x')
const gasFeeTxEstimate = ref<
  EstimatesRequestBody | BitcoinQuotesRequestBody | undefined
>(undefined)
const gasFees: Ref<QuotesResponse | undefined> = ref(undefined)
const gasFeeError = ref('')
const selectedFeeNativeValue = ref('0')

const openTxModal = ref(false)
// AppSelectTxFee's code for a fee the balance can't cover.
const NOT_ENOUGH_BALANCE = 'NOT_ENOUGH_BALANCE'
const sendInitiatedOpen = ref(false)
const isLoadingFees = ref(false)

const signedTx = ref<HexPrefixedString | string>('')
const sentTxHash = ref<HexPrefixedString>('0x')
const sendModalData = ref({
  chain: undefined as typeof selectedChain.value,
  txHash: '0x' as HexPrefixedString,
  toAddress: '',
  fromAddress: '',
  amount: '',
  amountFiat: '',
  tokenSymbol: '',
  tokenIcon: '',
  tokenAddress: '',
})
// Follow the store instead of copying the wallet on mount: this panel stays
// mounted while the user connects or switches wallets, and a stale or empty
// address makes the API build the tx for the wrong account ("nonce too low").
const address = computed(() => walletAddress.value ?? '')
// 0x-prefixed compressed public key, populated for Bitcoin-family wallets;
// required to declare a P2SH from-address in the quote request.
const publicKey = ref('')
watch(
  wallet,
  async w => {
    // don't pair the next wallet's address with the previous wallet's key
    publicKey.value = ''
    const key = (await w?.getPublicKey?.()) ?? ''
    if (w === wallet.value) publicKey.value = key
  },
  { immediate: true },
)
const foundNickName = ref('')

/** ----------------
 * Address Input
 ------------------*/
const {
  adrInput,
  adrError: toAddressError,
  resolvedAddress: toAddress,
  isValidAdrInput,
  onInput,
  validateAddressInput,
  clearAddressInput,
} = useAddressInput(selectedChain)
const {
  isPristine,
  reset: resetPristine,
  markDirty: markFormDirty,
} = useFormPristine([amount, adrInput])

onMounted(() => {
  //NOTE: The send module should not be loaded before the chains data has been retrieved.
  //AS of Right now, skeleton loader is shown while the chains data is being fetched.
  if (!wallet.value) return
  if (hasSendValues.value) {
    markFormDirty() // Restoring values means form is not pristine
    amount.value = sendValues.value.amount
    toAddress.value = sendValues.value.toAddress
    tokenSelectedContract.value = sendValues.value.token
    clearSendValues()
  }
})

const tokenSelected = computed(() => {
  if (isLoadingBalances.value || !tokenSelectedContract.value) {
    return null
  }
  return walletStore.getTokenBalance(tokenSelectedContract.value)
})

const isNativeTokenSelected = computed(() => {
  return (
    tokenSelected.value?.contract.toLowerCase() ===
    MAIN_TOKEN_CONTRACT.toLowerCase()
  )
})

/** ----------------
 * Max Amount
 ------------------*/
const {
  setMaxAmount,
  resetMaxState,
  canUseMax,
  isMaxSelected,
  applyMaxAmount,
} = useMaxAmount({
  getBalance: () => BigInt(tokenSelected.value?.balanceWei || '0'),
  getDecimals: () => tokenSelected.value?.decimals ?? 18,
  getEstimatedFee: () => BigInt(selectedFeeNativeValue.value || '0'),
  isNativeToken: () => isNativeTokenSelected.value,
  isTokenSelected: () => !!tokenSelected.value,
  getAmount: () => amount.value,
  onAmountChange: value => {
    amount.value = value
  },
  markFormDirty,
  resetFormPristine: resetPristine,
  getTokenIdentifier: () => tokenSelectedContract.value,
  getDependencies: () => [
    tokenSelected.value?.balanceWei,
    selectedFeeNativeValue.value,
  ],
  onMaxApplied: () => checkAmountForError(),
})

const checkAmountForError = () => {
  // Skip validation if form is pristine (just cleared or initial state)
  if (isPristine.value) {
    amountError.value = ''
    return
  }
  //TODO: IMPLEMENET PROPER TO BASE AMOUNT in tokens

  const baseTokenBalance = safeParseUnits(
    tokenSelected.value?.balance || '0',
    tokenSelected.value?.decimals ?? 18,
  )
  const baseAmount = amount.value
    ? safeParseUnits(
        amount.value.toString(),
        tokenSelected.value?.decimals ?? 18,
      )
    : BigInt(0)
  if (amount.value === undefined || amount.value === '')
    amountError.value = t('error.amount.required') // amount is undefined or blank
  else if (baseAmount < 0)
    amountError.value = t('error.amount.less_than_zero') // amount less than 0
  else if (isWalletConnected.value && BigInt(baseTokenBalance) < baseAmount) {
    amountError.value = t('error.balance.insufficient') // amount greater than selected balance
  } else amountError.value = ''
}

const accessStore = useAccessStore()

const connectWallet = () => {
  storeSendValues({
    toAddress: toAddress.value ?? '',
    amount: amount.value.toString(),
    token: tokenSelectedContract.value,
  })
  analytics.trackConnectWalletEvent(ConnectWalletEvent.CLICKED, {
    source: 'Send',
  })
  accessStore.openAccessDialog()
}

// Gas Fee for display
const hasGasFees = computed(() => {
  return gasFees.value !== undefined && gasFees.value.fees !== undefined
})
const networkFeeUSD = computed(() => {
  if (!hasGasFees.value) return '0'
  const _fee = gasFees.value?.fees[selectedFee.value]
  return _fee?.fiatValue || _fee?.fiatFeeTotal || '0'
})
const networkFeeCrypto = computed(() => {
  if (!hasGasFees.value) return '0'
  const _fee = gasFees.value?.fees[selectedFee.value]
  const nativeValue = _fee?.nativeValue || _fee?.nativeFeeTotal || '0'
  return isEvmChain.value
    ? fromWei(nativeValue, 'ether')
    : formatUnits(BigInt(nativeValue), 8)
})

const defaultFeeIsFetching = ref(true)
const setDefaultFee = (isLoading: boolean) => {
  defaultFeeIsFetching.value = isLoading
}

const validSend = computed(() => {
  return (
    amount.value !== '' &&
    amountError.value === '' &&
    toAddress.value !== undefined &&
    toAddressError.value === '' &&
    isValidAdrInput.value &&
    !isLoadingFees.value &&
    !defaultFeeIsFetching.value &&
    gasFeeError.value === '' &&
    hasChainBalance.value
  )
})

const ctaLabel = computed(() =>
  BigNumber(amount.value).gt(0)
    ? t('send.review-send')
    : t('common.enter_amount'),
)

const amountToFiat = computed(() => {
  if (isLoadingBalances.value || !tokenSelected.value?.price) return '0'
  return BigNumber(tokenSelected.value.price)
    .times(BigNumber(amount.value))
    .toFixed()
})

watch(
  () => [selectedFee.value, gasFees.value?.fees],
  () => {
    if (!gasFees.value?.fees || !gasFees.value.fees[selectedFee.value]) return
    const _fee = gasFees.value.fees[selectedFee.value]
    gasPrice.value = hexToBigInt(
      _fee.nativeValue ?? _fee.nativeFeeTotal,
    ).toString()
  },
)
const amountToHex = computed(() => {
  const amountBase = safeParseUnits(
    amount.value.toString(),
    tokenSelected.value?.decimals ?? 18,
  )
  return data.value === '0x' ? `0x${amountBase.toString(16)}` : '0x0'
})

const getTxRequestBody = ():
  EstimatesRequestBody | BitcoinQuotesRequestBody | undefined => {
  if (
    tokenSelected.value &&
    tokenSelected.value.contract &&
    toAddress.value &&
    amount.value !== ''
  ) {
    if (isEvmChain.value) {
      const isSendingContractToken =
        tokenSelected.value.contract !== MAIN_TOKEN_CONTRACT
      if (isSendingContractToken) {
        const web3Contract = new Contract(abi, tokenSelected.value.contract)
        data.value = web3Contract.methods
          .transfer(
            toAddress.value,
            safeParseUnits(
              amount.value.toString(),
              tokenSelected.value?.decimals ?? 18,
            ).toString(),
          )
          .encodeABI() //
      } else {
        data.value = '0x'
      }
      return {
        to: isSendingContractToken
          ? tokenSelected.value.contract
          : (toAddress.value as HexPrefixedString),
        address:
          (address.value as HexPrefixedString) ||
          '0x0000000000000000000000000000000000000000',
        value: amountToHex.value,
        data: data.value as HexPrefixedString,
      }
    } else if (isBitcoinChain.value) {
      const body: BitcoinQuotesRequestBody = {
        fromAddresses: [address.value],
        changeAddress: address.value,
        outputs: [
          {
            address: toAddress.value ?? '',
            amount: safeParseUnits(amount.value.toString(), 8).toString(),
          },
        ],
      }
      // A P2SH from-address must declare its type and public key so the backend
      // can build the correct redeem script for the quote.
      if (
        publicKey.value &&
        wallet.value &&
        isP2shAddress(address.value, wallet.value.getProvider())
      ) {
        body.p2shAddressTypes = [
          {
            address: address.value,
            type: 'P2SH_P2WPKH',
            publicKey: publicKey.value,
          },
        ]
      }
      return body
    }
  }
}

// Get Estimates
const prevToken = ref<string | null>(null)
const prevToAddress = ref<string | null>(null)

watchDebounced(
  () => [tokenSelected.value, amount.value, toAddress.value],
  async () => {
    gasFeeError.value = ''
    foundNickName.value = ''

    const currentToken = tokenSelected.value?.contract || null
    const currentToAddress = toAddress.value || null
    const onlyAmountChanged =
      prevToken.value === currentToken &&
      prevToAddress.value === currentToAddress &&
      prevToken.value !== null

    prevToken.value = currentToken
    prevToAddress.value = currentToAddress

    if (
      isMaxSelected.value &&
      onlyAmountChanged &&
      isNativeTokenSelected.value
    ) {
      return
    }

    const body = getTxRequestBody()
    const foundAddress = inAddressBook(
      toAddress.value || '',
      selectedChain.value?.type || '',
    )
    foundNickName.value = foundAddress ? (foundAddress as Address).name : ''
    if (!body) return
    gasFeeTxEstimate.value = body
  },
  { debounce: 500, maxWait: 2000 },
)

// The sender can change on a filled form (wallet switch, BTC public key
// arriving late); rebuild the estimate so the fee shown is for that sender.
watch([address, publicKey], () => {
  gasFeeTxEstimate.value = getTxRequestBody()
})

const resetSendModule = () => {
  resetPristine()
  amountError.value = '' // Clear error immediately
  resetMaxState()
  amount.value = ''
  toAddress.value = ''
  signedTx.value = ''
  tokenSelectedContract.value = MAIN_TOKEN_CONTRACT
  clearAddressInput()
}

watch(
  () => selectedChain.value,
  () => {
    resetSendModule()
  },
)

watch(
  () => walletAddress.value,
  () => {
    checkAmountForError()
  },
)

const onTxSent = (txHash: string) => {
  // Capture data for modal BEFORE reset
  sendModalData.value = {
    chain: selectedChain.value,
    txHash: txHash as HexPrefixedString,
    toAddress: toAddress.value || '',
    fromAddress: walletAddress.value || '',
    amount: new BigNumber(amount.value).toFixed(),
    amountFiat: amountToFiat.value,
    tokenSymbol: tokenSelected.value?.symbol || '',
    tokenIcon: tokenSelected.value?.logo_url || '',
    tokenAddress: tokenSelected.value?.contract || '',
  }
  sentTxHash.value = txHash as HexPrefixedString
  sendInitiatedOpen.value = true
  saveToAddressBookAfterSending()
}

const saveToAddressBookAfterSending = () => {
  if (toAddress.value) {
    const newAddress: Address = {
      address: toAddress.value || '',
      name: '',
      chainName: selectedChain.value?.name || '',
      chainType: selectedChain.value?.type || '',
    }
    addRecentAddress(newAddress, selectedChain.value?.name)
  }
  resetSendModule()
}

// toast store
const toastStore = useToastStore()

// Selected fee plus the amount sent, against the native balance.
const exceedsBalance = (
  body: EstimatesRequestBody | BitcoinQuotesRequestBody,
) => {
  const btcValue = (body as BitcoinQuotesRequestBody).outputs?.[0].amount
  const evmValue = (body as EstimatesRequestBody).value
  const fee = gasFees.value?.fees[selectedFee.value]
  const totalBalanceNeeded =
    BigInt(fee?.nativeValue || fee?.nativeFeeTotal || '0') +
    BigInt(isEvmChain.value ? evmValue : (btcValue ?? 0))
  return totalBalanceNeeded > BigInt(balanceWei.value)
}

// Get quotes:
// Only the latest request may write gasFees, so a slower, superseded
// response can't replace the fees of the quote the tx is built from.
let latestGasQuoteRequest = 0
const getGasFeeQuotes = async () => {
  const request = ++latestGasQuoteRequest
  try {
    gasFeeError.value = ''
    const body = getTxRequestBody()
    if (!body || !tokenSelected.value) return
    gasFeeTxEstimate.value = body
    isLoadingFees.value = true
    const fees = isEvmChain.value
      ? await wallet.value?.getGasFee?.(body as EstimatesRequestBody)
      : ((await wallet.value?.getBtcGasFee?.(
          body as BitcoinQuotesRequestBody,
        )) as QuotesResponse)
    if (request !== latestGasQuoteRequest) return undefined
    gasFees.value = fees
    //Check if user has enough balance to cover gas fees
    if (!gasFees.value?.fees || !gasFees.value.fees[selectedFee.value]) {
      gasFeeError.value = t('send.toast.failed_to_fetch_gas_fees')
    }
    if (exceedsBalance(body)) {
      gasFeeError.value = t('send.toast.failed_to_fetch_gas_fees')
    }
    isLoadingFees.value = false
    return gasFees.value
  } catch (e) {
    if (request !== latestGasQuoteRequest) return undefined
    if (e instanceof Error) {
      if (e.message) {
        const isInsufficientFundsError = e.message
          .toLowerCase()
          .includes('insufficient funds')
        const isERC20InsufficientBalance = e.message.includes(
          'ERC20InsufficientBalance',
        )
        const tokenHasBalance = BigInt(balanceWei.value || '0') > BigInt(0)
        if (isInsufficientFundsError) {
          gasFeeError.value = 'NOT_ENOUGH_BALANCE'
        } else if (isERC20InsufficientBalance && tokenHasBalance) {
          gasFeeError.value = t('send.toast.frozen_token')
        } else {
          gasFeeError.value = e.message
        }
      } else {
        gasFeeError.value = t('send.toast.failed_to_fetch_gas_fees')
      }
    }
    isLoadingFees.value = false
    return undefined
  }
}

/** ----------------
 * Signable transaction
 ------------------*/
const isPreparingTx = ref(false)
// Each build bumps the id, so a slower earlier build can't overwrite a newer one.
let latestTxBuildId = 0

/**
 * Builds the transaction for the selected fee; wallets that hold their key in
 * the app (private key, mnemonic) sign it here too, the rest sign on confirm.
 * That includes a Privy wallet: its signature is a request to Privy, and it
 * is made only once the user has seen the review. Resolves false when
 * signing failed (already reported) and null when a newer build took over.
 */
const buildSignedTx = async (quoteId: string): Promise<boolean | null> => {
  if (!wallet.value) return false
  const buildId = ++latestTxBuildId
  isPreparingTx.value = true
  const isStale = () => buildId !== latestTxBuildId
  try {
    let signableTx
    try {
      signableTx = await wallet.value.getSignableTransaction({
        priority: selectedFee.value,
        quoteId,
      })
    } catch (e) {
      if (isStale()) return null
      throw e
    }
    let serialized = signableTx.serialized as string
    // A wallet that signs inside the app shows no screen of its own: before
    // it signs, here or on confirm, the transaction the API built must be
    // the transfer this form describes.
    if (
      isInAppSigner(wallet.value) &&
      (isEvmChain.value || isBitcoinChain.value)
    ) {
      const reviewed = gasFeeTxEstimate.value
      // The fee as the review shows it (see `networkFeeCrypto`).
      const shownFee = gasFees.value?.fees[selectedFee.value]
      const isReviewedTransfer = isEvmChain.value
        ? reviewed !== undefined &&
          'to' in reviewed &&
          reviewed.to !== null &&
          matchesReviewedTransfer(
            serialized as HexPrefixedString,
            String(selectedChain.value?.chainID ?? ''),
            { to: reviewed.to, value: reviewed.value, data: reviewed.data },
          )
        : // On Bitcoin the fee is whatever the outputs leave of the inputs,
          // so it is compared too, with where the rest goes back to.
          reviewed !== undefined &&
          'fromAddresses' in reviewed &&
          matchesReviewedBitcoinTransfer(
            serialized,
            selectedChain.value?.name ?? '',
            {
              to: reviewed.outputs?.[0]?.address ?? '',
              amount: String(reviewed.outputs?.[0]?.amount ?? ''),
              changeAddress: reviewed.changeAddress ?? '',
              fee: shownFee?.nativeValue || shownFee?.nativeFeeTotal || '',
            },
          )
      if (!isReviewedTransfer) {
        if (isStale()) return null
        analytics.trackSendErrorEvent(SendEventError.SIGN_ERROR, {
          token: tokenSelected.value?.symbol,
          errorMsg: 'Transaction does not match the reviewed transfer',
        })
        toastStore.addToastMessage({
          type: ToastType.Error,
          text: t('send.toast.tx_mismatch'),
        })
        return false
      }
    }
    if (holdsKeyInApp(wallet.value)) {
      if (!wallet.value.SignTransaction) {
        console.error('SignTransaction not implemented')
        return false
      }
      try {
        const signResponse = await wallet.value.SignTransaction(
          serialized as HexPrefixedString,
        )
        serialized = signResponse.signed
      } catch (e) {
        if (isStale()) return null
        const errorMsg =
          e instanceof Error ? e.message : (e as { message?: string })?.message
        analytics.trackSendErrorEvent(SendEventError.SIGN_ERROR, {
          token: tokenSelected.value?.symbol,
          errorMsg: errorMsg ?? 'Unknown error during signing',
        })
        toastStore.addToastMessage({
          type: ToastType.Error,
          text: t('send.toast.failed_to_sign'),
          textSecondary: getLocalizedWalletError(errorMsg) ?? errorMsg,
        })
        return false
      }
    }
    if (isStale()) return null
    signedTx.value = serialized
    return true
  } finally {
    if (!isStale()) isPreparingTx.value = false
  }
}

/** Everything the review shows about the transfer, as one comparable value. */
const reviewedForm = (): string =>
  JSON.stringify([
    walletAddress.value,
    toAddress.value,
    tokenSelectedContract.value,
    String(amount.value),
    selectedChain.value?.chainID,
  ])

// Native MAX sends balance minus fee, and the panel takes that fee from the
// quote, so a new quote can move the amount again. Re-quote until it holds.
const MAX_REQUOTES = 3

/**
 * One try at building the transaction and opening the review over it.
 *
 * The review shows the form as it is when it opens, so it may only open over
 * a transaction built from that same form. Building takes a quote and the
 * unsigned transaction, and the form can change meanwhile. Resolves
 * `'amount-moved'` when the quote itself moved a native MAX amount, which
 * calls for another try with the amount it moved to.
 */
const openReview = async (): Promise<'done' | 'amount-moved'> => {
  const submitted = reviewedForm()
  // Typing an amount gives MAX up, so this is asked again after every wait:
  // a form that changed with MAX still on was moved by a fee, and any other
  // change is the user editing, who submits again when done.
  const isNativeMaxNow = (): boolean =>
    isMaxSelected.value && isNativeTokenSelected.value
  const isNativeMax = isNativeMaxNow()
  const latestGasFees = await getGasFeeQuotes()
  if (!wallet.value || !latestGasFees) return 'done'
  if (isNativeMax) {
    // Not put back over an amount typed while the quote was on its way.
    if (!isNativeMaxNow()) return 'done'
    // Have this quote's fee move the amount now, not under the open review.
    // This comes before the fee error is read: a fee that outgrew the amount
    // reads as "not enough balance" until MAX has taken it off.
    await nextTick()
    await applyMaxAmount()
    if (reviewedForm() !== submitted) {
      return isNativeMaxNow() ? 'amount-moved' : 'done'
    }
  }
  // Still set for an amount MAX did not move, or with no MAX at all.
  if (gasFeeError.value) return 'done'
  const built = await buildSignedTx(latestGasFees.quoteId)
  if (!built) return 'done'
  if (reviewedForm() !== submitted) {
    signedTx.value = ''
    return isNativeMax && isNativeMaxNow() ? 'amount-moved' : 'done'
  }
  openTxModal.value = true
  return 'done'
}

const handleSubmit = async () => {
  analytics.trackSendEvent(SendEvent.CLICK_SEND, {
    token: tokenSelected.value?.symbol,
  })
  for (let tries = 0; tries < MAX_REQUOTES; tries++) {
    if ((await openReview()) === 'done') return
  }
  // The amount moved with every quote. Say so: a button that does nothing
  // tells the user nothing.
  toastStore.addToastMessage({
    type: ToastType.Error,
    text: t('send.toast.max_amount_changed'),
  })
}

// A fee picked on the review changes the tx, so rebuild (and re-sign) it
// before it can be confirmed. Only the latest pick may update it.
let latestFeeChange = 0
// Each opening of the review is its own session: work left over from an
// earlier one must not touch the current review.
let reviewSession = 0
watch(openTxModal, open => {
  if (open) reviewSession++
})
watch(selectedFee, async () => {
  if (!openTxModal.value || !gasFees.value?.quoteId) return
  const change = ++latestFeeChange
  const session = reviewSession
  const isStale = () =>
    change !== latestFeeChange ||
    session !== reviewSession ||
    !openTxModal.value
  isPreparingTx.value = true
  try {
    let quoteId = gasFees.value.quoteId
    if (isMaxSelected.value && isNativeTokenSelected.value) {
      let settled = false
      for (let i = 0; i < MAX_REQUOTES && !settled; i++) {
        await nextTick()
        await applyMaxAmount()
        const quotedAmount = amount.value
        const quote = await getGasFeeQuotes()
        if (isStale()) return
        if (!quote || gasFeeError.value) {
          openTxModal.value = false
          return
        }
        quoteId = quote.quoteId
        await nextTick()
        await applyMaxAmount()
        settled = amount.value === quotedAmount
      }
      if (!settled) {
        openTxModal.value = false
        return
      }
    } else {
      const body = gasFeeTxEstimate.value
      if (body && exceedsBalance(body)) {
        gasFeeError.value = NOT_ENOUGH_BALANCE
        return
      }
      if (gasFeeError.value === NOT_ENOUGH_BALANCE) gasFeeError.value = ''
    }
    if ((await buildSignedTx(quoteId)) === false && !isStale())
      openTxModal.value = false
  } catch (e) {
    if (isStale()) return
    openTxModal.value = false
    const errorMsg =
      e instanceof Error ? e.message : (e as { message?: string })?.message
    toastStore.addToastMessage({
      type: ToastType.Error,
      text: t('send.toast.failed_to_sign'),
      textSecondary: getLocalizedWalletError(errorMsg) ?? errorMsg,
    })
  } finally {
    if (change === latestFeeChange) isPreparingTx.value = false
  }
})
</script>
