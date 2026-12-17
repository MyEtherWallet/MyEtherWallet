<template>
  <app-modal
    :model-value="isOpen"
    :title="t('common.wallet_check.title')"
    @update:model-value="onModalToggle"
  >
    <div class="flex flex-col gap-4 px-4 pb-6 sm:px-6">
      <!-- More than one check: which one to answer with. -->
      <template v-if="method === null">
        <p class="text-text-sm text-text-subtle">
          {{ t('common.wallet_check.choose') }}
        </p>
        <p v-if="refused" role="alert" class="text-text-sm text-text-error">
          {{ t('common.wallet_check.refused') }}
        </p>
        <app-cell
          v-for="offered in methods"
          :key="offered"
          :data-testid="`check-${offered}`"
          surface="alternative"
          size="small"
          :title="t(`common.wallet_check.method.${offered}`)"
          @click="store.choose(offered)"
        >
          <template #avatar>
            <span class="flex size-7 items-center justify-center">
              <AppIcon :name="ICON[offered]" size="s" />
            </span>
          </template>
        </app-cell>
      </template>

      <!-- A passkey: the browser asks, the dialog only says so. -->
      <p v-else-if="method === 'passkey'" class="text-text-sm text-text-subtle">
        {{ t('common.wallet_check.passkey_description') }}
      </p>

      <!-- A code: from the authenticator app, or texted by Privy. -->
      <template v-else>
        <p class="text-text-sm text-text-subtle">
          {{ t(`common.wallet_check.${method}_description`) }}
        </p>
        <!-- data-private: the code must not reach session replay. -->
        <app-code-input
          ref="input"
          v-model="code"
          data-private
          :status="refused ? 'error' : 'default'"
          :disabled="!canType"
          :label="t('common.wallet_check.code_label')"
          @complete="store.submitCode($event)"
        />
        <p v-if="refused" class="text-text-sm text-text-error" role="status">
          {{ t('common.wallet_check.incorrect') }}
        </p>
        <p
          v-if="method === 'sms' && smsCode === 'failed'"
          role="alert"
          class="text-text-sm text-text-error"
        >
          {{ t('common.wallet_check.sms_not_sent') }}
        </p>
      </template>

      <div
        v-if="method !== null && method !== 'passkey'"
        class="flex justify-between gap-4"
      >
        <app-base-button
          v-if="methods.length > 1"
          data-testid="another-check"
          type="link"
          :disabled="checking"
          @click="store.chooseAnother()"
        >
          {{ t('common.wallet_check.another') }}
        </app-base-button>
        <app-base-button
          v-if="method === 'sms'"
          data-testid="send-new-code"
          type="link"
          :disabled="checking || smsCode === 'sending'"
          @click="store.sendSmsCode()"
        >
          {{ t('common.wallet_check.send_new_code') }}
        </app-base-button>
      </div>
    </div>
  </app-modal>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppCodeInput from '@/components/code_input/AppCodeInput.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppModal from '@/components/modal/AppModal.vue'
import { useWalletCheckStore } from '@/stores/walletCheckStore'

/**
 * The dialog that asks for a wallet check: Privy asks an account that added
 * a check to pass it before its wallet signs, is exported, or has its checks
 * changed. It opens over whatever started the request (a send, Settings) and
 * closes when Privy has its answer. Closing it by hand fails that request,
 * as a rejected signature would.
 *
 * An account whose only check is a passkey never sees it: the browser's own
 * prompt is all there is to show.
 *
 * Provisional: Figma has no frame for this dialog.
 */
const store = useWalletCheckStore()
const { isOpen, methods, method, refused, checking, smsCode } =
  storeToRefs(store)
const { t } = useI18n()

const ICON = {
  passkey: 'key',
  totp: 'qr-code',
  sms: 'device-phone-mobile',
} as const

const code = ref('')
const input = ref<InstanceType<typeof AppCodeInput> | null>(null)
const canType = computed(() => !checking.value)

/** The modal asks to close (its X, Escape, the backdrop): the user says no. */
const onModalToggle = (open: boolean): void => {
  if (!open) store.dismiss()
}

// A code is used once: a refused one, and one typed for another check or an
// earlier request, is gone from the boxes.
watch([refused, method, isOpen], () => {
  code.value = ''
})
// Whenever empty boxes can be typed into, the cursor goes to the first one.
watch(
  [canType, method, refused],
  async () => {
    if (!canType.value || code.value) return
    await nextTick()
    input.value?.focus()
  },
  { flush: 'post' },
)
</script>
