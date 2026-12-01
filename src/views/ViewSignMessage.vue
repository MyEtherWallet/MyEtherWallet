<template>
  <div class="flex justify-center w-full">
    <router-view />
    <div class="w-[624px] flex flex-col items-center justify-center">
      <app-sheet :title="$t('sign-message')">
        <div class="flex items-center flex-col gap-1 pt-6">
          <!-- `data-private`: what the user signs is theirs. The message and
               the signature stay out of session replay, here and in the
               result below. -->
          <app-text-area-legacy
            v-model="message"
            data-private
            surface="alternative"
            :placeholder="$t('sign_message.enter_message_to_sign')"
            class="w-full"
          />
          <app-base-button
            @click="handleSigner"
            class="w-full sm:w-auto"
            :disabled="
              isWalletConnected && !isWatchOnly ? !cansignMessage : false
            "
          >
            {{
              isWalletConnected && !isWatchOnly
                ? $t('sign-message')
                : $t('connect_wallet')
            }}
          </app-base-button>

          <app-modal
            v-model="signedModal"
            :title="$t('sign_message.signature_title')"
            class="w-full sm:max-w-xl"
            :buttons="{
              primary: {
                label: $t('sign_message.copy_signature'),
                onClick: copy,
              },
            }"
          >
            <div class="flex flex-col gap-6 px-4 sm:px-6 pt-2">
              <div>
                <h3 class="text-s-14 font-medium text-text-muted mb-1">
                  {{ $t('sign_message.message_label') }}
                </h3>
                <div
                  data-private
                  class="bg-background-default rounded-xl p-4 text-s-14 break-all border border-border-default text-text-subtle"
                >
                  {{ hexMessage }}
                </div>
              </div>
              <div>
                <h3 class="text-s-14 font-medium text-text-muted mb-1">
                  {{ $t('sign_message.signing_address_label') }}
                </h3>
                <div
                  class="bg-background-default rounded-xl p-4 text-s-14 break-all border border-border-default text-text-subtle"
                >
                  {{ walletAddress }}
                </div>
              </div>
              <div>
                <h3 class="text-s-14 font-medium text-text-muted mb-1">
                  {{ $t('sign_message.signature_label') }}
                </h3>
                <div
                  data-private
                  class="bg-background-default rounded-xl p-4 text-s-12 break-all border border-border-default text-text-subtle font-mono"
                >
                  {{ signature }}
                </div>
              </div>
            </div>
          </app-modal>
        </div>
      </app-sheet>
    </div>
  </div>
</template>
<script setup lang="ts">
import { ref, computed } from 'vue'
import AppSheet from '@/components/AppSheet.vue'
import AppModal from '@/components/modal/AppModal.vue'
import AppTextAreaLegacy from '@/components/AppTextAreaLegacy.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import { useWalletStore } from '@/stores/walletStore'
import { useChainsStore } from '@/stores/chainsStore'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import { storeToRefs } from 'pinia'
import verifier from '@/utils/verifySignature'
import { toHex } from 'viem'
import { isUserRejectionError } from '@/utils/walletUtils'
import { useAccessStore } from '@/stores/accessStore'
import { analytics, ConnectWalletEvent } from '@/analytics'
import { captureException } from '@sentry/vue'
import Configs from '@/configs'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const isDevMode = Configs.IS_DEV_MODE
const accessDialog = useAccessStore()
const walletStore = useWalletStore()
const chainsStore = useChainsStore()
const toastStore = useToastStore()

const { openAccessDialog } = accessDialog
const { selectedChain } = storeToRefs(chainsStore)
const { wallet, isWatchOnly, walletAddress, isWalletConnected } =
  storeToRefs(walletStore)

const message = ref('')
const signedModal = ref(false)
const signature = ref('')
const hexMessage = computed(() => {
  return selectedChain.value?.type === 'BITCOIN'
    ? toHex(message.value)
    : message.value
})

const copy = () => {
  return new Promise((resolve, reject) => {
    const signObject = {
      signingAddress: walletAddress.value,
      message:
        selectedChain.value?.type === 'BITCOIN'
          ? toHex(message.value)
          : message.value,
      signature: signature.value,
    }
    navigator.clipboard
      .writeText(JSON.stringify(signObject))
      .then(() => {
        toastStore.addToastMessage({
          text: t('sign_message.signature_copied'),
          type: ToastType.Success,
        })
        signedModal.value = false
        resolve(true)
      })
      .catch(() => {
        toastStore.addToastMessage({
          text: t('sign_message.signature_copy_failed'),
          type: ToastType.Error,
        })
        reject(false)
      })
  })
}

const handleSigner = async () => {
  if (!isWalletConnected.value || isWatchOnly.value) {
    analytics.trackConnectWalletEvent(ConnectWalletEvent.CLICKED, {
      source: 'Sign_Message',
    })
    openAccessDialog()
    return
  }
  signMessage()
}

const signMessage = async () => {
  try {
    const sig = await wallet.value?.SignMessage({ message: message.value })
    if (sig) {
      signature.value = sig
      signedModal.value = true
    }
  } catch (e) {
    // Trust Wallet over WalletConnect reports a cancel as -32602 "User
    // canceled" instead of 4001 (APP-MEW-WEB-1SB)
    if (isUserRejectionError(e)) {
      toastStore.addToastMessage({
        type: ToastType.Info,
        text: t('common.error.user_canceled_request'),
      })
      return
    }
    toastStore.addToastMessage({
      text: t('sign_message.signing_failed'),
      textSecondary: e instanceof Error ? e.message : String(e),
      type: ToastType.Error,
      duration: 10000,
    })
    if (isDevMode) {
      console.error('Error signing message:', e)
    } else {
      captureException(e, {
        extra: {
          title: 'Error signing message',
        },
      })
    }
  }
}

const cansignMessage = computed(() => {
  return (
    message.value !== '' &&
    !isWatchOnly.value &&
    !!Object.keys(verifier).find(key => key === selectedChain.value?.type)
  )
})
</script>
