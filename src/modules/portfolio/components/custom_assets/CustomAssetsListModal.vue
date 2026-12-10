<template>
  <AppModal
    :model-value="open"
    :title="t('portfolio.custom_assets.title')"
    :subtitle="t('portfolio.custom_assets.subtitle')"
    :autofocus="false"
    @update:model-value="emit('close')"
  >
    <div class="p-4 sm:p-6">
      <div v-if="rows.length" class="flex flex-col gap-1">
        <!-- A hidden row dims everything but its actions (the last child). -->
        <AppCell
          v-for="row in rows"
          :key="row.address"
          :title="row.symbol"
          :description="row.name"
          :right-accessory="{
            kind: 'balance',
            primary: row.balance,
            secondary: row.fiat,
          }"
          :interactive="false"
          :class="{ '[&>:not(:last-child)]:opacity-50': row.hidden }"
          data-test="custom-asset-row"
        >
          <template #avatar="{ size }">
            <AppAvatar
              :type="row.logoUrl ? 'cryptoAsset' : 'initial'"
              :url="row.logoUrl"
              :symbol="row.symbol"
              :initial="row.symbol"
              :size="size"
            />
          </template>
          <template #extra>
            <div class="flex items-center gap-3 p-2">
              <AppBtnIcon
                size="s"
                :label="
                  t(
                    row.hidden
                      ? 'portfolio.custom_assets.show'
                      : 'portfolio.custom_assets.hide',
                    { symbol: row.symbol },
                  )
                "
                data-test="custom-asset-hide"
                @click="toggleHidden(row)"
              >
                <AppIcon :name="row.hidden ? 'eye-slash' : 'eye'" size="m" />
              </AppBtnIcon>
              <AppBtnIcon
                size="s"
                :label="
                  t('portfolio.custom_assets.remove', { symbol: row.symbol })
                "
                data-test="custom-asset-remove"
                @click="toRemove = row"
              >
                <AppIcon name="trash" size="m" />
              </AppBtnIcon>
            </div>
          </template>
        </AppCell>
      </div>
      <p v-else class="py-6 text-center text-text-base text-text-subtle">
        {{ t('portfolio.custom_assets.empty') }}
      </p>
    </div>

    <template #footer>
      <AppBaseButton
        type="secondary"
        class="w-full"
        data-test="custom-assets-add"
        @click="emit('add')"
      >
        {{ t('portfolio.custom_assets.add_custom_asset') }}
      </AppBaseButton>
    </template>
  </AppModal>

  <AppModal
    :model-value="!!toRemove"
    :title="
      t('portfolio.custom_assets.remove_title', {
        symbol: toRemove?.symbol ?? '',
      })
    "
    :buttons="{
      primary: {
        label: t('portfolio.custom_assets.remove_confirm'),
        onClick: confirmRemove,
      },
      secondary: {
        label: t('common.cancel'),
        onClick: () => (toRemove = null),
      },
    }"
    @update:model-value="toRemove = null"
  >
    <p class="px-4 text-text-base text-text-subtle sm:px-6">
      {{
        t('portfolio.custom_assets.remove_description', {
          symbol: toRemove?.symbol ?? '',
        })
      }}
    </p>
  </AppModal>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import AppModal from '@/components/modal/AppModal.vue'
import AppCell from '@/components/cell/AppCell.vue'
import AppAvatar from '@/components/avatar/AppAvatar.vue'
import AppBtnIcon from '@/components/AppBtnIcon.vue'
import AppIcon from '@/components/icon/AppIcon.vue'
import AppBaseButton from '@/components/AppBaseButton.vue'
import { useChainsStore } from '@/stores/chainsStore'
import { useCustomTokenStore } from '@/stores/customTokenStore'
import { useToastStore } from '@/stores/toastStore'
import { ToastType } from '@/types/notification'
import type { CustomAssetRow } from './types'

defineProps<{ open: boolean; rows: CustomAssetRow[] }>()
const emit = defineEmits<{ close: []; add: [] }>()

const { t } = useI18n()
const { selectedChain } = storeToRefs(useChainsStore())
const { setCustomTokenHidden, deleteCustomToken } = useCustomTokenStore()
const { addToastMessage } = useToastStore()

const toRemove = ref<CustomAssetRow | null>(null)

const chainName = () => selectedChain.value?.name ?? ''

const toggleHidden = (row: CustomAssetRow) =>
  setCustomTokenHidden(chainName(), row.address, !row.hidden)

const confirmRemove = () => {
  if (!toRemove.value) return
  const { address, symbol } = toRemove.value
  deleteCustomToken(chainName(), address)
  addToastMessage({
    text: t('portfolio.custom_assets.removed_toast', { symbol }),
    type: ToastType.Success,
  })
  toRemove.value = null
}
</script>
