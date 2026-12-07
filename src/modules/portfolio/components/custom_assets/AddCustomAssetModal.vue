<template>
  <AppModal
    :model-value="open"
    :title="t('portfolio.custom_assets.add_custom_asset')"
    :subtitle="t('portfolio.custom_assets.add_subtitle')"
    :show-back-button="showBack"
    @update:model-value="emit('close')"
    @back="emit('back')"
  >
    <div class="flex flex-col gap-4 p-4 sm:p-6">
      <AppInput
        v-model="address"
        :label="t('portfolio.custom_assets.contract_address')"
        :error-message="errorMessage"
      >
        <template #trailing>
          <AppBaseButton v-if="!address" type="link" @click="paste">
            {{ t('portfolio.custom_assets.paste') }}
          </AppBaseButton>
          <AppIcon
            v-else-if="isValidAddress"
            name="check-circle"
            variant="filled"
            size="s"
            class="mx-[3px] text-icon-default"
          />
        </template>
      </AppInput>

      <div
        v-if="state === 'loading'"
        class="flex items-center gap-2 rounded-12 bg-background-default p-4"
      >
        <AppSpinner :size="20" />
        <p class="text-text-sm text-text-subtle">
          {{ t('portfolio.custom_assets.looking_up', { chain: chainLabel }) }}
        </p>
      </div>

      <AppBanner
        v-else-if="state === 'not-found'"
        type="alert"
        :title="
          t('portfolio.custom_assets.not_found_title', { chain: chainLabel })
        "
        :description="t('portfolio.custom_assets.not_found_description')"
      />

      <div
        v-else-if="state === 'found' && token"
        data-test="custom-asset-found"
        class="flex flex-col gap-4 rounded-16 border border-border-default bg-background-alternative p-4"
      >
        <div class="flex items-center gap-3">
          <AppAvatar type="initial" :initial="token.symbol" />
          <!-- Content Group M can't do the 12px detail line, so plain text. -->
          <div class="min-w-0 flex-1">
            <p class="truncate text-label-base text-text-default">
              {{ token.name }}
            </p>
            <p class="truncate text-text-xs text-text-subtle">
              {{ tokenDetail }}
            </p>
          </div>
          <AppTag
            variant="subtle"
            :label="
              t('portfolio.custom_assets.decimals', { count: token.decimals })
            "
          />
        </div>
        <AppBanner
          type="warning"
          :description="t('portfolio.custom_assets.fake_token_warning')"
        />
        <AppBaseButton class="w-full" @click="add">
          {{
            t('portfolio.custom_assets.add_symbol', { symbol: token.symbol })
          }}
        </AppBaseButton>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppModal from '@/components/modal/AppModal.vue'
import AppInput from '@/components/AppInput.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppSpinner from '@/components/spinner/AppSpinner.vue'
import AppBanner from '@/components/banner/AppBanner.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppTag from '@/components/tag/AppTag.vue'
import { useChainsStore } from '@/stores/chainsStore'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import { truncateAddress } from '@/utils/filters'
import { useCustomAssetLookup } from '@/modules/portfolio/composables/useCustomAssetLookup'

const props = defineProps<{ open: boolean; showBack?: boolean }>()
const emit = defineEmits<{ close: []; back: [] }>()

const { t } = useI18n()
const { selectedChain } = storeToRefs(useChainsStore())
const { addToastMessage } = useToastStore()
const { address, state, token, save, reset } = useCustomAssetLookup()

const chainLabel = computed(
  () => selectedChain.value?.nameLong ?? selectedChain.value?.name ?? '',
)

const isValidAddress = computed(() =>
  ['loading', 'found', 'not-found'].includes(state.value),
)

const errorMessage = computed(() => {
  if (state.value === 'invalid')
    return t('portfolio.custom_assets.invalid_address')
  if (state.value === 'duplicate')
    return t('portfolio.custom_assets.already_added')
  return undefined
})

const tokenDetail = computed(() =>
  [
    token.value?.symbol,
    chainLabel.value,
    truncateAddress(address.value.trim()),
  ].join(' · '),
)

const paste = async () => {
  try {
    address.value = (await navigator.clipboard.readText()).trim()
  } catch {
    // Clipboard access denied: the user can still paste by hand.
  }
}

const add = () => {
  const saved = save()
  if (!saved) return
  addToastMessage({
    text: t('portfolio.custom_assets.added_toast', { symbol: saved.symbol }),
    type: ToastType.Success,
  })
  emit('close')
}

watch(
  () => props.open,
  open => {
    if (!open) reset()
  },
)
</script>
