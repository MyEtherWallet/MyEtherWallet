<template>
  <div
    data-test="custom-asset-found"
    class="flex flex-col gap-4 rounded-16 border border-border-default bg-background-alternative p-4"
  >
    <div class="flex items-center gap-3">
      <AppAvatar type="initial" :initial="details.symbol" />
      <!-- Content Group M can't do the 12px detail line, so plain text. -->
      <div class="min-w-0 flex-1">
        <p class="truncate text-label-base text-text-default">
          {{ details.name }}
        </p>
        <p class="truncate text-text-xs text-text-subtle">{{ detailLine }}</p>
      </div>
      <AppBtnIcon
        size="s"
        :icon="editing ? 'check' : 'pencil'"
        :label="t(editing ? `${KEY}.done_editing` : `${KEY}.edit_details`)"
        :disabled="editing && hasErrors"
        data-test="custom-asset-edit"
        @click="editing = !editing"
      />
    </div>

    <div v-if="editing" class="flex flex-col gap-3">
      <AppInput
        v-model="details.name"
        :label="t(`${KEY}.token_name`)"
        :error-message="nameError"
      />
      <AppInput
        v-model="details.symbol"
        :label="t(`${KEY}.token_symbol`)"
        :error-message="symbolError"
      />
      <AppInput
        v-model="details.decimals"
        :label="t(`${KEY}.token_decimals`)"
        inputmode="numeric"
        :error-message="decimalsError"
      />
    </div>

    <AppBanner type="warning" :description="t(`${KEY}.fake_token_warning`)" />
    <AppBaseButton
      class="w-full"
      :disabled="hasErrors"
      data-test="custom-asset-add"
      @click="add"
    >
      {{ t(`${KEY}.add_symbol`, { symbol: details.symbol.trim() }) }}
    </AppBaseButton>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppBanner from '@/components/banner/AppBanner.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import AppBtnIcon from '@/components/AppBtnIcon.vue'
import AppInput from '@/components/AppInput.vue'
import { truncateAddress } from '@/utils/filters'
import type { CustomAssetDetails } from '@/modules/portfolio/composables/useCustomAssetLookup'

/**
 * The token the lookup found, ready to add. The pencil switches to edit mode,
 * where name, symbol and decimals can be corrected before saving.
 */
const props = defineProps<{
  token: CustomAssetDetails
  address: string
  chainLabel: string
}>()
const emit = defineEmits<{ add: [details: CustomAssetDetails] }>()

const KEY = 'portfolio.custom_assets'
const { t } = useI18n()

const editing = ref(false)
const details = reactive({
  name: props.token.name,
  symbol: props.token.symbol,
  decimals: String(props.token.decimals),
})

const nameError = computed(() =>
  details.name.trim() ? undefined : t(`${KEY}.name_required`),
)
const symbolError = computed(() =>
  details.symbol.trim() ? undefined : t(`${KEY}.symbol_required`),
)
// Same range the old custom token dialog allowed.
const decimalsError = computed(() => {
  const value = details.decimals.trim()
  if (!value) return t(`${KEY}.decimals_required`)
  return /^\d+$/.test(value) && Number(value) <= 36
    ? undefined
    : t(`${KEY}.decimals_range`)
})
const hasErrors = computed(
  () => !!(nameError.value || symbolError.value || decimalsError.value),
)

const detailLine = computed(() =>
  [
    details.symbol,
    props.chainLabel,
    truncateAddress(props.address),
    t(`${KEY}.decimals`, Number(details.decimals)),
  ].join(' · '),
)

const add = () =>
  emit('add', {
    name: details.name.trim(),
    symbol: details.symbol.trim(),
    decimals: Number(details.decimals),
  })
</script>
