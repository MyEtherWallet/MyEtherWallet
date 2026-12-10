<template>
  <CustomAssetsListModal
    :open="view === 'list'"
    :rows="rows"
    @close="view = null"
    @add="view = 'add'"
  />
  <AddCustomAssetModal
    :open="view === 'add'"
    :show-back="openedFromList"
    @close="view = null"
    @back="view = 'list'"
  />
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import CustomAssetsListModal from './CustomAssetsListModal.vue'
import AddCustomAssetModal from './AddCustomAssetModal.vue'
import type { CustomAssetRow, CustomAssetsView } from './types'

/**
 * Custom assets flows: the list (hide / remove) and Add custom asset.
 * `view` picks the open modal; null closes both.
 */
defineProps<{ rows: CustomAssetRow[] }>()
const view = defineModel<CustomAssetsView>('view', { default: null })

// Add only offers a way back when it was reached from the list.
const openedFromList = ref(false)
watch(view, (next, prev) => {
  if (next === 'add') openedFromList.value = prev === 'list'
})
</script>
