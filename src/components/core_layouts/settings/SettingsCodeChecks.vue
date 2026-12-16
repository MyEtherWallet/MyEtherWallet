<template>
  <section v-if="rows.length > 0" class="flex flex-col gap-2">
    <p class="text-label-sm text-text-subtle">
      {{ $t('settings.code_checks') }}
    </p>
    <p class="text-text-sm text-text-subtle">
      {{ $t('settings.code_checks_about') }}
    </p>

    <app-cell
      v-for="row in rows"
      :key="row.method"
      :data-testid="`code-check-${row.method}`"
      surface="alternative"
      size="small"
      :interactive="false"
      :title="$t(`settings.code_check.${row.method}`)"
      :description="
        $t(row.on ? 'settings.code_check_on' : 'settings.code_check_off')
      "
    >
      <template #avatar>
        <span class="flex size-7 items-center justify-center">
          <AppIcon :name="ICON[row.method]" size="s" />
        </span>
      </template>
      <template #action>
        <app-btn-icon
          v-if="row.on"
          :data-testid="`remove-${row.method}`"
          size="s"
          :label="
            $t('settings.remove_code_check', {
              check: $t(`settings.code_check.${row.method}`),
            })
          "
          :disabled="busy"
          @click="remove(row.method)"
        >
          <AppIcon name="trash" size="s" />
        </app-btn-icon>
        <app-base-button
          v-else
          :data-testid="`set-up-${row.method}`"
          type="link"
          :disabled="busy || settingUp !== null"
          @click="settingUp = row.method"
        >
          {{ $t('settings.set_up_code_check') }}
        </app-base-button>
      </template>
    </app-cell>

    <settings-code-check-setup
      v-if="settingUp"
      :key="settingUp"
      :method="settingUp"
      @done="settingUp = null"
      @cancel="settingUp = null"
    />

    <!-- Removing the only check leaves the wallet with none: ask first. -->
    <div
      v-if="confirmingLast"
      class="flex flex-col gap-2 rounded-12 bg-background-default p-3"
    >
      <p class="text-text-sm text-text-default">
        {{ $t('settings.remove_last_check') }}
      </p>
      <div class="flex justify-end gap-4">
        <app-base-button type="link" @click="confirmingLast = null">
          {{ $t('common.cancel') }}
        </app-base-button>
        <app-base-button type="link" tone="danger" @click="confirmRemove">
          {{ $t('settings.remove') }}
        </app-base-button>
      </div>
    </div>

    <p v-if="failed" role="alert" class="text-text-sm text-text-error">
      {{ $t('settings.code_check_error') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppBtnIcon from '@/components/AppBtnIcon.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import SettingsCodeCheckSetup from '@/components/core_layouts/settings/SettingsCodeCheckSetup.vue'
import {
  authenticatorCheckOffered,
  smsCheckOffered,
} from '@/providers/privy/accountOffer'
import type { CodeCheckMethod } from '@/providers/privy/walletCheckList'
import { useAuthStore } from '@/stores/authStore'
import { isUserRejectionError } from '@/utils/walletUtils'

/**
 * Settings › Login methods › Verification codes: the code checks of the Privy
 * account (an authenticator app, a text message), with adding and removing
 * them. Like a passkey, a code is the check Privy asks for before the wallet
 * is used; it is not a way to log in.
 *
 * Provisional: Figma has no frame for this section. It follows the passkeys
 * section above it.
 */
const authStore = useAuthStore()
const { walletChecks } = storeToRefs(authStore)

const ICON = { totp: 'qr-code', sms: 'device-phone-mobile' } as const
const OFFERED: Record<CodeCheckMethod, boolean> = {
  totp: authenticatorCheckOffered(),
  sms: smsCheckOffered(),
}

/** A check is listed while it is offered, and for as long as the account has it. */
const rows = computed(() =>
  (['totp', 'sms'] as const)
    .map(method => ({ method, on: walletChecks.value.includes(method) }))
    .filter(row => row.on || OFFERED[row.method]),
)

const busy = ref(false)
const failed = ref(false)
/** The check being set up, in the panel under the list. */
const settingUp = ref<CodeCheckMethod | null>(null)
/** The check waiting for the user to confirm removing their only one. */
const confirmingLast = ref<CodeCheckMethod | null>(null)

/** A check the user would not pass, asked before the removal, is not a failure to report. */
const removeNow = async (method: CodeCheckMethod): Promise<void> => {
  busy.value = true
  failed.value = false
  try {
    await authStore.removeCodeCheck(method)
  } catch (error) {
    failed.value = !isUserRejectionError(error)
  } finally {
    busy.value = false
  }
}

const remove = (method: CodeCheckMethod): void => {
  if (walletChecks.value.length === 1) {
    confirmingLast.value = method
    return
  }
  void removeNow(method)
}

const confirmRemove = (): void => {
  const method = confirmingLast.value
  confirmingLast.value = null
  if (method) void removeNow(method)
}
</script>
