<template>
  <div class="flex flex-col gap-3 rounded-12 bg-background-default p-3">
    <!-- Text message, first step: the number to add. -->
    <template v-if="method === 'sms' && step === 'number'">
      <!-- data-private: the phone number must not reach session replay. -->
      <div data-private>
        <app-input
          v-model="phoneNumber"
          surface="alternative"
          inputmode="tel"
          :label="t('settings.phone_number')"
          placeholder="+1 415 555 2671"
          :disabled="busy"
          @enter="sendCode"
        />
      </div>
      <p class="text-text-sm text-text-subtle">
        {{ t('settings.phone_number_hint') }}
      </p>
    </template>

    <!-- Authenticator app: the key to set the app up with. -->
    <template v-if="method === 'totp' && setup">
      <p class="text-text-sm text-text-default">
        {{ t('settings.authenticator_scan') }}
      </p>
      <!-- data-private: whoever has this key can make the codes. It is shown
           as a picture and as text, and never set as an attribute. -->
      <div data-private class="flex flex-col items-center gap-3">
        <div class="rounded-12 bg-white p-3">
          <qrcode-vue
            :value="setup.authUrl"
            :size="168"
            level="M"
            render-as="svg"
          />
        </div>
        <div class="flex w-full items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-label-sm text-text-subtle">
              {{ t('settings.authenticator_key') }}
            </p>
            <p
              data-testid="authenticator-key"
              class="font-mono text-text-sm break-all text-text-default"
            >
              {{ setup.secret }}
            </p>
          </div>
          <app-btn-copy
            :label="t('settings.copy_authenticator_key')"
            :copy-value="setup.secret"
          />
        </div>
      </div>
    </template>

    <!-- Both: the code that proves the app, or the number, is the user's. -->
    <template v-if="step === 'code'">
      <p class="text-text-sm text-text-default">
        <template v-if="method === 'totp'">
          {{ t('settings.authenticator_enter_code') }}
        </template>
        <span v-else data-private>
          {{ t('settings.sms_enter_code', { phone: phoneNumber }) }}
        </span>
      </p>
      <app-code-input
        v-model="code"
        data-private
        :status="wrongCode ? 'error' : 'default'"
        :disabled="busy"
        :label="t('settings.verification_code')"
        @complete="confirm"
      />
      <p v-if="wrongCode" class="text-text-sm text-text-error" role="status">
        {{ t('settings.code_incorrect') }}
      </p>
    </template>

    <p v-if="failure" role="alert" class="text-text-sm text-text-error">
      {{ t(failure) }}
    </p>

    <div class="flex justify-end gap-4">
      <app-base-button
        data-testid="cancel-setup"
        type="link"
        @click="emit('cancel')"
      >
        {{ t('common.cancel') }}
      </app-base-button>
      <app-base-button
        v-if="method === 'sms' && step === 'code'"
        data-testid="send-new-code"
        type="link"
        :disabled="busy"
        @click="sendCode"
      >
        {{ t('settings.send_new_code') }}
      </app-base-button>
      <app-base-button
        v-if="method === 'sms' && step === 'number'"
        data-testid="send-code"
        type="link"
        :disabled="busy || !numberTyped"
        @click="sendCode"
      >
        {{ t('settings.send_code') }}
      </app-base-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import QrcodeVue from 'qrcode.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppBtnCopy from '@/components/AppBtnCopy.vue'
import AppInput from '@/components/AppInput.vue'
import AppCodeInput from '@/components/code_input/AppCodeInput.vue'
import type { AuthenticatorSetup } from '@/providers/privy/codeChecks'
import { phoneNumberOf } from '@/providers/privy/phoneNumber'
import type { CodeCheckMethod } from '@/providers/privy/walletCheckList'
import { useAuthStore } from '@/stores/authStore'
import { isUserRejectionError } from '@/utils/walletUtils'

/**
 * Settings › Login methods › Verification codes: the panel that adds one code
 * check. An authenticator app is given a key (a QR code, or the same key as
 * text) and proves itself with a code it shows; a phone number is typed and
 * proves itself with a code texted to it.
 *
 * The key, the number and the code live in this panel only, and go with it
 * when it closes.
 *
 * Provisional: Figma has no frame for this panel.
 */
const props = defineProps<{ method: CodeCheckMethod }>()
const emit = defineEmits<{ done: []; cancel: [] }>()

const { t } = useI18n()
const authStore = useAuthStore()

/** A phone number is asked for before its code; an app goes straight to the code. */
const step = ref<'number' | 'code' | 'starting'>(
  props.method === 'sms' ? 'number' : 'starting',
)
const busy = ref(false)
/** The i18n key of what went wrong, other than a wrong code. */
const failure = ref<string | null>(null)
const wrongCode = ref(false)
const setup = ref<AuthenticatorSetup | null>(null)
const phoneNumber = ref('')
const code = ref('')

const numberTyped = computed(() => phoneNumberOf(phoneNumber.value) !== null)

/**
 * Run a step that reaches Privy. An account that has a check already is
 * asked for it first: a user who would not pass it has cancelled the setup.
 */
const run = async (
  operation: () => Promise<void>,
  failureKey: string,
): Promise<void> => {
  busy.value = true
  failure.value = null
  wrongCode.value = false
  try {
    await operation()
  } catch (error) {
    if (isUserRejectionError(error)) emit('cancel')
    else failure.value = failureKey
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  if (props.method !== 'totp') return
  void run(async () => {
    setup.value = await authStore.beginAuthenticatorCheck()
    step.value = 'code'
  }, 'settings.code_check_not_started')
})

const sendCode = (): Promise<void> =>
  run(async () => {
    await authStore.beginSmsCheck(phoneNumber.value)
    code.value = ''
    step.value = 'code'
  }, 'settings.sms_not_sent')

/** Submits on the sixth digit; a wrong code clears the boxes. */
const confirm = async (typed: string): Promise<void> => {
  busy.value = true
  failure.value = null
  wrongCode.value = false
  try {
    await authStore.confirmCodeCheck(
      props.method === 'sms'
        ? { method: 'sms', phoneNumber: phoneNumber.value, code: typed }
        : { method: 'totp', code: typed },
    )
    emit('done')
  } catch {
    wrongCode.value = true
    code.value = ''
  } finally {
    busy.value = false
  }
}
</script>
